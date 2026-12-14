import type { Context as ClientContext } from '@deepseek-ai/cordis';
export type { SidebarFilesKey } from './locales.ts';
export type { DirLevel, FilesPaneState, FilesSearchResult, FilesSearchState, FilesState, FilesTreeState, LevelState } from './store.ts';
export type { FilesInjected, ListWorkspaceDirectory, WorkspaceFilesListRemote } from './face.ts';
export type { SearchWorkspace, WorkspaceFilesSearchRemote, WorkspaceSearchAnswer, WorkspaceSearchRequest } from './search-workspace.ts';
export type { SearchMatch } from './search-tree.ts';
export type { ExclusionRule, WorkspaceSearchPreferences } from './search-rules.ts';
export type { FilesBodyProps } from './FilesBody.tsx';
export type { TreeEntry, TreeEntryMeta, TreeEntryKind, TreeDirectoryState, FileTreeInput } from './FileTree.tsx';
export type { FileNavigatorInput } from './FileNavigator.tsx';
export type { NavigatorToggleInput } from './NavigatorToggle.tsx';
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
    interface SlotMap {
        /** Workspace directory actions after the `files` page's reload control. */
        'sidebar.right.tab.files.actions': {
            kind: 'list';
            scope: 'session';
            owner: {
                /** Absolute directory path displayed by the file tree. */
                readonly absolutePath: string;
            };
        };
    }
}
declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
    interface SidebarRightTabParamsMap {
        /**
         * Where the `files` page opens: the directory its tree expands to, marks,
         * and scrolls into view, so a link to a folder lands on that folder.
         * Omitted, the page shows its tree as the pane left it.
         */
        files: {
            /** Absolute path of the directory to reveal, or one resolved against the Session's working directory. */
            readonly path?: string;
        };
    }
}
/**
 * Required browser services: the tab registry, the keyed seat, the Remote
 * carrier and its namespace, and copy.
 */
export declare const inject: string[];
/**
 * Client plugin body: register the type, its shortcut, its dictionaries, the
 * navigator and toggle Factories, the page body, and its
 * chip title.
 * @param ctx - client root context carrying the registry, the slots, and the Remote face.
 */
export declare function apply(ctx: ClientContext): void;
//# sourceMappingURL=index.d.ts.map