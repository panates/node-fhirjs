/**
 * The databases the specs run on: PostgreSQL with FHIR_PG_URL, Oracle with
 * FHIR_ORA_URL (`oracle://user:password@host:1521/service`). A spec runs once
 * for each database it has a URL for; what differs between them (column
 * types, literals, the SQL of a description's select list) comes from here.
 */
import '@sqb/oracle';
import '@sqb/postgres';
import { SqbClient } from '@sqb/connect';
import { oracle, postgres, type SqlDialect } from '../../src/index.js';

export interface TestDatabase {
  name: 'postgres' | 'oracle';
  dialect: SqlDialect;
  /** Column types for the specs' DDL */
  type: {
    text: string;
    int: string;
    numeric: string;
    date: string;
    instant: string;
  };
  /**
   * Creates a fresh place for the spec's tables (a schema; on Oracle, the
   * user's own schema emptied of these tables) and runs the DDL and rows.
   * `tables` are the tables the statements create, dropped first on Oracle.
   */
  setUp(
    tables: string[],
    statements: string[],
  ): Promise<{ client: SqbClient; tearDown(): Promise<void> }>;
  /** An instant literal from ISO text ('2026-01-01T10:00:00Z') */
  instant(iso: string): string;
  /** A date literal from 'YYYY-MM-DD' */
  date(day: string): string;
  /** An expression as text */
  text(e: string): string;
  /** A date column as 'YYYY-MM-DD' */
  dateText(e: string): string;
  /** An instant column as ISO text in UTC, to the millisecond */
  instantText(e: string): string;
  /** A number column as a JS number */
  double(e: string): string;
  /** The value a description writes into a date column, from 'YYYY-MM-DD' */
  dateValue(day: string): unknown;
  /** The value a description writes into a column with a time zone, from ISO text */
  instantValue(iso: string): unknown;
}

const pgUrl = process.env.FHIR_PG_URL;
const oraUrl = process.env.FHIR_ORA_URL;

function pgClient(url: string, schema?: string): SqbClient {
  const u = new URL(url);
  return new SqbClient({
    dialect: 'postgres',
    host: u.hostname,
    port: u.port ? Number(u.port) : 5432,
    user: decodeURIComponent(u.username) || 'postgres',
    password: u.password ? decodeURIComponent(u.password) : undefined,
    database: u.pathname.slice(1) || 'postgres',
    schema,
  });
}

function oraClient(url: string): SqbClient {
  const u = new URL(url);
  return new SqbClient({
    dialect: 'oracle',
    host: u.hostname,
    port: u.port ? Number(u.port) : 1521,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.slice(1),
    // the driver's thin mode: no Oracle client libraries
    driverOptions: { direct: true },
  } as any);
}

const postgresDb: TestDatabase = {
  name: 'postgres',
  dialect: postgres,
  type: {
    text: 'text',
    int: 'int',
    numeric: 'numeric',
    date: 'date',
    instant: 'timestamptz',
  },
  async setUp(_tables, statements) {
    const schema = `spec_${Math.random().toString(36).slice(2, 10)}`;
    const admin = pgClient(pgUrl!);
    await admin.execute(
      'create extension if not exists unaccent with schema public',
    );
    await admin.execute(`create schema ${schema}`);
    await admin.acquire(async connection => {
      await connection.execute(`set search_path to ${schema}`);
      for (const s of statements) await connection.execute(s);
    });
    const client = pgClient(pgUrl!, schema);
    return {
      client,
      async tearDown() {
        await client.close();
        await admin.execute(`drop schema if exists ${schema} cascade`);
        await admin.close();
      },
    };
  },
  instant: iso => `'${iso}'`,
  date: day => `'${day}'`,
  text: e => `cast(${e} as text)`,
  dateText: e => `cast(${e} as text)`,
  instantText: e =>
    `to_char(${e} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
  double: e => `cast(${e} as float8)`,
  // PostgreSQL reads the text into the column's type
  dateValue: day => day,
  instantValue: iso => iso,
};

const oracleDb: TestDatabase = {
  name: 'oracle',
  dialect: oracle,
  type: {
    text: 'varchar2(400)',
    int: 'number(10)',
    numeric: 'number',
    date: 'date',
    instant: 'timestamp(3) with time zone',
  },
  async setUp(tables, statements) {
    const client = oraClient(oraUrl!);
    const drop = async () => {
      for (const t of [...tables].reverse())
        await client
          .execute(`drop table ${t} cascade constraints purge`)
          .catch(e => {
            if (!/ORA-00942/.test(String(e?.message))) throw e;
          });
    };
    await drop();
    await client.acquire(async connection => {
      for (const s of statements) await connection.execute(s);
      await connection.commit();
    });
    return {
      client,
      async tearDown() {
        await drop();
        await client.close(0);
      },
    };
  },
  instant: iso =>
    `from_tz(to_timestamp('${iso.replace('T', ' ').replace(/Z$/, '')}', 'YYYY-MM-DD HH24:MI:SS.FF'), 'UTC')`,
  date: day => `date '${day}'`,
  text: e => `to_char(${e})`,
  dateText: e => `to_char(${e}, 'YYYY-MM-DD')`,
  instantText: e =>
    `to_char(sys_extract_utc(${e}), 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')`,
  double: e => `cast(${e} as binary_double)`,
  // Oracle does not read ISO text into a date: a Temporal.PlainDate, which
  // sqb binds through TO_DATE, recognised by its tag
  // (a partial date is left as text, for the database to refuse)
  dateValue: day =>
    /^\d{4}-\d{2}-\d{2}$/.test(day)
      ? { [Symbol.toStringTag]: 'Temporal.PlainDate', toString: () => day }
      : day,
  // a Date is the process's wall time, which the session's zone (the
  // process's) turns back into the instant
  instantValue: iso => new Date(iso),
};

/** The databases there is a URL for */
export const DATABASES: TestDatabase[] = [
  ...(pgUrl ? [postgresDb] : []),
  ...(oraUrl ? [oracleDb] : []),
];

/** Every database, to name the specs of those without a URL as skipped */
export const ALL_DATABASES = [postgresDb, oracleDb];

/** Whether a database has a URL */
export const hasUrl = (db: TestDatabase) =>
  db.name === 'postgres' ? !!pgUrl : !!oraUrl;
