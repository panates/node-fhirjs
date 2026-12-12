/**
 * The EMR's database for the tests: its tables made and seeded on
 * PostgreSQL (FHIR_PG_URL, a schema of its own) or Oracle (FHIR_ORA_URL,
 * `oracle://user:password@host:1521/service`, the user's own schema).
 */
import '@sqb/oracle';
import '@sqb/postgres';
import { readFileSync } from 'node:fs';
import { Insert } from '@sqb/builder';
import { SqbClient } from '@sqb/connect';
import { seedRows } from './seed.js';
import { type EmrSql, oracleSql, postgresSql } from './sql.js';

/** One of the EMR's databases, for the tests */
export interface EmrDatabase {
  /** Which database it is */
  name: 'postgres' | 'oracle';
  /** Its SQL, for the store */
  sql: EmrSql;
  /** Makes the EMR's tables with the seed rows; a client of them */
  setUp(): Promise<{ client: SqbClient; tearDown(): Promise<void> }>;
}

/** The tables in the order their rows are inserted */
const TABLES = [
  'patients',
  'patient_telecoms',
  'patient_addresses',
  'encounters',
  'encounter_diagnoses',
  'lab_tests',
  'lab_results',
] as const;

/** The statements of a schema file */
const statements = (file: string) =>
  readFileSync(new URL(file, import.meta.url), 'utf8')
    .replace(/--.*$/gm, '')
    .split(';')
    .map(s => s.trim())
    .filter(Boolean);

/** The seed rows, their values written as the database's EmrSql writes them */
function seed(sql: EmrSql) {
  const rows = seedRows();
  const DATES = ['birth_date'];
  const INSTANTS = [
    'deceased_at',
    'updated_at',
    'verified_at',
    'admitted_at',
    'discharged_at',
    'collected_at',
    'reported_at',
  ];
  return TABLES.map(
    table =>
      [
        table,
        rows[table].map(row =>
          Object.fromEntries(
            Object.entries(row).map(([k, v]) => [
              k,
              v === null || v === undefined
                ? null
                : DATES.includes(k)
                  ? sql.dateValue(v as string)
                  : INSTANTS.includes(k)
                    ? sql.instantValue(v as string)
                    : typeof v === 'boolean'
                      ? sql.boolValue(v)
                      : v,
            ]),
          ),
        ),
      ] as const,
  );
}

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

const postgresDb = (url: string): EmrDatabase => ({
  name: 'postgres',
  sql: postgresSql,
  async setUp() {
    const schema = `facade_${Math.random().toString(36).slice(2, 10)}`;
    const admin = pgClient(url);
    // the searches' normalize()
    await admin.execute(
      'create extension if not exists unaccent with schema public',
    );
    await admin.execute(`create schema ${schema}`);
    await admin.acquire(async connection => {
      await connection.execute(`set search_path to ${schema}`);
      for (const s of statements('./schema.sql')) await connection.execute(s);
      for (const [table, rows] of seed(postgresSql))
        for (const row of rows) await connection.execute(Insert(table, row));
    });
    const client = pgClient(url, schema);
    return {
      client,
      async tearDown() {
        await client.close();
        await admin.execute(`drop schema if exists ${schema} cascade`);
        await admin.close();
      },
    };
  },
});

const oracleDb = (url: string): EmrDatabase => ({
  name: 'oracle',
  sql: oracleSql,
  async setUp() {
    const client = oraClient(url);
    const drop = async () => {
      for (const t of [...TABLES].reverse())
        await client
          .execute(`drop table ${t} cascade constraints purge`)
          .catch(e => {
            if (!/ORA-00942/.test(String(e?.message))) throw e;
          });
    };
    await drop();
    await client.acquire(async connection => {
      for (const s of statements('./schema-oracle.sql'))
        await connection.execute(s);
      for (const [table, rows] of seed(oracleSql))
        for (const row of rows) await connection.execute(Insert(table, row));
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
});

/** The EMR's databases, each undefined without its URL */
export const DATABASES: Record<EmrDatabase['name'], EmrDatabase | undefined> = {
  postgres: process.env.FHIR_PG_URL
    ? postgresDb(process.env.FHIR_PG_URL)
    : undefined,
  oracle: process.env.FHIR_ORA_URL
    ? oracleDb(process.env.FHIR_ORA_URL)
    : undefined,
};
