/**
 * Workspace entity registry (`ctx.workspaceRegistry`): durable workspace records,
 * stable registry order, and header-validated session membership over the
 * domain data form.
 * @module @deepseek-ai/dsh-workspace
 */
import { randomUUID } from 'node:crypto';
import { brandString } from '@deepseek-ai/dsh-brand';
import { mkdir, stat } from 'node:fs/promises';
import { Service } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import pLimit from 'p-limit';
import { WorkspaceEntity } from "./entity.js";
export { WorkspaceMoveInvalidError } from "./entity.js";
import { defaultWorkspaceTitle, fullyQualifiedWorkspacePath, realpathNormalize } from "./paths.js";
import { workspaceDomainSpec } from "./spec.js";
export { workspaceDomainState, workspaceRecord, workspaceDomainSpec } from "./spec.js";
export { realpathNormalize } from "./paths.js";
/**
 * Brand a string as a {@link WorkspaceId}.
 * @param id - Raw workspace id string.
 * @returns the same string, branded at compile time.
 */
export function WorkspaceId(id) {
    return id;
}
/**
 * An archiveSession or pinSession request named a session neither live nor in
 * session persistence — a definite miss only; storage faults propagate as
 * themselves.
 */
export class WorkspaceUnknownSessionError extends Error {
    sessionId;
    /**
     * @param sessionId - The unknown session id.
     * @param verb - The registry operation that named the session.
     */
    constructor(sessionId, verb) {
        super(`cannot ${verb} session '${sessionId}': live sessions and session persistence hold no such session`);
        this.sessionId = sessionId;
        this.name = 'WorkspaceUnknownSessionError';
    }
}
/**
 * An archiveSession request named a session that at least one
 * `workspace/session-activity` listener reported active. Nothing was written;
 * `activity` names what must stop before the session can be archived.
 */
export class WorkspaceActiveSessionError extends Error {
    sessionId;
    activity;
    /**
     * @param sessionId - The active session id.
     * @param activity - The reported activity, in listener order.
     */
    constructor(sessionId, activity) {
        super(`cannot archive session '${sessionId}': the session is active (${activity.map(entry => entry.kind).join(', ')})`);
        this.sessionId = sessionId;
        this.activity = activity;
        this.name = 'WorkspaceActiveSessionError';
    }
}
/** A pinSession request named a session currently in the archive set; pinning and archival are mutually exclusive. */
export class WorkspaceArchivedSessionPinError extends Error {
    sessionId;
    /**
     * @param sessionId - The archived session id.
     */
    constructor(sessionId) {
        super(`cannot pin session '${sessionId}': the session is archived`);
        this.sessionId = sessionId;
        this.name = 'WorkspaceArchivedSessionPinError';
    }
}
/**
 * An archiveAllSessions request found at least one member that a
 * `workspace/session-activity` listener reported active. Nothing was written;
 * `sessions` lists every active member with what must stop first.
 */
export class WorkspaceActiveSessionsError extends Error {
    workspaceId;
    sessions;
    /**
     * @param workspaceId - The Workspace whose Sessions were requested.
     * @param sessions - Every active member, in Workspace order.
     */
    constructor(workspaceId, sessions) {
        super(`cannot archive the sessions of workspace '${workspaceId}': `
            + `${String(sessions.length)} session(s) are active (${sessions.map(entry => entry.sessionId).join(', ')})`);
        this.workspaceId = workspaceId;
        this.sessions = sessions;
        this.name = 'WorkspaceActiveSessionsError';
    }
}
/** A workspace reorder named a source or anchor absent from the durable registry order. */
export class WorkspaceOrderInvalidError extends Error {
    workspaceId;
    /**
     * @param workspaceId - Missing source or anchor id.
     */
    constructor(workspaceId) {
        super(`cannot reorder unknown workspace '${workspaceId}'`);
        this.workspaceId = workspaceId;
        this.name = 'WorkspaceOrderInvalidError';
    }
}
/** Default maximum Session cwd resolutions in flight while indexing headers. */
const DEFAULT_INDEX_CONCURRENCY = 4;
/** The index entry of a header without a cwd. */
const NO_CWD = { status: 'invalid', reason: 'header has no cwd', missing: false };
/**
 * Canonicalize one Session cwd. Resolution never rejects: a fully qualified
 * cwd that fails with `ENOENT` is `missing`, which keeps an existing account.
 */
