/** Opt-in new file preview: a General settings switch replaces the Code renderer's body with a read-only CodeMirror editor. */
import type { Context } from '@deepseek-ai/cordis';
import type { SyncedConfigRef } from '@deepseek-ai/dsh-client-config/types';
/**
 * Register the settings switch, and while the synced field is on, the editor body under the Code renderer's key and
 * its find shortcut. The Code renderer's metadata, viewer-menu entry, and default body stay unchanged.
 * @param ctx - owning plugin context.
 * @param newFilePreview - this package's synced `newFilePreview` field; the switch writes it through the settings form.
 */
export declare function apply(ctx: Context, newFilePreview: SyncedConfigRef<boolean | undefined>): void;
//# sourceMappingURL=index.d.ts.map