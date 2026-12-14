/** Structured failures for observation submission and automation-task delivery. */
import { HarnessError } from '@deepseek-ai/dsh-error';
/** A task-delivery or cleanup failure with its original cause. */
export class SourceError extends HarnessError {
    // oxlint-disable-next-line eslint/no-useless-constructor -- Narrows the inherited string error code.
    constructor(message, code, options) {
        super(message, code, options);
    }
}
//# sourceMappingURL=source-error.js.map