/** One directory row: a listed child or a breadcrumb ancestor. */
export interface DirectoryBrowserEntry {
    /** Row name; a root crumb carries its full path. */
    readonly name: string;
    /** Absolute path the owner's calls accept; the dialog never joins path segments itself. */
    readonly path: string;
    /** Whether the owner flags the entry hidden; hidden rows stay out of view until the operator reveals them. */
    readonly hidden: boolean;
}
/** One directory level and its ancestry, as the owner's `listDirectory` reports it. */
export interface DirectoryBrowserListing {
    /** Absolute path of the listed level. */
    readonly path: string;
    /**
     * The home directory, when the owner has one: inside it the breadcrumb starts at a Home crumb. Without it the full
     * ancestry shows, the root labeled by its own path.
     */
    readonly home?: string;
    /** Ancestors from the root through the listed level, inclusive. */
    readonly crumbs: readonly DirectoryBrowserEntry[];
    /** Child directories of the listed level. */
    readonly entries: readonly DirectoryBrowserEntry[];
    /** Whether the owner reported only the first part of `entries`; the dialog then shows the truncated status. */
    readonly truncated: boolean;
}
/** Localized copy of the browser dialog. */
export interface DirectoryBrowserLabels {
    /** Dialog title and accessible name. */
    readonly title: string;
    /** Breadcrumb name of the home directory. */
    readonly home: string;
    /** Dismiss action of the browser and of the create dialog. */
    readonly cancel: string;
    /** Confirm action of the browser. */
    readonly open: string;
    /** Accessible name and tooltip of the path editor. */
    readonly editPath: string;
    /** Status shown while a slow listing is in flight. */
    readonly loading: string;
    /** Status shown under a truncated level. */
    readonly truncated: string;
    /** Footer toggle that reveals hidden entries. */
    readonly showHidden: string;
}
/** Folder creation an owner offers: the call, and the copy of the New folder action and its create dialog. */
export interface DirectoryBrowserCreate {
    /**
     * Create one child directory under an existing parent and resolve its path. A rejection may carry
     * `{ rpcError: { message: string } }`; the create dialog prefers that Host business message over the ordinary
     * Error text.
     */
    readonly directory: (path: string, name: string) => Promise<string>;
    /** Localized copy of the action and the create dialog. */
    readonly labels: {
        /** New folder action, also the create dialog's title. */
        readonly newFolder: string;
        /** Accessible name of the folder-name input. */
        readonly folderName: string;
        /** Placeholder of the folder-name input. */
        readonly untitledFolder: string;
        /** Line under the create dialog's title, given the name of the folder that receives the new one. */
        readonly createIn: (name: string) => string;
        /** Confirm action of the create dialog. */
        readonly create: string;
    };
}
/** Owner-supplied browser props: browse calls, pick semantics, and copy. */
export interface DirectoryBrowserProps {
    /** Dialog visibility (owner-local; closed unmounts nothing but resets on reopen). */
    open: boolean;
    /**
     * List one directory level (absent path = the owner's starting level); the
     * signal aborts a superseded scan on the wire. A rejection may carry
     * `{ rpcError: { message: string } }`; the dialog prefers that Host
     * business message over the ordinary Error text.
     */
    listDirectory: (path?: string, signal?: AbortSignal) => Promise<DirectoryBrowserListing>;
    /** Folder creation; absent when the owner has no way to create directories, which hides the New folder action. */
    create?: DirectoryBrowserCreate;
    /** The operator confirmed a directory (the selection, else the listed level). */
    onOpen: (path: string) => void;
    /** Close without picking (mask, Escape, Cancel). */
    onClose: () => void;
    /** The owner's confirm is in flight: Open disables, the view freezes. */
    busy: boolean;
    /** Localized copy of the dialog. */
    labels: DirectoryBrowserLabels;
}
/**
 * Render the directory-browser dialog.
 * @param props - owner-controlled browser props.
 * @returns the dialog element (null while closed, via Modal).
 */
export declare function DirectoryBrowser({ open, listDirectory, create, onOpen, onClose, busy, labels }: DirectoryBrowserProps): import("react").JSX.Element | null;
//# sourceMappingURL=DirectoryBrowser.d.ts.map