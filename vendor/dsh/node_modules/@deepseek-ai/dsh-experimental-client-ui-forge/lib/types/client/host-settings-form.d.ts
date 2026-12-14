/** Staged host list of a provider row, using the shared Plugins form model. */
import { type SettingsFormScope, type SettingsFormShell } from '@deepseek-ai/dsh-client-ui-primitives/client';
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store';
/** The live-editable field of a forge provider's Config. */
export interface HostSettings {
    hosts: string[];
}
/** The saved and staged host lists with the shared form status. */
export interface HostFormState extends SettingsFormShell {
    /** Hosts the provider serves, as its configuration lists them. */
    readonly saved: readonly string[];
    /** Hosts a save would store: `saved` while nothing is staged. */
    readonly draft: readonly string[];
}
/** Why a typed host was not staged. */
export type HostProblem = {
    readonly kind: 'invalid';
} | {
    readonly kind: 'duplicate';
    readonly host: string;
} | {
    readonly kind: 'taken';
    readonly host: string;
};
/** What a provider row's host list offers its page. */
export interface HostFormActions {
    /**
     * Stage one more host. The text is a host name with an optional port, or a URL, of which only the host is taken.
     * @param text - what the reader typed.
     * @returns undefined once staged or for blank text, else why the host was refused.
     */
    readonly add: (text: string) => HostProblem | undefined;
    /** Stage the removal of a host; the last host stays. */
    readonly remove: (host: string) => void;
    /** Write the staged list, then read back what the Host accepted. */
    readonly save: () => void;
    /** Drop the staged list. */
    readonly discard: () => void;
}
/**
 * Read the host a reader typed: a URL gives its host and port, any other text is taken as written, in lowercase.
 * @param text - what the reader typed.
 * @returns the lowercase host, which may still be malformed.
 */
export declare function typedHost(text: string): string;
/** Stages additions and removals of a provider's hosts until the reader saves them as one list. */
export declare class HostSettingsForm {
    private readonly scope;
    private readonly taken;
    private readonly form;
    private readonly state;
    /**
     * @param scope - Host-backed configuration form of the provider row.
     * @param taken - hosts the other providers serve now, which this row cannot add.
     */
    constructor(scope: SettingsFormScope<HostSettings>, taken: () => readonly string[]);
    /**
     * Build the registration face for the row page.
     * @returns the list observable with the add, remove, save, and discard actions.
     */
    inject(): {
        hooks: {
            hostForm: SnapshotStore<HostFormState>;
        };
    } & HostFormActions;
    /** Release the accepted-value subscription. */
    dispose(): void;
}
//# sourceMappingURL=host-settings-form.d.ts.map