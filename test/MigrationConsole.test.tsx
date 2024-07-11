// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MigrationConsole } from '../src/client/MigrationConsole.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reply = (body: unknown, ok = true) => ({
  ok,
  status: ok ? 200 : 500,
  json: async () => body,
});

describe('MigrationConsole', () => {
  it('shows four version bars and posts one batch of 100 when Run batch is clicked', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        reply({
          counts: { '1': 400, '2': 400, '3': 300, '4': 94, '5': 6 },
          total: 1200,
          checkpoint: null,
        }),
      )
      .mockResolvedValueOnce(
        reply({
          counts: { '1': 360, '2': 380, '3': 290, '4': 164, '5': 6 },
          total: 1200,
          checkpoint: {
            lastId: 'pt-0100',
            batches: 1,
            scanned: 100,
            written: 70,
            conflicts: 0,
            skippedNewer: 1,
            failed: 0,
          },
          batches: [],
          done: false,
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(<MigrationConsole />);
    expect(await screen.findAllByRole('meter')).toHaveLength(4);
    expect(screen.getByTestId('count-v1')).toHaveTextContent('400');
    expect(screen.getByText(/not started/)).toBeInTheDocument();
    expect(screen.getByText(/newer app.*: 6/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Run batch' }));

    await waitFor(() => expect(screen.getByTestId('count-v4')).toHaveTextContent('164'));
    expect(screen.getByTestId('count-v1')).toHaveTextContent('360');
    expect(screen.getByText(/pt-0100/)).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe('/api/admin/migrations/run');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ batchSize: 100, maxBatches: 1 });
  });

  it('shows an error when the run fails and keeps the old counts', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply({ counts: { '1': 5, '4': 5 }, total: 10, checkpoint: null }))
      .mockResolvedValueOnce(reply({}, false));
    vi.stubGlobal('fetch', fetchMock);
    render(<MigrationConsole />);
    await userEvent.click(await screen.findByRole('button', { name: 'Run batch' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('request failed: 500');
    expect(screen.getByTestId('count-v1')).toHaveTextContent('5');
  });
});
