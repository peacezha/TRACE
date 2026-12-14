/** Host WebSocket owner for multiplexed Typert Remote streams. */
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { type PeerScope, type RemoteUplinkWindow } from '@deepseek-ai/dsh-typert-protocol';
import { type RemoteStreamFailure } from './stream-protocol.ts';
/**
 * Open one validated Remote stream for a decoded wire request on behalf of one
 * Peer. `uplink` carries the Client's items; `control` cancels the logical
 * stream, and aborting it with a Remote failure as the reason delivers that
 * failure to the Client. `window` describes this stream's complete-frame inbox budget.
 */
export type RemoteStreamOpener = (endpoint: string, payload: unknown, uplink: AsyncIterable<unknown>, peer: PeerScope, control: AbortController, window: RemoteUplinkWindow) => Promise<AsyncIterable<unknown>>;
/** Convert an invocation or carrier failure to a stable wire value. */
export type RemoteStreamFailureMapper = (error: unknown) => RemoteStreamFailure;
/** Carrier options for {@link RemoteStreamMuxServer}. */
export interface RemoteStreamMuxServerOptions {
    /** Interval between WebSocket Ping control frames. */
    readonly heartbeatIntervalMs: number;
    /** Buffered uplink frame bytes one logical stream may hold before it fails. */
    readonly streamInboxBytes: number;
    /** Queued, unwritten downlink bytes one connection may hold before its streams pause reading their sources. */
    readonly streamOutboxBytes: number;
    /** Whether accepted connections negotiate the `permessage-deflate` extension. */
    readonly compression: boolean;
}
/** Own the no-server WebSocket acceptor and every active logical stream. */
export declare class RemoteStreamMuxServer {
    private readonly open;
    private readonly failure;
    private readonly server;
    private readonly heartbeatIntervalMs;
    private readonly streamInboxBytes;
    private readonly streamOutboxBytes;
    private readonly compression;
    private readonly connections;
    private readonly missedHeartbeats;
    private heartbeatTimer;
    /**
     * @param open - Gateway stream dispatcher.
     * @param failure - Gateway error-to-wire mapper.
     * @param options - heartbeat interval, uplink inbox bound, downlink backlog bound, and compression setting for accepted connections.
     */
    constructor(open: RemoteStreamOpener, failure: RemoteStreamFailureMapper, options: RemoteStreamMuxServerOptions);
    /**
     * Upgrade one admitted request and begin serving its logical streams. Every
     * stream the socket opens speaks for the Peer admitted at upgrade, and the
     * socket closes when that Peer's scope is disposed.
     * @param req - authenticated HTTP upgrade request.
     * @param socket - carrier socket transferred to the WebSocket server.
     * @param head - bytes already read after the HTTP upgrade headers.
     * @param peer - Peer the upgrade was admitted as.
     */
    handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, peer: PeerScope): void;
    /** Terminate all sockets and wait until every iterator has returned. */
    close(): Promise<void>;
    /** Start one `unref()` timer after the first upgrade; it spans empty-client periods until close(). */
    private startHeartbeat;
}
//# sourceMappingURL=stream-server.d.ts.map