/** Copy of the Select Workspace Directory dialog. */
/** Dictionary namespace owned by this plugin. */
export declare const NS = "directory-browser";
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
    interface LocaleNamespaceMap {
        /** Select Workspace Directory dialog copy. */
        'directory-browser': DirectoryBrowserLocaleKey;
    }
}
/** Simplified Chinese dictionary and key source of truth. */
export declare const zh: {
    'browser.title': string;
    'browser.home': string;
    'browser.newFolder': string;
    'browser.folderName': string;
    'browser.createIn': string;
    'browser.untitledFolder': string;
    'browser.create': string;
    'browser.cancel': string;
    'browser.open': string;
    'browser.editPath': string;
    'browser.loading': string;
    'browser.truncated': string;
    'browser.showHidden': string;
};
/** Every key the dialog translates. */
export type DirectoryBrowserLocaleKey = keyof typeof zh;
/** English dictionary. */
export declare const en: Record<DirectoryBrowserLocaleKey, string>;
/** Japanese dictionary. */
export declare const ja: Record<DirectoryBrowserLocaleKey, string>;
/** Spanish dictionary. */
export declare const es: Record<DirectoryBrowserLocaleKey, string>;
/** French dictionary. */
export declare const fr: Record<DirectoryBrowserLocaleKey, string>;
/** German dictionary. */
export declare const de: Record<DirectoryBrowserLocaleKey, string>;
/** Russian dictionary. */
export declare const ru: Record<DirectoryBrowserLocaleKey, string>;
/** Portuguese dictionary. */
export declare const pt: Record<DirectoryBrowserLocaleKey, string>;
//# sourceMappingURL=locales.d.ts.map