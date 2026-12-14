/**
 * Whether a path is absolute in either spelling the Host accepts: POSIX (`/a/b`) or Windows drive or UNC.
 * @param path - the path to classify.
 * @returns `true` for an absolute path; `false` for a Workspace-relative one.
 */
export declare function isAbsoluteWorkspacePath(path: string): boolean;
/**
 * Resolve a Workspace-relative path into the Host-facing spelling used by path operations.
 * @param cwd - Session Workspace root, when known.
 * @param path - Absolute or Workspace-relative path; leading `./` segments are dropped when joining.
 * @returns an absolute path when a Workspace root is available, otherwise the original path.
 */
export declare function resolveWorkspacePath(cwd: string | undefined, path: string): string;
/**
 * The part of an absolute `/`-separated path below a root, as spelled after the
 * root's separator. Segments are not inspected: a caller decides what a `.`,
 * `..`, or empty segment means for it.
 * @param root - the root, in either separator spelling.
 * @param path - the `/`-separated absolute path.
 * @returns the rest of the path, or `undefined` when it is not under the root.
 */
export declare function relativePathUnder(root: string, path: string): string | undefined;
/**
 * The path of an absolute directory relative to a workspace root, as a tree
 * keys one: separators normalized, trailing ones dropped, and `.` segments —
 * which name the directory they sit in — removed.
 *
 * Everything a tree cannot look up by name is `undefined`: a relative spelling,
 * a path outside the root, the root itself, and an empty or `..` segment, whose
 * target is a directory the listing never names.
 * @param root - the workspace root, in either separator spelling.
 * @param path - the absolute directory path, or `undefined` for none.
 * @returns the `/`-separated path under the root, or `undefined`.
 */
export declare function relativeDirectoryUnder(root: string, path: string | undefined): string | undefined;
/**
 * Abbreviate a POSIX home directory for display.
 * @param path - Absolute or already-short display path.
 * @param home - Host account home; absent skips abbreviation.
 * @returns `~` or `~/…` for the POSIX home and its descendants, otherwise `path`.
 */
export declare function abbreviateHomePath(path: string, home?: string): string;
/**
 * Read the final non-empty segment of a Workspace path for display.
 * Workspace-label surfaces use this helper instead of deriving another basename.
 * @param path - Workspace directory path using POSIX or Windows separators.
 * @returns the final segment, or an empty string for a separator-only path.
 */
export declare function workspaceTitleOf(path: string): string;
/**
 * Split a path for display: the directories through their last separator, and
 * the final segment after it. Both `/` and `\` separate, so a Windows path
 * splits where its own segments end; trailing separators are dropped first, so
 * a directory path names its own last segment. A path with no separator, or a
 * separator-only path, is all name.
 * @param path - file or directory path using POSIX or Windows separators.
 * @returns the directory prefix (possibly empty) and the final segment.
 */
export declare function pathPartsOf(path: string): {
    readonly directory: string;
    readonly name: string;
};
export * from './file-address.ts';
/**
 * The address of a file as a caller holds its path. The address carries the
 * absolute path whenever one is known, so it names the same file after the
 * Session's directory moves: an absolute path is kept, and a relative path is
 * joined to `cwd`. A relative path without `cwd` stays relative, and the Host
 * resolves it against the Session's directory at each read.
 * @param sessionId - the Session the path is read in.
 * @param cwd - the directory that Session works in, when known.
 * @param path - absolute path or path relative to `cwd`, in either separator spelling.
 * @returns the `dsh-resource://file/session/…` address.
 */
export declare function fileAddressFor(sessionId: string, cwd: string | undefined, path: string): string;
/**
 * Strip the workspace root from a workspace-rooted absolute path (display only).
 * @param text - the path to shorten.
 * @param cwd - session workspace root; absent or empty leaves the path unchanged.
 * @returns the path relative to the workspace root, or unchanged when it is not rooted there.
 */
export declare function relativizeToCwd(text: string, cwd: string | undefined): string;
/**
 * Address a decoded absolute file path through the authenticated file route.
 * @param base - HTTP(S) application base, including its deployment prefix, or `dsh-app://app/`.
 * @param path - Native file path; URL escapes in authored Markdown must already be decoded.
 * @returns File URL, or undefined for unsupported transports and non-absolute paths.
 */
export declare function fileMediaUrl(base: string, path: string): string | undefined;
//# sourceMappingURL=index.d.ts.map