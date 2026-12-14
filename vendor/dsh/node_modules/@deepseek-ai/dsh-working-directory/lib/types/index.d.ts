/**
 * Session working directories, durable changes, and change notices.
 * @module @deepseek-ai/dsh-working-directory
 */
import { Context, Service } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Session } from '@deepseek-ai/dsh-session';
export type * from './types.ts';
export { WorkingDirectoryError, type WorkingDirectoryErrorCode } from './error.ts';
declare module '@deepseek-ai/cordis' {
    interface Events {
        /**
         * Coordinate directory validation and publication with a resource operation
         * on the directory, such as a checkout being removed. A listener that must
         * wait awaits that operation, then calls `next()`; every other listener
         * calls `next()` at once. A rejection fails this access and leaves the
         * recorded directory unchanged; it is not a fallback.
         * @param request - owner, requested path (null validates the current directory), and the access's cancellation.
         * @param next - perform validation and commit.
         * @mode waterfall
         */
        'working-directory/access'(request: {
            agent: Agent;
            path: string | null;
            signal: AbortSignal;
        }, next: () => Promise<string>): Promise<string>;
    }
    interface Context {
        workingDirectory: WorkingDirectoryService;
    }
}
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        /**
         * Committed working-directory transition notices.
         * @persistenceAttribution
         */
        'working-directory': {
            kind: 'working-directory';
        };
    }
}
declare module '@deepseek-ai/dsh-session/types' {
    interface SessionEventMap {
        /**
         * Directory change recorded by releases whose model could move the directory. Readers ignore it: a
         * Session that holds one resumes in its original project, or in the directory of its last
         * `workspace-root/change`.
         * @deprecated No writer records this event. `WorkingDirectoryService.set` records
         * `workspace-root/change`.
         */
        'working-directory/change': {
            /** Absolute directory the Session worked in after the change. */
            cwd: string;
        };
        /**
         * Host move of the Session's directory, or a selection of the execution host its Agent's following
         * calls target; the immutable Session header retains the original project. An event without
         * `host` selects the local host, so a Host move returns tool calls to it.
         */
        'workspace-root/change': {
            /** Absolute local directory the Session works in from this event on. */
            cwd: string;
            /**
             * Non-local execution host that the Agent's following tool calls target, and the absolute directory
             * on it that their relative paths resolve against. Directory readers ignore it.
             */
            host?: {
                /** Execution host handle. */
                id: string;
                /** Absolute directory on the host. */
                cwd: string;
            };
        };
    }
}
/** Deployment default for Sessions without an original project directory. */
export interface Config {
    /** Absolute execution-world fallback directory; omitted values use the launch directory. */
    defaultDirectory?: string;
}
/**
 * One owner for each Session's directory and its model-visible changes.
 *
 * A Session works in one directory. Relative paths resolve from it, and it is the workspace root that
 * the write boundary, file views, and discovery follow. Only Host operations move it, through {@link set}
 * or the recovery of {@link ensure}. The `working-directory/change` events of a log written while the
 * model could move the directory do not move it.
 */
export declare class WorkingDirectoryService extends Service {
    static inject: string[];
    static Config: z<Config>;
    /** Absolute deployment fallback for Sessions with no recorded original directory. */
    readonly defaultDirectory: string;
    private readonly pending;
    private readonly operations;
    private readonly lifecycle;
    private workingDirectoryProjectionHandle;
    private hostProjectionHandle;
    constructor(ctx: Context, config: Config);
    protected [Service.init](): Promise<void>;
    /**
     * Read the committed directory without filesystem I/O: where relative paths resolve, and the workspace
     * root of everything that follows the Session's checkout.
     * @param session - Session whose directory is requested.
     * @returns the directory of the last Host move, the original project before any, or the deployment
     * default when none is recorded.
     */
    get(session: Session): string;
    /**
     * Read the execution host the Session's last `workspace-root/change` selected, without I/O. Project
     * discovery that follows the Agent's tool calls reads its files there instead of in {@link get}.
     * @param session - Session whose selection is requested.
     * @returns the execution host handle and its absolute directory, or undefined while the local host is
     *   selected.
     */
    host(session: Session): {
        readonly id: string;
        readonly cwd: string;
    } | undefined;
    /**
     * Validate the current directory and restore the original project when it disappeared.
     * @param agent - live or unpublished Agent owning the Session.
     * @param signal - cancellation for filesystem inspection.
     * @returns the existing directory; recovery is committed before fulfillment. A notice failure is
     * warned without reverting the committed state.
     * @throws {@link WorkingDirectoryError} `WORKING_DIRECTORY_UNAVAILABLE` when the original project is also
     *   unavailable or the service is disposed, or the rejection of a `working-directory/access` listener.
     */
    ensure(agent: Agent, signal?: AbortSignal): Promise<string>;
    /**
     * Move one Session's directory to `path`. Existing processes keep their directories. Callers are
     * Host operations that chose the directory; a model-supplied path would move the workspace-write
     * boundary with it.
     * @param agent - live or unpublished Agent owning the Session.
     * @param path - absolute path or a path relative to its current directory.
     * @param signal - cancellation before the durable change.
     * @returns the canonical absolute directory, committed before fulfillment.
     * A notice failure is warned and leaves the committed directory, which `dsh-working-directory-context` names in
     * the next request.
     * @throws {@link WorkingDirectoryError} `WORKING_DIRECTORY_INVALID` for an empty path and
     *   `WORKING_DIRECTORY_NOT_FOUND` when the path is not an existing directory, or the rejection of a
     *   `working-directory/access` listener.
     */
    set(agent: Agent, path: string, signal?: AbortSignal): Promise<string>;
    private directory;
    private commit;
    private serialize;
}
export default WorkingDirectoryService;
//# sourceMappingURL=index.d.ts.map