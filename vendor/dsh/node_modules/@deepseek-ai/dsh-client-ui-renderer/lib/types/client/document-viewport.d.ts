/** Observable layout viewport of the document that contains the application root. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client';
/** Layout viewport dimensions in CSS pixels, excluding scrollbars. */
export interface DocumentViewport {
    readonly width: number;
    readonly height: number;
}
/**
 * Bind the complete viewport snapshot to the mount's zero-argument standard prop.
 * @param page - Document of this application mount.
 * @returns Hook that reads the current width and height together.
 */
export declare function bindDocumentViewport(page: Document): () => DocumentViewport;
/**
 * Read the current dimensions even between subscribers; unchanged dimensions keep the snapshot identity.
 * @param page - Document of this application mount. A detached document has no resize events.
 * @returns Source invalidated by that window's native resize events.
 */
export declare function documentViewport(page: Document): HostObservable<DocumentViewport>;
//# sourceMappingURL=document-viewport.d.ts.map