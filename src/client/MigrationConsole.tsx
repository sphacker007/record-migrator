import { useCallback, useEffect, useState } from 'react';

interface Checkpoint {
  lastId: string | null;
  batches: number;
  scanned: number;
  written: number;
  conflicts: number;
  skippedNewer: number;
  failed: number;
}

interface Status {
  counts: Record<string, number>;
  total: number;
  checkpoint: Checkpoint | null;
  done?: boolean;
}

const CURRENT = [1, 2, 3, 4];

async function readJson(res: Response): Promise<Status> {
  if (!res.ok) throw new Error(`request failed: ${res.status}`);
  return (await res.json()) as Status;
}

export function MigrationConsole({ batchSize = 100 }: { batchSize?: number }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/admin/migrations/status')
      .then(readJson)
      .then((s) => !cancelled && setStatus(s))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, []);

  const runBatch = useCallback(async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/migrations/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchSize, maxBatches: 1 }),
      });
      const next = await readJson(res);
      setStatus((prev) => ({ ...prev, ...next }) as Status);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  }, [batchSize]);

  if (!status) return <p>{error ?? 'Loading migration status...'}</p>;
  const newer = Object.entries(status.counts)
    .filter(([v]) => Number(v) > 4)
    .reduce((sum, [, n]) => sum + n, 0);
  const cp = status.checkpoint;

  return (
    <section aria-label="Migration console">
      <h2>Schema versions</h2>
      {CURRENT.map((v) => {
        const n = status.counts[String(v)] ?? 0;
        return (
          <div key={v} className="bar-row">
            <label htmlFor={`bar-v${v}`}>v{v}</label>
            <meter
              id={`bar-v${v}`}
              aria-label={`v${v} documents`}
              min={0}
              max={status.total}
              value={n}
            />
            <span data-testid={`count-v${v}`}>{n}</span>
          </div>
        );
      })}
      <p>Written by a newer app (left untouched): {newer}</p>
      <p>
        Checkpoint: {cp?.lastId ?? 'not started'}
        {cp && ` (batch ${cp.batches}, ${cp.written} written, ${cp.conflicts} conflicts)`}
      </p>
      <button type="button" onClick={runBatch} disabled={running}>
        Run batch
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
