/**
 * Bubblewrap (`bwrap`) argument builders and stderr diagnostics for running a
 * command under one file-effect {@link SandboxPolicy}.
 *
 * @module @deepseek-ai/dsh-util-bwrap
 */
import type { RunnerFailureRule, SandboxPolicy } from '@deepseek-ai/dsh-sandbox';
/**
 * Case-insensitive stderr substrings produced by a file effect that the
 * profile's read-only binds deny (the `EROFS` text).
 */
export declare const BWRAP_DENIAL_SIGNATURES: readonly string[];
/**
 * Bubblewrap's fatal diagnostic prefix. The rule has no exit-code gate because
 * Bubblewrap does not reserve an exit status for its own failures.
 */
export declare const BWRAP_RUNNER_FAILURE_RULES: readonly RunnerFailureRule[];
/**
 * Build the Bubblewrap profile arguments for one file-effect policy: a
 * read-only host root, a fresh `/dev`, and `/proc` from a private PID
 * namespace, with the sandbox ending when its parent exits. `workspace-write`
 * adds an ephemeral `/tmp` and a writable bind for each canonical
 * workspace-owned root.
 * @param policy - file-effect policy to express as Bubblewrap mounts.
 * @returns profile arguments before the trailing `--` separator and command argv.
 * @throws {SandboxInvalidRootError} A `workspace-write` extra root cannot be
 *   inspected, is not a directory, or uses a symlink.
 */
export declare function bwrapProfileArgs(policy: SandboxPolicy): string[];
/**
 * Build the Bubblewrap runner invocation for one file-effect policy.
 * @param policy - file-effect policy to express as Bubblewrap mounts.
 * @returns the `bwrap` program and {@link bwrapProfileArgs}, before the
 *   trailing `--` separator and command argv.
 * @throws {SandboxInvalidRootError} A `workspace-write` extra root cannot be
 *   inspected, is not a directory, or uses a symlink.
 */
export declare function bwrapRunnerArgv(policy: SandboxPolicy): string[];
//# sourceMappingURL=index.d.ts.map