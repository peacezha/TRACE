/** Credit introduction retains the action ordering selected on first entry. */
import type { Ref } from 'react';
import type { DesktopOnboardingProps } from './onboarding-contract.ts';
/** @param props - credit facts, localized content and recharge/navigation actions. @returns the credit step. */
export declare function OnboardingCreditStep({ t, locale, colorScheme, heading, busy, funded, canRecharge, onContinue, onRecharge, onLater }: Pick<DesktopOnboardingProps, 't' | 'locale' | 'colorScheme'> & {
    heading: Ref<HTMLHeadingElement>;
    busy: boolean;
    funded: boolean;
    canRecharge: boolean;
    onContinue: () => void;
    onRecharge: () => void;
    onLater: () => void;
}): import("react").JSX.Element;
//# sourceMappingURL=OnboardingCreditStep.d.ts.map