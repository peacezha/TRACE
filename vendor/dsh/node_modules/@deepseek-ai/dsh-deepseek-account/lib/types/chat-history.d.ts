import type { ChatHistoryExport, ChatHistoryExportRequestOutcome } from './types.ts';
/**
 * Ask the server to start a chat-history export for one captured account credential.
 * @param origin - Harness API origin serving the export.
 * @param token - captured account grant.
 * @param signal - credential lifetime, caller cancellation, and request timeout.
 * @param headers - deployment and client identity headers.
 * @returns what the server answered; HTTP failures and undocumented business codes reject.
 */
export declare function requestExport(origin: string, token: string, signal: AbortSignal, headers: Record<string, string>): Promise<ChatHistoryExportRequestOutcome>;
/**
 * Read the latest chat-history export task of one captured account credential.
 * @param origin - Harness API origin serving the export.
 * @param token - captured account grant.
 * @param signal - credential lifetime, caller cancellation, and request timeout.
 * @param headers - deployment and client identity headers.
 * @param allowLoopbackHttp - accept a loopback HTTP download link, for the development Mock.
 * @returns the task; HTTP failures, undocumented business codes, and malformed tasks reject.
 */
export declare function readExport(origin: string, token: string, signal: AbortSignal, headers: Record<string, string>, allowLoopbackHttp: boolean): Promise<ChatHistoryExport>;
//# sourceMappingURL=chat-history.d.ts.map