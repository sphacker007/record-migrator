import { useState, type FormEvent } from 'react';
import type { Patient } from '../core/schemas/index.js';
import { MigrationConsole } from './MigrationConsole.js';
import { PatientChart } from './PatientChart.js';

function PatientLookup() {
  const [id, setId] = useState('pt-0001');
  const [patient, setPatient] = useState<Patient | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function load(e: FormEvent) {
    e.preventDefault();
    setPatient(null);
    const res = await fetch(`/api/patients/${encodeURIComponent(id)}`);
    if (res.ok) {
      setMessage(null);
      setPatient((await res.json()) as Patient);
    } else if (res.status === 409) {
      setMessage('This record was written by a newer app version and cannot be shown here.');
    } else {
      setMessage(res.status === 404 ? 'No such patient.' : `Request failed (${res.status}).`);
    }
  }

  return (
    <section aria-label="Patient lookup">
      <form onSubmit={load}>
        <label htmlFor="patient-id">Patient id</label>
        <input id="patient-id" value={id} onChange={(e) => setId(e.target.value)} />
        <button type="submit">Open chart</button>
      </form>
      {message && <p role="alert">{message}</p>}
      {patient && <PatientChart patient={patient} />}
    </section>
  );
}

export function App() {
  return (
    <main>
      <h1>record-migrator</h1>
      <PatientLookup />
      <MigrationConsole />
    </main>
  );
}
