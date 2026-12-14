/** Staged worktree row settings using the shared Plugins form model. */
import { type SettingsFieldState, type SettingsFormActions, type SettingsFormScope, type SettingsFormShell } from '@deepseek-ai/dsh-client-ui-primitives/client';
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store';
/** The volatile fields of the worktree service's Config. */
export interface WorktreeSettings {
    retainOnArchive: boolean;
}
/** Current drafts and the shared form status. */
export interface WorktreeFormState extends SettingsFormShell {
    retainOnArchive: SettingsFieldState;
}
/** Registration-side form observable and edit callbacks. */
export interface WorktreeSettingsInjected extends SettingsFormActions {
    hooks: {
        worktreeForm: SnapshotStore<WorktreeFormState>;
    };
}
/** Stages the retain switch until the reader saves it; the draft text is `true` or `false`. */
export declare class WorktreeSettingsForm {
    private readonly form;
    private readonly state;
    /** @param scope - Host-backed configuration form of the worktree row. */
    constructor(scope: SettingsFormScope<WorktreeSettings>);
    /**
     * Build the registration face for the row page.
     * @returns draft observable and shared edit/save actions.
     */
    inject(): WorktreeSettingsInjected;
    /** Release the accepted-value subscription. */
    dispose(): void;
}
//# sourceMappingURL=worktree-settings-form.d.ts.map