/** An expected recognition failure; its `code` selects localized guidance and `message` stays a Host diagnostic. */
export class SpeechTranscriptionError extends Error {
    code;
    name = 'SpeechTranscriptionError';
    /**
     * @param code - failure class that Consumers localize.
     * @param message - Host diagnostic without credentials or audio.
     * @param options - optional underlying cause.
     */
    constructor(code, message, options) {
        super(message, options);
        this.code = code;
    }
}
//# sourceMappingURL=failure.js.map