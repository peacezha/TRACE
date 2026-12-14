/** Named speech synthesis providers with disposable registration and explicit routing. */
import { Service } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import { SpeechSynthesisError } from "./failure.js";
export { SpeechSynthesisError } from "./failure.js";
/** Registry shared by all synthesis consumers in one Host composition. */
export default class TextToSpeech extends Service {
    config;
    static Config = z.object({
        defaultProvider: z.string().min(1).required(),
        voice: z.string().min(1).volatile(),
    });
    providers = new Map();
    observers = new Set();
    lifetime = new AbortController();
    /** Profile-local entry id used by Settings; absent when the plugin was mounted without Loader. */
    entryId;
    constructor(ctx, config) {
        super(ctx, 'textToSpeech');
        this.config = config;
        this.entryId = ctx.fiber.entry?.options.id;
        ctx.on('loader/volatile-update', () => { this.notify(); });
        ctx.effect(() => async () => {
            this.lifetime.abort(new Error('Speech synthesis service disposed'));
            await Promise.all([...this.providers.values()].map(registration => this.withdraw(registration)));
            this.observers.clear();
        });
    }
    /**
     * Register one synthesizer; a duplicate id fails without replacing the original.
     * @param provider - synthesizer owned by the contributing fiber.
     * @returns idempotent disposer which rejects later pulls, cancels, and joins provider calls in flight.
     */
    register(provider) {
        this.lifetime.signal.throwIfAborted();
        if (this.providers.has(provider.info.id))
            throw new Error(`Speech synthesis provider already registered: ${provider.info.id}`);
        if (provider.info.voices.length === 0)
            throw new Error(`Speech synthesis provider lists no voice: ${provider.info.id}`);
        const registration = { provider, lifetime: new AbortController(), calls: new Set(),
            unsubscribe: provider.availability?.subscribe(() => { this.notify(); }) ?? (() => { }) };
        this.providers.set(provider.info.id, registration);
        this.notify();
        return async () => { await this.withdraw(registration); };
    }
    async withdraw(registration) {
        if (this.providers.get(registration.provider.info.id) !== registration)
            return;
        this.providers.delete(registration.provider.info.id);
        registration.unsubscribe();
        this.notify();
        registration.lifetime.abort(new Error('Speech synthesis provider unloaded'));
        await Promise.allSettled(registration.calls);
    }
    notify() { for (const observer of this.observers)
        observer(); }
    /**
     * Read provider availability, the configured selection, and the voice preference together.
     * @returns one detached complete observation.
     */
    snapshot() {
        return {
            providers: [...this.providers.values()].map(({ provider }) => ({
                ...provider.info, availability: provider.availability?.snapshot() ?? { phase: 'ready' }, voice: this.voiceOf(provider),
            })),
            selected: this.config.defaultProvider,
        };
    }
    /** The saved voice while the provider offers it, else the provider's default, as after the provider is replaced. */
    voiceOf(provider) {
        const saved = this.config.voice.get();
        // `register()` refused an empty list, so the first voice exists.
        return saved !== undefined && provider.info.voices.includes(saved) ? saved : provider.info.voices[0];
    }
    /** The configured provider, or a classified failure while none is registered under that id. */
    selectedProvider() {
        const registration = this.providers.get(this.config.defaultProvider);
        if (registration === undefined) {
            throw new SpeechSynthesisError('service-unavailable', `Speech synthesis provider is unavailable: ${this.config.defaultProvider}`);
        }
        return registration.provider;
    }
    /** Refuse a voice that the provider does not offer; such a value cannot come from any offered choice. */
    offered(provider, voice) {
        if (!provider.info.voices.includes(voice))
            throw new Error(`Speech synthesis provider ${provider.info.id} offers no voice ${voice}`);
        return voice;
    }
    /**
     * Persist the voice preference into this plugin's profile entry. The configured provider must be registered and
     * offer the voice.
     * @param patch - voice that later syntheses use when they name none.
     * @returns after the profile write and the live update it applies.
     */
    async configure(patch) {
        const settings = this.ctx.get('settings');
        const entry = this.entryId;
        if (settings === undefined || entry === undefined) {
            throw new Error('Speech synthesis selection requires the settings service and a profile entry');
        }
        await settings.update(entry, { voice: this.offered(this.selectedProvider(), patch.voice) });
    }
    /**
     * Observe complete snapshots; an observer that falls behind receives only the latest one.
     * @param caller - observer lifetime.
     * @returns an initial snapshot followed by one per change, ending when the observer or the service stops.
     */
    async *follow(caller) {
        const signal = AbortSignal.any([caller, this.lifetime.signal]);
        signal.throwIfAborted();
        let stale = true;
        let wake = () => { };
        const observer = () => { stale = true; wake(); };
        this.observers.add(observer);
        signal.addEventListener('abort', observer, { once: true });
        try {
            for (;;) {
                if (!stale)
                    await new Promise((resolve) => { wake = resolve; });
                if (signal.aborted)
                    return;
                stale = false;
                yield this.snapshot();
            }
        }
        finally {
            this.observers.delete(observer);
            signal.removeEventListener('abort', observer);
        }
    }
    /**
     * Apply the configured provider and the voice preference, and capture both. A missing provider, a text over the
     * provider's limit, and a named voice the provider does not offer fail explicitly.
     * @param request - complete text to speak and optionally its voice.
     * @returns provider-pinned input for synthesize().
     */
    resolve(request) {
        const provider = this.selectedProvider();
        const { id, maxCharacters } = provider.info;
        if (request.text.length > maxCharacters) {
            throw new Error(`Speech synthesis provider ${id} accepts at most ${maxCharacters} characters, got ${request.text.length}`);
        }
        const voice = request.voice === undefined ? this.voiceOf(provider) : this.offered(provider, request.voice);
        return { provider, text: request.text, voice };
    }
    /**
     * Speak through exactly the resolved provider; no fallback sends text elsewhere. A stream nobody pulls holds no
     * provider call: withdrawal aborts the provider's signal and joins only calls in flight.
     * @param spec - resolved input; a withdrawn or replaced registration is rejected.
     * @param signal - caller cancellation.
     * @returns the provider's audio; pulls after cancellation or withdrawal reject.
     */
    synthesize(spec, signal) {
        signal.throwIfAborted();
        const registration = this.providers.get(spec.provider.info.id);
        if (registration?.provider !== spec.provider)
            throw new Error('Resolved speech synthesis provider is no longer registered');
        const combined = AbortSignal.any([signal, registration.lifetime.signal]);
        const source = spec.provider.synthesize({ text: spec.text, voice: spec.voice }, combined)[Symbol.asyncIterator]();
        const joined = (call) => {
            registration.calls.add(call);
            const settled = () => { registration.calls.delete(call); };
            call.then(settled, settled);
            return call;
        };
        const stream = {
            [Symbol.asyncIterator]: () => stream,
            next: () => joined((async () => {
                combined.throwIfAborted();
                const result = await source.next();
                combined.throwIfAborted();
                return result;
            })()),
            return: () => joined((async () => {
                await source.return?.();
                return { done: true, value: undefined };
            })()),
        };
        return stream;
    }
}
//# sourceMappingURL=index.js.map