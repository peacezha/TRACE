import type { Context } from '@deepseek-ai/cordis';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ToolCallViewProps } from '../../contract/slots.ts';
type SourceCodeRowProps = ToolCallViewProps & PropsLocale<'conversation'>;
/** Shows a program call's source code and output; the program call's header row shows its description. */
export declare function SourceCodeRow({ toolName, block, inspect, useDisclosure, t }: SourceCodeRowProps): import("react").JSX.Element;
/** Registers the source rows of the program tools. */
export declare const sourceCodeToolview: {
    name: string;
    inject: string[];
    apply(ctx: Context): void;
};
export {};
//# sourceMappingURL=source-code-row.d.ts.map