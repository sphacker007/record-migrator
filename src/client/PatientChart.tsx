import type { Patient } from '../core/schemas/index.js';

export function PatientChart({ patient }: { patient: Patient }) {
  const notes = patient.migrationNotes;
  return (
    <article aria-label={`Chart for ${patient.name}`} className="chart">
      <header>
        <h2>{patient.name}</h2>
        <span className="species">{patient.species}</span>
        {notes.length > 0 && (
          <span className="badge" role="status" aria-label="migration notes">
            {notes.length} migration {notes.length === 1 ? 'note' : 'notes'}
          </span>
        )}
      </header>
      <dl>
        <dt>Weight</dt>
        <dd>{patient.weightKg === null ? 'unknown' : `${patient.weightKg} kg`}</dd>
        <dt>Owner</dt>
        <dd>
          {patient.owner.name}, {patient.owner.phone}
        </dd>
        <dt>Microchip</dt>
        <dd>{patient.microchip ?? 'none on record'}</dd>
        {patient.legacyIdentifiers.length > 0 && (
          <>
            <dt>Legacy identifiers</dt>
            <dd>{patient.legacyIdentifiers.join(', ')}</dd>
          </>
        )}
      </dl>
      <h3>Vaccinations</h3>
      <ul>
        {patient.vaccinations.map((v, i) => (
          <li key={`${v.vaccine}-${i}`}>
            {v.vaccine}: {v.date ?? `date unknown (${v.raw ?? 'no text'})`}
          </li>
        ))}
      </ul>
      {notes.length > 0 && (
        <details open>
          <summary>Migration notes</summary>
          <ul aria-label="migration note list">
            {notes.map((n, i) => (
              <li key={`${n.type}-${i}`}>
                <code>{n.type}</code> {n.detail}
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}
