/**
 * The rows of the EMR as FHIR resources, and back. Each select list gives the columns
 * as text where the driver would give a type of its own (dates, numbers, booleans),
 * so that the mapping does not depend on the driver; the SQL of that, and the
 * values a write binds, come from the database's EmrSql (sql.ts).
 */
import { decimalValue, onlyElements, referenceId } from '@fhirjs/sql';
import type { EmrSql } from './sql.js';

/** The code system of LOINC: the lab tests */
export const LOINC = 'http://loinc.org';
/** The code system of UCUM: the units of the lab results */
export const UCUM = 'http://unitsofmeasure.org';
/** The code system of ICD-10: the diagnoses */
export const ICD10 = 'http://hl7.org/fhir/sid/icd-10';
/** The identifier system of the EMR's medical record numbers */
export const MRN = 'urn:example:mrn';
/** The identifier system of the national id numbers */
export const NATIONAL_ID = 'urn:example:national-id';
/** The code system of an encounter's class */
export const ACT_CODE = 'http://terminology.hl7.org/CodeSystem/v3-ActCode';
/** The code system of an observation's category */
export const CATEGORY =
  'http://terminology.hl7.org/CodeSystem/observation-category';
/** The code system of a lab result's flag (high, low, normal) */
export const INTERPRETATION =
  'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation';

/** The EMR's genders (M, F, O, U) to FHIR's */
export const GENDER: Record<string, string> = {
  M: 'male',
  F: 'female',
  O: 'other',
  U: 'unknown',
};
/** The EMR's encounter statuses to FHIR's */
export const ENCOUNTER_STATUS: Record<string, string> = {
  planned: 'planned',
  in_progress: 'in-progress',
  finished: 'finished',
  cancelled: 'cancelled',
};
/** The EMR's encounter kinds to the code and display of FHIR's class */
export const ENCOUNTER_CLASS: Record<string, [string, string]> = {
  inpatient: ['IMP', 'inpatient encounter'],
  outpatient: ['AMB', 'ambulatory'],
  emergency: ['EMER', 'emergency'],
};
const FLAG: Record<string, [string, string]> = {
  H: ['H', 'High'],
  L: ['L', 'Low'],
  N: ['N', 'Normal'],
};

type Row = Record<string, any>;

const compact = <T extends Record<string, any>>(o: T): T => {
  for (const k of Object.keys(o))
    if (
      o[k] === null ||
      o[k] === undefined ||
      (Array.isArray(o[k]) && !o[k].length)
    )
      delete o[k];
  return o;
};

/**
 * The select list of a patient's row.
 *
 * @param sql - The database's SQL
 * @returns The list, on the alias of the row
 */
export const patientColumns = (sql: EmrSql) => (a: string) => `
  ${sql.text(`${a}.id`)} as id, ${a}.mrn, ${a}.national_id, ${a}.first_name, ${a}.middle_name,
  ${a}.last_name, ${a}.gender, ${sql.date(`${a}.birth_date`)} as birth_date,
  ${sql.instant(`${a}.deceased_at`)} as deceased_at, ${sql.bool(`${a}.active`)} as active,
  ${sql.instant(`${a}.updated_at`)} as updated_at`;

/** A patient's telecoms, in the order the patient gave them */
export const telecomColumns = (a: string) => `${a}.kind, ${a}.value`;

/** A patient's addresses, home then work: read by addresses.ts */
export interface AddressRow {
  /** The address's use */
  kind: 'home' | 'work';
  /** The first line of the address */
  line: string | null;
  /** The city */
  city: string | null;
  /** The postal code */
  postal_code: string | null;
  /** The country */
  country: string | null;
}

/**
 * A patient's row to its Patient.
 *
 * @param r - The row, as `patientColumns` selects it
 * @param children - The rows of `telecoms` and `addresses`
 * @returns The Patient
 */
export function patientOf(
  r: Row,
  children: Record<string, Row[]>,
): Record<string, any> {
  return compact({
    resourceType: 'Patient',
    id: r.id,
    meta: { lastUpdated: r.updated_at },
    identifier: [
      { system: MRN, value: r.mrn },
      r.national_id && { system: NATIONAL_ID, value: r.national_id },
    ].filter(Boolean),
    active: r.active === 'true',
    name: [
      compact({
        family: r.last_name,
        given: [r.first_name, r.middle_name].filter(Boolean),
      }),
    ],
    telecom: children.telecoms.map(t => ({ system: t.kind, value: t.value })),
    gender: GENDER[r.gender],
    birthDate: r.birth_date,
    deceasedDateTime: r.deceased_at,
    address: children.addresses.map(a =>
      compact({
        use: a.kind,
        line: [a.line].filter(Boolean),
        city: a.city,
        postalCode: a.postal_code,
        country: a.country,
      }),
    ),
  });
}

