import type { RpcFileStream, RpcPeer } from './protocol.ts';
import type { ExecHostCopyOptions, ExecHostCopyRequest } from './types.ts';
/**
 * Request a copy from the daemon and run the dsh host's end of it.
 * @param peer - the authenticated RPC peer of the execution host's copy connection.
 * @param request - copy direction and absolute paths.
 * @param options - cancellation and transfer settings.
 */
export declare function copyOnPeer(peer: RpcPeer, request: ExecHostCopyRequest, options: ExecHostCopyOptions): Promise<void>;
/**
 * Serve a copy on the daemon without invoking a worker or `define`.
 * @param path - the untrusted path of the daemon's file.
 * @param options - the untrusted transfer options.
 * @param stream - the daemon's end of the copy's stream.
 * @param signal - aborts file I/O on cancellation or disconnect.
 */
export declare function serveCopy(path: string, options: unknown, stream: RpcFileStream, signal: AbortSignal): Promise<void>;
//# sourceMappingURL=copy.d.ts.map