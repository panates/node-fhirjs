# Oracle for `@fhirjs/sql`

The plan for a second database in [`@fhirjs/sql`](sql-facade.md): Oracle, next to PostgreSQL.
The HBYS FHIR server (`abisena/hbys-fhir-server`) is a facade over WebHIS, whose database is
Oracle (schema `hbys`, `@sqb/oracle`), and reaches it directly through this package.

## Decided (2026-12-02)

| Question | Decision | Why |
| -------- | -------- | --- |
| Oracle | Supported by `@fhirjs/sql`, built and tested here, not in the HBYS project | The HBYS server's first user; a facade over an existing system is the library's aim ([`server.md`](server.md)). |
| Tracking | Planned directly, without an issue | The user's choice. |

| Scope | Reads and searches first, then create (with the database-given id, the read back and the refusals); update, delete, child-table writes and transactions later | The HBYS server reads first, then creates vital signs Observations as one INSERT into a wide table (its plan, 2026-12-02). |
| Versions | Oracle 11.2 and later (the user's decision, 2026-12-03); CI on 23ai Free; no 11.2 test database for now | The HBYS database is 11.2.0.3. The dialect's SQL is all in 11.2; sqb pages with `rownum` below 12c. |
| Time zone | A store option `timeZone` for columns without a zone (none by default: such a column is read in the database session's zone; the HBYS sets `Europe/Istanbul`) | WebHIS keeps local wall times in `DATE` and `TIMESTAMP`. |
| Tests | The same specs on both databases, Oracle with `FHIR_ORA_URL`; a `gvenzl/oracle-free:23-slim` service in CI | The specs compare with the memory store, so they measure the dialect as they are. |
| sqb's gaps | Fixed in sqb, not worked around here (see "Found in sqb") | A missing part of a company package is fixed in the package. |

The rest of this document is the proposal, open to change until it is built.

## What was found

- **The database SQL is mostly in one place.** `SqlDialect` (`packages/sql/src/dialect.ts`) has
  ten functions and one implementation, `postgres`. The search translators (`columns.ts`) and the
  store (`sql-store.ts`) call it for every expression that differs between databases.
- **Some SQL is written outside it**: `cast(... as text)` in `children.ts` (five places), and
  `returning cast(id as text) as id` there for nested child rows. Oracle has no `text` type, and
  its `RETURNING` needs `INTO` and out-binds. `nulls last` and `for update` are the same in both.
- **sqb already speaks Oracle** (`@sqb/oracle`, `@sqb/oracle-dialect`). It pages with
  `OFFSET ... FETCH` (12c and later; `rownum` before), writes booleans as `1`/`0`, emulates
  `RETURNING` with a second `SELECT`, and can return field names lower-case
  (`fieldNaming: 'lowercase'`). That last point matters: Oracle returns unquoted names
  upper-case (`NAME`), and every row mapping reads them lower-case (`row.name`). The driver can
  run in thin mode, with no Oracle client to install. sqb's own CI tests Oracle on
  `gvenzl/oracle-free:23-slim`.
- **The tests compare, they do not assert SQL.** Each spec runs the same searches on a server
  over `SqlStore` and on one over `MemoryStore` with the same resources, and expects the same
  resources in the same order. The same specs over Oracle are the measure of the dialect. Only
  their schemas (DDL) are PostgreSQL.

## Proposal

### The dialect

An `oracle` object of `SqlDialect`, exported next to `postgres`, chosen with
`new SqlStore({ dialect: oracle, ... })`:

| Function | PostgreSQL | Oracle |
| -------- | ---------- | ------ |
| `normalize` | `translate(lower(unaccent(e)), 'ı', 'i')` | `translate(lower(e), <accented letters>, <base letters>)`, with `İ`, `ı` and the Turkish letters in the map. Oracle has no `unaccent`; the map is fixed and covers the Latin letters the memory store's normalization changes |
| `binary` | `e collate "C"` | `nlssort(e, 'NLS_SORT=BINARY')` |
| `instant` | `date_trunc('milliseconds', e)` | `cast(e as timestamp(3) with time zone)`, a `DATE` read in the store's time zone (below) |
| `dayStart` | `cast(e as timestamp) at time zone 'UTC'` | `from_tz(cast(trunc(e) as timestamp), 'UTC')` |
| `plus` | `e + interval 'n unit'` | `e + numtodsinterval(n, 'DAY')`, or `n / 1000` `'SECOND'` for milliseconds |
| `minInstant`, `maxInstant` | `-infinity`, `infinity` | `timestamp '0001-01-01 00:00:00 UTC'`, `timestamp '9999-12-31 23:59:59.999 UTC'` |
| `text` | `cast(e as text)` | `to_char(e)` |
| `double` | `cast(e as float8)` | `cast(e as binary_double)` |
| `instantKey`, `instantValue` | the instant and a `Date` | the milliseconds since 1970 of `sys_extract_utc(e)`, and a number (sqb binds a `Date` without milliseconds) |
| `like` | `e like :p` (a backslash escapes by default) | `e like :p escape '\'` |
| `epochMillis` | `extract(epoch ...) * 1000` | the days, hours, minutes and seconds of `sys_extract_utc(e) - timestamp '1970-01-01 00:00:00'`, summed in milliseconds |
| `refusal` | SQLSTATE `23505`, `23503`, `23502`/`23514`/`22xxx` | `ORA-00001` unique; `ORA-02291`/`02292` reference; `ORA-01400`, `02290`, `12899`, `01438`, `01722` invalid (oracledb's `errorNum`) |

The SQL written outside the dialect moved into it (`text` for the casts in `children.ts`). A
child row with children of its own gets its id from sqb's `Insert(...).returning(id)`, as the
store's create does: on Oracle sqb reads the row back by `ROWID` (6.7.2 and later).

### Oracle's own rules a facade meets

- **`DATE` has no time zone.** A WebHIS `DATE` is the hospital's local time. The store gets a
  `timeZone` option (without it, the database session's zone; the HBYS sets `Europe/Istanbul`), used where a `DATE` or
  `TIMESTAMP` column becomes an instant (`instant`, `day`, `lastUpdated`). PostgreSQL's
  `timestamp without time zone` meets the same option.
- **`''` is `NULL`.** An empty string is not stored, so `:missing=true` finds it. This matches
  FHIR, where an empty string is not a value; it is noted, not worked around.
- **Names are upper-case unless quoted.** The store asks sqb for lower-case field names. A
  description names columns as the application writes them; quoting stays the application's.
- **Booleans** are `NUMBER(1)` columns before 23ai: `boolean()` columns compare to `1`/`0`
  through sqb.
- **Strings over 4,000 bytes** are `CLOB`s, which cannot be compared with `=` or sorted: a
  description maps a `CLOB` to a resource but does not search it.

### Versions

Oracle 11.2 and later. The dialect writes only SQL 11.2 has (`numtodsinterval`, `from_tz`,
`sys_extract_utc`, `nlssort`, `translate`, `LIKE ... ESCAPE`, no boolean literals); sqb pages with
`OFFSET ... FETCH` from 12c and with `rownum` before, by the server's version. CI runs 23ai Free, the
image sqb uses. 11.2 is not tested for now: the user decided no 11.2 database is set up yet. The
driver's thin mode does not connect to 11.2, so an application on 11.2 runs oracledb in thick mode
(Oracle Instant Client 19 or older). The specs' own DDL uses identity columns (12c); that is
the tests', not the dialect's.

### Tests

- **The same specs over both databases.** Each spec's schema and rows get an Oracle form (DDL in
  a small per-dialect table of the spec, the rows inserted through sqb), and the spec runs once per
  database it has a URL for: `FHIR_PG_URL`, and `FHIR_ORA_URL` for Oracle. Without the URL that
  database's run is skipped.
- **`examples/facade`** runs on Oracle too, the differential searches unchanged. Its tables and
  descriptions are the same on both; what differs is in `examples/facade/sql.ts` (the SQL of the
  select lists, which formats dates, numbers and booleans as text, and the values a write binds),
  its DDL (`schema-oracle.sql`), and the addresses child, written in SQL both databases have.
- **CI:** a service `gvenzl/oracle-free:23-slim` in `test.yml`, as in sqb, with a user made by
  the image (`APP_USER`) and the `v$mystat` grant as a step; `@sqb/oracle` and `oracledb` are
  development dependencies of the repository. The Oracle specs take about 10 seconds; none is
  tagged `#slow`.
- **Control runs:** a dialect function broken on purpose must fail the specs that use it.

### Package

`oracle` is exported from `@fhirjs/sql`. `@sqb/oracle` and `oracledb` stay the application's
dependencies, as `@sqb/postgres` is today: the package's peers do not grow.

## Found in sqb (2026-12-02)

Measured with sqb 6.4.0 and oracledb (thin) on Oracle 23ai Free; sent to the sqb session, which
fixes them in sqb. The Oracle dialect waits for its release.

1. **Date parameters of a SELECT lose milliseconds and their zone.** sqb's Oracle serializer
   rewrites a `Date` parameter to `TO_DATE(:d, 'yyyy-mm-dd hh24:mi:ss')`:
   `2020-01-01T10:00:00.500Z` became `'2020-01-01 13:00:00'`, the process's local wall time,
   without milliseconds.
2. **`Like` has no `ESCAPE`.** Oracle has no default escape character, and a `:p` written in
   `Raw()` is not bound (only `Param` elements reach the bound parameters).
3. **The emulated `RETURNING` of an INSERT ignores the result options.** It finds the row by
   `ROWID`, which works for an identity column, `DEFAULT seq.nextval` and a BEFORE INSERT
   trigger alike, but gives `[[id]]` with `objectRows`, and `[{}]` with a naming strategy.
4. **A `Date` bound into a column without a zone is written in the Node process's zone**, not
   Oracle's session zone (`10:00:00.500Z` stored as `13:00:00.500` on a +03:00 machine, as
   `10:00:00.500` with `TZ=UTC`); reading such a column as a `Date` depends on it the same way.
   A zone for `Date` values in sqb lets the store pass its `timeZone`.

**In sqb 6.7.0** (measured the same day):

- Gap 2 is fixed: `Like(left, right, { escape: '\\' })` writes `ESCAPE`. The Oracle dialect uses
  it; a search for a family name with `_` in it fails without it.
- Gaps 1 and 4 were decided the other way in sqb: a `Date` is the wall time of the process's zone.
  A `Date` parameter of a SELECT is still `TO_DATE` without milliseconds, and a Temporal value is
  written only as a literal: bound as a parameter it reaches the driver as it is (`NJS-044`). So the
  Oracle dialect compares an instant as its milliseconds since 1970 (`instantKey`, `instantValue`),
  a number parameter. The column sits inside an expression either way (`from_tz(...)`), so no index
  is lost that was used before; comparing the bare column with a wall time of the store's zone
  would use one, and needs sqb to bind a `Temporal.PlainDateTime` parameter (asked).
- sqb 6.7.1 binds a `Date` parameter with its milliseconds (`to_timestamp`, the process's wall
  time) and a Temporal value as well (`to_timestamp_tz` with its offset for an `Instant`). The
  comparison by milliseconds stays: it does not depend on the process's zone. Comparing the bare
  column with a `Temporal.PlainDateTime` in the store's zone, for the index, is the next step.
- Gap 3 is fixed in sqb 6.7.2 (2026-12-03). With it `sql-writes` runs on Oracle whole (create,
  update, delete, a transaction Bundle), the ids from an identity column and from a trigger; with
  6.7.1 its creates fail. An application writing to Oracle needs `@sqb/oracle` 6.7.2 or later.
- The store writes `lastUpdated` with the dialect's `writeInstant`: a `Date`, or with the store's
  `timeZone` the instant as the wall time of that zone (text with an offset on PostgreSQL, a
  `Temporal.ZonedDateTime` on Oracle), measured with a zone other than the process's.

Also found: sqb's Oracle adapter reads `sys.v_$mystat` when it connects, so a database user needs
`grant select on sys.v_$mystat` (a read-only user too).

## Steps

1. The dialect functions moved out of `children.ts`, the `timeZone` option, lower-case field
   names. PostgreSQL's specs still pass unchanged. **Done** (2026-12-02): the dialect also
   names sqb's dialect for SQL sqb generates (link conditions), writes LIKE and an INSERT that
   gives its id back; conditions are `1 = 1` / `1 = 0` instead of boolean literals; children
   get the dialect through `SqlRunner` and `prepare()`. The 37 PostgreSQL specs of the package
   and the facade pass.
2. The `oracle` dialect, and the specs running on Oracle: reads and searches first
   (`sql-store`, `sql-child-search`, `sql-linked`), then `sql-children`, then `sql-writes`.
   **Done** (2026-12-04): every spec of the package runs on both databases.
3. `examples/facade` on Oracle; CI. **Done** (2026-12-04) locally: 433 tests pass with both URLs
   (397 with PostgreSQL alone). The CI job is not yet run: it runs on a pull request.
4. The HBYS server takes the release that brings it. It needs only reads and searches, so it can
   start after step 2's first part.

## Not in this step

MySQL, SQL Server and SQLite (sqb has dialects for them; each is another object of this shape).
Oracle's full-text search (`CONTAINS`) for string parameters.
