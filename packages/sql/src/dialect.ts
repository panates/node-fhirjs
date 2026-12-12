/**
 * The SQL that depends on the database. The translators write everything
 * else with sqb; another database is another object of this shape.
 */
import { Like, Raw, type Serializable } from '@sqb/builder';

/** The parameters of a query, as the dialect adds to them (`SqlParams`) */
export interface DialectParams {
  /** A parameter of the value, for sqb's builder */
  add(value: unknown): Serializable;
  /** A parameter of the value by name, for SQL written as text (`:p3`) */
  name(value: unknown): string;
}

/**
 * The SQL that differs from one database to another, as the store writes
 * it: `postgres` and `oracle` are the two this package has. Most members
 * take and give SQL text.
 */
export interface SqlDialect {
  /** sqb's name of the dialect, for SQL generated with sqb's builder */
  readonly name: 'postgres' | 'oracle';
  /**
   * How sqb names the fields of a row. `lowercase` for Oracle, which gives
   * unquoted names in upper case (`NAME`): the descriptions read them as
   * written (`row.name`).
   */
  readonly fieldNaming?: 'lowercase';
  /** Text with case and accents removed, as the memory store compares strings */
  normalize(expr: string): string;
  /** Text compared byte by byte, as the memory store sorts strings */
  binary(expr: string): string;
  /**
   * An instant to the millisecond FHIR writes. `timeZone` is the store's: a
   * column without a time zone holds the local time of that zone
   */
  instant(expr: string, timeZone?: string): string;
  /** A date column as the instant its day starts, in UTC */
  dayStart(expr: string): string;
  /** An instant plus some milliseconds or days */
  plus(expr: string, amount: number, unit: 'millisecond' | 'day'): string;
  /** The instant before every other, for a period without a start */
  readonly minInstant: string;
  /** The instant after every other, for a period without an end */
  readonly maxInstant: string;
  /** An expression as text */
  text(expr: string): string;
  /** An expression as a double */
  double(expr: string): string;
  /**
   * An instant (as `instant()` gives it) as the text of its milliseconds
   * since 1970: a version
   */
  epochMillis(expr: string): string;
  /**
   * The value written for an instant, from its milliseconds since 1970;
   * `timeZone` is the store's, for a column without a zone
   */
  writeInstant(ms: number, timeZone?: string): unknown;
  /**
   * An instant (as `instant()` gives it) in the form it is compared with a
   * parameter of `instantValue()`
   */
  instantKey(expr: string): string;
  /** The value bound for an instant, from its milliseconds since 1970 */
  instantValue(ms: number): unknown;
  /**
   * `expr LIKE pattern`, the pattern escaping `%`, `_` and `\` with a
   * backslash
   */
  like(expr: string, pattern: string, params: DialectParams): Serializable;
  /**
   * What a refused write broke, from the database's error: a unique key, a
   * foreign key, or a value or constraint of the table; undefined for any
   * other error
   */
  refusal(error: unknown): 'unique' | 'reference' | 'invalid' | undefined;
}

/** A time zone name as an SQL string literal; only names of IANA's form */
function zone(timeZone: string): string {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(timeZone))
    throw new TypeError(`"${timeZone}" is not a time zone name`);
  return `'${timeZone}'`;
}

/**
 * PostgreSQL. Strings are normalized with the `unaccent` extension, which
 * must be in the `public` schema.
 */
export const postgres: SqlDialect = {
  name: 'postgres',
  normalize: e => `translate(lower(public.unaccent(${e})), 'ı', 'i')`,
  binary: e => `(${e}) collate "C"`,
  // a timestamp without time zone holds the store's local time
  instant: (e, tz) =>
    tz
      ? `date_trunc('milliseconds', (${e}) at time zone ${zone(tz)})`
      : `date_trunc('milliseconds', ${e})`,
  dayStart: e => `(cast(${e} as timestamp) at time zone 'UTC')`,
  plus: (e, n, unit) => `(${e} + interval '${n} ${unit}')`,
  minInstant: `cast('-infinity' as timestamptz)`,
  maxInstant: `cast('infinity' as timestamptz)`,
  text: e => `cast(${e} as text)`,
  double: e => `cast(${e} as float8)`,
  epochMillis: e =>
    `cast(cast(floor(extract(epoch from ${e}) * 1000) as bigint) as text)`,
  instantKey: e => e,
  instantValue: ms => new Date(ms),
  // text with an offset: a timestamp without time zone keeps its wall time,
  // a timestamptz the instant
  writeInstant: (ms, tz) => (tz ? zonedText(ms, tz) : new Date(ms)),
  // a backslash escapes in LIKE by default
  like: (e, pattern, params) => Like(Raw(e), params.add(pattern)),
  refusal: error => {
    // the SQLSTATE of the driver's error, under sqb's
    const code: unknown = (error as any)?.cause?.code ?? (error as any)?.code;
    if (typeof code !== 'string') return;
    if (code === '23505') return 'unique';
    if (code === '23503') return 'reference';
    // not null, check, a value of the wrong form or out of range
    if (code === '23502' || code === '23514' || code.startsWith('22'))
      return 'invalid';
  },
};

/**
 * The lower-case letters the memory store's normalize() takes the accent
 * from (NFD without its combining marks), and the dotless ı it reads as i
 */
