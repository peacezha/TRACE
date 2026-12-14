/** The two ends of a copy's byte stream. The receiving end grants the sending end a fixed window of frames. */
/** Largest payload of one frame before applying the connection's frame limit. */
export declare const STREAM_CHUNK_BYTES: number;
/** Maximum number of data frames sent before the reader returns credit. */
export declare const STREAM_WINDOW = 32;
/**
 * Construct an internal failure of a copy or of the frames that carry it.
 * @param message - the invalid frame or terminal state.
 * @returns an error the registry can normalize to its public failure code.
 */
export declare function streamFault(message: string): Error;
/** A sequential writer waits for both receiver credit and the underlying transport. */
export declare class StreamSender {
    private readonly write;
    private readonly chunkBytes;
    private readonly lifetime;
    private available;
    private terminal;
    private waiting;
    /**
     * @param write - writes a frame; an empty payload ends the stream.
     * @param chunkBytes - largest data payload allowed on this connection.
     */
    constructor(write: (bytes: Uint8Array) => Promise<void>, chunkBytes: number);
    /** The sender stops on a cancelled, answered or closed request. */
    get signal(): AbortSignal;
    /** Whether this writer has begun transmitting its terminal frame. */
    get ended(): boolean;
    /**
     * Return consumed slots and resume a waiting writer.
     * @param slots - number of frames taken by the receiver.
     */
    grant(slots: number): void;
    /**
     * Send a buffer in order; the caller holds it unchanged until the write settles.
     * @param bytes - the stream's next bytes.
     */
    send(bytes: Uint8Array): Promise<void>;
    /** Write the terminal frame after all data has been written. */
    end(): Promise<void>;
    /**
     * Abort the producer and wake a write waiting for credit.
     * @param reason - why no more frames can be sent.
     */
    stop(reason: Error): void;
    private frame;
}
/** A bounded queue of unread frames; a reader returns credit after it takes a frame. */
export declare class StreamInbox {
    private readonly grant;
    private readonly queue;
    private available;
    private returned;
    private stopped;
    private terminal;
    private waiting;
    /** @param grant - returns consumed credit to the sender. */
    constructor(grant: (slots: number) => void);
    /** Whether an explicit terminal frame arrived. */
    get ended(): boolean;
    /**
     * Admit a frame only within the granted window and before the terminal frame.
     * @param bytes - the next owned payload; empty marks end of stream.
     */
    push(bytes: Uint8Array): void;
    /**
     * Discard unread data and wake a pending reader with a failure.
     * @param reason - the failure a consumer receives instead of any remaining data.
     */
    fail(reason: Error): void;
    /**
     * Read the stream once, in order. The reader may keep each chunk.
     * @returns bytes until an explicit end frame, or throws if the connection or request fails.
     */
    bytes(): AsyncGenerator<Uint8Array>;
}
//# sourceMappingURL=byte-stream.d.ts.map