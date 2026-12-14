/** Standalone command identities and compatibility constructors, without Cordis registration effects. */
/**
 * Brand a plugin-namespaced command definition identity.
 * @param id - stable identity chosen by the registering plugin.
 * @returns the same string, branded; no validation is performed.
 */
export function CommandDefinitionId(id) {
    return id;
}
/**
 * Brand a string as a {@link CommandId}.
 * @param id - the executor-minted pairing id.
 * @returns the same string, branded; no validation is performed.
 */
export function CommandId(id) {
    return id;
}
//# sourceMappingURL=brand.js.map