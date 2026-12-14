var __runInitializers = (this && this.__runInitializers) || function (thisArg, initializers, value) {
    var useValue = arguments.length > 2;
    for (var i = 0; i < initializers.length; i++) {
        value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
    }
    return useValue ? value : void 0;
};
var __esDecorate = (this && this.__esDecorate) || function (ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
    function accept(f) { if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected"); return f; }
    var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
    var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
    var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
    var _, done = false;
    for (var i = decorators.length - 1; i >= 0; i--) {
        var context = {};
        for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
        for (var p in contextIn.access) context.access[p] = contextIn.access[p];
        context.addInitializer = function (f) { if (done) throw new TypeError("Cannot add initializers after decoration has completed"); extraInitializers.push(accept(f || null)); };
        var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
        if (kind === "accessor") {
            if (result === void 0) continue;
            if (result === null || typeof result !== "object") throw new TypeError("Object expected");
            if (_ = accept(result.get)) descriptor.get = _;
            if (_ = accept(result.set)) descriptor.set = _;
            if (_ = accept(result.init)) initializers.unshift(_);
        }
        else if (_ = accept(result)) {
            if (kind === "field") initializers.unshift(_);
            else descriptor[key] = _;
        }
    }
    if (target) Object.defineProperty(target, contextIn.name, descriptor);
    done = true;
};
var __addDisposableResource = (this && this.__addDisposableResource) || function (env, value, async) {
    if (value !== null && value !== void 0) {
        if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
        var dispose, inner;
        if (async) {
            if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
            dispose = value[Symbol.asyncDispose];
        }
        if (dispose === void 0) {
            if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
            dispose = value[Symbol.dispose];
            if (async) inner = dispose;
        }
        if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
        if (inner) dispose = function() { try { inner.call(this); } catch (e) { return Promise.reject(e); } };
        env.stack.push({ value: value, dispose: dispose, async: async });
    }
    else if (async) {
        env.stack.push({ async: true });
    }
    return value;
};
var __disposeResources = (this && this.__disposeResources) || (function (SuppressedError) {
    return function (env) {
        function fail(e) {
            env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
            env.hasError = true;
        }
        var r, s = 0;
        function next() {
            while (r = env.stack.pop()) {
                try {
                    if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
                    if (r.dispose) {
                        var result = r.dispose.call(r.value);
                        if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) { fail(e); return next(); });
                    }
                    else s |= 1;
                }
                catch (e) {
                    fail(e);
                }
            }
            if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
            if (env.hasError) throw env.error;
        }
        return next();
    };
})(typeof SuppressedError === "function" ? SuppressedError : function (error, suppressed, message) {
    var e = new Error(message);
    return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
import z from '@deepseek-ai/schemastery';
import { SpeechSynthesisError } from '@deepseek-ai/dsh-text-to-speech';
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { pcmFrames } from "./frames.js";
import { findReply, replyAt } from "./message.js";
import { segmentSpeech } from "./segments.js";
import { speechText } from "./speech-text.js";
/** Audio in one frame sent to the Client, in milliseconds. */
const FRAME_MS = 200;
/** Bytes per sample of 16-bit mono PCM. */
const SAMPLE_BYTES = 2;
/** The sentence `sample` speaks, by language. The Host owns the text, so a Client cannot have other text spoken. */
const SAMPLE_TEXT = new Map([
    ['zh', '你好，这是语音朗读的试听。'],
    ['en', 'Hello, this is how read aloud sounds.'],
    ['ja', 'こんにちは、読み上げの試聴です。'],
]);
/** Spoken for a language without a sentence of its own. */
const FALLBACK_SAMPLE = 'Hello, this is how read aloud sounds.';
function selected(snapshot) {
    return snapshot.providers.find(provider => provider.id === snapshot.selected);
}
function stateOf(provider) {
    if (provider.availability.phase === 'ready')
        return 'ready';
    return provider.availability.phase === 'unavailable' ? 'sign-in-required' : 'unavailable';
}
function statusOf(snapshot) {
    const provider = selected(snapshot);
    return provider === undefined ? { state: 'unavailable' } : {
        state: stateOf(provider),
        synthesis: { voices: provider.voices, voice: provider.voice, sampleRate: provider.audio.sampleRate },
    };
}
let ReadAloudController = (() => {
    let _classSuper = TypertRemoteService;
    let _instanceExtraInitializers = [];
    let _follow_decorators;
    let _configure_decorators;
    let _plan_decorators;
    let _synthesize_decorators;
    let _sample_decorators;
    return class ReadAloudController extends _classSuper {
        static {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _follow_decorators = [Remote({ mode: 'stream' })];
            _configure_decorators = [Remote];
            _plan_decorators = [Remote({ resources: { session: target => target.sessionId } })];
            _synthesize_decorators = [Remote({ mode: 'stream', resources: { session: request => request.sessionId } })];
            _sample_decorators = [Remote({ mode: 'stream' })];
            __esDecorate(this, null, _follow_decorators, { kind: "method", name: "follow", static: false, private: false, access: { has: obj => "follow" in obj, get: obj => obj.follow }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _configure_decorators, { kind: "method", name: "configure", static: false, private: false, access: { has: obj => "configure" in obj, get: obj => obj.configure }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _plan_decorators, { kind: "method", name: "plan", static: false, private: false, access: { has: obj => "plan" in obj, get: obj => obj.plan }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _synthesize_decorators, { kind: "method", name: "synthesize", static: false, private: false, access: { has: obj => "synthesize" in obj, get: obj => obj.synthesize }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _sample_decorators, { kind: "method", name: "sample", static: false, private: false, access: { has: obj => "sample" in obj, get: obj => obj.sample }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(this, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        }
        config = __runInitializers(this, _instanceExtraInitializers);
        static inject = ['textToSpeech', 'typert', 'sessions', 'sessionPersistence'];
        static Config = z.object({
            segmentSeconds: z.number().min(5).max(300).default(30),
            dispatchBelowSeconds: z.number().min(1).max(300).default(15),
        });
        constructor(ctx, config) {
            super(ctx, 'readAloud');
            this.config = config;
        }
        /**
         * Follow whether a reading can start and which voices exist, so the Client offers the action only while it can and
         * shows the saved voice.
         * @param signal - Client observation lifetime.
         * @returns the current status, then each change of it.
         */
        async *follow(signal) {
            let last;
            for await (const snapshot of this.ctx.textToSpeech.follow(signal)) {
                const status = statusOf(snapshot), key = JSON.stringify(status);
                if (key === last)
                    continue;
                last = key;
                yield status;
            }
        }
        /**
         * Save the voice that readings started afterwards use.
         * @param selection - one of the voices `follow()` reports.
         */
        async configure(selection) {
            await this.ctx.textToSpeech.configure({ voice: selection.voice });
        }
        /**
         * Locate one finalized assistant message and cut its readable text into segments.
         * @param target - Session and message to read.
         * @param signal - Client cancellation.
         * @returns the message's log position, its segments, the voice, and the pacing and audio facts; no text leaves the Host.
         */
        async plan(target, signal) {
            signal.throwIfAborted();
            const provider = this.provider();
            const reply = await this.reply(target, undefined, signal);
            return {
                seq: reply.seq,
                segments: segmentSpeech(speechText(reply.markdown), this.rule(provider)),
                dispatchBelowMs: this.config.dispatchBelowSeconds * 1000,
                sampleRate: provider.audio.sampleRate,
                voice: provider.voice,
            };
        }
        /**
         * Synthesize one planned segment in the plan's voice. The range must be a segment of the message under the current
         * configuration, so a Client cannot have other text spoken.
         * @param request - message position, one segment of its plan, and the plan's voice.
         * @param signal - Client cancellation; it ends the provider request.
         * @returns frames of whole PCM samples in playback order.
         */
        async *synthesize(request, signal) {
            signal.throwIfAborted();
            const provider = this.provider();
            const text = speechText((await this.reply(request, request.seq, signal)).markdown);
            if (!segmentSpeech(text, this.rule(provider)).some(segment => segment.start === request.start && segment.end === request.end)) {
                throw new RemoteError('readAloud/stale-plan', 'The range is not a segment of this message', { reason: 'range-mismatch' });
            }
            if (!provider.voices.includes(request.voice)) {
                throw new RemoteError('readAloud/stale-plan', 'The provider does not offer the voice of this plan', { reason: 'voice-not-offered' });
            }
            yield* this.speak(provider, text.slice(request.start, request.end), request.voice, signal);
        }
        /**
         * Speak the Host's sample sentence in one voice, so a listener can choose between voices.
         * @param request - voice to hear and the language of the sentence.
         * @param signal - Client cancellation; it ends the provider request.
         * @returns frames of whole PCM samples in playback order, at `SynthesisFacts.sampleRate`.
         */
        async *sample(request, signal) {
            signal.throwIfAborted();
            yield* this.speak(this.provider(), SAMPLE_TEXT.get(request.language) ?? FALLBACK_SAMPLE, request.voice, signal);
        }
        /** One synthesis as frames; every failure but the caller's cancellation is reported as a synthesis failure. */
        async *speak(provider, text, voice, signal) {
            const frameBytes = Math.round(provider.audio.sampleRate * FRAME_MS / 1000) * SAMPLE_BYTES;
            try {
                const spec = this.ctx.textToSpeech.resolve({ text, voice });
                for await (const frame of pcmFrames(this.ctx.textToSpeech.synthesize(spec, signal), frameBytes)) {
                    yield { pcm: Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength).toString('base64') };
                }
            }
            catch (error) {
                signal.throwIfAborted();
                throw synthesisFailure(error);
            }
        }
        rule(provider) {
            return { targetMs: this.config.segmentSeconds * 1000, maxCharacters: provider.maxCharacters };
        }
        /** The configured provider's facts and current voice; segmentation and audio decoding depend on the facts. */
        provider() {
            const snapshot = this.ctx.textToSpeech.snapshot(), provider = selected(snapshot);
            if (provider === undefined) {
                const unavailable = `Speech synthesis provider is unavailable: ${snapshot.selected}`;
                throw synthesisFailure(new SpeechSynthesisError('service-unavailable', unavailable));
            }
            return provider;
        }
        /**
         * Read the message from storage. A live Session is flushed first, because its newest events may not be stored yet,
         * and reports its own log length; a stored one reports the length its backend has at hand.
         */
        async reply(target, seq, signal) {
            const live = this.ctx.sessions.get(target.sessionId);
            const stored = live === undefined ? await this.ctx.sessionPersistence.stat(target.sessionId) : undefined;
            let reply;
            if (live !== undefined || stored !== undefined) {
                const env_1 = { stack: [], error: void 0, hasError: false };
                try {
                    if (live !== undefined)
                        await this.ctx.sessions.flush(live);
                    const handle = __addDisposableResource(env_1, await this.ctx.sessionPersistence.open(target.sessionId, 'read'), true);
                    reply = seq === undefined
                        ? await findReply(handle, target.messageId, live?.seq ?? stored?.eventCount, signal)
                        : await replyAt(handle, target.messageId, seq, signal);
                }
                catch (e_1) {
                    env_1.error = e_1;
                    env_1.hasError = true;
                }
                finally {
                    const result_1 = __disposeResources(env_1);
                    if (result_1)
                        await result_1;
                }
            }
            if (reply === undefined) {
                throw new RemoteError('readAloud/message-not-found', 'The Session holds no such assistant message', { reason: 'message-not-found' });
            }
            return reply;
        }
    };
})();
/** Read-aloud calls never activate, read from, or submit to an Agent, and append no Session event. */
export default ReadAloudController;
function synthesisFailure(error) {
    const reason = error instanceof Error ? error.message : String(error);
    const details = error instanceof SpeechSynthesisError ? { reason, code: error.code } : { reason };
    return new RemoteError('readAloud/synthesis-failed', reason, details);
}
//# sourceMappingURL=index.js.map