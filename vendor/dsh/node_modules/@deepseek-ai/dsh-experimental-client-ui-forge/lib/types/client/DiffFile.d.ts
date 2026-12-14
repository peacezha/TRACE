/**
 * One file of the changes view: a sticky header with the path, badges, line
 * counts, the writes of a local scope, the viewed mark, and file actions, then its hunks unified or side by side with the
 * unchanged lines between them collapsed into rows that expand them. A section
 * draws and highlights its lines once it comes within reach of the scrollport;
 * it redraws only when its own props change.
 */
import { type CSSProperties, type ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ForgeDiffFile } from '../types.ts';
import { type GapExpansion, type GapReveal } from './diff-rows.ts';
import { type FileThreads } from './ReviewThreads.tsx';
import { type ReviewActions } from './ReviewComposer.tsx';
import type { LocalWriteKind } from './local-writes.ts';
import type { ForgePanelKey, NS } from './locales.ts';
import type { ViewedState } from './viewed-files.ts';
import type { SectionReach } from './section-reach.ts';
import type { SourcedAnnotation } from './annotations.ts';
type Translate = PropsLocale<typeof NS>['t'];
/** One action of a file's menu. */
export interface DiffFileAction {
    /** Dictionary key of the row label. */
    readonly label: ForgePanelKey;
    /** Runs the action. */
    readonly run: () => void;
    /** Whether the row starts a new group of the menu. */
    readonly separated?: boolean | undefined;
    /** Whether the row cannot be activated now. */
    readonly disabled?: boolean | undefined;
}
/** New side of a file: its lines once read, `loading` while a read runs, or undefined before any. */
export type DiffFileText = readonly string[] | 'loading' | undefined;
/**
 * What every file section of one changes view calls. The view passes the same
 * object on every render, so a section redraws only when its own values change.
 */
