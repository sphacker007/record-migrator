// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PatientChart } from '../src/client/PatientChart.js';
import { upcast } from '../src/core/upcasters.js';
import { goldenV1, goldenV4 } from './fixtures/golden.js';

afterEach(cleanup);

describe('PatientChart', () => {
  it('shows the migrated weight and a notes badge with 2 items for the golden patient', () => {
    render(<PatientChart patient={upcast(goldenV1)} />);
    expect(screen.getByText('11.79 kg')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'migration notes' })).toHaveTextContent(
      '2 migration notes',
    );
    const list = screen.getByRole('list', { name: 'migration note list' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('vaccination_date_unparsed');
    expect(items[1]).toHaveTextContent('microchip_invalid 98511200345678');
  });

  it('shows the legacy identifier and the unparsed vaccination text', () => {
    render(<PatientChart patient={goldenV4} />);
    expect(screen.getByText('Legacy identifiers')).toBeInTheDocument();
    expect(screen.getAllByText('98511200345678')).toHaveLength(2);
    expect(screen.getByText(/dhpp: date unknown \(DHPP 01\/03\/2021\)/)).toBeInTheDocument();
    expect(screen.getByText(/rabies: 2021-03-01/)).toBeInTheDocument();
  });

  it('shows no badge when there is nothing to report', () => {
    render(<PatientChart patient={{ ...goldenV4, migrationNotes: [], weightKg: null }} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByText('unknown')).toBeInTheDocument();
  });
});
