/** React-free Client Workspace service and command facade. */
import { Service } from '@deepseek-ai/cordis';
/** Structured create failure for callers that distinguish Host business errors. */
export class WorkspaceCreateError extends Error {
    rpcError;
    name = 'WorkspaceCreateError';
    /** @param rpcError - Host business or folded carrier failure. */
    constructor(rpcError) {
        super(`workspace create failed: ${rpcError.code}: ${rpcError.message}`);
        this.rpcError = rpcError;
    }
}
/**
 * Archive failed on the Host. `rpcError.code` distinguishes the active-session
 * refusals (`workspace/session-active` for one Session and
 * `workspace/sessions-active` for a Workspace's Sessions, whose details name
 * what still runs) from a missing Session or Workspace and a carrier fault.
 */
export class WorkspaceArchiveError extends Error {
    rpcError;
    name = 'WorkspaceArchiveError';
    /** @param rpcError - Host business or folded carrier failure. */
    constructor(rpcError) {
        super(`workspace session archive failed: ${rpcError.code}: ${rpcError.message}`);
        this.rpcError = rpcError;
    }
}
/** Owns the bare Workspace snapshot and Workspace-only commands. */
export class WorkspaceController extends Service {
    model;
    list;
    /**
     * @param ctx - Client root Context.
     * @param model - Remote-backed Workspace state model.
     */
    constructor(ctx, model) {
        super(ctx, 'workspaces');
        this.model = model;
        this.list = model;
    }
    async create(input) {
        const result = await this.model.create(input);
        if (!result.ok)
            throw new WorkspaceCreateError(result.error);
        return result.value.workspace;
    }
    async initializeDefault(signal) {
        const result = await this.model.initializeDefault(signal);
        if (!result.ok)
            throw new WorkspaceCreateError(result.error);
        return result.value?.workspace;
    }
    async rename(workspaceId, title) {
        const result = await this.model.rename(workspaceId, title);
        if (!result.ok)
            throw commandError('rename', result.error);
        return result.value.workspace;
    }
    async delete(workspaceId) {
        const result = await this.model.delete(workspaceId);
        if (!result.ok)
            throw commandError('delete', result.error);
    }
    async insertBefore(workspaceId, beforeWorkspaceId) {
        const result = await this.model.insertBefore(workspaceId, beforeWorkspaceId);
        if (!result.ok)
            throw commandError('reorder', result.error);
    }
    async archiveSession(sessionId, options = {}) {
        const result = await this.model.archiveSession(sessionId, options);
        if (!result.ok)
            throw new WorkspaceArchiveError(result.error);
    }
    async unarchiveSession(sessionId) {
        const result = await this.model.unarchiveSession(sessionId);
        if (!result.ok)
            throw commandError('session unarchive', result.error);
    }
    async archiveAllSessions(workspaceId) {
        const result = await this.model.archiveAllSessions(workspaceId);
        if (!result.ok)
            throw new WorkspaceArchiveError(result.error);
        return result.value.newlyArchivedSessionIds;
    }
    async pinSession(sessionId) {
        const result = await this.model.pinSession(sessionId);
        if (!result.ok)
            throw commandError('session pin', result.error);
    }
    async unpinSession(sessionId) {
        const result = await this.model.unpinSession(sessionId);
        if (!result.ok)
            throw commandError('session unpin', result.error);
    }
    async insertSessionBefore(workspaceId, sessionId, beforeSessionId) {
        const result = await this.model.insertSessionBefore(workspaceId, sessionId, beforeSessionId);
        if (!result.ok)
            throw commandError('move', result.error);
        return result.value.workspace;
    }
}
function commandError(operation, failure) {
    return new Error(`workspace ${operation} failed: ${failure.code}: ${failure.message}`);
}
//# sourceMappingURL=service.js.map