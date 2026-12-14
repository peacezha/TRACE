/** The two ends of a copy's byte stream. The receiving end grants the sending end a fixed window of frames. */
/** Largest payload of one frame before applying the connection's frame limit. */
export const STREAM_CHUNK_BYTES = 64 * 1024;
/** Maximum number of data frames sent before the reader returns credit. */
export const STREAM_WINDOW = 32;
/**
 * Construct an internal failure of a copy or of the frames that carry it.
 * @param message - the invalid frame or terminal state.
 * @returns an error the registry can normalize to its public failure code.
 */
export function streamFault(message) {
    return /* plain-error: Internal wire failures receive their public code at the host registry. */ new Error(message);
}
/** A sequential writer waits for both receiver credit and the underlying transport. */
export class StreamSender {
    write;
    chunkBytes;
    lifetime = new AbortController();
    available = STREAM_WINDOW;
    terminal = false;
    waiting;
    /**
     * @param write - writes a frame; an empty payload ends the stream.
     * @param chunkBytes - largest data payload allowed on this connection.
     */
    constructor(write, chunkBytes) {
        this.write = write;
        this.chunkBytes = chunkBytes;
    }
    /** The sender stops on a cancelled, answered or closed request. */
    get signal() { return this.lifetime.signal; }
    /** Whether this writer has begun transmitting its terminal frame. */
    get ended() { return this.terminal; }
    /**
     * Return consumed slots and resume a waiting writer.
     * @param slots - number of frames taken by the receiver.
     */
    grant(slots) {
        if (this.available + slots > STREAM_WINDOW)
            throw streamFault('Execution host peer returned excess stream credit');
        this.available += slots;
        this.waiting?.resolve(undefined);
    }
    /**
     * Send a buffer in order; the caller holds it unchanged until the write settles.
     * @param bytes - the stream's next bytes.
     */
    async send(bytes) {
        for (let offset = 0; offset < bytes.length; offset += this.chunkBytes) {
            await this.frame(bytes.subarray(offset, offset + this.chunkBytes));
        }
    }
    /** Write the terminal frame after all data has been written. */
    async end() { await this.frame(new Uint8Array(0)); }
    /**
     * Abort the producer and wake a write waiting for credit.
     * @param reason - why no more frames can be sent.
     */
    stop(reason) {
        this.lifetime.abort(reason);
        this.waiting?.resolve(undefined);
    }
    async frame(bytes) {
        this.signal.throwIfAborted();
        if (this.available === 0) {
            this.waiting = Promise.withResolvers();
            await this.waiting.promise;
            this.waiting = undefined;
        }
        this.signal.throwIfAborted();
        this.available--;
        if (bytes.length === 0)
            this.terminal = true;
        await this.write(bytes);
    }
}
/** A bounded queue of unread frames; a reader returns credit after it takes a frame. */
export class StreamInbox {
    grant;
    queue = [];
    available = STREAM_WINDOW;
    returned = 0;
    stopped;
    terminal = false;
    waiting;
    /** @param grant - returns consumed credit to the sender. */
    constructor(grant) { this.grant = grant; }
    /** Whether an explicit terminal frame arrived. */
    get ended() { return this.terminal; }
    /**
     * Admit a frame only within the granted window and before the terminal frame.
     * @param bytes - the next owned payload; empty marks end of stream.
     */
    push(bytes) {
        if (this.stopped !== undefined)
            return;
        if (this.terminal || this.available === 0)
            throw streamFault('Execution host peer sent a stream frame after its end or beyond its credit');
        this.available--;
        if (bytes.length === 0)
            this.terminal = true;
        else
            this.queue.push(bytes);
        this.waiting?.resolve(undefined);
    }
    /**
     * Discard unread data and wake a pending reader with a failure.
     * @param reason - the failure a consumer receives instead of any remaining data.
     */
    fail(reason) {
        if (this.stopped !== undefined)
            return;
        this.stopped = reason;
        this.queue.length = 0;
        this.waiting?.resolve(undefined);
    }
    /**
     * Read the stream once, in order. The reader may keep each chunk.
     * @returns bytes until an explicit end frame, or throws if the connection or request fails.
     */
    async *bytes() {
        for (;;) {
            if (this.stopped !== undefined)
                throw this.stopped;
            const bytes = this.queue.shift();
            if (bytes !== undefined) {
                yield bytes;
                if (!this.terminal && ++this.returned === STREAM_WINDOW / 2) {
                    this.available += this.returned;
                    this.grant(this.returned);
                    this.returned = 0;
                }
            }
            else {
                if (this.terminal)
                    return;
                this.waiting = Promise.withResolvers();
                await this.waiting.promise;
                this.waiting = undefined;
            }
        }
    }
}
//# sourceMappingURL=byte-stream.js.map