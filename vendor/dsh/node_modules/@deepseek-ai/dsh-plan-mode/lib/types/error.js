/** Typed plan-mode failures. @module */
import { HarnessError } from '@deepseek-ai/dsh-error';
/** Typed plan-mode failure; `code` is one {@link PlanModeErrorCode}. */
export class PlanModeError extends HarnessError {
    code;
    /**
     * @param message - reason and next step for the caller.
     * @param code - failure class.
     * @param options - standard `cause` chaining.
     */
    constructor(message, code, options) {
        super(message, code, options);
        this.name = 'PlanModeError';
        this.code = code;
    }
}
//# sourceMappingURL=error.js.map