async function resolveSessionCwd(cwd) {
    try {
        const path = await realpathNormalize(cwd);
        if (!(await stat(path)).isDirectory()) {
            return { status: 'invalid', reason: `cwd '${cwd}' is not a directory`, missing: false };
        }
        return { status: 'directory', path };
    }
    catch (error) {
        return {
            status: 'invalid',
            reason: `cwd '${cwd}' does not resolve`,
            missing: fullyQualifiedWorkspacePath(cwd)
                && error instanceof Error && 'code' in error && error.code === 'ENOENT',
        };
    }
}
const sameIds = (left, right) => left.length === right.length && left.every((id, index) => id === right[index]);
const compareHeaders = (left, right) => right.createdAt - left.createdAt || String(left.id).localeCompare(String(right.id));
/**
 * Durable workspace registry. Startup waits for `sessionPersistence`, builds
 * one canonical-cwd header index, and completes the one-time history
 * bootstrap before the service becomes active. The persistence dependency is
 * mandatory so an unavailable peer can never be mistaken for an empty
 * history and commit the initialized marker.
 */
export class WorkspaceRegistry extends Service {
    static inject = ['storageDomain', 'sessionPersistence'];
    static Config = z.object({
        indexConcurrency: z.natural().min(1).default(DEFAULT_INDEX_CONCURRENCY),
    });
    table;
    global;
    state;
    /** Bounds Session cwd resolutions across concurrent header indexing. */
    indexLimit;
    entities = new Map();
    headers = new Map();
    sessionPaths = new Map();
    missingSessionPaths = new Set();
    invalidSessionPaths = new Map();
    operationTail = Promise.resolve();
    host = {
        table: () => this.requireTable(),
        candidateMatches: (id, path) => this.sessionPaths.get(id) === path || this.missingSessionPaths.has(id),
        readSessionHeader: id => this.readSessionHeader(id),
        sessionHeader: (id) => {
            const header = this.headers.get(id);
            /* v8 ignore next 3 -- every path that admits a candidate indexes its header first. */
            if (header === undefined) {
                throw new Error(`workspace member '${id}' has no indexed session header`);
            }
            return header;
        },
        rememberSessionPath: (id, path) => {
            this.sessionPaths.set(id, path);
            this.missingSessionPaths.delete(id);
            this.invalidSessionPaths.delete(id);
        },
    };
    /**
     * @param ctx - the owning plugin context.
     * @param config - header indexing deployment policy.
     */
    constructor(ctx, config = {}) {
        super(ctx, 'workspaceRegistry');
        this.indexLimit = pLimit(WorkspaceRegistry.Config(config).indexConcurrency);
    }
    /** Open the domain, finish bootstrap when required, and rebuild the ordered cache. */
    async [Service.init]() {
        const domain = await this.ctx.storageDomain.open(workspaceDomainSpec);
        this.ctx.effect(() => () => domain.close(), 'workspace.domainClose');
        this.table = domain.table('workspaces');
        this.global = domain.global;
        this.state = domain.global.get();
        await this.recoverPendingMutation();
        this.validateStoredState(this.state);
        if (!this.state.initialized) {
            const headers = await this.listStoredHeaders();
            await this.replaceHeaderIndex(headers);
            await this.bootstrap(headers);
        }
        else if (this.table.size > 0) {
            await this.replaceHeaderIndex(await this.listStoredHeaders());
        }
        await this.indexLiveSessions();
        this.validateStoredState(this.requireState());
        this.rebuildEntities();
        this.reportFilteredCandidates();
    }
    /**
     * Create or reuse a workspace for an existing directory. The fully qualified
     * path is canonicalized through `fs.realpath`; a relative, nonexistent, or
     * non-directory path rejects. Repeated calls for the same canonical path
     * return the existing entity without changing its title.
     * A newly created workspace is prepended to the durable registry order.
     * Different canonical paths may share a display title.
     * @param path - Existing directory to own, in a fully qualified path spelling.
     * @param title - Display title used only when a new record is created.
     * @returns the existing or newly durable workspace.
     */
    // TODO: `title` lost its last production caller when the gateway's
    // create-by-name branch was deleted
    // (.agents/notes/archived/simplification/2026-07-31-one-route-to-add-a-workspace.md);
    // drop the parameter with its @param clause and the `create(path, title?)`
    // lines in this package's README pair.
    async create(path, title) {
        const canonical = await realpathNormalize(path);
        if (!(await stat(canonical)).isDirectory()) {
            throw new Error(`cannot create a workspace at '${canonical}': path is not a directory`);
        }
        return await this.enqueueOperation(() => this.createCanonical(canonical, title));
    }
    /**
     * Initialize the default Workspace only while both the registry and Session
     * history are empty. Repeated requests reuse its durable identity; deleting
     * that registration permanently disables automatic creation.
     * @param resolveDirectory - resolve the absolute directory; called only for
     * eligible creation, inside the registry mutation queue. Missing directories
     * are created recursively before registration, and the initial title is the
     * requested directory's own final segment — not the canonical one, so a
     * symlink at that path does not retitle the Workspace after its target.
     * After resolution, caller cancellation does not roll back creation or registration.
     * @returns the initialized Workspace, or undefined when automatic creation is ineligible.
     */
    initializeDefault(resolveDirectory) {
        return this.enqueueOperation(async () => {
            const state = this.requireState();
            if (state.defaultWorkspaceId !== undefined)
                return this.entities.get(state.defaultWorkspaceId);
            const sessions = this.ctx.get('sessions');
            if (sessions === undefined)
                throw new Error('default Workspace initialization requires the Session store');
            if (state.workspaceIds.length > 0 || state.archivedSessionIds.length > 0
                || sessions.list().length > 0 || (await this.listStoredHeaders()).length > 0)
                return undefined;
            const path = await resolveDirectory();
            if (!fullyQualifiedWorkspacePath(path))
                throw new TypeError(`Workspace path is not fully qualified: '${path}'`);
            await mkdir(path, { recursive: true });
            const canonical = await realpathNormalize(path);
            // A Session can start outside the registry queue while directory preparation awaits I/O.
            if ((await this.listStoredHeaders()).length > 0 || sessions.list().length > 0)
                return undefined;
            return this.createCanonical(canonical, defaultWorkspaceTitle(path), true);
        });
    }
    /**
     * Look up a workspace by id.
     * @param id - Workspace id.
     * @returns the workspace, or `undefined` when unknown.
     */
    get(id) {
        return this.entities.get(id);
    }
    /**
     * Synchronous workspace projection in durable registry order. Every
     * entity's `sessionIds` getter is already filtered by the startup/live
     * canonical-cwd header index; this method performs no persistence reads.
     * @returns a fresh ordered array of workspace entities.
     */
    list() {
        return this.requireState().workspaceIds.map((id) => {
            const entity = this.entities.get(id);
            if (entity === undefined) {
                throw new Error(`workspace registry order references missing workspace '${id}'`);
            }
            return entity;
        });
    }
    /**
     * Delete one workspace registration while retaining its directory and every
     * session log. The durable order is updated before the table deletion; a
     * failed table write restores the prior order and keeps the entity
     * published. Unknown ids are an idempotent no-op for domain callers.
     * @param id - Workspace registration to remove.
     * @returns `true` when a record was deleted, `false` when it was unknown.
     */
    delete(id) {
        return this.enqueueOperation(() => this.deleteKnown(id));
    }
    /**
     * Move one workspace within the durable display order, DOM-insertBefore-like.
     * With an anchor it lands before that workspace; without one it appends.
     * @param id - Workspace to move.
     * @param beforeId - Workspace anchor; omitted appends.
     * @returns the complete committed workspace order.
     */
    insertBefore(id, beforeId) {
        return this.enqueueOperation(async () => {
            const state = this.requireState();
            if (!state.workspaceIds.includes(id))
                throw new WorkspaceOrderInvalidError(id);
            if (beforeId !== undefined && !state.workspaceIds.includes(beforeId)) {
                throw new WorkspaceOrderInvalidError(beforeId);
            }
            if (beforeId === id)
                return state.workspaceIds;
            const without = state.workspaceIds.filter(workspaceId => workspaceId !== id);
            const at = beforeId === undefined ? without.length : without.indexOf(beforeId);
            const workspaceIds = [...without.slice(0, at), id, ...without.slice(at)];
            if (sameIds(workspaceIds, state.workspaceIds))
                return state.workspaceIds;
            await this.setState({ ...state, workspaceIds });
            return workspaceIds;
        });
    }
    /**
     * The registry-global archive set: sessions hidden from every grouping
     * surface. Archiving never touches workspace accounting — an archived
     * session keeps its `sessionIds` slot so unarchiving restores its position.
     * @returns the archived session ids in archive order.
     */
    get archivedSessionIds() {
        return this.requireState().archivedSessionIds;
    }
    /**
     * Archive one session durably. The session must exist (live or in session
     * persistence); its workspace accounting — or lack of one — is irrelevant.
     * Without `stopActivity` the session must also be inactive: the
     * `workspace/session-activity` waterfall is asked once, and any reported
     * activity rejects with {@link WorkspaceActiveSessionError} before anything
     * is written. With `stopActivity` the archive is written without an
     * activity check, and the `workspace/session-stop` providers are then asked
     * to stop the session's work: the durable archive set is what a provider's
     * `agent/pre-step` gate reads, so every wake the stops induce is already
     * blocked. Archiving drops the session's pin in the same durable write
     * (pinning and archival are mutually exclusive). An already archived id
     * resolves without writing, asking, or stopping.
     * @param sessionId - The session to archive.
     * @param options - Whether running work is stopped instead of refusing.
     * @returns resolution after durability, any stop requests, and follow-up admission.
     */
    archiveSession(sessionId, options = {}) {
        return this.enqueueOperation(async () => {
            // The chain slot serializes against every other registry write, so this
            // check-then-write pair cannot interleave with another archive.
            if (this.requireState().archivedSessionIds.includes(sessionId))
                return;
            if (!(await this.sessionKnown(sessionId))) {
                throw new WorkspaceUnknownSessionError(sessionId, 'archive');
            }
            if (options.stopActivity !== true) {
                const activity = await this.ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]));
                if (activity.length > 0)
                    throw new WorkspaceActiveSessionError(sessionId, activity);
            }
            const state = this.requireState();
            await this.setState({
                ...state,
                archivedSessionIds: [...state.archivedSessionIds, sessionId],
                pinnedSessionIds: state.pinnedSessionIds.filter(id => id !== sessionId),
            });
            if (options.stopActivity === true)
                await this.stopSessionActivity(sessionId);
            await this.admitArchiveFollowUp(sessionId);
        });
    }
    /**
     * Archive every unarchived Session the Workspace accounts, in one durable
     * write that also drops those Sessions' pins. Archived members, the Workspace
     * itself, and every accounting slot stay as they are, so each Session can be
     * unarchived individually back to its position. The
     * `workspace/session-activity` waterfall is asked once per candidate; when
     * any candidate is active the call rejects with
     * {@link WorkspaceActiveSessionsError} and writes nothing. A later Workspace
     * deletion leaves the archive set unchanged.
     * @param workspaceId - The Workspace whose Sessions are archived.
     * @returns the newly archived Session ids in Workspace order (empty when none
     *   remained), or `undefined` when no Workspace has that id.
     */
    archiveAllSessions(workspaceId) {
        return this.enqueueOperation(async () => {
            const entity = this.entities.get(workspaceId);
            if (entity === undefined)
                return undefined;
            const archived = new Set(this.requireState().archivedSessionIds);
            const candidates = entity.sessionIds.filter(id => !archived.has(id));
            if (candidates.length === 0)
                return [];
            const active = [];
            for (const sessionId of candidates) {
                const activity = await this.ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]));
                if (activity.length > 0)
                    active.push({ sessionId, activity });
            }
            if (active.length > 0)
                throw new WorkspaceActiveSessionsError(workspaceId, active);
            const state = this.requireState();
            const added = new Set(candidates);
            await this.setState({
                ...state,
                archivedSessionIds: [...state.archivedSessionIds, ...candidates],
                pinnedSessionIds: state.pinnedSessionIds.filter(id => !added.has(id)),
            });
            await Promise.all(candidates.map(sessionId => this.admitArchiveFollowUp(sessionId)));
            return candidates;
        });
    }
    /**
     * Unarchive one session durably by dropping it from the registry-global
     * archive set; the accounting slot was never touched, so the session
     * returns to its recorded position. Unarchiving runs no session-existence
     * check because removing an id cannot introduce an unknown one, so an
     * entry whose session is gone still resolves. An id that is not archived
     * resolves without writing.
     * @param sessionId - The session to unarchive.
     * @returns resolution after durability.
     */
    unarchiveSession(sessionId) {
        return this.enqueueOperation(async () => {
            // The chain slot serializes against every other registry write, so this
            // check-then-write pair cannot interleave with a concurrent archive.
            const state = this.requireState();
            if (!state.archivedSessionIds.includes(sessionId))
                return;
            await this.ctx.parallel('workspace/session-unarchiving', { sessionId });
            await this.setState({
                ...state,
                archivedSessionIds: state.archivedSessionIds.filter(id => id !== sessionId),
            });
        });
    }
    /**
     * The registry-global pin set: sessions surfaced ahead of every unpinned
     * session on grouping surfaces. Pinning never touches workspace accounting.
     * @returns Session ids in pin order (most recently pinned first).
     */
    get pinnedSessionIds() {
        return this.requireState().pinnedSessionIds;
    }
    /**
     * Pin one session durably, prepending it to the registry-global pin set.
     * The session must exist (live or in session persistence) and must not be
     * archived. An already pinned id resolves without writing or reordering.
     * @param sessionId - The session to pin.
     * @returns resolution after durability.
     */
    pinSession(sessionId) {
        return this.enqueueOperation(async () => {
            // The chain slot serializes against every other registry write, so this
            // check-then-write pair cannot interleave with another pin or archive.
            if (this.requireState().pinnedSessionIds.includes(sessionId))
                return;
            if (this.requireState().archivedSessionIds.includes(sessionId)) {
                throw new WorkspaceArchivedSessionPinError(sessionId);
            }
            if (!(await this.sessionKnown(sessionId))) {
                throw new WorkspaceUnknownSessionError(sessionId, 'pin');
            }
            const state = this.requireState();
            await this.setState({
                ...state,
                pinnedSessionIds: [sessionId, ...state.pinnedSessionIds],
            });
        });
    }
    /**
     * Unpin one session durably by dropping it from the registry-global pin
     * set. Unpinning runs no session-existence check because removing an id
     * cannot introduce an unknown one, so an entry whose session is gone still
     * resolves. An id that is not pinned resolves without writing.
     * @param sessionId - The session to unpin.
     * @returns resolution after durability.
     */
    unpinSession(sessionId) {
        return this.enqueueOperation(async () => {
            // The chain slot serializes against every other registry write, so this
            // check-then-write pair cannot interleave with a concurrent pin.
            const state = this.requireState();
            if (!state.pinnedSessionIds.includes(sessionId))
                return;
            await this.setState({
                ...state,
                pinnedSessionIds: state.pinnedSessionIds.filter(id => id !== sessionId),
            });
        });
    }
    /**
     * Whether a session is live, header-indexed, or present in a fresh
     * persistence listing. Only a definite miss returns false — a failing
     * `sessionPersistence.list()` propagates so storage faults never
     * masquerade as an unknown session.
     */
    async sessionKnown(id) {
        if (this.ctx.get('sessions')?.get(id) !== undefined)
            return true;
        if (this.headers.has(id))
            return true;
        await this.indexHeaders(await this.listStoredHeaders());
        return this.headers.has(id);
    }
    /** Dispatch `workspace/session-archived` for a newly archived Session; a listener failure is logged without undoing archival. */
    async admitArchiveFollowUp(sessionId) {
        try {
            await this.ctx.parallel('workspace/session-archived', { sessionId });
        }
        catch (error) {
            this.ctx.logger.warn('Session archived, but archive follow-up admission failed: %s', error);
        }
    }
    /** Request every provider's stop; a failing provider is logged, never a reason to keep the session visible. */
    async stopSessionActivity(sessionId) {
        try {
            await this.ctx.parallel('workspace/session-stop', { sessionId });
        }
        catch (error) {
            // ctx.parallel settles every listener and rejects with one AggregateError.
            /* v8 ignore next -- the plain arm guards a rethrowing dispatcher. */
            const failures = error instanceof AggregateError ? error.errors : [error];
            for (const failure of failures) {
                this.ctx.logger.warn(`workspace: stopping session '${sessionId}' for archive failed: ${String(failure)}`);
            }
        }
    }
    /**
     * Resolve by canonical directory path without creating or mutating a
     * workspace. A missing path rejects during `realpath`; an existing unowned
     * directory returns `undefined`.
     * @param path - Existing directory path in a fully qualified spelling.
     * @returns the workspace owning the canonical path, when one exists.
     */
    async resolveByPath(path) {
        const canonical = await realpathNormalize(path);
        for (const entity of this.entities.values()) {
            if (entity.path === canonical)
                return entity;
        }
        return undefined;
    }
    async createCanonical(canonical, title, firstUse = false) {
        for (const entity of this.entities.values()) {
            if (entity.path === canonical)
                return entity;
        }
        const workspaceName = title ?? defaultWorkspaceTitle(canonical);
        const table = this.requireTable();
        const state = this.requireState();
        const id = brandString(randomUUID());
        const now = new Date().toISOString();
        const record = {
            path: canonical,
            title: workspaceName,
            sessionIds: [],
            createdAt: now,
            updatedAt: now,
        };
        const entity = new WorkspaceEntity(this.host, id, record);
        this.entities.set(id, entity);
        const pendingState = {
            ...state,
            pendingMutation: { operation: 'create', workspaceId: id },
        };
        try {
            await this.setState(pendingState);
        }
        catch (error) {
            this.entities.delete(id);
            throw error;
        }
        try {
            await table.put(id, record);
        }
        catch (error) {
            this.entities.delete(id);
            try {
                await this.setState(state);
            }
            catch (rollbackError) {
                throw new AggregateError([error, rollbackError], `workspace '${id}' record write and pending-marker rollback both failed`);
            }
            throw error;
        }
        try {
            await this.setState({
                ...state,
                pendingMutation: undefined,
                initialized: true,
                ...(firstUse ? { defaultWorkspaceId: id } : {}),
                workspaceIds: [id, ...state.workspaceIds],
            });
        }
        catch (error) {
            this.entities.delete(id);
            try {
                await table.delete(id);
            }
            catch (rollbackError) {
                throw new AggregateError([error, rollbackError], `workspace '${id}' order write and record rollback both failed; the pending marker remains recoverable`);
            }
            try {
                await this.setState(state);
            }
            catch (rollbackError) {
                throw new AggregateError([error, rollbackError], `workspace '${id}' order write and pending-marker rollback both failed`);
            }
            throw error;
        }
        return entity;
    }
    async deleteKnown(id) {
        const entity = this.entities.get(id);
        if (entity === undefined)
            return false;
        const state = this.requireState();
        const nextState = {
            ...state,
            pendingMutation: undefined,
            initialized: true,
            workspaceIds: state.workspaceIds.filter(workspaceId => workspaceId !== id),
        };
        await this.setState({
            ...nextState,
            pendingMutation: { operation: 'delete', workspaceId: id },
        });
        this.entities.delete(id);
        try {
            await this.requireTable().delete(id);
        }
        catch (error) {
            this.entities.set(id, entity);
            try {
                await this.setState(state);
            }
            catch (rollbackError) {
                // The durable marker still says to finish deletion, so the cache must
                // agree with that recoverable direction rather than republish a row
                // absent from the persisted order.
                this.entities.delete(id);
                throw new AggregateError([error, rollbackError], `workspace '${id}' record deletion and registry-order rollback both failed`);
            }
            throw error;
        }
        try {
            await this.setState(nextState);
        }
        catch (error) {
            // The deletion committed at the table write and was already published
            // to Host streams. Keep the durable marker for startup recovery rather
            // than reporting failure after the requested state became true.
            this.ctx.logger.warn(`workspace '${id}' was deleted but its pending marker could not be cleared: ${String(error)}`);
        }
        return true;
    }
    /**
     * Complete the one mutation explicitly named by durable state. Unexplained
     * order/table divergence still reaches {@link validateStoredState} and
     * fails loud; this path never guesses which operation created a row from its shape alone.
     */
    async recoverPendingMutation() {
        const state = this.requireState();
        const pending = state.pendingMutation;
        if (pending === undefined)
            return;
        if (state.workspaceIds.includes(pending.workspaceId)) {
            throw new Error(`workspace domain is inconsistent: pending ${pending.operation} workspace `
                + `'${pending.workspaceId}' is still present in registry order`);
        }
        await this.requireTable().delete(pending.workspaceId);
        await this.setState({ ...state, pendingMutation: undefined });
    }
    async bootstrap(headers) {
        const table = this.requireTable();
        const state = this.requireState();
        const groupsByPath = new Map();
        for (const header of headers) {
            const path = this.sessionPaths.get(header.id);
            if (path === undefined)
                continue;
            const group = groupsByPath.get(path);
            if (group === undefined)
                groupsByPath.set(path, [header]);
            else
                group.push(header);
        }
        const groups = [...groupsByPath].map(([path, groupHeaders]) => {
            groupHeaders.sort(compareHeaders);
            const newest = groupHeaders[0];
            return { path, headers: groupHeaders, newestAt: newest.createdAt };
        }).sort((left, right) => right.newestAt - left.newestAt || left.path.localeCompare(right.path));
        const byPath = new Map();
        const accounted = new Map();
        for (const [id, record] of table.entries()) {
            byPath.set(record.path, id);
            for (const sessionId of record.sessionIds)
                accounted.set(sessionId, id);
        }
        for (const group of groups) {
            let id = byPath.get(group.path);
            if (id === undefined) {
                const sessionIds = group.headers
                    .map(header => header.id)
                    .filter(sessionId => !accounted.has(sessionId));
                if (sessionIds.length === 0)
                    continue;
                id = brandString(randomUUID());
                const createdAt = new Date(group.newestAt).toISOString();
                const record = {
                    path: group.path,
                    title: defaultWorkspaceTitle(group.path),
                    sessionIds,
                    createdAt,
                    updatedAt: createdAt,
                };
                await table.put(id, record);
                byPath.set(group.path, id);
                for (const sessionId of sessionIds)
                    accounted.set(sessionId, id);
                continue;
            }
            const current = table.get(id);
            const historical = group.headers
                .map(header => header.id)
                .filter(sessionId => accounted.get(sessionId) === undefined || accounted.get(sessionId) === id);
            const historicalSet = new Set(historical);
            const sessionIds = [
                ...historical,
                ...current.sessionIds.filter(sessionId => !historicalSet.has(sessionId)),
            ];
            if (sameSessionIds(current.sessionIds, sessionIds))
                continue;
            await table.update(id, record => ({
                ...record,
                sessionIds,
                updatedAt: new Date().toISOString(),
            }));
            for (const sessionId of historical)
                accounted.set(sessionId, id);
        }
        const groupRank = new Map(groups.map(group => [group.path, group.newestAt]));
        const priorRank = new Map(state.workspaceIds.map((id, index) => [id, index]));
        const workspaceIds = [...table.entries()]
            .sort(([leftId, left], [rightId, right]) => {
            const leftTime = groupRank.get(left.path) ?? Date.parse(left.createdAt);
            const rightTime = groupRank.get(right.path) ?? Date.parse(right.createdAt);
            return rightTime - leftTime
                || (priorRank.get(leftId) ?? Number.MAX_SAFE_INTEGER)
                    - (priorRank.get(rightId) ?? Number.MAX_SAFE_INTEGER)
                || String(leftId).localeCompare(String(rightId));
        })
            .map(([id]) => id);
        if (!sameIds(state.workspaceIds, workspaceIds)) {
            await this.setState({
                initialized: false,
                workspaceIds,
                archivedSessionIds: state.archivedSessionIds,
                pinnedSessionIds: state.pinnedSessionIds,
            });
        }
        await this.setState({
            initialized: true,
            workspaceIds,
            archivedSessionIds: state.archivedSessionIds,
            pinnedSessionIds: state.pinnedSessionIds,
        });
    }
    validateStoredState(state) {
        const table = this.requireTable();
        const order = new Set();
        for (const id of state.workspaceIds) {
            if (order.has(id)) {
                throw new Error(`workspace domain is inconsistent: registry order repeats workspace '${id}'`);
            }
            if (table.get(id) === undefined) {
                throw new Error(`workspace domain is inconsistent: registry order references missing workspace '${id}'`);
            }
            order.add(id);
        }
        if (state.initialized && order.size !== table.size) {
            const orphan = [...table.keys()].find(id => !order.has(id));
            throw new Error(`workspace domain is inconsistent: workspace '${orphan}' is absent from registry order`);
        }
        const paths = new Map();
        const accounted = new Map();
        for (const [id, record] of table.entries()) {
            const pathHolder = paths.get(record.path);
            if (pathHolder !== undefined) {
                throw new Error(`workspace domain is inconsistent: path '${record.path}' is claimed `
                    + `by both workspace '${pathHolder}' and workspace '${id}'`);
            }
            paths.set(record.path, id);
            for (const sessionId of record.sessionIds) {
                const holder = accounted.get(sessionId);
                if (holder !== undefined) {
                    throw new Error(`workspace domain is inconsistent: session '${sessionId}' is accounted `
                        + `by both workspace '${holder}' and workspace '${id}'`);
                }
                accounted.set(sessionId, id);
            }
        }
    }
    rebuildEntities() {
        this.entities.clear();
        for (const id of this.requireState().workspaceIds) {
            const record = this.requireTable().get(id);
            this.entities.set(id, new WorkspaceEntity(this.host, id, record));
        }
    }
    async replaceHeaderIndex(headers) {
        this.headers.clear();
        this.sessionPaths.clear();
        this.missingSessionPaths.clear();
        this.invalidSessionPaths.clear();
        await this.indexHeaders(headers);
    }
    /**
     * Index headers in order. Each distinct cwd resolves once per call, so the
     * index observes one filesystem state per directory; nothing is retained
     * after the call.
     */
    async indexHeaders(headers) {
        const resolutions = new Map();
        const resolutionOf = (cwd) => {
            let resolution = resolutions.get(cwd);
            if (resolution === undefined) {
                resolution = this.indexLimit(() => resolveSessionCwd(cwd));
                resolutions.set(cwd, resolution);
            }
            return resolution;
        };
        const indexed = await Promise.all(headers.map(async (header) => [header, header.cwd === undefined ? NO_CWD : await resolutionOf(header.cwd)]));
        for (const [header, cwd] of indexed)
            this.indexHeader(header, cwd);
    }
    indexHeader(header, cwd) {
        this.headers.set(header.id, header);
        this.sessionPaths.delete(header.id);
        this.missingSessionPaths.delete(header.id);
        if (cwd.status === 'directory') {
            this.sessionPaths.set(header.id, cwd.path);
            this.invalidSessionPaths.delete(header.id);
            return;
        }
        if (cwd.missing)
            this.missingSessionPaths.add(header.id);
        this.invalidSessionPaths.set(header.id, cwd.reason);
    }
    /** Every stored session's header, projected from the persistence snapshot listing. */
    async listStoredHeaders() {
        const snapshots = await this.ctx.sessionPersistence.list();
        return snapshots.map(snapshot => snapshot.header);
    }
    async indexLiveSessions() {
        const sessions = this.ctx.get('sessions');
        if (sessions === undefined)
            return;
        await this.indexHeaders(sessions.list().map(session => session.header));
    }
    reportFilteredCandidates() {
        for (const entity of this.entities.values()) {
            const record = this.requireTable().get(entity.id);
            for (const sessionId of record.sessionIds) {
                if (this.host.candidateMatches(sessionId, record.path))
                    continue;
                const path = this.sessionPaths.get(sessionId);
                const reason = this.invalidSessionPaths.get(sessionId)
                    ?? (this.headers.has(sessionId)
                        ? `canonical cwd '${path}' differs from workspace path '${record.path}'`
                        : 'session header is missing');
                this.ctx.logger.warn(`workspace '${entity.id}' filtered session '${sessionId}' from membership: ${reason}`);
            }
        }
    }
    async readSessionHeader(id) {
        const live = this.ctx.get('sessions')?.get(id);
        if (live !== undefined) {
            this.headers.set(id, live.header);
            return live.header;
        }
        const cached = this.headers.get(id);
        if (cached !== undefined)
            return cached;
        const headers = await this.listStoredHeaders();
        await this.indexHeaders(headers);
        const header = this.headers.get(id);
        if (header === undefined) {
            throw new Error(`cannot validate session '${id}': session persistence holds no such session`);
        }
        return header;
    }
    requireTable() {
        if (this.table === undefined)
            throw new Error('workspace registry is not started yet');
        return this.table;
    }
    requireState() {
        if (this.state === undefined)
            throw new Error('workspace registry is not started yet');
        return this.state;
    }
    async setState(state) {
        await this.global.set(state);
        this.state = state;
    }
    enqueueOperation(operation) {
        const result = this.operationTail.then(async () => {
            // A committed delete may leave only its marker cleanup pending. Retry
            // recovery before another create/delete can overwrite that pending operation record.
            await this.recoverPendingMutation();
            return await operation();
        });
        this.operationTail = result.then(() => { }, () => { });
        return result;
    }
}
const sameSessionIds = (left, right) => left.length === right.length && left.every((id, index) => id === right[index]);
export default WorkspaceRegistry;
//# sourceMappingURL=index.js.map