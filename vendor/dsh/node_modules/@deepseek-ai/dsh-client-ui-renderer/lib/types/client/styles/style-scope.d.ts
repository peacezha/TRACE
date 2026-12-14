/** Native CSS preflight for stylesheets of packages opting into selector scoping. */
/**
 * Wrap a compiled stylesheet in one native scope, without publishing unverified rules in the destination.
 * @param doc - Destination document whose CSS parser must accept the scope.
 * @param owner - Package id carried by the marked module roots.
 * @param css - Original text produced by the module record.
 * @returns A single scoped rule containing the original stylesheet text.
 * @throws If the document cannot parse the scope or the stylesheet needs top-level imports or namespaces.
 */
export declare function scopeStylesheet(doc: Document, owner: string, css: string): string;
//# sourceMappingURL=style-scope.d.ts.map