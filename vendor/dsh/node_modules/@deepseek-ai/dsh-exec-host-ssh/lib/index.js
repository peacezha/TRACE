import { appendFile, mkdir, open, readFile, rm } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { dirname, isAbsolute, posix, win32 } from "node:path";
import { SubprocessExecutableNotFoundError } from "@deepseek-ai/dsh-subprocess";
import { dshPath, expandHomePath } from "@deepseek-ai/dsh-home-paths";
import { HarnessError } from "@deepseek-ai/dsh-llm";
import schema from "@deepseek-ai/schemastery";
import { z } from "zod";
import { finished } from "node:stream/promises";
import { EXEC_HOST_DAEMON_UPGRADE_REQUIRED } from "@deepseek-ai/dsh-exec-host";
import { gt, satisfies, valid } from "semver";
import { constants } from "node:fs";
import { BOOTSTRAP_RELEASES } from "@deepseek-ai/dsh-exec-host/bootstrap-releases";
import { deflateRawSync } from "node:zlib";
//#region lib/types/errors.js
/** Structured failures owned by the SSH execution-host provider. */
/**
* A destination or local prerequisite failure with a machine-readable category. `EXEC_HOST_DAEMON_UPGRADE_REQUIRED`
* names the protocol pair rather than a transport prerequisite, so it carries no transport prefix, and it is the one
* category no retry can resolve: the provider that reported it stops attempting connections for that execution host.
*/
var SshExecHostError = class extends HarnessError {
	/**
	* @param code - stable failure category.
	* @param message - affected host or artifact and the required correction.
	* @param options - original failure, when available.
	*/
	constructor(code, message, options) {
		super(message, code, options);
	}
};
//#endregion
//#region lib/types/openssh.js
/**
* OpenSSH helpers for the SSH transport: `ssh -G` configuration, known-hosts
* lookup and scanning, fingerprints, and remote shell commands.
*/
/**
* Build a {@link CommandRunner} over the subprocess provider.
* @param subprocess - provider that starts the commands.
* @param cwd - working directory of the commands.
* @param graceMs - termination grace for cancelled commands.
* @param maxBytes - collected bytes per output stream; truncated output fails the command.
* @returns the runner.
*/
function commandRunner(subprocess, cwd, graceMs, maxBytes) {
	return async ([program, ...prefix], args, { input, signal, stderrLine }) => {
		let executable;
		try {
			executable = await subprocess.resolveExecutable(program, void 0, signal);
		} catch (cause) {
			signal.throwIfAborted();
			throw new SshExecHostError("EXEC_HOST_SSH_DEPENDENCY_MISSING", `Required local executable ${program} is unavailable. Install the OpenSSH client or configure its executable path.`, { cause });
		}
		const handle = subprocess.spawn({
			argv: [
				executable,
				...prefix,
				...args
			],
			cwd,
			graceMs,
			signal,
			stdio: {
				stdin: input === void 0 ? "ignore" : "pipe",
				stdout: { maxBytes },
				stderr: stderrLine === void 0 ? { maxBytes } : "pipe"
			}
		});
		let kept = "";
		let partial = "";
		let reporting = true;
		handle.stderr?.setEncoding("utf8").on("data", (text) => {
			const received = `${partial}${text}`;
			const end = received.lastIndexOf("\n") + 1;
			partial = received.slice(end);
			for (const line of received.slice(0, end).split(/\r?\n/).slice(0, -1)) if (reporting && stderrLine?.(line) === true) kept = `${kept}${line}\n`.slice(-maxBytes);
		});
		const drained = handle.stderr === void 0 ? void 0 : Promise.allSettled([finished(handle.stderr)]);
		handle.stdin?.on("error", () => {});
		handle.stdin?.end(input);
		let outcome;
		try {
			outcome = await handle.done;
		} finally {
			if (signal.aborted) {
				reporting = false;
				await handle.waitForExit();
			}
		}
		signal.throwIfAborted();
		const read = (stream) => {
			const chunk = (handle.collected[stream] ?? { readFrom: () => ({
				text: "",
				lossy: false
			}) }).readFrom(0);
			return {
				text: chunk.text,
				truncated: chunk.lossy
			};
		};
		const stdout = read("stdout");
		if (stdout.truncated) throw new Error(`${program} printed more than ${maxBytes} bytes`);
		await drained;
		return {
			exitCode: outcome.exitCode,
			stdout: stdout.text,
			stderr: (handle.stderr === void 0 ? read("stderr").text : `${kept}${partial}`).trim()
		};
	};
}
/**
* Read a destination's effective settings through `ssh -G`.
* @param run - command runner.
* @param ssh - ssh argv prefix.
* @param host - destination or alias.
* @param signal - cancellation.
* @returns the effective settings.
*/
async function resolveDestination(run, ssh, host, signal) {
	const result = await run(ssh, [
		"-G",
		"--",
		host
	], { signal });
	if (result.exitCode !== 0) throw new Error(`ssh -G ${host} failed: ${result.stderr}`);
	const settings = /* @__PURE__ */ new Map();
	for (const line of result.stdout.split("\n")) {
		const separator = line.indexOf(" ");
		if (separator > 0 && !settings.has(line.slice(0, separator))) settings.set(line.slice(0, separator), line.slice(separator + 1).trim());
	}
	const hostname = settings.get("hostname") ?? host;
	const port = settings.get("port") ?? "22";
	return {
		hostname,
		port,
		knownHostsName: settings.get("hostkeyalias") ?? (port === "22" ? hostname : `[${hostname}]:${port}`),
		userKnownHostsFiles: splitFiles(settings.get("userknownhostsfile")),
		globalKnownHostsFiles: splitFiles(settings.get("globalknownhostsfile"))
	};
}
function splitFiles(value) {
	return value === void 0 ? [] : value.split(/\s+/).filter((file) => file !== "" && file !== "none").map(expandHomePath);
}
/**
* Fetch the host key the destination presents, through ssh itself so the user's proxy and jump-host settings
* apply, and fingerprint it. ssh records the key in a scratch known-hosts file under `accept-new` and stops before
* authenticating. Fetching is unauthenticated; a person or a pinned fingerprint must accept a key before it is trusted.
* @param run - command runner.
* @param tools - argv prefixes of ssh and ssh-keygen.
* @param host - destination or alias.
* @param destination - effective settings.
* @param scratch - scratch known-hosts file, removed afterwards.
* @param signal - cancellation.
* @returns the fetched keys.
*/
async function fetchHostKeys(run, tools, host, destination, scratch, signal) {
	let lines;
	let stderr;
	try {
		stderr = (await run(tools.ssh, [
			"-T",
			"-o",
			"BatchMode=yes",
			"-o",
			"StrictHostKeyChecking=accept-new",
			"-o",
			"HashKnownHosts=no",
			"-o",
			`UserKnownHostsFile=${sshOptionQuote(scratch)}`,
			"-o",
			"GlobalKnownHostsFile=/dev/null",
			"-o",
			"ControlPath=none",
			"-o",
			"PreferredAuthentications=none",
			"--",
			host,
			"true"
		], { signal })).stderr;
		lines = (await readFile(scratch, "utf8").catch(() => "")).split("\n").map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"));
	} finally {
		await rm(scratch, { force: true });
	}
	if (lines.length === 0) throw new Error(`ssh could not fetch the host key of ${host}: ${stderr}`);
	const keys = [];
	for (const fetched of lines) {
		const line = [destination.knownHostsName, ...fetched.split(/\s+/).slice(1)].join(" ");
		const printed = await run(tools.sshKeygen, [
			"-l",
			"-f",
			"-"
		], {
			input: `${line}\n`,
			signal
		});
		const [, fingerprint, type] = /^\d+ (SHA256:\S+) .* \((\S+)\)$/.exec(printed.stdout.trim()) ?? [];
		if (printed.exitCode !== 0 || fingerprint === void 0 || type === void 0) throw new Error(`ssh-keygen could not fingerprint a key of ${destination.hostname}: ${printed.stderr}`);
		keys.push({
			line,
			fingerprint,
			type
		});
	}
	return keys;
}
/**
* Test whether any known-hosts file records a key for the name.
* @param run - command runner.
* @param sshKeygen - ssh-keygen argv prefix.
* @param name - known-hosts name.
* @param files - known-hosts files; missing files record nothing.
* @param signal - cancellation.
* @returns whether a key is recorded.
*/
async function isKnownHost(run, sshKeygen, name, files, signal) {
	for (const file of files) {
		const result = await run(sshKeygen, [
			"-F",
			name,
			"-f",
			file
		], { signal });
		if (result.exitCode === 0 && result.stdout.trim() !== "") return true;
	}
	return false;
}
/**
* Quote one word for a POSIX shell.
* @param word - text to quote.
* @returns the single-quoted word.
*/
function shellQuote(word) {
	return `'${word.replaceAll("'", "'\\''")}'`;
}
/**
* Express a string literally in Windows PowerShell, including the Unicode quotes its parser recognizes.
* @param value - text to preserve unchanged.
* @returns a single-quoted PowerShell expression.
*/
function powershellLiteral(value) {
	return `'${value.replace(/['‘’‚‛]/gu, "$&$&")}'`;
}
/**
* Invoke Windows PowerShell without passing the script through the OpenSSH login shell's parser.
* @param script - PowerShell script to execute without profiles or prompts.
* @returns a command line accepted by the Windows OpenSSH command shell.
*/
function powershellCommand(script) {
	return `powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, "utf16le").toString("base64")}`;
}
/**
* Start remote Node through Windows PowerShell without passing any SSH bytes through its pipeline.
* @param node - Node application path or name on the destination.
* @param inputType - JavaScript module format of the source.
* @param source - Node code, encoded separately from its eval argument.
* @returns the OpenSSH command, which exits with the child status or 127 when Node is missing.
*/
function windowsNodeCommand(node, inputType, source) {
	const encoded = Buffer.from(source).toString("base64");
	const argumentsLiteral = powershellLiteral(`--input-type=${inputType} -e "${inputType === "module" ? "await import('data:text/javascript;base64,'+process.argv.splice(1,1)[0])" : "eval(Buffer.from(process.argv.splice(1,1)[0],'base64').toString())"}" ${encoded}`);
	const command = powershellCommand(String.raw`
$ErrorActionPreference = 'Stop'
$nodePath = ${powershellLiteral(node)}
if ($nodePath -notmatch '[/\\]') {
  $name = [System.Management.Automation.WildcardPattern]::Escape($nodePath)
  $nodePath = (Get-Command -Name $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Path
} else { $nodePath = [IO.Path]::GetFullPath($nodePath) }
if (-not [IO.File]::Exists($nodePath)) { [Console]::Error.WriteLine('DSH_NODE_NOT_FOUND'); exit 127 }
$start = [Diagnostics.ProcessStartInfo]::new()
$start.FileName = $nodePath
$start.Arguments = ${argumentsLiteral}
$start.UseShellExecute = $false
$process = [Diagnostics.Process]::Start($start)
try { $process.WaitForExit(); $status = $process.ExitCode } finally { $process.Dispose() }
exit $status
`);
	if (command.length > 8e3) throw new SshExecHostError("EXEC_HOST_SSH_BOOTSTRAP_FAILED", "Windows SSH cannot launch the daemon with these path lengths. Configure shorter Node and daemon paths.");
	return command;
}
/**
* Quote one path inside an OpenSSH option value.
* @param path - file path.
* @returns the double-quoted path.
*/
function sshOptionQuote(path) {
	if (path.includes("\"")) throw new Error(`OpenSSH option paths cannot contain double quotes: ${path}`);
	return `"${path}"`;
}
/**
* Describe how an ssh process ended, for runs that fail with the connection.
* @param host - destination named in the message.
* @param done - the process outcome, which rejects when the provider could not run it.
* @param stderr - reads the retained standard error once the process has ended.
* @returns the error that ended the channel.
*/
async function describeEnd(host, done, stderr) {
	const detail = () => {
		const text = stderr().trim();
		return text === "" ? "" : `: ${text}`;
	};
	try {
		const outcome = await done;
		return /* @__PURE__ */ new Error(`ssh to ${host} exited with ${outcome.signal ?? `code ${outcome.exitCode}`}${detail()}`);
	} catch (error) {
		return /* @__PURE__ */ new Error(`ssh to ${host} failed: ${error instanceof Error ? error.message : String(error)}${detail()}`);
	}
}
/**
* Build the remote shell command that serves the execution protocol over SSH stdio.
* @param remote - daemon location and start-up options.
* @returns the quoted command for ssh.
*/
function remoteCommand(remote) {
	const ripgrep = remote.ripgrep === void 0 ? [] : ["--ripgrep", remote.ripgrep];
	const args = [
		remote.daemonPath,
		"serve",
		"--stdio",
		...ripgrep
	];
	const windows = remote.shell === "windows";
	const launch = `import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
${windows ? `process.argv.push(...${JSON.stringify(args)});\n` : ""}const source = readFileSync(process.argv[1]);
if (createHash('sha256').update(source).digest('hex') !== ${JSON.stringify(remote.digest)}) {
  throw new Error('Execution daemon changed after bootstrap; retry the connection.');
}
await import('data:text/javascript;base64,' + source.toString('base64'));`;
	if (windows) return windowsNodeCommand(remote.node, "module", launch);
	return `exec ${[
		remote.node,
		"--input-type=module",
		"-e",
		launch,
		...args
	].map(shellQuote).join(" ")}`;
}
//#endregion
//#region lib/types/bootstrap/binary-install.js
/** Shared acquisition order and bounded file input for SSH bootstrap binaries. */
/**
* Install from the destination's network first; when that fails, download on this host and upload the payload to the
* SSH installer. A destination-side installation transfers no executable bytes over SSH.
* @param installer - release-specific download, verification and installation operations.
* @param signal - caller cancellation; a phase's own timeout can still permit fallback.
* @returns the installed value or the causes of both failed paths.
* @throws the cancellation reason or a remote failure that does not permit fallback.
*/
async function installBinaryWithFallback(installer, signal) {
	signal.throwIfAborted();
	try {
		const value = await installer.remote();
		signal.throwIfAborted();
		return {
			ok: true,
			value
		};
	} catch (remoteError) {
		signal.throwIfAborted();
		if (installer.cannotFallback?.(remoteError) === true) throw remoteError;
		try {
			const bytes = await installer.download();
			signal.throwIfAborted();
			const value = await installer.upload(bytes);
			signal.throwIfAborted();
			return {
				ok: true,
				value
			};
		} catch (hostError) {
			signal.throwIfAborted();
			return {
				ok: false,
				remoteError,
				hostError
			};
		}
	}
}
/**
* Try the sources in the given order, stopping on cancellation or a non-retryable failure.
* @param sources - configured sources or a reachability-ranked order.
* @param attempt - one source's complete attempt, given the count of sources not yet tried, itself included.
* @param signal - bounds the attempts together.
* @param code - the installer's error code when more than one source failed.
* @param cannotRetry - optional classification of errors unrelated to the source.
* @returns the first successful result.
*/
async function tryBinarySources(sources, attempt, signal, code, cannotRetry) {
	const errors = [];
	for (const [index, source] of sources.entries()) {
		signal.throwIfAborted();
		try {
			const result = await attempt(source, sources.length - index);
			signal.throwIfAborted();
			return result;
		} catch (error) {
			signal.throwIfAborted();
			if (cannotRetry?.(error) === true) throw error;
			errors.push(error);
		}
	}
	signal.throwIfAborted();
	if (errors.length === 1) throw errors[0];
	throw new SshExecHostError(code, errors.map(String).join("; "), { cause: errors });
}
/**
* Read a bootstrap payload without exceeding its size limit.
* @param chunks - byte stream to consume.
* @param maxBytes - maximum total byte count.
* @param signal - cancels consumption.
* @param code - the installer's error code for oversized data.
* @param progress - called after each nonempty chunk.
* @returns a complete bounded payload.
*/
async function bootstrapBytes(chunks, maxBytes, signal, code, progress) {
	const parts = [];
	let size = 0;
	for await (const chunk of chunks) {
		signal.throwIfAborted();
		size += chunk.byteLength;
		if (size > maxBytes) throw new SshExecHostError(code, `Bootstrap payload exceeded ${maxBytes} bytes.`);
		parts.push(chunk);
		if (chunk.byteLength > 0) progress?.();
	}
	return Buffer.concat(parts, size);
}
/**
* Read a configured executable from a regular local file; a FIFO is rejected without waiting for a writer.
* @param path - absolute path to the predownloaded executable.
* @param options - executable label, size limit and installer's error code.
* @param signal - cancels the file read.
* @returns the executable bytes; the caller must verify them before publication.
*/
async function readBootstrapFile(path, options, signal) {
	signal.throwIfAborted();
	const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
	try {
		if (!(await file.stat()).isFile()) throw new SshExecHostError(options.code, `${path} must name a regular ${options.label} executable.`);
		return await bootstrapBytes(file.createReadStream({
			autoClose: false,
			signal
		}), options.maxBytes, signal, options.code);
	} finally {
		await file.close();
	}
}
//#endregion
//#region lib/types/bootstrap/ripgrep.js
/** The ripgrep tarball download that the destination and the host share. */
/** Largest tarball a download accepts: the pinned tarballs hold under 3 MiB, so a larger response is never one of them. */
const RIPGREP_TARBALL_MAX_BYTES = 64 * 1024 * 1024;
/**
* Download one ripgrep package tarball, verify its integrity, extract its executable member and verify its digest. The
* bootstrap script runs this function's source text on the destination, so it reads only its parameters, globals and
* `process.getBuiltinModule`. The archive reader handles the regular ustar entries these
* tarballs contain; an integrity-verified tarball is the only input it reads.
* @param download - the tarball, its integrity, the executable's member and digest, the size cap and the timeouts.
* @param signal - ends the download with its reason; omitted on the destination.
* @returns the executable's bytes.
* @throws Error naming the URL when the request fails, times out, stalls, answers with an error status, sends more than
* `maxBytes`, fails verification or holds no executable; the reason of `signal` when it aborts.
*/
async function downloadRipgrep(download, signal) {
	const { url, integrity, member, executableSha256, maxBytes, timeoutMs, stallTimeoutMs } = download;
	const { createHash } = process.getBuiltinModule("node:crypto");
	const { gunzipSync } = process.getBuiltinModule("node:zlib");
	const controller = new AbortController();
	const stopped = signal === void 0 ? controller.signal : AbortSignal.any([controller.signal, signal]);
	const total = setTimeout(() => {
		controller.abort(/* @__PURE__ */ new Error(`it did not finish within ${timeoutMs} ms`));
	}, timeoutMs);
	let stall;
	const waiting = () => {
		clearTimeout(stall);
		stall = setTimeout(() => {
			controller.abort(/* @__PURE__ */ new Error(`no data arrived for ${stallTimeoutMs} ms`));
		}, stallTimeoutMs);
	};
	const chunks = [];
	try {
		waiting();
		const response = await fetch(url, { signal: stopped });
		const { body } = response;
		const announced = Number(response.headers.get("content-length") ?? 0);
		let refused;
		if (!response.ok || body === null) refused = `the registry answered HTTP ${response.status}`;
		else if (announced > maxBytes) refused = `the registry announced ${announced} bytes, more than ${maxBytes}`;
		if (body === null || refused !== void 0) {
			await body?.cancel();
			throw new Error(refused);
		}
		let received = 0;
		for await (const chunk of body) {
			received += chunk.length;
			if (received > maxBytes) throw new Error(`the registry sent more than ${maxBytes} bytes`);
			chunks.push(chunk);
			waiting();
		}
	} catch (error) {
		signal?.throwIfAborted();
		const { message, cause } = error;
		const detail = typeof cause?.message === "string" ? `${message} (${cause.message})` : message;
		throw new Error(`Cannot download ${url}: ${detail}`, { cause: error });
	} finally {
		clearTimeout(total);
		clearTimeout(stall);
	}
	const tarball = Buffer.concat(chunks);
	const actual = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
	if (actual !== integrity) throw new Error(`${url} failed verification: expected integrity ${integrity}, found ${actual}`);
	const archive = gunzipSync(tarball);
	const text = (header, start, end) => header.subarray(start, end).toString("utf8").replace(/\0.*$/s, "");
	for (let offset = 0; offset + 512 <= archive.length;) {
		const header = archive.subarray(offset, offset + 512);
		const name = [text(header, 345, 500), text(header, 0, 100)].filter((part) => part !== "").join("/");
		if (name === "") break;
		const size = Number.parseInt(text(header, 124, 136).trim(), 8);
		offset += 512;
		if (name === member && text(header, 156, 157) === "0") {
			const executable = archive.subarray(offset, offset + size);
			const digest = createHash("sha256").update(executable).digest("hex");
			if (digest !== executableSha256) throw new Error(`${url} holds a ${member} with SHA-256 ${digest}, not the pinned ${executableSha256}`);
			return executable;
		}
		offset += Math.ceil(size / 512) * 512;
	}
	throw new Error(`${url} holds no ${member}`);
}
//#endregion
//#region lib/types/bootstrap/daemon.js
/** Validates and atomically installs the bundled execution daemon on an SSH destination. */
const metadataPrefix = "// dsh-exec-host-daemon ";
const protocolSchema = z.object({
	major: z.number().int().nonnegative(),
	minor: z.number().int().nonnegative()
}).strict();
const capabilitiesSchema = z.array(z.string().min(1)).refine((names) => new Set(names).size === names.length, "capability names repeat");
const metadataSchema = z.object({
	version: z.string().min(1),
	protocol: protocolSchema,
	capabilities: capabilitiesSchema,
	node: z.string().min(1)
}).strict();
/**
* Read the installed execution host package's daemon artifact without executing it.
* @returns source, validated first-line metadata, and its SHA-256 digest.
* @throws SshExecHostError when the artifact is unavailable or its banner is invalid.
*/
async function loadDaemon() {
	try {
		const source = await readFile(new URL(import.meta.resolve("@deepseek-ai/dsh-exec-host/daemon.js")), "utf8");
		const newline = source.indexOf("\n");
		const line = source.slice(0, newline);
		if (newline < 0 || !line.startsWith(metadataPrefix) || Buffer.byteLength(line) > 4096) throw new Error("missing or oversized daemon metadata banner");
		return {
			source,
			...metadataSchema.parse(JSON.parse(line.slice(24))),
			digest: createHash("sha256").update(source).digest("hex")
		};
	} catch (cause) {
		throw new SshExecHostError("EXEC_HOST_SSH_BOOTSTRAP_FAILED", "Cannot read the installed execution host daemon artifact. Reinstall the matching Harness package.", { cause });
	}
}
const errorCodes = [
	"EXEC_HOST_SSH_NODE_NOT_FOUND",
	"EXEC_HOST_SSH_DEPENDENCY_MISSING",
	"EXEC_HOST_SSH_NODE_UNSUPPORTED",
	"EXEC_HOST_SSH_DAEMON_INCOMPATIBLE",
	"EXEC_HOST_SSH_BOOTSTRAP_FAILED",
	EXEC_HOST_DAEMON_UPGRADE_REQUIRED
];
/** Facts every response states about the destination process. */
const machine = {
	nodeVersion: z.string(),
	platform: z.string(),
	arch: z.string()
};
/**
* The versioned ripgrep path beside the daemon, the SHA-256 digest of the regular file there, null when there is none,
* and whether its directory admits a new file.
*/
const ripgrepFile = z.object({
	path: z.string().min(1),
	digest: z.string().nullable(),
	writable: z.boolean()
}).strict();
const responseSchema = z.discriminatedUnion("status", [
	z.object({
		status: z.literal("ready"),
		daemonPath: z.string().min(1),
		...machine
	}).strict(),
	z.object({
		status: z.literal("missing"),
		daemonPath: z.string().min(1),
		...machine,
		ripgrep: ripgrepFile
	}).strict(),
	z.object({
		status: z.literal("existing"),
		daemonPath: z.string().min(1),
		...machine,
		ripgrep: ripgrepFile,
		version: z.string().min(1),
		protocol: protocolSchema,
		capabilities: capabilitiesSchema,
		digest: z.string()
	}).strict(),
	z.object({
		status: z.literal("error"),
		code: z.enum(errorCodes),
		message: z.string(),
		daemonPath: z.string().optional(),
		...machine
	}).strict()
]);
const remoteScript = String.raw`
((request, readPayload) => {
const __name = (target) => target;
let daemonPath = request.daemonPath;
const report = (value) => process.stdout.write(JSON.stringify({
  ...value, daemonPath, nodeVersion: process.versions.node, platform: process.platform, arch: process.arch,
}) + '\n', () => process.exit());
const fail = (code, message) => { const error = new Error(message); error.bootstrapCode = code; throw error; };
const downloadRipgrep = ${downloadRipgrep.toString()};
(async () => { try {
  const dependencies = {};
  for (const name of ['fs', 'fs/promises', 'path', 'crypto', 'os', 'stream', 'util', 'v8', 'vm', 'child_process', 'worker_threads']) {
    try { dependencies[name] = require('node:' + name); }
    catch (error) { fail('EXEC_HOST_SSH_DEPENDENCY_MISSING', 'Node builtin node:' + name + ' is unavailable: ' + error.message); }
  }
  const { fs, path, crypto, os } = dependencies;
  // A daemon serves the protocol major it was built for, so releases of different majors keep their own file.
  daemonPath = daemonPath || path.join(os.homedir(), '.cache', 'dsh', 'daemon', 'daemon-' + request.protocol.major + '.js');
  // The name carries the release and target, so Harness releases that pin different ripgrep releases keep their own file.
  const ripgrepPath = path.join(path.dirname(daemonPath), 'rg-' + request.ripgrep + '-' + process.platform + '-' + process.arch);
  const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
  // Hash an open file from its start without loading it whole.
  const hashFile = (fd) => {
    const digest = crypto.createHash('sha256');
    const chunk = Buffer.alloc(65536);
    let position = 0;
    for (;;) {
      const bytes = fs.readSync(fd, chunk, 0, chunk.length, position);
      if (bytes === 0) break;
      digest.update(chunk.subarray(0, bytes));
      position += bytes;
    }
    return digest.digest('hex');
  };
  // The digest of the regular file at a path, never following a symlink; null when no regular file is there.
  const regularDigest = (file) => {
    try { if (!fs.lstatSync(file).isFile()) return null; }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try { return hashFile(fd); } finally { fs.closeSync(fd); }
  };
  // A missing daemon directory is created by the daemon installation that precedes ripgrep's.
  const writable = (directory) => {
    try { fs.accessSync(directory, fs.constants.W_OK | fs.constants.X_OK); return true; }
    catch (error) { return error.code === 'ENOENT'; }
  };
  const incompatible = (detail) => fail('EXEC_HOST_SSH_DAEMON_INCOMPATIBLE', daemonPath + ': ' + detail + '. Choose an absent daemon path or remove the incompatible file after inspection.');
  const parseBanner = (line) => {
    let metadata;
    try { metadata = JSON.parse(line); }
    catch (error) { incompatible('invalid daemon metadata JSON: ' + error.message); }
    const fields = metadata !== null && typeof metadata === 'object' && !Array.isArray(metadata) ? Object.keys(metadata).sort().join(',') : '';
    // Releases before protocol 1.0 name one integer protocol; their daemon serves no host of this protocol.
    if (fields === 'node,protocol,version' && Number.isInteger(metadata.protocol) && typeof metadata.version === 'string') {
      const speaks = request.protocol.major + '.' + request.protocol.minor;
      fail('EXEC_HOST_DAEMON_UPGRADE_REQUIRED', daemonPath + ' holds daemon version ' + metadata.version + ' speaking single-integer protocol '
        + metadata.protocol + ', which releases before protocol 1.0 use; this Harness speaks protocol ' + speaks + ' and never replaces it.'
        + ' Upgrade the Harness that installed it to a release that speaks protocol ' + request.protocol.major
        + ', or configure a distinct daemonPath for each Harness; remove the file after inspection only when no Harness uses it.');
    }
    if (fields !== 'capabilities,node,protocol,version') incompatible('invalid daemon metadata fields');
    if (typeof metadata.version !== 'string' || metadata.version === '' || typeof metadata.node !== 'string') incompatible('invalid daemon metadata fields');
    const protocol = metadata.protocol;
    if (protocol === null || typeof protocol !== 'object' || Array.isArray(protocol)
      || Object.keys(protocol).sort().join(',') !== 'major,minor'
      || !Number.isInteger(protocol.major) || protocol.major < 0 || !Number.isInteger(protocol.minor) || protocol.minor < 0) incompatible('invalid daemon metadata protocol');
    if (!Array.isArray(metadata.capabilities)
      || metadata.capabilities.some((name) => typeof name !== 'string' || name === '')
      || new Set(metadata.capabilities).size !== metadata.capabilities.length) incompatible('invalid daemon metadata capabilities');
    return { version: metadata.version, protocol: { major: protocol.major, minor: protocol.minor }, capabilities: metadata.capabilities };
  };
  const inspect = () => {
    let stat;
    try { stat = fs.lstatSync(daemonPath); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    if (!stat.isFile() || stat.isSymbolicLink()) incompatible('expected a regular file without a symlink');
    const fd = fs.openSync(daemonPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      if (!fs.fstatSync(fd).isFile()) incompatible('expected a regular file');
      const first = Buffer.alloc(4096);
      const count = fs.readSync(fd, first, 0, first.length, 0);
      const newline = first.subarray(0, count).indexOf(10);
      if (newline < 0) incompatible('missing or oversized daemon metadata banner');
      const line = first.subarray(0, newline).toString('utf8');
      const prefix = '// dsh-exec-host-daemon ';
      const legacyPrefix = '// dsh-environment-daemon ';
      let matched;
      if (line.startsWith(prefix)) matched = prefix;
      else if (line.startsWith(legacyPrefix)) matched = legacyPrefix;
      if (matched === undefined) incompatible('unrecognized daemon metadata banner');
      const metadata = parseBanner(line.slice(matched.length));
      if (matched === legacyPrefix) incompatible('unrecognized daemon metadata banner');
      return { ...metadata, digest: hashFile(fd) };
    } finally { fs.closeSync(fd); }
  };
  const matchesBundle = (current) => current !== null && current.version === request.version
    && current.protocol.major === request.protocol.major && current.protocol.minor === request.protocol.minor
    && current.digest === request.digest;
  const matchesPrevious = (current) => current !== null && request.previous !== undefined
    && current.version === request.previous.version && current.digest === request.previous.digest;
  const initial = inspect();
  if (request.mode === 'probe') {
    const ripgrep = { path: ripgrepPath, digest: regularDigest(ripgrepPath), writable: writable(path.dirname(ripgrepPath)) };
    report(initial === null ? { status: 'missing', ripgrep } : { status: 'existing', ...initial, ripgrep });
  } else if (request.mode === 'ripgrep') {
    // Both the downloaded and the uploaded executable must have the pinned digest.
    const executable = request.download === undefined ? readPayload() : await downloadRipgrep(request.download);
    const actual = sha256(executable);
    if (actual !== request.sha256) fail('EXEC_HOST_SSH_BOOTSTRAP_FAILED', 'ripgrep SHA-256 mismatch: expected ' + request.sha256 + ', found ' + actual);
    // The file stays private until it is complete; a rename replaces a symlink at the path rather than following it.
    const temporary = ripgrepPath + '.upload-' + crypto.randomUUID();
    try {
      fs.writeFileSync(temporary, executable, { flag: 'wx', mode: 0o600 });
      fs.chmodSync(temporary, 0o755);
      fs.renameSync(temporary, ripgrepPath);
    } finally { fs.rmSync(temporary, { force: true }); }
    report({ status: 'ready' });
  } else if (matchesBundle(initial)) {
    report({ status: 'ready' });
  } else {
    const source = readPayload();
    const actual = sha256(source);
    if (actual !== request.digest) fail('EXEC_HOST_SSH_BOOTSTRAP_FAILED', 'Upload SHA-256 mismatch: expected ' + request.digest + ', found ' + actual);
    fs.mkdirSync(path.dirname(daemonPath), { recursive: true, mode: 0o700 });
    const temporary = daemonPath + '.upload-' + crypto.randomUUID();
    const fd = fs.openSync(temporary, 'wx', 0o600);
    const lock = daemonPath + '.install-lock';
    let locked = false;
    try {
      try { fs.writeFileSync(fd, source); } finally { fs.closeSync(fd); }
      try { fs.mkdirSync(lock, { mode: 0o700 }); locked = true; }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (!matchesBundle(inspect())) fail('EXEC_HOST_SSH_BOOTSTRAP_FAILED', 'Daemon installation is busy at ' + lock + '. Retry after the installer finishes; inspect a leftover lock before removing it.');
      }
      if (locked) {
        const current = inspect();
        if (!matchesBundle(current)) {
          if (current === null) {
            try { fs.linkSync(temporary, daemonPath); }
            catch (error) { if (error.code !== 'EEXIST') throw error; }
          } else if (matchesPrevious(current)) {
            fs.renameSync(temporary, daemonPath);
          } else incompatible('daemon changed during installation; retry to check its version');
          if (!matchesBundle(inspect())) incompatible('published daemon does not match the requested version, protocol and digest');
        }
      }
      report({ status: 'ready' });
    } finally {
      try { fs.rmSync(temporary, { force: true }); } finally { if (locked) fs.rmdirSync(lock); }
    }
  }
} catch (error) {
  report({ status: 'error', code: error.bootstrapCode || 'EXEC_HOST_SSH_BOOTSTRAP_FAILED', message: error.message });
} })();
})
`;
const posixScript = `${remoteScript}(JSON.parse(process.argv[1]), () => require('node:fs').readFileSync(0));`;
const windowsScript = `
const bytes = require('node:fs').readFileSync(0);
const end = bytes.indexOf(10);
const { script, request } = JSON.parse(bytes.subarray(0, end).toString());
eval(script)(request, () => bytes.subarray(end + 1));
`;
/** Version and protocol of one daemon, as bootstrap messages name them. */
function describe(version, protocol) {
	return `version ${version} protocol ${protocol.major}.${protocol.minor}`;
}
/** A capability list as a sentence names it, or the absence of any. */
function describeCapabilities(names) {
	return names.length === 0 ? "no capabilities" : `capabilities ${names.join(", ")}`;
}
/**
* Order a found daemon against the local bundle by protocol identity and then by version.
* @param file - the daemon found at the destination.
* @param bundle - locally installed artifact.
* @returns whether the found daemon comes from a newer release than the bundle.
*/
function isNewer(file, bundle) {
	if (file.protocol.minor !== bundle.protocol.minor) return file.protocol.minor > bundle.protocol.minor;
	return gt(file.version, bundle.version);
}
/** The daemon found at the destination cannot be upgraded automatically; no retry can change that. */
function upgradeRequired(host, file, bundle, detail, action) {
	return new SshExecHostError(EXEC_HOST_DAEMON_UPGRADE_REQUIRED, `The execution daemon on ${host} at ${file.daemonPath} speaks ${describe(file.version, file.protocol)} and provides ${describeCapabilities(file.capabilities)}; this Harness speaks ${describe(bundle.version, bundle.protocol)} and requires ${describeCapabilities(bundle.capabilities)}. ${detail} ${action}`);
}
/**
* Decide how the daemon a probe found relates to the local bundle.
*
* An equal protocol major with every capability the bundle requires is reused as it stands, including a newer same-major
* minor and different patch releases, so one destination serves several Harness versions. A same-release file with
* different bytes, or one that predates a required capability, is replaced. A different major, and a file that a
* capability gap would force this older Harness to overwrite with a lower protocol, fail instead: neither is silently
* downgraded.
* @param file - the daemon found at the destination.
* @param bundle - locally installed artifact.
* @param host - destination named in refusals.
* @returns whether the found file is reused or replaced by the bundle.
* @throws SshExecHostError with `EXEC_HOST_DAEMON_UPGRADE_REQUIRED` for a protocol a person must upgrade, and
* `EXEC_HOST_SSH_DAEMON_INCOMPATIBLE` for a file this provider cannot identify or order.
*/
function decide(host, file, bundle) {
	if (file.protocol.major !== bundle.protocol.major) throw upgradeRequired(host, file, bundle, "A protocol major difference is never upgraded, replaced or downgraded automatically, and one connection never mixes majors.", file.protocol.major < bundle.protocol.major ? `Upgrade the Harness that installed this daemon to protocol ${bundle.protocol.major} and reload it, or configure a distinct daemonPath for each Harness; remove ${file.daemonPath} after inspection only when no Harness uses it.` : `Upgrade this Harness to one that speaks protocol ${file.protocol.major}, or configure a distinct daemonPath for each Harness; remove ${file.daemonPath} after inspection only when no Harness uses it.`);
	const missing = bundle.capabilities.filter((name) => !file.capabilities.includes(name));
	if (missing.length === 0) return file.version === bundle.version && file.digest !== bundle.digest ? "replace" : "reuse";
	if (valid(file.version) === null) throw new SshExecHostError("EXEC_HOST_SSH_DAEMON_INCOMPATIBLE", `Daemon on ${host} at ${file.daemonPath} speaks protocol ${file.protocol.major}.${file.protocol.minor} of version ${file.version}, which is not a semantic version, and lacks ${missing.join(", ")}. Its release cannot be ordered against ${bundle.version}; remove the file after inspection or configure an absent daemon path.`);
	if (isNewer(file, bundle)) throw upgradeRequired(host, file, bundle, `It lacks ${missing.join(", ")}, so it would have to be replaced, and it comes from a newer release: this Harness never downgrades a daemon in place.`, `Upgrade this Harness to ${file.version} or later, configure a distinct daemonPath for each Harness, or remove ${file.daemonPath} after inspection and let this Harness install its own.`);
	return "replace";
}
/** A mirror change cannot repair a failed SSH command runner or connection. */
var RipgrepSshUnavailable = class extends SshExecHostError {};
const sshUnavailable = (error) => error instanceof RipgrepSshUnavailable;
/**
* Resolve the remote daemon path and reconcile the daemon there with the local bundle: install a missing one, reuse one
* that covers every required capability, or atomically replace one that predates a required capability or is a
* different build of the same release. Then make the pinned ripgrep available beside it, at
* `rg-<version>-<platform>-<arch>`: a regular file there with the pinned SHA-256 digest is reused; otherwise, when that
* directory admits a new file, a configured local executable is checked against the pinned digest and uploaded without
* downloading. Without one, the destination downloads and verifies the tarball first; if it fails, this host downloads
* and verifies it and uploads the executable. The destination verifies the digest before atomically publishing the
* executable with mode 0755. A symlink at its path is replaced, never followed. `ripgrepSetupTimeoutMs` bounds the
* entire setup.
* @param run - strict-host-key SSH command runner; omitted input leaves stdin unused, and the signal ends the command.
* @param config - destination, Node executable, optional absolute daemon path and the ripgrep download settings.
* @param bundle - locally loaded daemon artifact.
* @param release - pinned ripgrep release; undefined installs no ripgrep.
* @param signal - cancellation checked before each remote phase and after it settles.
* @returns the daemon's path and SHA-256 digest, and ripgrep's path or why it could not be installed. A destination whose platform and
* architecture the release has no build for, a directory that admits no new file, a failure of both downloads and an
* installation that outlasts its budget leave the daemon usable.
* @throws SshExecHostError for incompatible prerequisites, artifacts, a protocol a person must upgrade, or a failed
* daemon installation; the reason of `signal` when it aborts.
*/
async function bootstrapDaemon(run, config, bundle, release, signal) {
	let daemonPath = config.daemonPath;
	const phase = async (fields, statuses, input, stop = signal) => {
		stop.throwIfAborted();
		const request = {
			daemonPath,
			version: bundle.version,
			protocol: bundle.protocol,
			capabilities: bundle.capabilities,
			digest: bundle.digest,
			ripgrep: release?.version,
			...fields
		};
		let command;
		let stdin = input;
		if (config.shell === "windows") {
			command = windowsNodeCommand(config.node, "commonjs", windowsScript);
			const header = Buffer.from(`${JSON.stringify({
				script: remoteScript,
				request
			})}\n`);
			let payload = input;
			if (typeof payload === "string") payload = Buffer.from(payload);
			stdin = header;
			if (payload !== void 0) stdin = Buffer.concat([header, payload]);
		} else {
			const executable = shellQuote(config.node);
			command = `command -v ${executable} >/dev/null 2>&1 || { printf '%s\\n' 'DSH_NODE_NOT_FOUND' >&2; exit 127; }; exec ${executable} -e ${shellQuote(posixScript)} ${shellQuote(JSON.stringify(request))}`;
		}
		let result;
		try {
			result = await run(command, stdin, stop);
		} catch (cause) {
			stop.throwIfAborted();
			throw new (fields.mode === "ripgrep" ? RipgrepSshUnavailable : SshExecHostError)("EXEC_HOST_SSH_BOOTSTRAP_FAILED", `SSH daemon bootstrap on ${config.host} failed. Check the SSH connection and destination permissions.`, { cause });
		}
		stop.throwIfAborted();
		if (fields.mode === "ripgrep" && (result.exitCode === 255 || result.exitCode === null)) throw new RipgrepSshUnavailable("EXEC_HOST_SSH_BOOTSTRAP_FAILED", `SSH connection failed on ${config.host}: ${result.stderr}`);
		if (result.exitCode === 127 && result.stderr.trim() === "DSH_NODE_NOT_FOUND") throw new SshExecHostError("EXEC_HOST_SSH_NODE_NOT_FOUND", `Node executable ${config.node} was not found on ${config.host}. Install Node ${bundle.node} or configure its executable path.`);
		try {
			if (result.exitCode !== 0) throw new Error(`SSH exited with code ${result.exitCode}: ${result.stderr}`);
			const response = responseSchema.parse(JSON.parse(result.stdout));
			if (!satisfies(response.nodeVersion, bundle.node)) throw new SshExecHostError("EXEC_HOST_SSH_NODE_UNSUPPORTED", `Node ${response.nodeVersion} on ${config.host} is unsupported; expected ${bundle.node}. Configure a supported Node executable.`);
			if (response.status === "error") throw new SshExecHostError(response.code, `SSH daemon bootstrap on ${config.host}: ${response.message}`);
			if (!statuses.includes(response.status)) throw new Error(`a ${fields.mode} phase answered ${response.status}`);
			daemonPath = response.daemonPath;
			return response;
		} catch (cause) {
			if (cause instanceof SshExecHostError) throw cause;
			throw new SshExecHostError("EXEC_HOST_SSH_BOOTSTRAP_FAILED", `Invalid daemon bootstrap response from ${config.host}: ${String(cause)}. Check the SSH connection and remote Node executable.`, { cause });
		}
	};
	const installRipgrep = async (pinned, { platform, arch, ripgrep }) => {
		const target = `${platform}-${arch}`;
		const build = pinned.builds.find((candidate) => candidate.target === target)?.artifact;
		if (build === void 0) return { failure: `${config.host} runs ${target}, for which @vscode/ripgrep ${pinned.version} has no build` };
		if (ripgrep.digest === build.executableSha256) return { path: ripgrep.path };
		if (!ripgrep.writable) return { failure: `ripgrep cannot be installed on ${config.host}, because ${posix.dirname(ripgrep.path)} admits no new file` };
		const failed = "EXEC_HOST_SSH_BOOTSTRAP_FAILED";
		const unscoped = build.package.slice(build.package.lastIndexOf("/") + 1);
		const download = (source) => ({
			integrity: build.integrity,
			member: build.member,
			executableSha256: build.executableSha256,
			url: `${source.replace(/\/+$/, "")}/${build.package}/-/${unscoped}-${pinned.version}.tgz`,
			maxBytes: RIPGREP_TARBALL_MAX_BYTES,
			timeoutMs: config.downloadTimeoutMs,
			stallTimeoutMs: config.downloadStallTimeoutMs
		});
		const budget = new AbortController();
		const timer = setTimeout(() => {
			budget.abort(new SshExecHostError(failed, `the ripgrep setup did not finish within bootstrap.ripgrep.setupTimeoutMs (${config.ripgrepSetupTimeoutMs} ms)`));
		}, config.ripgrepSetupTimeoutMs);
		const stop = AbortSignal.any([signal, budget.signal]);
		const upload = (input) => phase({
			mode: "ripgrep",
			sha256: build.executableSha256
		}, ["ready"], input, stop);
		const describeError = (error) => {
			if (error instanceof Error) return error.message;
			return String(error);
		};
		try {
			if (config.ripgrepFile !== void 0) try {
				const bytes = await readBootstrapFile(config.ripgrepFile, {
					label: "ripgrep",
					maxBytes: RIPGREP_TARBALL_MAX_BYTES,
					code: failed
				}, stop);
				const actual = createHash("sha256").update(bytes).digest("hex");
				if (actual !== build.executableSha256) throw new SshExecHostError(failed, `ripgrep SHA-256 mismatch: expected ${build.executableSha256}, found ${actual}`);
				await upload(bytes);
				return { path: ripgrep.path };
			} catch (error) {
				signal.throwIfAborted();
				return { failure: `ripgrep could not be installed on ${config.host} from bootstrap.ripgrep.file: ${describeError(error)}` };
			}
			const acquired = await installBinaryWithFallback({
				remote: () => tryBinarySources(config.ripgrepSources, (source) => phase({
					mode: "ripgrep",
					sha256: build.executableSha256,
					download: download(source)
				}, ["ready"], void 0, stop), stop, failed, sshUnavailable),
				download: () => tryBinarySources(config.ripgrepSources, (source) => downloadRipgrep(download(source), stop), stop, failed),
				upload,
				cannotFallback: sshUnavailable
			}, signal);
			if (acquired.ok) return { path: ripgrep.path };
			return { failure: `ripgrep could not be installed on ${config.host}; downloading on the destination failed: ${describeError(acquired.remoteError)}; downloading on this host and uploading failed: ${describeError(acquired.hostError)}` };
		} catch (error) {
			signal.throwIfAborted();
			return { failure: `ripgrep could not be installed on ${config.host}; ${describeError(error)}` };
		} finally {
			clearTimeout(timer);
		}
	};
	const current = await phase({ mode: "probe" }, ["missing", "existing"]);
	let digest = bundle.digest;
	if (current.status === "missing" || decide(config.host, current, bundle) === "replace") await phase({
		mode: "upload",
		previous: current.status === "existing" ? {
			version: current.version,
			digest: current.digest
		} : void 0
	}, ["ready"], bundle.source);
	else digest = current.digest;
	return {
		daemonPath: current.daemonPath,
		digest,
		ripgrep: release === void 0 ? void 0 : await installRipgrep(release, current)
	};
}
//#endregion
//#region lib/types/bootstrap/node-installer-posix.js
/** The static POSIX shell body that installs Node on an SSH destination. */
/**
* Node installer for POSIX shells, run as `sh -c <installer> <name> <arguments>`. Arguments:
* `probe <url> <seconds>`, `manifest <url> <seconds> <limit>`, `cached <key> <digest>`, and
* `install <key> <version> <digest> <limit> <member> <platform/arch> <url> <seconds> <idle>`, where an empty URL reads the
* payload from standard input.
*/
const POSIX_NODE_INSTALLER = `set -eu
umask 077
fail() { printf '%s\\n' "$1" >&2; exit 1; }
fetch() {
  fetch_url=$1; fetch_seconds=$2; shift 2
  curl -q --fail --silent --show-error --globoff --location --max-redirs 5 --proto =https --proto-redir =https --max-time "$fetch_seconds" "$@" --url "$fetch_url"
}
receive() {
  head -c "$(($1 + 1))" > "$asset"
  [ "$(wc -c < "$asset")" -le "$1" ] || fail 'Node runtime payload is too large'
}
download() {
  download_url=$1; download_seconds=$2; download_limit=$3; download_idle=$4
  set -- --max-filesize "$download_limit" --output -
  [ -z "$download_idle" ] || set -- --connect-timeout "$download_idle" --speed-limit 1 --speed-time "$download_idle" "$@"
  # Old curl versions do not enforce --max-filesize when the response omits Content-Length.
  (
    status=0
    fetch "$download_url" "$download_seconds" "$@" || status=$?
    printf '%s' "$status" > "$work/curl-status"
  ) | receive "$download_limit"
  status=$(cat "$work/curl-status")
  [ "$status" = 0 ] || fail "Node runtime download failed (curl exit $status)"
}
hash_file() {
  if command -v sha256sum >/dev/null 2>&1; then sum=$(sha256sum < "$1") || return 1
  else sum=$(shasum -a 256 < "$1") || return 1
  fi
  printf '%s' "\${sum%% *}"
}
stage() {
  work=$(mktemp -d "$1/.stage.XXXXXXXXXX")
  trap 'rm -rf "$work"' EXIT
  trap 'exit 1' HUP INT TERM
  asset="$work/asset"
}
operation=$1
shift
case "$operation" in
  probe) fetch "$1" "$2" --head --output /dev/null || exit 1; exit 0 ;;
  manifest) stage "\${TMPDIR:-/tmp}"; download "$1" "$2" "$3" ''; cat "$asset"; exit 0 ;;
  cached|install) ;;
  *) fail "Unknown Node runtime operation $operation" ;;
esac
case "$HOME" in /*) ;; *) fail 'Remote HOME is not absolute' ;; esac
root="$HOME/.cache/dsh/daemon/node"
key=$1
exe="$root/$key/node"
receipt="$exe.sha256"
if [ "$operation" = cached ]; then
  if [ ! -L "$root/$key" ] && [ -f "$exe" ] && [ -x "$exe" ] && [ ! -L "$exe" ] && [ -f "$receipt" ] && [ ! -L "$receipt" ] && [ "$(wc -c < "$receipt")" -eq 64 ]; then
    hash=$(hash_file "$exe") || fail 'Cannot verify cached Node runtime'
    if [ "$hash" = "$(cat "$receipt")" ] && { [ -z "$2" ] || [ "$hash" = "$2" ]; }; then printf '%s\\n' "$exe"; fi
  fi
  exit 0
fi
version=$2; digest=$3; limit=$4; member=$5; machine=$6; url=$7; seconds=$8; idle=$9
[ ! -L "$root/$key" ] || fail 'Node runtime directory is a symlink'
mkdir -p "$root/$key"
chmod 700 "$root/$key"
stage "$root/$key"
if [ -n "$url" ]; then download "$url" "$seconds" "$limit" "$idle"; else receive "$limit"; fi
[ "$(hash_file "$asset")" = "$digest" ] || fail 'Node runtime payload SHA-256 mismatch'
candidate="$work/node"
if [ -n "$member" ]; then
  tar -xOzf "$asset" -- "$member" > "$candidate" || fail 'Cannot extract Node runtime executable'
else
  mv "$asset" "$candidate"
fi
chmod 700 "$candidate"
actual=$("$candidate" --version) && [ "$actual" = "v$version" ] || fail 'Node runtime executable did not report the requested version'
actual=$("$candidate" -p "process.platform + '/' + process.arch") && [ "$actual" = "$machine" ] || fail 'Node runtime executable does not match the target platform and architecture'
hash_file "$candidate" > "$work/node.sha256"
[ ! -d "$exe" ] && [ ! -d "$receipt" ] || fail 'Node runtime destination is a directory'
mv -f "$candidate" "$exe"
mv -f "$work/node.sha256" "$receipt"
printf '%s\\n' "$exe"
`;
//#endregion
//#region lib/types/bootstrap/node-installer-windows.js
/** The static Windows PowerShell body that installs Node on an SSH destination. */
/**
* Node installer for Windows PowerShell. `$a` holds the installer arguments in the same order as the POSIX installer.
* The member argument is unused because Windows distributions publish the executable itself.
*/
const WINDOWS_NODE_INSTALLER = `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function Fetch($url, $seconds, $more) {
  & curl.exe -q --fail --silent --show-error --globoff --location --max-redirs 5 --proto =https --proto-redir =https --max-time $seconds @more --url $url
}
if ($a[0] -eq 'probe') {
  Fetch $a[1] $a[2] @('--head', '--output', 'NUL')
  if ($LASTEXITCODE -ne 0) { exit 1 }
  exit 0
}
function Download($url, $seconds, $limit, $idle) {
  $curl = @(& curl.exe -q --version)
  if ($LASTEXITCODE -ne 0 -or $curl[0] -notmatch '^curl ([0-9]+\\.[0-9]+\\.[0-9]+)' -or [version]$Matches[1] -lt [version]'8.4.0') {
    throw 'Bounded Node runtime downloads require curl 8.4.0 or newer'
  }
  $more = @('--max-filesize', $limit, '--output', $asset)
  if ($idle) { $more = @('--connect-timeout', $idle, '--speed-limit', '1', '--speed-time', $idle) + $more }
  Fetch $url $seconds $more
  if ($LASTEXITCODE -ne 0) { throw 'Node runtime download failed' }
  if ([IO.FileInfo]::new($asset).Length -gt [long]$limit) { throw 'Node runtime payload is too large' }
}
function Stage($parent) { [IO.Directory]::CreateDirectory([IO.Path]::Combine($parent, '.stage-' + [Guid]::NewGuid().ToString('N'))).FullName }
if ($a[0] -eq 'manifest') {
  $work = Stage ([IO.Path]::GetTempPath())
  try {
    $asset = [IO.Path]::Combine($work, 'asset')
    Download $a[1] $a[2] $a[3] ''
    [Console]::Write([IO.File]::ReadAllText($asset))
  } finally { [IO.Directory]::Delete($work, $true) }
  exit 0
}
if ($a[0] -ne 'cached' -and $a[0] -ne 'install') { throw ('Unknown Node runtime operation ' + $a[0]) }
$profileDir = $env:USERPROFILE
if (-not [IO.Path]::IsPathRooted($profileDir)) { throw 'Remote USERPROFILE is not absolute' }
$root = [IO.Path]::Combine([IO.Path]::GetFullPath($profileDir), '.cache', 'dsh\\daemon\\node', $a[1])
$exe = [IO.Path]::Combine($root, 'node.exe')
$receipt = $exe + '.sha256'
function IsRegular($p) {
  [IO.File]::Exists($p) -and -not ([IO.File]::GetAttributes($p) -band [IO.FileAttributes]::ReparsePoint)
}
function Hash($p) {
  $h = [Security.Cryptography.SHA256]::Create()
  try {
    $s = [IO.File]::OpenRead($p)
    try { [BitConverter]::ToString($h.ComputeHash($s)).Replace('-', '') } finally { $s.Dispose() }
  } finally { $h.Dispose() }
}
if ($a[0] -eq 'cached') {
  if ((IsRegular $exe) -and (IsRegular $receipt) -and [IO.FileInfo]::new($receipt).Length -eq 64) {
    $hash = Hash $exe
    if ($hash -eq [IO.File]::ReadAllText($receipt) -and (-not $a[2] -or $hash -eq $a[2])) { [Console]::WriteLine($exe) }
  }
  exit 0
}
$digest = $a[3]
$limit = [long]$a[4]
[void][IO.Directory]::CreateDirectory($root)
function Publish($from, $to) {
  try { [IO.File]::Move($from, $to) }
  catch [IO.IOException] {
    if (-not (IsRegular $to)) { throw }
    if ((Hash $from) -ne (Hash $to)) { [IO.File]::Replace($from, $to, ($from + '.previous')) }
  }
}
$work = Stage $root
try {
  $asset = [IO.Path]::Combine($work, 'asset')
  if ($a[7]) { Download $a[7] $a[8] $limit $a[9] }
  else {
    $inputBytes = [Console]::OpenStandardInput()
    $output = [IO.File]::Open($asset, [IO.FileMode]::CreateNew)
    try {
      $buffer = [byte[]]::new(65536)
      while (($count = $inputBytes.Read($buffer, 0, $buffer.Length)) -gt 0) {
        if ($output.Length + $count -gt $limit) { throw 'Node runtime payload is too large' }
        $output.Write($buffer, 0, $count)
      }
    } finally { $output.Dispose() }
  }
  if ((Hash $asset) -ne $digest) { throw 'Node runtime payload SHA-256 mismatch' }
  $candidate = [IO.Path]::Combine($work, 'node.exe')
  [IO.File]::Move($asset, $candidate)
  $actual = & $candidate --version
  if ($LASTEXITCODE -ne 0 -or [string]$actual -cne ('v' + $a[2])) { throw 'Node runtime executable did not report the requested version' }
  $actual = & $candidate -p "process.platform + '/' + process.arch"
  if ($LASTEXITCODE -ne 0 -or [string]$actual -cne $a[6]) { throw 'Node runtime executable does not match the target platform and architecture' }
  $stagedReceipt = $candidate + '.sha256'
  [IO.File]::WriteAllText($stagedReceipt, $digest)
  Publish $candidate $exe
  Publish $stagedReceipt $receipt
  [Console]::WriteLine($exe)
} finally { [IO.Directory]::Delete($work, $true) }
`;
//#endregion
//#region lib/types/bootstrap/runtime-platform.js
/**
* Destination detection before Node is available, and installer commands for downloading and installing Node there.
* Each shell has one static installer body; an operation reaches it only as argument strings, so standard input stays
* free for executable bytes.
*/
const posixWithoutUname = "DSH_POSIX_UNAME_UNAVAILABLE";
const posixProbe = `system=$(uname -s) && machine=$(uname -m) || { printf '%s\\n' '${posixWithoutUname}'; exit 1; }
printf '%s\\n' "$system" "$machine"
if [ "$system" = Linux ]; then
  if command -v ldd >/dev/null 2>&1; then
    case "$(LC_ALL=C ldd --version 2>&1)" in *musl*) printf '%s\\n' musl ;; esac
  else
    for libc in /lib/ld-musl-*.so.1; do
      if [ -f "$libc" ]; then printf '%s\\n' musl; break; fi
    done
  fi
fi`;
/**
* Detect the SSH destination target without running Node.
* @param run - runner using the verified connection's SSH options.
* @param signal - bounds both probes and propagates cancellation.
* @param allowUnmanaged - admit other Unix or Windows targets when the caller only needs the shell family.
* @returns the destination platform, reported CPU architecture if known, and distribution suffix (empty for an unmanaged target).
* @throws SshExecHostError when SSH fails or the target cannot be determined.
*/
async function probeRuntimeTarget(run, signal, allowUnmanaged = false) {
	const probe = async (command) => {
		signal.throwIfAborted();
		const result = await run(command, void 0, signal);
		signal.throwIfAborted();
		if (result.exitCode === 255 || result.exitCode === null) throw new SshExecHostError("EXEC_HOST_SSH_BOOTSTRAP_FAILED", `SSH failed while detecting the Node runtime target: ${result.stderr}`);
		return result;
	};
	const posix = await probe(posixProbe);
	if (posix.exitCode === 1 && posix.stdout.trim() === posixWithoutUname) {
		if (allowUnmanaged) return {
			platform: "posix",
			arch: "",
			distribution: ""
		};
		throw new SshExecHostError("EXEC_HOST_SSH_NODE_UNSUPPORTED", "Cannot detect a managed Node target without uname. Install uname or configure a supported Node executable.");
	}
	if (posix.exitCode === 0 && !/^(?:MINGW|MSYS|CYGWIN)/.test(posix.stdout)) {
		const [system, machine, libc] = posix.stdout.trimEnd().split(/\r?\n/);
		let arch = machine;
		if (arch === "x86_64") arch = "x64";
		if (arch === "aarch64") arch = "arm64";
		if (system === "Darwin" && (arch === "x64" || arch === "arm64")) return {
			platform: "darwin",
			arch,
			distribution: `darwin-${arch}`
		};
		if (system === "Linux") {
			const suffix = libc === "musl" ? "-musl" : "";
			switch (arch) {
				case "x64":
				case "arm64":
				case "riscv64":
				case "s390x": return {
					platform: "linux",
					arch,
					distribution: `linux-${arch}${suffix}`
				};
				case "ppc64le": return {
					platform: "linux",
					arch: "ppc64",
					distribution: `linux-ppc64le${suffix}`
				};
				case "armv7l": return {
					platform: "linux",
					arch: "arm",
					distribution: `linux-armv7l${suffix}`
				};
				default: break;
			}
		}
		if (allowUnmanaged && system && machine) return {
			platform: "posix",
			arch: machine,
			distribution: ""
		};
		throw new SshExecHostError("EXEC_HOST_SSH_NODE_UNSUPPORTED", `No managed Node target for ${system || "unknown OS"} ${machine ?? "unknown architecture"}. Configure a supported Node executable.`);
	}
	const windows = await probe(powershellCommand("[Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()"));
	const arch = windows.stdout.trim();
	if (windows.exitCode === 0) {
		if (arch === "x64" || arch === "arm64") return {
			platform: "win32",
			arch,
			distribution: `win-${arch}`
		};
		if (allowUnmanaged && arch) return {
			platform: "win32",
			arch,
			distribution: ""
		};
	}
	throw new SshExecHostError("EXEC_HOST_SSH_NODE_UNSUPPORTED", "Cannot detect a supported Node target with uname or Windows PowerShell. Configure a supported Node executable.");
}
const manifestLimit = 64 * 1024;
/**
* Positional installer arguments; an empty string stands for an absent value. A download's idle limit is in whole
* seconds because curl's low-speed timer takes seconds.
*/
function installerArguments(target, operation) {
	if (operation.kind === "probeSource") return [
		"probe",
		operation.url,
		String(operation.timeoutSeconds)
	];
	if (operation.kind === "manifest") return [
		"manifest",
		operation.url,
		String(operation.timeoutSeconds),
		String(manifestLimit)
	];
	if (operation.kind === "cached") return [
		"cached",
		operation.key,
		operation.digest ?? ""
	];
	const { acquisition } = operation;
	const download = acquisition.kind === "download" ? [
		acquisition.url,
		String(acquisition.timeoutSeconds),
		String(Math.max(1, Math.floor(acquisition.idleMs / 1e3)))
	] : [
		"",
		"",
		""
	];
	return [
		"install",
		operation.key,
		operation.version,
		operation.digest,
		String(operation.maxBytes),
		operation.archiveMember ?? "",
		`${target.platform}/${target.arch}`,
		...download
	];
}
/**
* Build a pre-Node command for the destination's shell. Cache files live in the trusted SSH user's home.
* Cache reuse requires the supplied executable digest when available; a receipt alone, as for an archive-backed
* executable, detects accidental corruption and does not establish trust independently of that home directory.
* @param target - detected destination platform.
* @param operation - cache lookup, HTTPS probe, checksum request or checked install.
* @returns SSH command whose stdout is empty, one absolute executable path, or manifest bytes.
* @throws SshExecHostError when the Windows command exceeds the length that cmd.exe accepts.
*/
function runtimeCommand(target, operation) {
	const args = installerArguments(target, operation);
	if (target.platform !== "win32") return [
		"sh",
		"-c",
		POSIX_NODE_INSTALLER,
		"dsh-node-installer",
		...args
	].map(shellQuote).join(" ");
	const installer = deflateRawSync(WINDOWS_NODE_INSTALLER, { level: 9 }).toString("base64");
	const command = powershellCommand(`$a = @(${args.map(powershellLiteral).join(", ")})
$z = [IO.Compression.DeflateStream]::new([IO.MemoryStream]::new([Convert]::FromBase64String('${installer}')), [IO.Compression.CompressionMode]::Decompress)
. ([ScriptBlock]::Create([IO.StreamReader]::new($z).ReadToEnd()))`);
	if (command.length > 8e3) throw new SshExecHostError("EXEC_HOST_SSH_NODE_BOOTSTRAP_FAILED", "Windows SSH cannot run this Node bootstrap command. Configure a shorter Node runtime source URL or use a local Node runtime file.");
	return command;
}
//#endregion
//#region lib/types/bootstrap/node-runtime.js
/** Select and provision Node before the SSH host can start its daemon. */
const maxBytes = 128 * 1024 * 1024;
const maxManifestBytes = 64 * 1024;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const nodeBootstrapFailed = "EXEC_HOST_SSH_NODE_BOOTSTRAP_FAILED";
function failure(message, cause) {
	return new SshExecHostError(nodeBootstrapFailed, message, { cause });
}
function transportFailure(error) {
	return error instanceof SshExecHostError && error.code === "EXEC_HOST_SSH_BOOTSTRAP_FAILED";
}
async function request(url, method, signal) {
	let endpoint = new URL(url);
	for (let redirects = 0; redirects <= 5; redirects++) {
		const response = await fetch(endpoint.href, {
			method,
			signal,
			redirect: "manual"
		});
		if (response.ok) return response;
		await response.body?.cancel();
		const location = response.headers.get("location");
		if (![
			301,
			302,
			303,
			307,
			308
		].includes(response.status) || location === null) throw failure(`Node distribution responded with HTTP ${response.status} for ${url}.`);
		endpoint = new URL(location, endpoint);
		if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) throw failure("Node distribution redirected outside authenticated HTTPS.");
		endpoint.hash = "";
	}
	throw failure("Node distribution exceeded five redirects.");
}
async function download(url, limit, signal, idleMs) {
	const idle = new AbortController();
	const stop = AbortSignal.any([signal, idle.signal]);
	let timer;
	const progress = () => {
		if (idleMs === void 0) return;
		clearTimeout(timer);
		timer = setTimeout(() => {
			idle.abort(new DOMException("Node distribution stopped sending data", "TimeoutError"));
		}, idleMs).unref();
	};
	try {
		progress();
		const response = await request(url, "GET", stop);
		if (response.body === null) throw failure(`Empty Node distribution response for ${url}.`);
		if (Number(response.headers.get("content-length")) > limit) {
			await response.body.cancel();
			throw failure(`Node distribution announced more than ${limit} bytes for ${url}.`);
		}
		return await bootstrapBytes(response.body, limit, stop, nodeBootstrapFailed, progress);
	} finally {
		clearTimeout(timer);
	}
}
function fromManifest(text, filename, url) {
	for (const line of text.split("\n")) {
		const match = /^([a-f0-9]{64})[ \t]+\*?(\S+)$/.exec(line.trim());
		if (match?.[2] === filename && match[1] !== void 0) return match[1];
	}
	throw failure(`The Node build ${filename} is not listed in ${url}.`);
}
/** Milliseconds left in the phase, and the share one source may spend without progress so later sources keep time. */
function sourceBudget(phase, sourcesLeft) {
	const remainingMs = Math.max(1, Math.floor(phase.deadline - performance.now()));
	return {
		remainingMs,
		idleMs: Math.max(1, Math.floor(remainingMs / sourcesLeft))
	};
}
async function prefer(sources, probe, signal) {
	if (sources.length === 1) return sources;
	const finished = new AbortController();
	const stop = AbortSignal.any([signal, finished.signal]);
	const probes = sources.map(async (source) => {
		await probe(source, stop);
		return source;
	});
	const first = await Promise.any(probes).catch(() => void 0);
	finished.abort();
	await Promise.allSettled(probes);
	signal.throwIfAborted();
	if (first === void 0) return sources;
	return [first, ...sources.filter((source) => source !== first)];
}
/**
* Reuse a managed executable or provision it through an authenticated pre-daemon SSH command. A configured local file
* is an explicit trusted executable and takes no network download path. Cancellation never selects another source.
* @param run - SSH command runner retaining the provider's host-key checks.
* @param target - OS, Node architecture and release target reported by the SSH machine.
* @param config - exact release, sources, optional predownloaded executable and operation limits.
* @param engine - Node semver range in the bundled daemon's metadata.
* @param signal - lifetime of this host connection.
* @returns absolute executable path on the destination.
*/
async function provisionNode(run, target, config, engine, signal) {
	const { host, version, sources, file, downloadTimeoutMs } = config;
	if (!satisfies(version, engine)) throw failure(`Node ${version} cannot run the execution host daemon on ${host}; select a bootstrap.node.version matching ${engine}.`);
	const probeMs = Math.min(config.downloadStallTimeoutMs, downloadTimeoutMs);
	const sourceProbeMs = Math.min(probeMs, Math.max(1, Math.floor(downloadTimeoutMs / 2)));
	const remote = async (operation, stop, input) => {
		stop.throwIfAborted();
		const result = await run(runtimeCommand(target, operation), input, stop);
		stop.throwIfAborted();
		if (result.exitCode === 255 || result.exitCode === null) throw new SshExecHostError("EXEC_HOST_SSH_BOOTSTRAP_FAILED", `SSH connection failed while preparing Node on ${host}: ${result.stderr}`);
		if (result.exitCode !== 0) throw failure(`SSH Node ${operation.kind} on ${host} exited ${result.exitCode}: ${result.stderr}`);
		return result.stdout.trim();
	};
	const path = target.platform === "win32" ? win32 : posix;
	const checkedPath = (value) => {
		if (!path.isAbsolute(value) || /[\r\n\0]/.test(value)) throw failure(`Invalid Node executable path reported by ${host}.`);
		return value;
	};
	try {
		let input;
		if (file !== void 0) input = await readBootstrapFile(file, {
			label: "Node",
			maxBytes,
			code: nodeBootstrapFailed
		}, signal);
		const [pinned] = BOOTSTRAP_RELEASES;
		const pinnedArtifact = (version === pinned.version ? pinned.builds.find((build) => build.target === target.distribution) : void 0)?.artifact;
		if (input === void 0 && version === pinned.version && pinnedArtifact === void 0) throw failure(`Node ${version} does not publish ${target.distribution}; configure bootstrap.node.file for that destination.`);
		const platformLayout = target.platform === "win32" ? { format: "executable" } : {
			format: "tar.gz",
			member: "bin/node"
		};
		const layout = pinnedArtifact ?? platformLayout;
		const directory = `node-v${version}-${target.distribution}`;
		const filename = layout.format === "executable" ? `${target.distribution}/node.exe` : `${directory}.tar.gz`;
		const archiveMember = layout.format === "executable" || input !== void 0 ? void 0 : `${directory}/${layout.member}`;
		const localDigest = input === void 0 ? void 0 : sha256(input);
		const pinnedRelease = pinnedArtifact?.sha256;
		const cacheIdentity = localDigest === void 0 ? ["release", pinnedRelease ?? sources] : ["executable", localDigest];
		const key = `${version}-${target.distribution}-${sha256(JSON.stringify(cacheIdentity))}`;
		const executableDigest = localDigest ?? (layout.format === "executable" ? pinnedRelease : void 0);
		const cached = await remote({
			kind: "cached",
			key,
			...executableDigest === void 0 ? {} : { digest: executableDigest }
		}, signal);
		if (cached !== "") return checkedPath(cached);
		const common = {
			kind: "install",
			key,
			version,
			maxBytes,
			...archiveMember === void 0 ? {} : { archiveMember }
		};
		const upload = async (bytes, digest) => checkedPath(await remote({
			...common,
			digest,
			acquisition: { kind: "upload" }
		}, signal, bytes));
		if (input !== void 0 && localDigest !== void 0) return await upload(input, localDigest);
		const url = (source, asset) => `${source.replace(/\/+$/, "")}/v${version}/${asset}`;
		const authority = url(sources[0], "SHASUMS256.txt");
		const budget = (ms = downloadTimeoutMs) => AbortSignal.any([signal, AbortSignal.timeout(ms)]);
		let expected = pinnedRelease;
		if (expected === void 0) try {
			expected = fromManifest(await remote({
				kind: "manifest",
				url: authority,
				timeoutSeconds: Math.ceil(probeMs / 1e3)
			}, budget(probeMs)), filename, authority);
		} catch (error) {
			signal.throwIfAborted();
			if (transportFailure(error)) throw error;
			expected = fromManifest((await download(authority, maxManifestBytes, budget(probeMs))).toString("utf8"), filename, authority);
		}
		const digest = expected;
		const newPhase = () => ({
			deadline: performance.now() + downloadTimeoutMs,
			signal: budget()
		});
		const acquired = await installBinaryWithFallback({
			async remote() {
				const phase = newPhase();
				return checkedPath(await tryBinarySources(await prefer(sources, (source, probeStop) => remote({
					kind: "probeSource",
					url: url(source, filename),
					timeoutSeconds: Math.ceil(sourceProbeMs / 1e3)
				}, AbortSignal.any([probeStop, AbortSignal.timeout(sourceProbeMs)])), phase.signal), (source, sourcesLeft) => {
					const { remainingMs, idleMs } = sourceBudget(phase, sourcesLeft);
					let stop = phase.signal;
					if (idleMs < 1e3) stop = AbortSignal.any([stop, AbortSignal.timeout(idleMs)]);
					return remote({
						...common,
						digest,
						acquisition: {
							kind: "download",
							url: url(source, filename),
							timeoutSeconds: Math.ceil(remainingMs / 1e3),
							idleMs
						}
					}, stop);
				}, phase.signal, nodeBootstrapFailed, transportFailure));
			},
			async download() {
				const phase = newPhase();
				return await tryBinarySources(await prefer(sources, (source, probeStop) => request(url(source, filename), "HEAD", AbortSignal.any([probeStop, AbortSignal.timeout(sourceProbeMs)])), phase.signal), async (source, sourcesLeft) => {
					const asset = url(source, filename);
					const payload = await download(asset, maxBytes, phase.signal, sourceBudget(phase, sourcesLeft).idleMs);
					if (sha256(payload) !== digest) throw failure(`SHA-256 mismatch for ${asset}.`);
					return payload;
				}, phase.signal, nodeBootstrapFailed);
			},
			upload: (bytes) => upload(bytes, digest),
			cannotFallback: transportFailure
		}, signal);
		if (acquired.ok) return acquired.value;
		const { remoteError, hostError } = acquired;
		throw failure(`Node runtime acquisition failed for ${host} (${target.distribution}): remote download: ${String(remoteError)}; local download and upload: ${String(hostError)}. Check bootstrap.node.sources or configure bootstrap.node.file.`, [remoteError, hostError]);
	} catch (cause) {
		signal.throwIfAborted();
		if (cause instanceof SshExecHostError) throw cause;
		throw failure(`Cannot provision Node ${version} on ${host}: ${String(cause)}. Check destination permissions and bootstrap.node.file.`, cause);
	}
}
//#endregion
//#region lib/types/index.js
/**
* SSH transport for the execution host. Each open starts a stdio execution
* process on the destination through OpenSSH. SSH authenticates the channel; host keys are checked
* strictly against known_hosts, and an unknown host key, fetched through ssh so
* proxy settings apply, is trusted only by a pinned fingerprint or a person's confirmation.
*/
/** Cordis plugin name. */
const name = "exec-host-ssh";
/** Services the transport registers with and starts OpenSSH through. */
const inject = ["execHosts", "subprocess"];
const [nodeRelease, ripgrepRelease] = BOOTSTRAP_RELEASES;
const bootstrapDefaults = {
	node: {
		version: nodeRelease.version,
		sources: ["https://nodejs.org/dist", "https://npmmirror.com/mirrors/node"],
		downloadTimeoutMs: 12e3
	},
	ripgrep: {
		sources: ["https://registry.npmjs.org"],
		downloadTimeoutMs: 1e4,
		setupTimeoutMs: 2e4
	},
	downloadStallTimeoutMs: 5e3
};
const nodeVersionPattern = /^\d+\.\d+\.\d+$/;
const nodeSourcePattern = /^https:\/\/[^/?#@\\\s]+(?:\/[^?#\\\s]*)?$/;
const registrySourcePattern = /^https?:\/\/[^/?#@\\\s]+(?:\/[^?#\\\s]*)?$/;
const nodeSourceError = "Expected a plain HTTPS base URL";
const registrySourceError = "Expected a plain HTTP or HTTPS npm registry base URL";
function sourceUrl(pattern, message) {
	return schema.transform(schema.string().pattern(pattern), (value) => {
		if (!URL.canParse(value)) throw new schema.ValidationError(message, {});
		return value;
	});
}
/* v8 ignore next -- SSH provider execution is POSIX-tested; retain Windows host-path syntax for the bootstrap files. */
const localFilePattern = process.platform === "win32" ? /^(?:~?[\\/]|[a-zA-Z]:[\\/])/ : /^~?\//;
const bootstrapTimeout = schema.natural().min(1).max(2147483647);
const bootstrapFile = schema.string().pattern(localFilePattern);
/** Loader configuration with defaults. */
const Config = schema.object({
	handle: schema.string().min(1),
	displayName: schema.string().min(1),
	configFile: schema.string().min(1),
	host: schema.string().min(1).pattern(/^[^-]/).required(),
	daemonPath: schema.string().pattern(/^(?:\/|[a-zA-Z]:[\\/]|\\\\)/),
	node: schema.string().min(1),
	bootstrap: schema.object({
		node: schema.object({
			file: bootstrapFile,
			downloadTimeoutMs: bootstrapTimeout.default(bootstrapDefaults.node.downloadTimeoutMs),
			sources: schema.array(sourceUrl(nodeSourcePattern, nodeSourceError)).min(1).default(bootstrapDefaults.node.sources),
			version: schema.string().pattern(nodeVersionPattern).default(bootstrapDefaults.node.version)
		}),
		ripgrep: schema.object({
			file: bootstrapFile,
			downloadTimeoutMs: bootstrapTimeout.default(bootstrapDefaults.ripgrep.downloadTimeoutMs),
			sources: schema.array(sourceUrl(registrySourcePattern, registrySourceError)).min(1).default(bootstrapDefaults.ripgrep.sources),
			setupTimeoutMs: bootstrapTimeout.default(bootstrapDefaults.ripgrep.setupTimeoutMs)
		}),
		downloadStallTimeoutMs: bootstrapTimeout.default(bootstrapDefaults.downloadStallTimeoutMs)
	}),
	hostKeys: schema.array(schema.string().pattern(/^SHA256:/)).default([]),
	/* v8 ignore next -- SSH provider execution is POSIX-tested; retain Windows host-path syntax for config compatibility. */
	knownHostsFile: schema.string().pattern(process.platform === "win32" ? /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/ : /^\//),
	ssh: schema.array(schema.string().min(1).pattern(/^[^-]/)).min(1).default(["ssh"]),
	sshKeygen: schema.array(schema.string().min(1).pattern(/^[^-]/)).min(1).default(["ssh-keygen"]),
	scp: schema.array(schema.string().min(1).pattern(/^[^-]/)).default([]),
	killGraceMs: schema.natural().min(1).max(2147483647).default(2e3),
	maxOutputBytes: schema.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(64 * 1024)
});
const argv = z.tuple([z.string().min(1)], z.string().refine((word) => !word.startsWith("-"), "tool prefixes must not contain options"));
const nodeSource = z.string().refine((value) => nodeSourcePattern.test(value) && URL.canParse(value), nodeSourceError);
const registrySource = z.string().refine((value) => registrySourcePattern.test(value) && URL.canParse(value), registrySourceError);
const timeoutMs = z.number().int().positive().max(2147483647);
const bootstrapFileShape = z.string().refine((value) => localFilePattern.test(value) && !value.includes("\0"), "File must be absolute or start with ~/").transform(expandHomePath).optional();
const configSchema = z.object({
	handle: z.string().min(1).optional(),
	displayName: z.string().min(1).optional(),
	configFile: z.string().min(1).optional(),
	host: z.string().min(1).refine((host) => !host.startsWith("-"), "host must not start with a dash"),
	daemonPath: z.string().regex(/^(?:\/|[a-zA-Z]:[\\/]|\\\\)/, "daemonPath must be an absolute path on the destination").optional(),
	node: z.string().min(1).optional(),
	bootstrap: z.strictObject({
		node: z.strictObject({
			file: bootstrapFileShape,
			downloadTimeoutMs: timeoutMs.default(bootstrapDefaults.node.downloadTimeoutMs),
			sources: z.tuple([nodeSource], nodeSource).default(bootstrapDefaults.node.sources),
			version: z.string().regex(nodeVersionPattern).default(bootstrapDefaults.node.version)
		}).prefault({}),
		ripgrep: z.strictObject({
			file: bootstrapFileShape,
			downloadTimeoutMs: timeoutMs.default(bootstrapDefaults.ripgrep.downloadTimeoutMs),
			sources: z.tuple([registrySource], registrySource).default(bootstrapDefaults.ripgrep.sources),
			setupTimeoutMs: timeoutMs.default(bootstrapDefaults.ripgrep.setupTimeoutMs)
		}).prefault({}),
		downloadStallTimeoutMs: timeoutMs.default(bootstrapDefaults.downloadStallTimeoutMs)
	}).prefault({}),
	hostKeys: z.array(z.string().startsWith("SHA256:")),
	knownHostsFile: z.string().refine(isAbsolute, "knownHostsFile must be an absolute path").optional(),
	ssh: argv,
	sshKeygen: argv,
	scp: z.union([z.tuple([]), argv]).default([]),
	killGraceMs: z.number().int().positive().max(2147483647),
	maxOutputBytes: z.number().int().positive()
}).strict().superRefine((value, context) => {
	if (value.node !== void 0 && value.bootstrap.node.file !== void 0) context.addIssue({
		code: "custom",
		path: [
			"bootstrap",
			"node",
			"file"
		],
		message: "Configure either node or bootstrap.node.file, not both."
	});
});
function resolveBootstrap(config) {
	const { node, ripgrep, downloadStallTimeoutMs } = config.bootstrap;
	return {
		node: {
			host: config.host,
			...node,
			downloadStallTimeoutMs
		},
		ripgrep: {
			ripgrepSources: ripgrep.sources,
			ripgrepFile: ripgrep.file,
			downloadTimeoutMs: ripgrep.downloadTimeoutMs,
			downloadStallTimeoutMs,
			ripgrepSetupTimeoutMs: ripgrep.setupTimeoutMs
		}
	};
}
/** No trusted host key was available and no person confirmed one; code `EXEC_HOST_SSH_HOST_KEY_UNTRUSTED`. */
var SshHostKeyUntrustedError = class extends HarnessError {
	/** @param message - the host and the fingerprints to verify and pin. */
	constructor(message) {
		super(message, "EXEC_HOST_SSH_HOST_KEY_UNTRUSTED");
	}
};
/**
* Register the configured SSH execution host.
* @param ctx - execution host and subprocess provider.
* @param config - destination, daemon location and trust settings.
*/
function apply(ctx, config) {
	const parsed = configSchema.parse(config);
	const bootstrap = resolveBootstrap(parsed);
	const configArgs = parsed.configFile === void 0 ? [] : ["-F", expandHomePath(parsed.configFile)];
	const ssh = [
		parsed.ssh[0],
		...parsed.ssh.slice(1),
		...configArgs
	];
	const info = {
		handle: ctx.execHosts.handle(parsed.handle ?? `ssh-${parsed.host}`),
		displayName: parsed.displayName ?? parsed.host
	};
	const resolved = {
		...parsed,
		ssh
	};
	const knownHostsFile = resolved.knownHostsFile ?? dshPath("state", "exec-host-ssh", "known_hosts");
	const cwd = dirname(knownHostsFile);
	const run = commandRunner(ctx.subprocess, cwd, resolved.killGraceMs, resolved.maxOutputBytes);
	const prepareConnection = async (context) => {
		await mkdir(cwd, {
			recursive: true,
			mode: 448
		});
		const destination = await resolveDestination(run, ssh, resolved.host, context.signal);
		await trust(run, resolved, knownHostsFile, destination, context);
		return sshConnectionOptions([knownHostsFile, ...destination.userKnownHostsFiles]);
	};
	let refused;
	let ripgrepFailure;
	const transport = {
		async open(context) {
			if (refused !== void 0) throw refused;
			const connection = await prepareConnection(context);
			const remoteRun = (command, input, signal) => run(ssh, [
				"-T",
				...connection,
				"--",
				resolved.host,
				command
			], {
				signal,
				...input === void 0 ? {} : { input }
			});
			const bundle = await loadDaemon();
			const target = await probeRuntimeTarget(remoteRun, context.signal, resolved.node !== void 0);
			const shell = target.platform === "win32" ? "windows" : "posix";
			if (resolved.daemonPath !== void 0 && !(shell === "windows" ? /^(?:[a-zA-Z]:[\\/]|\\\\)/.test(resolved.daemonPath) : posix.isAbsolute(resolved.daemonPath))) throw new SshExecHostError("EXEC_HOST_SSH_BOOTSTRAP_FAILED", `daemonPath must be an absolute path on ${resolved.host}.`);
			const node = resolved.node ?? await provisionNode(remoteRun, target, bootstrap.node, bundle.node, context.signal);
			let installed;
			try {
				const release = ripgrepFailure === void 0 ? ripgrepRelease : void 0;
				installed = await bootstrapDaemon(remoteRun, {
					host: resolved.host,
					daemonPath: resolved.daemonPath,
					node,
					shell,
					...bootstrap.ripgrep
				}, bundle, release, context.signal);
			} catch (error) {
				if (error instanceof SshExecHostError && error.code === EXEC_HOST_DAEMON_UPGRADE_REQUIRED) refused = error;
				throw error;
			}
			const { daemonPath, digest, ripgrep } = installed;
			if (ripgrep !== void 0 && "failure" in ripgrep) {
				ripgrepFailure = ripgrep.failure;
				ctx.logger.warn("exec-host-ssh: %s, so glob and grep fail in execution host \"%s\" until this provider reloads", ripgrep.failure, info.handle);
			}
			return connect(ctx, {
				...resolved,
				node,
				shell,
				daemonPath,
				digest,
				ripgrep: ripgrep !== void 0 && "path" in ripgrep ? ripgrep.path : void 0
			}, cwd, connection, context.signal);
		},
		async copy(request, options) {
			const { signal, maxBytesPerSecond, compression, onProgress } = options;
			signal.throwIfAborted();
			const [program, ...prefix] = resolved.scp;
			const operands = scpOperands(resolved.host, request);
			const kibibits = maxBytesPerSecond === void 0 ? void 0 : Math.floor(maxBytesPerSecond / 128);
			if (program === void 0 || operands === void 0 || parsed.ssh.length !== 1 || kibibits === 0) return "unsupported";
			let executable;
			try {
				executable = await ctx.subprocess.resolveExecutable(program, void 0, signal);
			} catch (error) {
				signal.throwIfAborted();
				if (error instanceof SubprocessExecutableNotFoundError) return "unsupported";
				throw error;
			}
			const connection = await prepareConnection(options);
			const args = [
				"-s",
				"-S",
				await ctx.subprocess.resolveExecutable(parsed.ssh[0], void 0, signal),
				...configArgs,
				...connection,
				"-o",
				"ControlPath=none",
				"-o",
				compression === true ? "Compression=yes" : "Compression=no"
			];
			if (kibibits !== void 0) args.push("-l", String(Math.min(kibibits, 2147483647)));
			const verbose = /^(debug\d: |Executing: program |Authenticated to |Transferred: |Bytes per second: )/;
			const record = request.direction === "upload" ? /ack for \d+ (\d+) bytes at \d+$/ : /Received data (\d+) -> (\d+)$/;
			let bytes = 0;
			const progress = onProgress === void 0 ? {} : { stderrLine: (line) => {
				const [, first, last] = record.exec(line) ?? [];
				if (first !== void 0) {
					bytes += last === void 0 ? Number(first) : Number(last) - Number(first) + 1;
					onProgress(bytes);
				}
				return !verbose.test(line);
			} };
			if (onProgress !== void 0) args.push("-vvv");
			const result = await run([executable, ...prefix], [
				...args,
				"--",
				...operands
			], {
				signal,
				...progress
			});
			signal.throwIfAborted();
			if (result.exitCode === 0) return "copied";
			const status = result.exitCode === null ? "terminated" : `exit code ${result.exitCode}`;
			throw new SshExecHostError("EXEC_HOST_SSH_COPY_FAILED", `Secure copy ${request.direction} for ${resolved.host} did not complete (${status}). The destination may be incomplete.${result.stderr === "" ? "" : ` ${result.stderr}`}`);
		}
	};
	ctx.effect(() => ctx.execHosts.register(info, transport), "exec-host-ssh.exec-host");
}
async function trust(run, config, knownHostsFile, destination, context) {
	const files = [
		knownHostsFile,
		...destination.userKnownHostsFiles,
		...destination.globalKnownHostsFiles
	];
	if (await isKnownHost(run, config.sshKeygen, destination.knownHostsName, files, context.signal)) return;
	const scratch = `${knownHostsFile}.fetch-${randomUUID()}`;
	const keys = await fetchHostKeys(run, config, config.host, destination, scratch, context.signal);
	const pinned = keys.filter((key) => config.hostKeys.includes(key.fingerprint));
	if (pinned.length > 0) {
		await record(knownHostsFile, pinned);
		return;
	}
	const listing = keys.map((key) => `${key.type} ${key.fingerprint}`).join("\n");
	const question = {
		hostname: destination.hostname,
		port: Number(destination.port),
		keys: keys.map(({ type, fingerprint }) => ({
			type,
			fingerprint
		})),
		detail: `Trust the SSH host key of ${destination.knownHostsName}? Compare with \`ssh-keygen -lf\` of the host's /etc/ssh/ssh_host_*_key.pub:\n${listing}`
	};
	const accepted = context.confirm !== void 0 && await context.confirm(question);
	context.signal.throwIfAborted();
	if (accepted) {
		await record(knownHostsFile, keys);
		return;
	}
	throw new SshHostKeyUntrustedError(`SSH host key of ${destination.knownHostsName} is not trusted. After verifying it on the host, add its fingerprint to hostKeys:\n${listing}`);
}
async function record(file, keys) {
	await appendFile(file, keys.map((key) => `${key.line}\n`).join(""), { mode: 384 });
}
function sshConnectionOptions(knownHostsFiles) {
	return [
		"-o",
		"BatchMode=yes",
		"-o",
		"StrictHostKeyChecking=yes",
		"-o",
		`UserKnownHostsFile=${knownHostsFiles.map(sshOptionQuote).join(" ")}`
	];
}
function scpOperands(host, { localPath, remotePath, direction }) {
	if (!/^(?:[\w.][\w.-]*@)?[\w][\w.-]*$/.test(host) || !localPath.startsWith("/") || !remotePath.startsWith("/")) return;
	if (direction === "upload") return [localPath, `${host}:${remotePath}`];
	return [`${host}:${remotePath.replaceAll(/[\\[*?]/g, "\\$&")}`, localPath];
}
async function connect(ctx, config, cwd, connection, signal) {
	const [program, ...prefix] = config.ssh;
	const executable = await ctx.subprocess.resolveExecutable(program, void 0, signal);
	const remote = remoteCommand(config);
	signal.throwIfAborted();
	const handle = ctx.subprocess.spawn({
		argv: [
			executable,
			...prefix,
			"-T",
			...connection,
			"--",
			config.host,
			remote
		],
		cwd,
		graceMs: config.killGraceMs,
		stdio: {
			stdin: "pipe",
			stdout: "pipe",
			stderr: { maxBytes: config.maxOutputBytes }
		}
	});
	/* v8 ignore next 3 -- 'pipe' dispositions expose both streams by the subprocess contract. */
	if (handle.stdin === void 0 || handle.stdout === void 0) throw new Error("exec-host-ssh: the subprocess provider dropped a piped stream");
	/* v8 ignore next -- the collect disposition always exposes a stderr reader. */
	const ended = describeEnd(config.host, handle.done, () => handle.collected.stderr?.readFrom(0).text ?? "");
	return {
		input: handle.stdout,
		output: handle.stdin,
		security: { kind: "authenticated-transport" },
		ended,
		close: () => {
			handle.terminate();
		}
	};
}
//#endregion
export { Config, SshExecHostError, SshHostKeyUntrustedError, apply, inject, name };