const ACCENTED =
  'àáâãäåçèéêëìíîïñòóôõöùúûüýÿāăąćĉċčďēĕėęěĝğġģĥĩīĭįĵķĺļľńņňōŏőŕŗřśŝşšţťũūŭůűųŵŷźżžơưǎǐǒǔǖǘǚǜǟǡǧǩǫǭǰǵǹǻȁȃȅȇȉȋȍȏȑȓȕȗșțȟȧȩȫȭȯȱȳı';
const PLAIN =
  'aaaaaaceeeeiiiinooooouuuuyyaaaccccdeeeeegggghiiiijklllnnnooorrrssssttuuuuuuwyzzzouaiouuuuuaagkoojgnaaaeeiioorruusthaeooooyi';

/**
 * An instant as a Temporal.ZonedDateTime in a zone, which sqb binds through
 * TO_TIMESTAMP_TZ with its offset: a column without a zone keeps the wall
 * time of that zone, one with a zone the instant.
 */
// sqb knows a Temporal value by its tag and reads its text, so this needs no
// Temporal of its own
function zoned(ms: number, timeZone: string) {
  const text = `${zonedText(ms, timeZone)}[${timeZone}]`;
  return {
    [Symbol.toStringTag]: 'Temporal.ZonedDateTime',
    toString: () => text,
  };
}

/** An instant as ISO text in the wall time of a zone, with its offset */
function zonedText(ms: number, timeZone: string): string {
  zone(timeZone);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(ms))
      .map(p => [p.type, p.value]),
  );
  const wall = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
    ms - Math.floor(ms / 1000) * 1000,
  );
  const offset = Math.round((wall - ms) / 60000);
  const abs = Math.abs(offset);
  return `${new Date(wall).toISOString().slice(0, 23)}${offset < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** The milliseconds since 1970 of an interval since then, as a number */
function oraMillis(interval: string): string {
  const d = interval;
  return `(extract(day from ${d}) * 86400000 + extract(hour from ${d}) * 3600000 + extract(minute from ${d}) * 60000 + round(extract(second from ${d}) * 1000))`;
}

/** The ORA- number of a driver's error, under sqb's */
function oraNumber(error: unknown): number | undefined {
  const e = error as any;
  const n = e?.cause?.errorNum ?? e?.errorNum;
  if (typeof n === 'number') return n;
  const m = /ORA-(\d{5})/.exec(String(e?.cause?.message ?? e?.message ?? ''));
  return m ? Number(m[1]) : undefined;
}

/**
 * Oracle 11.2 and later. Text is normalized with a fixed map of the accented
 * letters (Oracle has no `unaccent`); a `DATE` or `TIMESTAMP` column holds
 * the wall time of the store's `timeZone`.
 */
export const oracle: SqlDialect = {
  name: 'oracle',
  fieldNaming: 'lowercase',
  normalize: e => `translate(lower(${e}), '${ACCENTED}', '${PLAIN}')`,
  binary: e => `nlssort(${e}, 'NLS_SORT=BINARY')`,
  // without the store's zone a column is read as having one (a DATE or a
  // TIMESTAMP in the session's), as PostgreSQL reads one
  instant: (e, tz) =>
    tz
      ? `from_tz(cast(${e} as timestamp(3)), ${zone(tz)})`
      : `cast(${e} as timestamp(3) with time zone)`,
  dayStart: e => `from_tz(cast(trunc(${e}) as timestamp), 'UTC')`,
  plus: (e, n, unit) =>
    unit === 'day'
      ? `(${e} + numtodsinterval(${n}, 'DAY'))`
      : `(${e} + numtodsinterval(${n / 1000}, 'SECOND'))`,
  minInstant: `timestamp '0001-01-01 00:00:00 UTC'`,
  maxInstant: `timestamp '9999-12-31 23:59:59.999 UTC'`,
  text: e => `to_char(${e})`,
  double: e => `cast(${e} as binary_double)`,
  // the interval since 1970 in milliseconds; only compared with itself
  epochMillis: e =>
    `to_char${oraMillis(`(sys_extract_utc(${e}) - timestamp '1970-01-01 00:00:00')`)}`,
  // sqb binds a Date in a SELECT as TO_DATE of the process's local time,
  // without milliseconds, and cannot bind a Temporal value: an instant is
  // compared as its milliseconds since 1970
  instantKey: e =>
    oraMillis(`(sys_extract_utc(${e}) - timestamp '1970-01-01 00:00:00')`),
  instantValue: ms => ms,
  // a Date is the process's wall time, which Oracle reads in the session's
  // zone (the driver's is the process's)
  writeInstant: (ms, tz) => (tz ? zoned(ms, tz) : new Date(ms)),
  // Oracle has no default escape character
  like: (e, pattern, params) =>
    Like(Raw(e), params.add(pattern), { escape: '\\' }),
  refusal: error => {
    const n = oraNumber(error);
    if (n === undefined) return;
    if (n === 1) return 'unique';
    // a parent key not found; a child row found on delete
    if (n === 2291 || n === 2292) return 'reference';
    // null, check, too long, too precise, not a number, not a date
    if (
      [1400, 1407, 2290, 12899, 1438, 1722, 1830, 1843, 1847, 1861].includes(n)
    )
      return 'invalid';
  },
};