/**
 * The select list of an encounter's row.
 *
 * @param sql - The database's SQL
 * @returns The list, on the alias of the row
 */
export const encounterColumns = (sql: EmrSql) => (a: string) => `
  ${sql.text(`${a}.id`)} as id, ${a}.encounter_no, ${sql.text(`${a}.patient_id`)} as patient_id, ${a}.kind,
  ${a}.status, ${sql.instant(`${a}.admitted_at`)} as admitted_at,
  ${sql.instant(`${a}.discharged_at`)} as discharged_at, ${a}.department, ${a}.physician,
  ${sql.instant(`${a}.updated_at`)} as updated_at`;

/**
 * An encounter's row to its Encounter.
 *
 * @param r - The row, as `encounterColumns` selects it
 * @param children - The rows of `diagnoses`
 * @returns The Encounter
 */
export function encounterOf(
  r: Row,
  children: Record<string, Row[]>,
): Record<string, any> {
  const [code, display] = ENCOUNTER_CLASS[r.kind];
  return compact({
    resourceType: 'Encounter',
    id: r.id,
    meta: { lastUpdated: r.updated_at },
    identifier: [{ system: 'urn:example:encounter', value: r.encounter_no }],
    status: ENCOUNTER_STATUS[r.status],
    class: { system: ACT_CODE, code, display },
    serviceType: r.department ? { text: r.department } : undefined,
    subject: { reference: `Patient/${r.patient_id}` },
    participant: r.physician
      ? [{ individual: { display: r.physician } }]
      : undefined,
    period:
      r.admitted_at || r.discharged_at
        ? compact({ start: r.admitted_at, end: r.discharged_at })
        : undefined,
    reasonCode: children.diagnoses.map(d => ({
      coding: [{ system: ICD10, code: d.code }],
    })),
  });
}

/**
 * The select list of a lab result's row, with the test's name from
 * `lab_tests`.
 *
 * @param sql - The database's SQL
 * @returns The list, on the alias of the row
 */
export const observationColumns = (sql: EmrSql) => (a: string) => `
  ${sql.text(`${a}.id`)} as id, ${sql.text(`${a}.patient_id`)} as patient_id,
  ${sql.text(`${a}.encounter_id`)} as encounter_id, ${a}.test_code,
  (select lt.name from lab_tests lt where lt.code = ${a}.test_code) as test_name,
  ${sql.double(`${a}.value_numeric`)} as value_numeric, ${a}.value_text, ${a}.unit,
  ${sql.double(`${a}.ref_low`)} as ref_low, ${sql.double(`${a}.ref_high`)} as ref_high, ${a}.flag, ${a}.status,
  ${sql.instant(`${a}.collected_at`)} as collected_at,
  ${sql.instant(`${a}.reported_at`)} as reported_at, ${sql.instant(`${a}.updated_at`)} as updated_at`;

const quantity = (value: number | null, unit: string | null) =>
  value === null
    ? undefined
    : compact({
        value,
        unit,
        system: unit ? UCUM : undefined,
        code: unit,
      });

/**
 * A lab result's row to its Observation.
 *
 * @param r - The row, as `observationColumns` selects it
 * @returns The Observation
 */
export function observationOf(r: Row): Record<string, any> {
  return compact({
    resourceType: 'Observation',
    id: r.id,
    meta: { lastUpdated: r.updated_at },
    status: r.status,
    category: [
      {
        coding: [
          { system: CATEGORY, code: 'laboratory', display: 'Laboratory' },
        ],
      },
    ],
    code: {
      coding: [{ system: LOINC, code: r.test_code, display: r.test_name }],
    },
    subject: { reference: `Patient/${r.patient_id}` },
    encounter: r.encounter_id
      ? { reference: `Encounter/${r.encounter_id}` }
      : undefined,
    effectiveDateTime: r.collected_at,
    issued: r.reported_at,
    valueQuantity: quantity(r.value_numeric, r.unit),
    valueString: r.value_numeric === null ? r.value_text : undefined,
    interpretation: r.flag
      ? [
          {
            coding: [
              {
                system: INTERPRETATION,
                code: FLAG[r.flag][0],
                display: FLAG[r.flag][1],
              },
            ],
          },
        ]
      : undefined,
    referenceRange:
      r.ref_low !== null || r.ref_high !== null
        ? [
            compact({
              low: quantity(r.ref_low, r.unit),
              high: quantity(r.ref_high, r.unit),
            }),
          ]
        : undefined,
  });
}

/* Resources to rows: the mapping back, for writes */

const codeOf = (map: Record<string, string>, value: unknown) =>
  Object.keys(map).find(k => map[k] === value) ?? null;

const codingOf = (concept: any, system: string): string | undefined =>
  concept?.coding?.find((c: any) => c.system === system)?.code;

/** A value of a date or an instant column, null when it has none */
const dated = (value: string | undefined, of: (v: string) => unknown) =>
  value ? of(value) : null;

