/**
 * One provider's editor card, hand-written per adapter family: the primary
 * field is a single write-only **API key** input (the page never asks for an
 * environment-variable name — a typed key stores through `credentials/set`
 * under the profile's reference, deriving `<ROUTE>_API_KEY` when the profile
 * has none. The pi-ai profile records that derivation as `apiKeyEnv` only when
 * a key is entered; a blank key materializes a reference-free profile for
 * provider-native authentication);
 * the model catalog follows as its own section, shown unfolded, and the folded
 * Advanced settings section carries the per-family extras (`baseURL` and `retryPolicy`
 * for both families, and the display name and wire protocol of a pi-ai route
 * the adapter does not ship — the two fields the create card asked that route
 * for, editable here for the same reason). The actions stay at the scroll
 * edge of the settings page while the card is taller than the page. Apply
 * checks the card: a refused field is marked where it is, with its fold and
 * row unfolded and the keyboard moved to the first one, and nothing is
 * written; only a failure no field owns, such as a refused write, is reported
 * beside the actions.
 * Reasoning effort is deliberately absent: it is a per-MODEL capability, and
 * the models under one provider disagree about it, so a provider-scoped
 * control can only be set to a value some of them reject. The composer's
 * model picker offers each model its own levels; `cordis.patch.yml` keeps the
 * profile field for a deployment that knows its route. Everything else stays
 * owned by `cordis.patch.yml`. Profile edits land as minimal `settings.mutate`
 * path ops against the stored section — the card names only the fields it can
 * see instead of rebuilding the whole subtree from a partial descriptor.
 */
import type { ReactNode } from 'react';
import type { CredentialInfo, LlmNativeAuth, SettingsNamespaceView, SettingsPathOpView } from '@deepseek-ai/dsh-api-remotes/client';
import type { ModelsOperations } from './operations.ts';
import type { SettingsSchemaOperations } from './schema-operations.ts';
import type { en } from './locales.ts';
/** Props of {@link ProviderEditor}. */
export interface ProviderEditorProps {
    /** Provider route id. */
    provider: string;
    /** Display name for the card title. */
    displayName: string;
    /** Hide the title row: the add card renders its own provider select, and a provider row its own name. */
    hideTitle?: boolean;
    /**
     * Whether the adapter reports this route as hand-declared — absent from its
     * installed catalog. Such a route carries its own wire protocol, chosen when
     * it was created and editable here for the same reason; a catalog route's
     * models each carry theirs, so a route-level protocol there could only
     * override every one of them and the card does not offer it.
     */
    declared?: boolean;
    /** The owning namespace view (schema, layers, secrets). */
    namespace: SettingsNamespaceView;
    /**
     * Namespace of the adapter that serves the route, when it is not `namespace`: a pi-ai provider row holds its
     * profile in a namespace of its own, beside its adapter's.
     */
    adapterNs?: string;
    /** Settings-owned synchronous schema and immutable path operations. */
    schema: SettingsSchemaOperations;
    /** Path from the section root to this provider's profile. */
    settingsPath: readonly string[];
    /** The Host operations this card writes and interrogates through. */
    operations: ModelsOperations;
    /** Endpoint the route uses when its profile sets no `baseURL`; absent when the adapter reports none. */
    defaultBaseURL?: string;
    /** Environment variables used by the provider to construct its endpoint. */
    baseURLEnv?: readonly string[];
    /** Authentication the route performs when its profile names no credential reference; absent when the adapter reports none. */
    nativeAuth?: LlmNativeAuth;
    /** Redacted state of the profile's named credential reference, from the page snapshot. */
    credential?: CredentialInfo;
    /** Redacted checks for the profile's named reference or the provider's native variables. */
    credentialChecks?: Readonly<Record<string, CredentialInfo>>;
    /** Section copy. */
    t: (key: keyof typeof en) => string;
    /** Disable writes (read-only settings provider). */
    readOnly: boolean;
    /** Render only the credential field and actions, without provider settings. */
    credentialOnly?: boolean;
    /** Require a newly entered credential before this editor can submit. */
    credentialRequired?: boolean;
    /** Give the credential field initial focus when this editor mounts. */
    autoFocusCredential?: boolean;
    /** Override the dismiss action copy. */
    cancelLabelKey?: keyof typeof en;
    /** Override the idle commit action copy. */
    submitLabelKey?: keyof typeof en;
    /** Override the in-flight commit action copy. */
    submitBusyLabelKey?: keyof typeof en;
    /** Close the editor; `changed` reports whether an Apply committed. */
    onClose: (changed: boolean) => void;
    /** Called on a credential form submission before the save starts. */
    onSubmitCredential?: () => void;
    /**
     * Called once per change with whether the apply or the model list's
     * endpoint interrogation is in flight, so the owner can hold its surface
     * still.
     */
    onBusyChange?: (busy: boolean) => void;
}
/**
 * The minimal path ops carrying `after` over `before`, both as the card sees
 * them. Only keys the card observed are named; fields absent from both sides
 * produce no op, which is why edits are path-addressed rather than a rebuilt
 * section. Objects are diffed field by field, so an omitted field keeps the
 * value an unset restores from the inherited layer instead of a whole-object
 * set discarding it.
 * @param base - path of the edited subtree inside the user section.
 * @param before - the subtree as loaded, or undefined when it is new.
 * @param after - the subtree as edited.
 * @returns ordered set/unset ops; empty when nothing changed.
 */
export declare function pathOps(base: readonly string[], before: unknown, after: Record<string, unknown>): SettingsPathOpView[];
/**
 * Render one provider's editing card.
 * @param props - the addressed profile plus wire faces and copy.
 * @returns the editor card.
 */
export declare function ProviderEditor(props: ProviderEditorProps): ReactNode;
//# sourceMappingURL=ProviderEditor.d.ts.map