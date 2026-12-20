/**
 * Runs jobs one at a time (a model session runs one inference at a time) and lets the caller
 * cancel a job by id. A job cancelled while it is still waiting is skipped and never starts: the
 * text it was queued for is stale by then, and running it would cost seconds the next job needs.
 * A job that is already running gets its signal aborted.
 */
export class JobQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private readonly running = new Map<number, AbortController>();
  private readonly cancelled = new Set<number>();

  /** Queues `job`. It is not called when `cancel(id)` happens before its turn. */
  add(id: number, job: (signal: AbortSignal) => Promise<void>): void {
    this.tail = this.tail.then(async () => {
      if (this.cancelled.delete(id)) return;
      const controller = new AbortController();
      this.running.set(id, controller);
      try {
        await job(controller.signal);
      } catch {
        // A job reports its own failure. One that throws must not stop the jobs behind it.
      } finally {
        this.running.delete(id);
      }
    });
  }

  cancel(id: number): void {
    const controller = this.running.get(id);
    if (controller) controller.abort();
    else this.cancelled.add(id);
  }

  /** Resolves when everything queued so far has finished. For tests. */
  idle(): Promise<unknown> {
    return this.tail;
  }
}