/**
 * A Patient to the columns of its row, for writes.
 *
 * @param sql - The database's SQL, for the values a write binds
 * @returns The table's `row()`, which throws FhirServerError 422 for an
 *   element the table does not keep
 */
export const patientRow =
  (sql: EmrSql) =>
  (r: Row): Row => {
    onlyElements(r, [
      'identifier',
      'active',
      'name',
      'telecom',
      'gender',
      'birthDate',
      'deceasedDateTime',
      'address',
    ]);
    const identifier = (system: string) =>
      r.identifier?.find((i: any) => i.system === system)?.value ?? null;
    const [name] = r.name ?? [];
    return {
      mrn: identifier(MRN),
      national_id: identifier(NATIONAL_ID),
      first_name: name?.given?.[0] ?? null,
      middle_name: name?.given?.[1] ?? null,
      last_name: name?.family ?? null,
      gender: codeOf(GENDER, r.gender),
      birth_date: dated(r.birthDate, sql.dateValue),
      deceased_at: dated(r.deceasedDateTime, sql.instantValue),
      // the EMR's default
      active: sql.boolValue(r.active ?? true),
    };
  };

/**
 * An Encounter to the columns of its row, for writes.
 *
 * @param sql - The database's SQL, for the values a write binds
 * @returns The table's `row()`, which throws FhirServerError 422 for an
 *   element the table does not keep or a subject that is not a Patient of
 *   this server
 */
export const encounterRow =
  (sql: EmrSql) =>
  (r: Row): Row => {
    onlyElements(r, [
      'identifier',
      'status',
      'class',
      'serviceType',
      'subject',
      'participant',
      'period',
      'reasonCode',
    ]);
    return {
      encounter_no:
        r.identifier?.find((i: any) => i.system === 'urn:example:encounter')
          ?.value ?? null,
      patient_id: referenceId(r.subject, 'Patient') ?? null,
      kind:
        Object.keys(ENCOUNTER_CLASS).find(
          k =>
            r.class?.system === ACT_CODE &&
            ENCOUNTER_CLASS[k][0] === r.class?.code,
        ) ?? null,
      status: codeOf(ENCOUNTER_STATUS, r.status),
      admitted_at: dated(r.period?.start, sql.instantValue),
      discharged_at: dated(r.period?.end, sql.instantValue),
      department: r.serviceType?.text ?? null,
      physician: r.participant?.[0]?.individual?.display ?? null,
    };
  };

/** A patient's telecoms as rows: the rank is their order */
export function telecomRows(r: Row): Row[] {
  return (r.telecom ?? []).map((t: any, rank: number) => ({
    kind: t.system ?? null,
    value: t.value ?? null,
    rank,
  }));
}

/** An encounter's diagnoses as Diagnosis entities (entities.ts): the first is the main one */
export function diagnosisRows(r: Row): Row[] {
  return (r.reasonCode ?? []).map((c: any, i: number) => ({
    code: codingOf(c, ICD10) ?? null,
    rank: i + 1,
  }));
}

/** A patient's addresses as rows, by their use: home or work */
export function addressRows(r: Row): AddressRow[] {
  return (r.address ?? []).map((a: any) => ({
    kind: a.use,
    line: a.line?.[0] ?? null,
    city: a.city ?? null,
    postal_code: a.postalCode ?? null,
    country: a.country ?? null,
  }));
}

/**
 * An Observation to the columns of its row, for writes.
 *
 * @param sql - The database's SQL, for the values a write binds
 * @returns The table's `row()`, which throws FhirServerError 422 for an
 *   element the table does not keep or a reference that is not to this
 *   server
 */
export const observationRow =
  (sql: EmrSql) =>
  (r: Row): Row => {
    onlyElements(r, [
      'status',
      'category',
      'code',
      'subject',
      'encounter',
      'effectiveDateTime',
      'issued',
      'valueQuantity',
      'valueString',
      'interpretation',
      'referenceRange',
    ]);
    const [range] = r.referenceRange ?? [];
    return {
      patient_id: referenceId(r.subject, 'Patient') ?? null,
      encounter_id: referenceId(r.encounter, 'Encounter') ?? null,
      test_code: codingOf(r.code, LOINC) ?? null,
      value_numeric: decimalValue(r.valueQuantity?.value) ?? null,
      value_text: r.valueString ?? null,
      unit: r.valueQuantity?.code ?? null,
      ref_low: decimalValue(range?.low?.value) ?? null,
      ref_high: decimalValue(range?.high?.value) ?? null,
      flag: codingOf(r.interpretation?.[0], INTERPRETATION) ?? null,
      status: r.status ?? null,
      collected_at: dated(r.effectiveDateTime, sql.instantValue),
      reported_at: dated(r.issued, sql.instantValue),
    };
  };
