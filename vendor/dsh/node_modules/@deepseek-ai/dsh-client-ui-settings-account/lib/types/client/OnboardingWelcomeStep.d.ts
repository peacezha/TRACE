/** Welcome page with a required explicit start. */
import type { Ref } from 'react';
import type { DesktopOnboardingProps } from './onboarding-contract.ts';
/** @param props - localized content, focus target and navigation. @returns the welcome step. */
export declare function OnboardingWelcomeStep({ t, locale, colorScheme, heading, busy, onStart }: Pick<DesktopOnboardingProps, 't' | 'locale' | 'colorScheme'> & {
    heading: Ref<HTMLHeadingElement>;
    busy: boolean;
    onStart: () => void;
}): import("react").JSX.Element;
//# sourceMappingURL=OnboardingWelcomeStep.d.ts.map