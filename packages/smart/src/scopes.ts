/*
 * SMART on FHIR scopes on resources: v1 (patient/Observation.read) and v2
 * (patient/Observation.rs, with a restriction by query). A v1 scope is read
 * as the v2 scope it stands for.
 */

/** Whose data: the patient in context, what the user may see, or any (a system) */
export type SmartContext = 'patient' | 'user' | 'system';

/** create, read, update, delete, search */
export type SmartPermission = 'c' | 'r' | 'u' | 'd' | 's';

/** A scope on resources, parsed */
export interface SmartScope {
  /** As written: 'patient/Observation.rs?category=laboratory' */
  scope: string;
  /** Whose data: `patient`, `user` or `system` */
  context: SmartContext;
  /** A resource type, or '*' for every type */
  resourceType: string;
  /** What the scope allows; a v1 scope as its v2 letters (`read` is `r` and `s`) */
  permissions: ReadonlySet<SmartPermission>;
  /**
   * v2: the query the scope is restricted to ('category=laboratory'),
   * without '?'. A resource is in the scope when it matches it as a search.
   */
  query?: string;
  /** The SMART version the scope is written in */
  version: 1 | 2;
}

const CONTEXTS = new Set(['patient', 'user', 'system']);
/** v1 permissions as v2's */
const V1: Record<string, string> = { read: 'rs', write: 'cud', '*': 'cruds' };
const ORDER = 'cruds';

/**
 * Parses a scope on resources.
 *
 * @param scope - One scope: `patient/Observation.read`, `user/*.rs?category=laboratory`
 * @returns The scope; undefined for any other scope (openid, fhirUser,
 *   launch/patient, offline_access) and for one that is not well formed (v2
 *   letters out of the order c, r, u, d, s)
 */
export function parseScope(scope: string): SmartScope | undefined {
  const m =
    /^(patient|user|system)\/([A-Z][A-Za-z]*|\*)\.([^?]+)(?:\?(.*))?$/.exec(
      scope,
    );
  if (!m || !CONTEXTS.has(m[1])) return;
  const [, context, resourceType, perms, query] = m;
  let letters: string;
  let version: 1 | 2;
  if (Object.hasOwn(V1, perms)) {
    if (query !== undefined) return; // v1 has no query
    letters = V1[perms];
    version = 1;
  } else {
    // v2: some of c, r, u, d, s, each once, in that order
    let at = -1;
    for (const c of perms) {
      const i = ORDER.indexOf(c);
      if (i <= at) return;
      at = i;
    }
    letters = perms;
    version = 2;
  }
  const s: SmartScope = {
    scope,
    context: context as SmartContext,
    resourceType,
    permissions: new Set([...letters] as SmartPermission[]),
    version,
  };
  if (query) s.query = query;
  return s;
}

/**
 * Parses the scopes on resources of a scope string or list. Other scopes are
 * left out.
 *
 * @param scopes - A scope string (`'openid patient/*.rs'`) or a list of scopes
 */
export function parseScopes(scopes: string | readonly string[]): SmartScope[] {
  const list = typeof scopes === 'string' ? scopes.split(/\s+/) : scopes;
  return list
    .filter(Boolean)
    .map(parseScope)
    .filter((s): s is SmartScope => !!s);
}

/**
 * The scopes that grant a permission on a resource type. An authorizer checks
 * a request with them.
 *
 * @param scopes - The parsed scopes
 * @param permission - The permission asked for
 * @param resourceType - The resource type
 * @param contexts - The contexts taken; any context when not given
 */
export function grantingScopes(
  scopes: readonly SmartScope[],
  permission: SmartPermission,
  resourceType: string,
  contexts?: readonly SmartContext[],
): SmartScope[] {
  return scopes.filter(
    s =>
      s.permissions.has(permission) &&
      (s.resourceType === '*' || s.resourceType === resourceType) &&
      (!contexts || contexts.includes(s.context)),
  );
}
