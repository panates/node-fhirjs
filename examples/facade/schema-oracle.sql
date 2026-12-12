-- The EMR's tables of schema.sql on Oracle: NUMBER and VARCHAR2 for PostgreSQL's types, a
-- NUMBER(1) for a boolean (Oracle has no boolean column before 23ai), TIMESTAMP WITH TIME ZONE
-- for timestamptz. Identity columns need 12c; an 11.2 EMR gives ids by a sequence and a trigger.

create table patients (
  id             number(19) generated always as identity primary key,
  mrn            varchar2(100) not null unique,
  national_id    varchar2(100) unique,
  first_name     varchar2(200) not null,
  middle_name    varchar2(200),
  last_name      varchar2(200) not null,
  gender         char(1) not null,
  birth_date     date,
  deceased_at    timestamp(3) with time zone,
  active         number(1) default 1 not null,
  updated_at     timestamp(3) with time zone default systimestamp not null
);

create table patient_telecoms (
  id             number(19) generated always as identity primary key,
  patient_id     number(19) not null references patients,
  kind           varchar2(10) not null check (kind in ('phone', 'email')),
  value          varchar2(200) not null,
  rank           number(10) not null,
  verified_at    timestamp(3) with time zone,
  unique (patient_id, kind, value)
);

create table patient_addresses (
  patient_id     number(19) not null references patients on delete cascade,
  kind           varchar2(10) not null check (kind in ('home', 'work')),
  line           varchar2(400),
  city           varchar2(200),
  postal_code    varchar2(20),
  country        varchar2(100),
  primary key (patient_id, kind)
);

create table encounters (
  id             number(19) generated always as identity primary key,
  encounter_no   varchar2(100) not null unique,
  patient_id     number(19) not null references patients,
  kind           varchar2(20) not null,
  status         varchar2(20) not null,
  admitted_at    timestamp(3) with time zone,
  discharged_at  timestamp(3) with time zone,
  department     varchar2(200),
  physician      varchar2(200),
  updated_at     timestamp(3) with time zone default systimestamp not null
);

create table encounter_diagnoses (
  id             number(19) generated always as identity primary key,
  encounter_id   number(19) not null references encounters,
  code           varchar2(20) not null,
  rank           number(10) not null,
  unique (encounter_id, code)
);

create table lab_tests (
  code           varchar2(20) primary key,
  name           varchar2(200) not null,
  unit           varchar2(50)
);

create table lab_results (
  id             number(19) generated always as identity primary key,
  patient_id     number(19) not null references patients,
  encounter_id   number(19) references encounters,
  test_code      varchar2(20) not null references lab_tests,
  value_numeric  number,
  value_text     varchar2(400),
  unit           varchar2(50),
  ref_low        number,
  ref_high       number,
  flag           char(1),
  status         varchar2(20) not null,
  collected_at   timestamp(3) with time zone,
  reported_at    timestamp(3) with time zone,
  updated_at     timestamp(3) with time zone default systimestamp not null
)
