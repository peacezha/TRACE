import { type ReactNode } from 'react';
import type { ContextMenuTriggerProps } from '@deepseek-ai/dsh-client-ui-context-menu/client';
import type { PropsRenderSlots, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { OpenFileOptions, UseDisclosure } from '@deepseek-ai/dsh-client-ui-chat/client';
import type { MessageImageLoader } from '@deepseek-ai/dsh-client-ui-conversation/client';
import { type DiffCardModel } from '../models/diff-card-model.ts';
import { type ReadCardModel } from '../models/read-card-model.ts';
import type { ImageCardModel } from '../models/image-card-model.ts';
import { type SearchCardModel } from '../models/search-card-model.ts';
import { type TerminalCardModel } from '../models/terminal-card-model.ts';
import type { AskQuestionCardModel } from '../models/ask-question-card-model.ts';
import { type ToolRowFileTarget, type ToolRowState, type ToolRowVariant } from '../models/tool-call-model.ts';
import type { WebCardModelProps } from '../models/web-card-model.ts';
import { type ToolDetailsModel } from './ToolDetails.tsx';
export interface ToolRowProps {
    /** Subscribe here, where the row owns its expanded body. */
    useDisclosure: UseDisclosure;
    t: TranslateNS<'conversation'>;
    variant: ToolRowVariant;
    /** Wire tool name for tool-owned styling layered over the generic variant. */
    toolName?: string | undefined;
    icon: ReactNode;
    title: string;
    summary: string;
    /**
     * Trailing summary fragment rendered outside the ellipsized summary text, so
     * a narrow row clips the summary before this. Appears before diff totals
     * when both are present. null/absent omits this fragment. Error and stopped
     * rows omit both the suffix and diff totals.
     */
    summarySuffix?: string | null | undefined;
    /** Original argument JSON formatted only while the row is expanded. */
    bodyRaw?: string | null | undefined;
    /** Flattened result text for the expanded Output section; null/absent = no output section. */
    output?: string | null | undefined;
    /** Ask-user transcript card; card fields are mutually exclusive and replace text sections. */
    askQuestion?: AskQuestionCardModel | null | undefined;
    /**
     * First error line for rows without an exit status capsule; null/absent keeps
     * the ordinary summary. Rows with an exit capsule retain the command description.
     */
    errorSummary?: string | null | undefined;
    /** Terminal card; card fields are mutually exclusive and replace text sections. */
    terminal?: TerminalCardModel | null | undefined;
    /** Diff card with inline totals colored on header hover and while expanded. */
    diff?: DiffCardModel | null | undefined;
    read?: ReadCardModel | null | undefined;
    /**
     * Image-card material for a call whose result is an image (derived by
     * `imageCardModel`). Rendered through the `tool.call.images` slot, so the
     * tool layer never imports an attachment implementation nor handles URL
     * authorization.
     */
    image?: ImageCardModel | null | undefined;
    /**
     * Dispatch the image gallery through the tool-owned `tool.call.images`
     * slot, supplied by the toolview that owns this row together with the
     * Gateway-authorized loader.
     */
    renderSlot?: PropsRenderSlots<'tool.call.images'>['renderSlot'] | undefined;
    /** Gateway-authorized image URL loader for the gallery slot. */
    loadImage?: MessageImageLoader | undefined;
    search?: SearchCardModel | null | undefined;
    web?: WebCardModelProps | null | undefined;
    /** Read-only fields/list card derived from a successful recorded result. */
    details?: ToolDetailsModel | null | undefined;
    state: ToolRowState;
    /**
     * Recorded file target or a supported argument fallback. With onOpenFile,
     * the summary opens that path through the owner's file-preview callback.
     */
    filePath?: string | undefined;
    /** 1-based line the call was about; absent = open the file at its beginning. */
    filePathLine?: number | undefined;
    /** Open the path (already cwd-resolved), landing on `filePathLine` when given. */
    onOpenFile?: ((path: string, options?: OpenFileOptions) => void) | undefined;
    /** File gesture bindings supplied by the owning tool view. */
    fileContextMenuProps?: ContextMenuTriggerProps | undefined;
    /**
     * Files a patch row names. When onOpenFile is set, the row state is `ok`, and
     * at least one target has a `filePath`, each such target renders as its own
     * link in place of the summary text; otherwise the row shows `summary`.
     */
    fileTargets?: readonly ToolRowFileTarget[] | undefined;
    /** File gesture bindings for one `fileTargets` path, supplied by the owning tool view. */
    fileTargetContextMenuProps?: ((path: string) => ContextMenuTriggerProps) | undefined;
    /** URL gesture bindings supplied by the owning tool view. */
    urlContextMenuProps?: ContextMenuTriggerProps | undefined;
    /** Safe http(s) URL from tool args; when set, the summary renders as a link that opens it in a new tab. */
    href?: string | undefined;
    /**
     * Jump to this call in the trajectory view: a hover-revealed Inspect pill
     * over the expanded body. Absent = no affordance.
     */
    inspect?: (() => void) | undefined;
}
/**
 * Name a row state for the visually hidden label beside color-only running and settlement cues.
 * @param state - row lifecycle state.
 * @param t - conversation-namespace translator.
 * @returns the localized state, or null for a successful call.
 */
export declare function stateStatus(state: ToolRowState, t: TranslateNS<'conversation'>): string | null;
/**
 * Render one localized tool summary and lazily mounted result card.
 * Preparation retains the icon, title, and optional tool-name summary without disclosure.
 * @param props - tool state, summary, output, and navigation callbacks.
 * @returns the tool disclosure.
 */
export declare const ToolRow: import("react").MemoExoticComponent<({ t, variant, toolName, icon, title, summary, summarySuffix, bodyRaw, output, askQuestion, errorSummary, terminal, diff, read, image, renderSlot, loadImage, search, web, details, state, filePath, filePathLine, onOpenFile, fileContextMenuProps, urlContextMenuProps, fileTargets, fileTargetContextMenuProps, href, inspect, useDisclosure, }: ToolRowProps) => import("react").JSX.Element>;
//# sourceMappingURL=ToolRow.d.ts.map