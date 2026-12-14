var __runInitializers = (this && this.__runInitializers) || function (thisArg, initializers, value) {
    var useValue = arguments.length > 2;
    for (var i = 0; i < initializers.length; i++) {
        value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
    }
    return useValue ? value : void 0;
};
var __esDecorate = (this && this.__esDecorate) || function (ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
    function accept(f) { if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected"); return f; }
    var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
    var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
    var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
    var _, done = false;
    for (var i = decorators.length - 1; i >= 0; i--) {
        var context = {};
        for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
        for (var p in contextIn.access) context.access[p] = contextIn.access[p];
        context.addInitializer = function (f) { if (done) throw new TypeError("Cannot add initializers after decoration has completed"); extraInitializers.push(accept(f || null)); };
        var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
        if (kind === "accessor") {
            if (result === void 0) continue;
            if (result === null || typeof result !== "object") throw new TypeError("Object expected");
            if (_ = accept(result.get)) descriptor.get = _;
            if (_ = accept(result.set)) descriptor.set = _;
            if (_ = accept(result.init)) initializers.unshift(_);
        }
        else if (_ = accept(result)) {
            if (kind === "field") initializers.unshift(_);
            else descriptor[key] = _;
        }
    }
    if (target) Object.defineProperty(target, contextIn.name, descriptor);
    done = true;
};
/** Native desktop file operations after verification through the Host filesystem. */
import { hostname } from 'node:os';
import { resolve } from 'node:path';
import { canOpenNativePath, nativeFileManager, nativeFileApplications, openNativeFileApplication, openNativeAssociatedPath, revealNativePath } from '@deepseek-ai/dsh-native-command';
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
/** Verified open, reveal, and file-association queries on the Host desktop. */
let DesktopFiles = (() => {
    let _classSuper = TypertRemoteService;
    let _instanceExtraInitializers = [];
    let _canOpen_decorators;
    let _open_decorators;
    let _applications_decorators;
    return class DesktopFiles extends _classSuper {
        static {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _canOpen_decorators = [Remote];
            _open_decorators = [Remote];
            _applications_decorators = [Remote];
            __esDecorate(this, null, _canOpen_decorators, { kind: "method", name: "canOpen", static: false, private: false, access: { has: obj => "canOpen" in obj, get: obj => obj.canOpen }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _open_decorators, { kind: "method", name: "open", static: false, private: false, access: { has: obj => "open" in obj, get: obj => obj.open }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _applications_decorators, { kind: "method", name: "applications", static: false, private: false, access: { has: obj => "applications" in obj, get: obj => obj.applications }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(this, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        }
        static inject = ['fs'];
        openPath = __runInitializers(this, _instanceExtraInitializers);
        fileApplications;
        openFileApplication;
        revealPath;
        canOpenPath;
        /**
         * @param ctx - Host context carrying the composed filesystem.
         * @param config - optional deployment override for desktop opener detection.
         * @param internals - native command implementations.
         */
        constructor(ctx, config, internals = {}) {
            super(ctx, 'desktopFiles');
            this.fileApplications = internals.fileApplications ?? nativeFileApplications;
            this.openFileApplication = internals.openFileApplication ?? openNativeFileApplication;
            this.openPath = internals.openPath ?? openNativeAssociatedPath;
            this.revealPath = internals.revealPath ?? revealNativePath;
            this.canOpenPath = internals.canOpenPath
                ?? (() => config.nativeOpen ?? (internals.openPath !== undefined || canOpenNativePath()));
        }
        /**
         * Report whether this deployment can hand a Host path to a native desktop.
         * @returns true when the matching open operation is available.
         */
        canOpen() {
            return this.canOpenPath();
        }
        /**
         * Describe the serving desktop for authenticated file-action routes.
         * @returns Host name, configured availability, and platform-specific file-manager behavior.
         */
        hostDesktop() {
            const fileManager = nativeFileManager();
            return { name: hostname(), available: fileManager !== null && this.canOpenPath(), fileManager };
        }
        /**
         * Verify one path through the composed filesystem and open it on the Host desktop.
         * @param request - Host path, already resolved by a Session-aware caller, and the requested action.
         * @param signal - caller lifetime; abort terminates the native command.
         * @returns confirmation after the native opener accepts the path.
         * @throws RemoteError when the request is invalid, has no verified Host mapping, is cancelled, or the opener fails.
         */
        async open(request, signal) {
            try {
                const path = await this.verifyDesktopPath(request.path, signal);
                if (request.action === 'reveal')
                    await this.revealPath(path, signal);
                else if (request.application !== undefined)
                    await this.openFileApplication(path, request.application, signal);
                else
                    await this.openPath(path, signal);
                return { opened: true };
            }
            catch (error) {
                if (signal.aborted)
                    throw new RemoteError('gateway/cancelled', 'path open was aborted', {});
                if (error instanceof RemoteError)
                    throw error;
                throw new RemoteError('gateway/internal', 'path open failed', {}, { cause: error });
            }
        }
        /**
         * Query current file handlers on the serving desktop.
         * @param request - file path in Host filesystem syntax.
         * @param signal - caller lifetime, propagated to filesystem and desktop queries.
         * @returns OS application names, icons, and default selection; empty when desktop opening is unavailable.
         * @throws RemoteError when the path is invalid, the query is cancelled, or native discovery fails.
         */
        async applications(request, signal) {
            if (!this.canOpenPath())
                return [];
            try {
                const path = await this.verifyDesktopPath(request.path, signal);
                return await this.fileApplications(path, signal);
            }
            catch (error) {
                if (signal.aborted)
                    throw new RemoteError('gateway/cancelled', 'application query was aborted', {});
                if (error instanceof RemoteError)
                    throw error;
                throw new RemoteError('gateway/internal', 'file application query failed', {}, { cause: error });
            }
        }
        async verifyDesktopPath(path, signal) {
            if (path.length === 0)
                throw new RemoteError('gateway/bad-request', 'A non-empty file path is required', {});
            signal.throwIfAborted();
            const hostPath = resolve(path);
            const { fs } = this.ctx;
            const mapped = fs.processPathFromHostPath(hostPath);
            if (mapped === undefined || fs.processPath(await fs.resolve(mapped, { signal })) !== hostPath) {
                throw new RemoteError('gateway/bad-request', 'Path has no verified Host path', {});
            }
            signal.throwIfAborted();
            return hostPath;
        }
    };
})();
export { DesktopFiles };
//# sourceMappingURL=desktop-files.js.map