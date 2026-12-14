import type { Context } from '@deepseek-ai/cordis';
import { type AccountKey } from './locales.ts';
export type { AccountSectionInjected, AccountSectionProps } from './AccountSection.tsx';
export type { AccountMenuProps } from './AccountMenu.tsx';
export type { AccountSnapshot } from './AccountSection.tsx';
export type { AccountKey } from './locales.ts';
export type { AccountUi, AccountUiState, AccountNotificationsOwnerProps } from './account-ui.ts';
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
    interface LocaleNamespaceMap {
        'settings.account': AccountKey;
    }
}
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Cross-plugin entry to the account sign-in dialog; present while this Peer may watch the account. */
        accountSignIn: {
            /** Show the sign-in dialog and start a browser attempt; call it from the user's click so the tab can preopen. */
            open(): void;
        };
    }
}
/** Services required by account settings; `uiResponsive` owns the desktop introduction's `useMediaQuery` prop. */
export declare const inject: string[];
/** Register account UI in Desktop and plain Web clients. @param ctx - client plugin context. */
export declare function apply(ctx: Context): void;
//# sourceMappingURL=index.d.ts.map