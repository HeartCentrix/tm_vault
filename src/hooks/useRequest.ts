import { useEffect, useState } from 'react';

type Request<T> = (signal: AbortSignal) => Promise<T>;
type Result<T> = { request: Request<T>; revision: number; data?: T; error?: string };

/**
 * Pass a memoized request, or null when idle. Identity includes every input
 * that determines the result. A new request hides the old result on its
 * first render, even before the previous effect's cleanup runs.
 */
export function useRequest<T>(request: Request<T> | null, revision = 0) {
  const [result, setResult] = useState<Result<T> | null>(null);
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function run(load: Request<T>) {
      try {
        const data = await load(signal);
        if (!signal.aborted) setResult({ request: load, revision, data });
      } catch (reason) {
        if (!signal.aborted) setResult({
          request: load, revision, error: reason instanceof Error ? reason.message : String(reason),
        });
      }
    }
    void run(request);
    return () => controller.abort();
  }, [request, revision]);

  const current = result?.request === request && result.revision === revision ? result : null;
  return { data: current?.data, error: current?.error, loading: !!request && !current };
}
