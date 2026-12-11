/**
 * What differs between the EMR's databases: the SQL of the select lists
 * and the values a write binds. The tables and their descriptions are the
 * same on both; the store gets the `@fhirjs/sql` dialect from here.
 */
import { oracle, postgres, type SqlDialect } from '@fhirjs/sql';

/** The SQL of one of the EMR's databases, for the select lists and writes */
export interface EmrSql {
  /** The `@fhirjs/sql` dialect, for the store */
  readonly dialect: SqlDialect;
  /** A column as text */
  text(column: string): string;
  /** A number column as a JS number */
  double(column: string): string;
  /** A date column as 'YYYY-MM-DD' */
  date(column: string): string;
  /** An instant column as FHIR writes it, in UTC with milliseconds */
  instant(column: string): string;
  /** A boolean column as 'true' or 'false' */
  bool(column: string): string;
  /** The value written into a date column, from 'YYYY-MM-DD' */
  dateValue(day: string): unknown;
  /** The value written into an instant column, from ISO text */
  instantValue(iso: string): unknown;
  /** The value written into a boolean column */
  boolValue(value: boolean): unknown;
}

/** PostgreSQL reads ISO text into a date or a timestamptz itself */
export const postgresSql: EmrSql = {
  dialect: postgres,
  text: c => `cast(${c} as text)`,
  double: c => `cast(${c} as float8)`,
  date: c => `to_char(${c}, 'YYYY-MM-DD')`,
  instant: c =>
    `to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
  bool: c => `(case when ${c} then 'true' else 'false' end)`,
  dateValue: day => day,
  instantValue: iso => iso,
  boolValue: value => value,
};

/**
 * Oracle: booleans are NUMBER(1). A date is written as a Date at the local
 * midnight of its day, an instant as a Date.
 */
// sqb binds a Date as the process's wall time: the session (in the process's
// zone) reads it back into the instant
export const oracleSql: EmrSql = {
  dialect: oracle,
  text: c => `to_char(${c})`,
  double: c => `cast(${c} as binary_double)`,
  date: c => `to_char(${c}, 'YYYY-MM-DD')`,
  instant: c =>
    `to_char(sys_extract_utc(${c}), 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')`,
  bool: c => `(case when ${c} = 1 then 'true' else 'false' end)`,
  // a partial date ('1980') is left as text, for the database to refuse
  dateValue: day => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d);
  },
  instantValue: iso => new Date(iso),
  boolValue: value => (value ? 1 : 0),
};
