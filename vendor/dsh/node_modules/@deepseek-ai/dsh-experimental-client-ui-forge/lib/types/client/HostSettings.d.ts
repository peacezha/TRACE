/** A provider row's page on the Plugins page: the hosts the provider serves, each with its sign-in state. */
import { type ReactNode } from 'react';
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store';
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { NS } from './locales.ts';
import type { HostFormActions, HostFormState } from './host-settings-form.ts';
import type { HostSignIn } from './host-sign-in.ts';
import type { StreamSnapshot } from './source.ts';
/** The forge family of a provider row that has a host page. */
export type HostForge = 'github' | 'gitlab';
/** Registration-side face of a provider row's host page. */
export interface HostSettingsInjected extends HostFormActions {
    readonly hooks: {
        /** The saved and staged host lists. */
        readonly hostForm: SnapshotStore<HostFormState>;
        /** Sign-in state by listed host. */
        readonly signIn: SnapshotStore<ReadonlyMap<string, HostSignIn>>;
        /** The lowercase hosts each provider serves now, by forge family. */
        readonly providerHosts: HostObservable<StreamSnapshot<ReadonlyMap<string, readonly string[]>>>;
    };
    /** Which provider the row mounts. */
    readonly forge: HostForge;
    /** Read the sign-in state of the listed hosts; `visibly` shows each host as being checked until its read answers. */
    readonly checkSignIn: (hosts: readonly string[], visibly: boolean) => void;
    /** Copy a sign-in command and report the outcome. */
    readonly copyCommand: (command: string) => void;
}
export type HostSettingsProps = PropsRuntime<'plugins.row.config'> & PropsLocale<typeof NS> & InjectFace<HostSettingsInjected>;
/**
 * Render a provider row's configuration: the hosts it serves, staged until one save, and the sign-in state of each
 * host the provider serves, read when the page shows, after a save, and when the window regains focus. The hosts the
 * provider added itself, because its tool is signed in to them, follow the configured ones and have no removal. The
 * summary view names the list.
 * @param props - the Plugins page view, the staged list with its actions, the provider's hosts, the sign-in states, and copy.
 * @returns the row page's form, or the summary line.
 */
export declare function HostSettings(props: HostSettingsProps): ReactNode;
//# sourceMappingURL=HostSettings.d.ts.map