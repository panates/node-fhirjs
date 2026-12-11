/**
 * A patient's addresses, a child written by hand rather than with
 * `childTable()`: the EMR keeps a home and a work address at most, keyed by
 * the patient and the kind, and deletes them with the patient. The SQL is
 * the EMR's own, written for PostgreSQL and Oracle alike.
 */
import { FhirServerError } from '@fhirjs/server';
import type { SqlChild } from '@fhirjs/sql';
import { addressRows } from './mapping.js';

/**
 * The `addresses` child of the Patient table: reads and writes the rows of
 * `patient_addresses`, and joins them for searches. A write throws
 * FhirServerError 422 for two addresses of the same use.
 */
export const addresses: SqlChild = {
  async read(parentIds, db) {
    if (!parentIds.length) return new Map();
    const params: Record<string, unknown> = {};
    const list = parentIds
      .map((id, i) => {
        params[`p${i}`] = id;
        return `:p${i}`;
      })
      .join(', ');
    const rows = await db.rows(
      `select ${db.dialect.text('patient_id')} as patient_id, kind, line, city, postal_code, country
         from patient_addresses where patient_id in (${list})
        order by patient_id, kind`,
      params,
    );
    const byPatient = new Map<string, Record<string, any>[]>();
    for (const { patient_id, ...row } of rows)
      byPatient.set(patient_id, [...(byPatient.get(patient_id) ?? []), row]);
    return byPatient;
  },

  join: (parentId, alias) => ({
    table: 'patient_addresses',
    on: `${alias}.patient_id = ${parentId}`,
  }),

  async write(parentId, resource, db) {
    const rows = addressRows(resource);
    const kinds = rows.map(a => a.kind);
    if (new Set(kinds).size !== kinds.length)
      throw new FhirServerError(
        422,
        'The Patient has two addresses of the same use',
        'not-supported',
      );
    // rows without an id of their own: replaced, a kind by a kind
    await db.rows(`delete from patient_addresses where patient_id = :patient`, {
      patient: parentId,
    });
    for (const a of rows)
      await db.rows(
        `insert into patient_addresses (patient_id, kind, line, city, postal_code, country)
         values (:patient, :kind, :line, :city, :postal_code, :country)`,
        { patient: parentId, ...a },
      );
  },
  // the foreign key cascades: no remove()
};
