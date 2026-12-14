/** Header row of a program call: what its sub-calls do, their count, and its description, above the rows it discloses. */
import { type ReactNode } from 'react';
import type { ToolCallBlock } from '@deepseek-ai/dsh-client-ui-chat/client';
import { type ToolRowProps } from './ToolRow.tsx';
type ProgramCallRowProps = Pick<ToolRowProps, 't'> & {
    /** Wire name of the program tool. */
    readonly toolName: string;
    readonly block: ToolCallBlock;
    /** Whether this row shows its nested rows. */
    readonly expanded: boolean;
    /** Whether the reader can close this row; Verbose work details shows it open without a toggle. */
    readonly collapsible: boolean;
    /** Opens or closes this row. */
    readonly onToggle: () => void;
    /** The program source row and the sub-call rows, mounted only while this row is open. */
    readonly children: ReactNode;
};
/**
 * Render the row that names a program call and discloses its nested rows.
 * A call with sub-calls is titled by the activity they share, with that activity's icon, or by
 * the generic tool title when they share none; several sub-calls append their count to that
 * title as text ("×3"), and the description follows. A call without sub-calls is titled by its
 * description, or by the generic tool title when it is Auto-denied or the description has not
 * arrived. A failed or interrupted call shows that state last, and an Auto-denied call the denial.
 * Preparation has no disclosure.
 * @param props - Program call stage, open state, and the nested rows.
 * @returns The header row with its nested rows while open.
 */
export declare function ProgramCallRow({ t, toolName, block, expanded, collapsible, onToggle, children }: ProgramCallRowProps): import("react").JSX.Element;
export {};
//# sourceMappingURL=ProgramCallRow.d.ts.map