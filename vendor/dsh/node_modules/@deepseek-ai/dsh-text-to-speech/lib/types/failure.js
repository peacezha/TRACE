/** An expected synthesis failure; its `code` selects localized guidance and `message` stays a Host diagnostic. */
export class SpeechSynthesisError extends Error {
    code;
    name = 'SpeechSynthesisError';
    /**
     * @param code - failure class that Consumers localize.
     * @param message - Host diagnostic without credentials or the spoken text.
     * @param options - optional underlying cause.
     */
    constructor(code, message, options) {
        super(message, options);
        this.code = code;
    }
}
//# sourceMappingURL=failure.js.map