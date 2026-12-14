import { readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Context, Service } from "@deepseek-ai/cordis";
import { applyEntryPatches, parseEntryYaml } from "@deepseek-ai/cordis-plugin-include";
import { PROFILE_PATCH_FILENAME, composeEntries, loadOptionalPatches, loadProfileDirectory, readProfilePatches, reconcileProfilePatches } from "@deepseek-ai/dsh-app-boot";
import { withFileLock, writeFileAtomic } from "@deepseek-ai/dsh-atomic-write";
import { Scalar, isMap, isNode, isSeq, parseDocument, visit } from "yaml";
//#region lib/types/index.js
/** Profile and home patch configuration edits, serialized with Loader hot reload. */
function flatten(rows) {
	return rows.flatMap((row) => [row, ...row.group && Array.isArray(row.config) ? flatten(row.config) : []]);
}
/** Delete one top-level patch item. The comment above it, which can be the file header, moves above the item that
* takes its place, stays above an emptied list, or follows the items that remain. */
function deleteItem(document, items, index) {
	const [item] = items.items.splice(index, 1);
	const comment = isNode(item) && item.commentBefore;
	if (!comment) return;
	const next = items.items[index];
	if (isNode(next)) next.commentBefore = next.commentBefore ? `${comment}\n${next.commentBefore}` : comment;
	else if (items.items.length === 0) items.commentBefore = comment;
	else document.comment = document.comment ? `${comment}\n${document.comment}` : comment;
}
/** Persist complete raw configs and profile rows, and apply them through the normal Loader path. */
var ConfigEditor = class extends Service {
	ownerContext;
	static inject = ["loader", "profileContext"];
	constructor(ownerContext) {
		super(ownerContext, "configEditor");
		this.ownerContext = ownerContext;
	}
	/** The active profile's patch file. */
	get documentPath() {
		return this.ownerContext.profileContext.patchPath;
	}
	/** Addressable profile rows; nested Includes have independent configuration ownership.
	* @returns Active entries with unique profile patch ids.
	*/
	entries() {
		const candidates = [...this.ownerContext.loader.entries()].filter((entry) => entry.parent.tree.ctx.fiber.entry?.id === "include");
		const counts = /* @__PURE__ */ new Map();
		for (const entry of candidates) counts.set(entry.options.id, (counts.get(entry.options.id) ?? 0) + 1);
		return candidates.filter((entry) => counts.get(entry.options.id) === 1);
	}
	/** The home patch shared by all profiles. */
	get homePatchPath() {
		return join(this.ownerContext.profileContext.home, PROFILE_PATCH_FILENAME);
	}
	/** Read inherited and explicit values of each entry's written layer.
	* @returns Detached layer values alongside their Loader entries. `inserted` marks a row that an `insert` item of
	* the profile patch lists directly; `remove()` accepts only such a row.
	*/
	configuration() {
		const loaded = this.load();
		const entries = this.entries();
		const inserted = new Set(loaded.profile.patches.flatMap((patch) => patch.insert ?? []).map((row) => row.id));
		const targets = entries.map((entry) => {
			const target = this.target(entry, loaded);
			return {
				entry,
				target,
				override: target.layer.findLast((row) => overridesConfig(row, entry))
			};
		});
		const composed = /* @__PURE__ */ new Map();
		if (targets.some((row) => row.override === void 0)) {
			for (const row of flatten(composeEntries([...loaded.profile.layers.map((layer) => layer.patches), loaded.profile.patches]))) if (!composed.has(row.id)) composed.set(row.id, row);
		}
		return targets.map(({ entry, target, override }) => {
			return {
				entry,
				inherited: override !== void 0 ? inherited(entry, target) : structuredClone(composed.get(entry.options.id)?.config ?? {}),
				override: structuredClone(override?.config ?? {}),
				inserted: inserted.has(entry.options.id)
			};
		});
	}
	load() {
		const context = this.ownerContext.profileContext;
		const profile = loadProfileDirectory("dsh", context.dir, context.installAnchor);
		const home = loadOptionalPatches("dsh", this.homePatchPath) ?? [];
		const prefix = [...profile.layers.flatMap((layer) => layer.patches), ...profile.patches];
		const { index } = applyEntryPatches([], structuredClone([...prefix, ...home]));
		return {
			profile,
			home,
			index,
			prefix
		};
	}
	/** Select the home patch only when Loader records that it overrides an entry declared below it. */
	target(entry, loaded) {
		const bundles = loaded.profile.layers.map((layer) => layer.patches);
		const declaration = loaded.index.entry(entry.options.id);
		const config = loaded.index.key(entry.options.id, "config");
		const homeStart = loaded.prefix.length;
		const declaredBelowHome = declaration.type === "embedded" && declaration.index < homeStart;
		const overriddenByHome = config.type === "patch" && config.index >= homeStart;
		if (declaredBelowHome && overriddenByHome) return {
			layer: loaded.home,
			below: [...bundles, loaded.profile.patches]
		};
		return {
			layer: loaded.profile.patches,
			below: bundles
		};
	}
	/** Validate, persist, and reconcile a plugin's next config; ordinary fields keep normal lifecycle rules.
	* @param entry Current Loader entry, also used to detect replacement during the write.
	* @param change Derive a raw config from the current entry and its inherited layer.
	* @returns Fulfillment after Loader reconciliation completes.
	*/
	async edit(entry, change) {
		await this.replaceConfig(entry, change, true);
	}
	/** Persist and reconcile a row's next config whether or not its plugin runs. An active plugin validates the config
	* as {@link edit} requires. A row that is switched off or failed stores the config as given, and its plugin
	* validates it when the row next starts. A row that is switched on must be active after the reconciliation, so a
	* row that fails again, or that waits for a service, rejects the write.
	* @param entry Current Loader entry, also used to detect replacement during the write.
	* @param change Derive a raw config from the current entry and its inherited layer.
	* @returns Fulfillment after Loader reconciliation completes.
	* @throws When the entry is gone, an active plugin rejects the config, a higher layer overrides the stored config, or
	* a row that is switched on does not start. In the last case the file gets its prior content back, and the Loader is
	* reconciled with the prior patches.
	*/
	async editRow(entry, change) {
		await this.replaceConfig(entry, change, false);
	}
	/** Add a row at the end of the profile patch, where no existing profile patch item applies to it, and start it.
	* @param row Row id, module name of the row's plugin, and the row's complete raw config.
	* @returns Fulfillment after Loader reconciliation completes with the row active, or switched off by a higher layer.
	* @throws When a row of the composed profile uses the id, a higher layer overrides the stored config, or the row does
	* not start. In the last case the file gets its prior content back, and the Loader is reconciled with the prior
	* patches.
	*/
	async insert(row) {
		await this.exclusive(async () => {
			const beforePatches = readProfilePatches("dsh", this.ownerContext.profileContext);
			await this.reconcile(beforePatches);
			if (flatten(composeEntries([beforePatches])).some((existing) => existing.id === row.id)) throw new Error(`Configuration entry "${row.id}" already exists`);
			await this.commit(beforePatches, new Map([[row.id, row.config]]), (document, items) => {
				const node = {
					id: row.id,
					name: row.name,
					config: row.config
				};
				const last = items.items.at(-1);
				const list = isMap(last) && !last.has("id") && last.get("insert");
				if (isSeq(list)) list.add(document.createNode(node));
				else document.add(document.createNode({ insert: [node] }));
			});
		});
	}
	/** Remove a row that an `insert` item of the profile patch lists directly, together with the profile patch's
	* override items for that row.
	* @param entry Current Loader entry of the row.
	* @returns Fulfillment after Loader reconciliation completes.
	* @throws When the entry is gone, or no `insert` item of the profile patch lists the row: a bundle or a higher
	* layer adds it. After a rejected reconciliation the file gets its prior content back, and the Loader is reconciled
	* with the prior patches.
	*/
	async remove(entry) {
		await this.exclusive(async () => {
			const beforePatches = await this.synchronize(entry);
			const id = entry.options.id;
			await this.commit(beforePatches, /* @__PURE__ */ new Map(), (document, items) => {
				let inserted = false;
				for (let index = items.items.length - 1; index >= 0; index--) {
					const item = items.items[index];
					const list = isMap(item) && item.get("insert");
					if (isSeq(list)) {
						const position = list.items.findIndex((row) => isMap(row) && row.get("id") === id);
						if (position < 0) continue;
						inserted = true;
						list.items.splice(position, 1);
						if (list.items.length === 0) deleteItem(document, items, index);
					} else if (isMap(item) && item.get("id") === id) deleteItem(document, items, index);
				}
				if (!inserted) throw new Error(`Configuration entry "${id}" is not a row this profile adds`);
			});
		});
	}
	async replaceConfig(entry, change, requireActive) {
		await this.exclusive(async () => {
			if (requireActive && entry.fiber === void 0) throw new Error("Configuration entry is no longer available");
			const beforePatches = await this.synchronize(entry);
			const id = entry.options.id;
			const current = structuredClone(entry.options.config ?? {});
			const loaded = this.load();
			const { index } = applyEntryPatches([], structuredClone(beforePatches));
			const declaration = index.entry(id);
			const config = index.key(id, "config");
			if (declaration.type !== "embedded" || declaration.index >= loaded.prefix.length) throw overridden(id);
			const target = this.target(entry, loaded);
			if (target.layer === loaded.home && config.type === "patch" && config.index >= loaded.prefix.length + loaded.home.length) throw overridden(id);
			const base = inherited(entry, target);
			const next = change(current, base);
			const fiber = entry.fiber;
			if (fiber?.state === 2) fiber.resolveConfig(next);
			else if (requireActive) throw new Error("Configuration plugin is no longer active");
			const home = target.layer === loaded.home ? {
				prefix: loaded.prefix,
				patches: loaded.home
			} : void 0;
			await this.commit(beforePatches, new Map([[id, next]]), (document, items) => {
				const rows = parseEntryYaml(String(document));
				const matches = (item, index) => {
					const patch = rows[index];
					return isMap(item) && matchesOverride(patch, entry);
				};
				const index = items.items.findLastIndex(matches);
				if (isDeepStrictEqual(next, base)) for (let index = items.items.length - 1; index >= 0; index--) {
					const row = items.items[index];
					if (!isMap(row) || !row.has("config") || !matches(row, index)) continue;
					row.delete("config");
					if (row.items.length === Number(row.has("id")) + Number(row.has("name"))) deleteItem(document, items, index);
				}
				else if (index < 0) document.add(document.createNode({
					id,
					name: entry.options.name,
					config: next
				}));
				else document.setIn([index, "config"], document.createNode(next));
			}, home);
		});
	}
	/** Run one profile write under the profile lock and the lock of the home patch, which every profile shares, alone
	* with respect to hot reloads. */
	async exclusive(run) {
		const locked = async () => {
			await withFileLock(join(this.ownerContext.profileContext.dir, "package.json"), () => withFileLock(this.homePatchPath, run));
		};
		const hmr = this.ownerContext.get("hmr");
		await (hmr === void 0 ? locked() : hmr.runExclusive(locked));
	}
	/** Reconcile the Loader with the patch files as they are; `entry` must exist before and after.
	* @returns The composed patches a rejected write restores.
	*/
	async synchronize(entry) {
		if (!this.entries().includes(entry)) throw new Error("Configuration entry is no longer available");
		const patches = readProfilePatches("dsh", this.ownerContext.profileContext);
		await this.reconcile(patches);
		if (!this.entries().includes(entry)) throw new Error("Configuration entry changed during reload");
		return patches;
	}
	/** Apply a complete patch list to the running Loader tree; a row in `requiredIds` that is switched on must be active afterwards. */
	async reconcile(patches, requiredIds = []) {
		await reconcileProfilePatches(this.ownerContext[Context.root], patches, "dsh", requiredIds);
	}
	/** Validate and write a patch, then reconcile the Loader. A rejected reconciliation restores the file and reloads
	* the prior patches. If that reload fails, the caller still receives the original rejection and the reload failure
	* is logged. If the file cannot be restored, the caller receives the restore failure instead.
	* @param beforePatches Composed patches to restore after a rejected reconciliation.
	* @param expected Config each written row must have in the composed profile; these rows are required to start.
	* @param rewrite Edit the parsed patch in place.
	* @param home Home layer and its offset in `beforePatches` for a home edit. Otherwise writes the profile patch.
	*/
	async commit(beforePatches, expected, rewrite, home) {
		const target = home === void 0 ? this.documentPath : this.homePatchPath;
		let existing;
		try {
			existing = await readFile(target, "utf8");
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
		}
		const path = home === void 0 ? target : realpathSync(target);
		const before = existing ?? "[]\n";
		const document = parseDocument(before, { customTags: [{
			tag: "tag:yaml.org,2002:js",
			resolve: (value) => value
		}] });
		if (document.errors[0] !== void 0) throw document.errors[0];
		if (!isSeq(document.contents)) throw new Error(`Patch ${target} must be a YAML sequence`);
		document.contents.flow = false;
		const anchoredInserts = /* @__PURE__ */ new Map();
		for (const [index, patch] of home?.patches.entries() ?? []) if (patch.insert !== void 0) anchoredInserts.set(document.contents.items[index], patch.insert);
		rewrite(document, document.contents);
		visit(document, { Map(_key, node) {
			if (node.items.length !== 1 || typeof node.get("__jsExpr") !== "string") return;
			const expression = new Scalar(node.get("__jsExpr"));
			expression.tag = "tag:yaml.org,2002:js";
			return expression;
		} });
		const text = String(document);
		const edited = parseEntryYaml(text);
		const profile = this.ownerContext.profileContext;
		let patches;
		if (home === void 0) patches = readProfilePatches("dsh", profile, {
			...loadProfileDirectory("dsh", profile.dir, profile.installAnchor),
			patches: edited
		});
		else {
			const prefix = [...home.prefix, ...home.patches];
			if (!isDeepStrictEqual([
				readProfilePatches("dsh", profile),
				readFileSync(target, "utf8"),
				beforePatches.slice(0, prefix.length)
			], [
				beforePatches,
				before,
				prefix
			])) throw new Error("Configuration changed during the edit; reload and try again");
			for (const [index, patch] of edited.entries()) {
				const insert = anchoredInserts.get(document.contents.items[index]);
				if (insert !== void 0) patch.insert = insert;
			}
			patches = [
				...home.prefix,
				...edited,
				...beforePatches.slice(prefix.length)
			];
		}
		const effective = flatten(composeEntries([patches]));
		for (const [id, config] of expected) if (!isDeepStrictEqual(effective.find((row) => row.id === id)?.config ?? {}, config)) throw overridden(id);
		await writeFileAtomic(path, text, { mode: 384 });
		try {
			await this.reconcile(patches, [...expected.keys()]);
		} catch (error) {
			if (home !== void 0 && readFileSync(path, "utf8") !== text) throw new Error("The home patch changed after the write was rejected; reload to apply the current file", { cause: error });
			await writeFileAtomic(path, before, { mode: 384 });
			await this.reconcile(beforePatches).catch((restoreError) => {
				this.ownerContext.logger.warn("Prior profile patches did not reconcile after a rejected write", restoreError);
			});
			throw error;
		}
	}
};
/** Match overrides the Loader applies to this entry, excluding rows for another plugin. */
function matchesOverride(patch, entry) {
	return patch?.id === entry.options.id && patch.insert === void 0 && (!patch.name || patch.name === entry.options.name);
}
/** An own config key replaces inherited config even when its value is undefined. */
function overridesConfig(patch, entry) {
	return Object.hasOwn(patch, "config") && matchesOverride(patch, entry);
}
/** Compose the write target with the entry's config overrides removed from its layer. */
function inherited(entry, target) {
	const layer = target.layer.map((patch) => {
		if (!overridesConfig(patch, entry)) return patch;
		const rest = { ...patch };
		Reflect.deleteProperty(rest, "config");
		return rest;
	});
	const row = flatten(composeEntries([...target.below, layer])).find((row) => row.id === entry.options.id);
	return structuredClone(row?.config ?? {});
}
function overridden(id) {
	return /* @__PURE__ */ new Error(`Configuration for "${id}" is overridden by a home patch or command-line overlay`);
}
//#endregion
export { ConfigEditor, ConfigEditor as default };
