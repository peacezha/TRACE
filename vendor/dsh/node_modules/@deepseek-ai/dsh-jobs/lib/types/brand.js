/** Job identities and compatibility constructors, independent of the registry implementation. */
/**
 * Brand a string as a {@link JobId}.
 * @param id - the raw job-id string (the registry generates 16 UUID hex characters after the kind).
 * @returns the same string, branded; no validation is performed.
 */
export function JobId(id) {
    return id;
}
//# sourceMappingURL=brand.js.map