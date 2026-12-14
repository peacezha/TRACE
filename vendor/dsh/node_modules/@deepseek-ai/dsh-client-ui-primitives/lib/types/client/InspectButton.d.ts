/** Props of {@link InspectButton}. */
export interface InspectButtonProps {
    /** Localized action label. */
    label: string;
    /** Open the owning row's inspector record. */
    onClick: () => void;
    /** Placement class from the owning row. */
    className?: string | undefined;
}
/**
 * Render the in-flow pill that opens a process row's inspector record. It
 * stays hidden until a `[data-inspect-scope]` ancestor is hovered or
 * the button has keyboard focus; touch-only devices always show it.
 * @param props - Label, action and placement class.
 * @returns the inspect button.
 */
export declare function InspectButton({ label, onClick, className }: InspectButtonProps): import("react").JSX.Element;
//# sourceMappingURL=InspectButton.d.ts.map