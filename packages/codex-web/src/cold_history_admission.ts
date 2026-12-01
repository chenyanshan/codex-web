export const MAX_ACTIVE_COLD_HISTORY_READS = 2;
export const MAX_QUEUED_COLD_HISTORY_READS = 4;
export const COLD_HISTORY_QUEUE_TIMEOUT_MS = 5_000;

export function busyHistory(): Error {
  return Object.assign(new Error('Session history is busy. Try again.'), {
    statusCode: 503, code: 'session_history_busy', retryable: true,
  });
}

interface Waiter {
  resolve(): void;
  reject(error: unknown): void;
  timeout: ReturnType<typeof setTimeout>;
}

/** A slot covers an actual provider read and construction of its projection. */
export class ColdHistoryAdmission {
  private active = 0;
  private rejected = 0;
  private readonly waiting = new Map<string, Waiter>();

  diagnostics() {
    return { active: this.active, queued: this.waiting.size, rejected: this.rejected };
  }

  async run<T>(key: string, build: (wasQueued: boolean) => Promise<T>): Promise<T> {
    const wasQueued = this.active >= MAX_ACTIVE_COLD_HISTORY_READS;
    if (wasQueued) await this.wait(key);
    else this.active += 1;
    try {
      return await build(wasQueued);
    } finally {
      const next = this.waiting.keys().next().value;
      if (next === undefined) this.active -= 1;
      else this.take(next)?.resolve();
    }
  }

  cancelWaiting(key: string, error: unknown): boolean {
    const waiter = this.take(key);
    if (!waiter) return false;
    waiter.reject(error);
    return true;
  }

  cancelAllWaiting(error: unknown): void {
    for (const key of this.waiting.keys()) this.cancelWaiting(key, error);
  }

  private wait(key: string): Promise<void> {
    if (this.waiting.size >= MAX_QUEUED_COLD_HISTORY_READS) {
      this.rejected += 1;
      return Promise.reject(busyHistory());
    }
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (this.cancelWaiting(key, busyHistory())) this.rejected += 1;
      }, COLD_HISTORY_QUEUE_TIMEOUT_MS);
      timeout.unref();
      this.waiting.set(key, { resolve, reject, timeout });
    });
  }

  private take(key: string): Waiter | undefined {
    const waiter = this.waiting.get(key);
    if (waiter) {
      this.waiting.delete(key);
      clearTimeout(waiter.timeout);
    }
    return waiter;
  }
}
