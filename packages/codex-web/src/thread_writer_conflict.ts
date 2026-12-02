export const THREAD_WRITER_CONFLICT = 'thread_writer_conflict';
export const THREAD_WRITER_CONFLICT_MESSAGE = 'This session is still in use by another Codex process. Wait for it to finish, then retry.';

export function isThreadWriterConflictMessage(message: unknown, threadId: string): boolean {
  return Boolean(threadId) && message === `thread ${threadId} already has an active writer`;
}
