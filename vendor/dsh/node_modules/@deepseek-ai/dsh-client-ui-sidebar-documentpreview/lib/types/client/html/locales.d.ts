/** Locale-owned HTML implementation name and iframe status text. */
export declare const zh: {
    title: string;
    frame: string;
    loading: string;
    failed: string;
};
/** HTML renderer dictionary keys. */
export type HtmlPreviewKey = keyof typeof zh;
/** English dictionary with the same keys as the Chinese dictionary. */
export declare const en: {
    title: string;
    frame: string;
    loading: string;
    failed: string;
};
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
    interface LocaleNamespaceMap {
        /** HTML preview selection and status text. */
        documentHtml: HtmlPreviewKey;
    }
}
/** Japanese copy, checked against the English keys. */
export declare const ja: {
    title: string;
    frame: string;
    loading: string;
    failed: string;
};
/** Spanish dictionary, checked against the English keys. */
export declare const es: {
    title: string;
    frame: string;
    loading: string;
    failed: string;
};
/** French dictionary, checked against the English keys. */
export declare const fr: {
    title: string;
    frame: string;
    loading: string;
    failed: string;
};
/** German dictionary, checked against the English keys. */
export declare const de: {
    title: string;
    frame: string;
    loading: string;
    failed: string;
};
/** Russian dictionary, checked against the English keys. */
export declare const ru: {
    title: string;
    frame: string;
    loading: string;
    failed: string;
};
/** Portuguese dictionary, checked against the English keys. */
export declare const pt: {
    title: string;
    frame: string;
    loading: string;
    failed: string;
};
//# sourceMappingURL=locales.d.ts.map