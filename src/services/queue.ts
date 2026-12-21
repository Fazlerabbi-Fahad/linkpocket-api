type Job = (signal: AbortSignal) => Promise<void>;

/**
 * A small in-process job queue with a concurrency limit and a timeout per job.
 * Waiting jobs are lost on restart; the caller is responsible for re-adding them.
 */
export function createQueue({ concurrency, timeoutMs, maxWaiting = 1_000 }: { concurrency: number; timeoutMs: number; maxWaiting?: number }) {
  const waiting = new Map<string, { job: Job; onError: (error: unknown) => unknown }>();
  let running = 0;
  let idle: (() => void)[] = [];

  async function run(job: Job, onError: (error: unknown) => unknown) {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        job(controller.signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error("Job timed out"));
          }, timeoutMs);
        }),
      ]);
    } catch (error) {
      try {
        await onError(error);
      } catch (inner) {
        console.error("[queue] error handler failed", inner);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  function next() {
    while (running < concurrency && waiting.size) {
      const [key, entry] = waiting.entries().next().value!;
      waiting.delete(key);
      running++;
      void run(entry.job, entry.onError).finally(() => {
        running--;
        next();
      });
    }
    if (!running && !waiting.size) {
      idle.forEach((resolve) => resolve());
      idle = [];
    }
  }

  return {
    /** A job already waiting under the same key is not added twice. False if the queue is full. */
    push(key: string, job: Job, onError: (error: unknown) => unknown): boolean {
      if (waiting.has(key)) return true;
      if (waiting.size >= maxWaiting) return false;
      waiting.set(key, { job, onError });
      next();
      return true;
    },
    onIdle: () => new Promise<void>((resolve) => (running || waiting.size ? idle.push(resolve) : resolve())),
  };
}