export interface DiffFileHandlers {
    /** Expand or collapse a file. */
    readonly toggle: (file: ForgeDiffFile) => void;
    /** Show a large file anyway. */
    readonly reveal: (path: string) => void;
    /** Show more of one gap of a file. */
    readonly expand: (file: ForgeDiffFile, index: number, expansion: GapExpansion) => void;
    /** Read a file's new side ahead of any expansion, for highlighting rows after its collapsed lines; a source may ignore it. */
    readonly readContext: (file: ForgeDiffFile) => void;
    /** Mark a file viewed, which also collapses it, or clear the mark. */
    readonly view: (file: ForgeDiffFile, viewed: boolean) => void;
    /** Stage or unstage the file, or ask to restore it. */
    readonly write: (file: ForgeDiffFile, kind: LocalWriteKind) => void;
    /** Rows of a file's menu, read whenever the menu draws. */
    readonly actions: (file: ForgeDiffFile) => readonly DiffFileAction[];
    /** Receive a file's section element, which scrolling to the file targets, or null once it unmounts. */
    readonly section: (path: string, element: HTMLElement | null) => void;
    /** Show a file's next unresolved host thread in display order after the last one shown, or its first. */
    readonly nextThread: (path: string) => void;
    /** Tells each expanded section when it comes within reach of the scrollport, which draws its lines. */
    readonly reach: SectionReach;
    /** Draw the content of one line annotation through its source's `forge.diff.line.annotation` entry. */
    readonly annotation: (path: string, item: SourcedAnnotation) => ReactNode;
    /** Draw the plugin rows of a file's menu through `forge.changes.file.menu`. */
    readonly fileMenu: (file: ForgeDiffFile, dismiss: () => void) => ReactNode;
    /** Show the hunks the chosen lens folds in a file. */
    readonly unfold: (path: string) => void;
}
/** Props of one file section. */
export interface DiffFileProps {
    /** Whether the owning tab is visible and may show temporary menus. */
    readonly visible: boolean;
    /** Comment destinations and the source being reviewed. */
    readonly review?: ReviewActions | undefined;
    /** The file and its hunks. */
    readonly file: ForgeDiffFile;
    /** Whether the section shows its lines. */
    readonly expanded: boolean;
    /** Whether the file shows the large-file notice instead of its lines until revealed. */
    readonly large: boolean;
    /** Whether the user revealed a large file. */
    readonly revealed: boolean;
    /** The file's new side, which supplies collapsed unchanged lines. */
    readonly text: DiffFileText;
    /** The lines each expanded gap shows, by gap index. */
    readonly open: ReadonlyMap<number, GapReveal>;
    /** Whether deletions and additions show in two columns; a file with only additions or only deletions keeps one. */
    readonly split: boolean;
    /** Whether long lines wrap. */
    readonly wrap: boolean;
    /** Badge text after the path, or empty for none. */
    readonly badge: string;
    /** The letter a narrow view draws in place of the badge text, or empty without a badge. */
    readonly badgeLetter: string;
    /** Hover text of the path: both paths of a renamed file, else the path. */
    readonly tooltip: string;
    /** Whether the reader marked this change viewed, or marked an earlier change of the file. */
    readonly viewed: ViewedState;
    /** Tooltip of the viewed mark: where marks are kept, or why the mark cannot change now. */
    readonly viewedNote: string;
    /** Whether the mark cannot change now, while its write is in flight or the host's marks could not be read. */
    readonly viewedDisabled: boolean;
    /**
     * The local scope whose writes the header offers: staging and restoring for `unstaged`, unstaging for `staged`;
     * undefined offers none.
     */
    readonly writes?: 'unstaged' | 'staged' | undefined;
    /** Whether the header's writes wait for a write in flight or a reread of the scope. */
    readonly writing?: boolean | undefined;
    /** Review threads of the file from the code host, or undefined while none are read; the view keeps their identity. */
    readonly threads?: FileThreads | undefined;
    /** Whether the section draws its lines at once, as the target of a thread jump, whose card must exist to be centered. */
    readonly drawNow?: boolean | undefined;
    /** Line annotations of the file in stacking order, or undefined for none; the view keeps their identity. */
    readonly annotations?: readonly SourcedAnnotation[] | undefined;
    /** Most annotations the file shows, the rest counted below them, or undefined to show none while the limit is unknown. */
    readonly annotationLimit?: number | undefined;
    /** Indexes of the hunks the chosen lens folds with the lens's title, or undefined for none; the view keeps their identity. */
    readonly folded?: {
        readonly hunks: ReadonlySet<number>;
        readonly lens: string;
    } | undefined;
    /** Actions shared by every section of the view. */
    readonly handlers: DiffFileHandlers;
    /** Forge panel copy. */
    readonly t: Translate;
}
/** The line counts {@link Counts} draws for one file. */
type CountedFile = Pick<ForgeDiffFile, 'additions' | 'deletions' | 'binary'>;
/** The width {@link Counts} reads from the nearest ancestor that sets it, in `ch` of the counts' monospace font. */
export type CountsColumn = CSSProperties & {
    '--forge-deleted-width': string;
};
/**
 * Size the deleted count of a list of files to the list's widest `−N`. The counts end at a row's trailing edge, so
 * with one width for the deleted count every row under the element that takes the style also ends its added count on
 * one edge.
 * @param files - every file the list can show.
 * @returns the style for the list's container.
 */
export declare function countsColumn(files: readonly CountedFile[]): CountsColumn;
/**
 * Render added and deleted line counts, or the binary label for binary content. Under a container styled with
 * {@link countsColumn}, the deleted count fills that width from the trailing edge.
 * @param props - the counts and copy.
 * @returns the counts.
 */
export declare function Counts({ file, t }: {
    readonly file: CountedFile;
    readonly t: Translate;
}): ReactNode;
/**
 * Render one file of a diff. Until the section first comes within reach of the scrollport or a thread jump targets it,
 * an expanded file that draws lines shows a box of about their height instead.
 * @param props - the file, its section and gap state, layout choices, shared actions, and copy.
 * @returns the file section.
 */
declare function DiffFileSection(props: DiffFileProps): ReactNode;
/** One file of a diff, redrawn only when its props change. */
export declare const DiffFile: import("react").MemoExoticComponent<typeof DiffFileSection>;
export {};
//# sourceMappingURL=DiffFile.d.ts.map