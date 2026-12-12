/*
 * OpenID Connect id_token verification, for SMART App Launch (scope
 * `openid fhirUser`): the token's signature against the issuer's published
 * keys (its openid-configuration's jwks_uri), and its claims (iss, aud, exp,
 * iat, nonce), with the JWT verification of `@fhirjs/smart`.
 */
import { JwksClient, JwtError, verifyJwt } from '@fhirjs/smart';

/** The claims of an id_token (those checked and used here, and the rest) */
export interface IdTokenClaims {
  /** The issuer */
  iss: string;
  /** The user's id at the issuer */
  sub: string;
  /** The clients the token is for */
  aud: string | string[];
  /** When it expires, in seconds since the epoch */
  exp: number;
  /** When it was issued, in seconds since the epoch */
  iat: number;
  /** The nonce of the authorization request */
  nonce?: string;
  /** SMART: the FHIR resource of the user (Practitioner/1, Patient/2 ...), absolute or relative */
  fhirUser?: string;
  /** Other claims */
  [key: string]: unknown;
}

/** Options of {@link verifyIdToken} */
export interface VerifyIdTokenOptions {
  /** The issuer the token must come from (the SMART configuration's `issuer`) */
  issuer: string;
  /** The client the token must be for (in `aud`) */
  clientId: string;
  /** The nonce sent with the authorization request, when one was sent */
  nonce?: string;
  /** Seconds of clock difference allowed for exp, nbf and iat (default 60) */
  clockSkew?: number;
  /** The fetch the issuer's keys are read with (default: the global one) */
  fetch?: typeof fetch;
}

/** An id_token that does not verify */
export class IdTokenError extends Error {
  /** @param message - Why it does not verify */
  constructor(message: string) {
    super(message);
    this.name = 'IdTokenError';
  }
}

/** The algorithms taken: RS256 (which SMART requires), RS384, ES256, ES384 */
const ALGORITHMS = ['RS256', 'RS384', 'ES256', 'ES384'];

/**
 * Each issuer's keys (by the fetch used to read them): kept for an hour, read
 * again for a kid the set does not have, at once (key rotation)
 */
const keySets = new WeakMap<typeof fetch, Map<string, JwksClient>>();

function keysOf(issuer: string, f: typeof fetch): JwksClient {
  let byIssuer = keySets.get(f);
  if (!byIssuer) keySets.set(f, (byIssuer = new Map()));
  let keys = byIssuer.get(issuer);
  if (!keys)
    byIssuer.set(
      issuer,
      (keys = new JwksClient({ issuer, fetch: f, minRefetchInterval: 0 })),
    );
  return keys;
}

/**
 * Verifies an id_token: its signature with the issuer's key, and that it
 * comes from that issuer, is for this client, has not expired, was not issued
 * in the future, and carries the nonce sent. The issuer's keys are kept for an
 * hour, and read again for a key the set does not have.
 *
 * @param idToken - The id_token of a token response
 * @param options - The issuer, the client and the nonce
 * @returns Its claims
 * @throws `IdTokenError` when it does not verify, or the issuer's keys cannot be read
 */
export async function verifyIdToken(
  idToken: string,
  options: VerifyIdTokenOptions,
): Promise<IdTokenClaims> {
  let claims: IdTokenClaims;
  try {
    ({ claims } = (await verifyJwt(idToken, {
      keys: keysOf(options.issuer, options.fetch ?? fetch),
      issuer: options.issuer,
      audience: options.clientId,
      algorithms: ALGORITHMS,
      clockSkew: options.clockSkew,
      requireIat: true,
      name: 'id_token',
    })) as { claims: IdTokenClaims });
  } catch (e) {
    if (e instanceof JwtError) throw new IdTokenError(e.message);
    throw e;
  }
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (aud.length > 1 && (claims as any).azp !== options.clientId)
    throw new IdTokenError(
      'The id_token has several audiences and is not authorized for this client (azp)',
    );
  if (options.nonce !== undefined && claims.nonce !== options.nonce)
    throw new IdTokenError('The nonce of the id_token is not the one sent');
  return claims;
}

/**
 * A fhirUser claim as a resource type and id, read against the FHIR server's
 * base URL.
 *
 * @param fhirUser - The claim: a relative reference (`Practitioner/1`) or an absolute URL
 * @param fhirBaseUrl - The FHIR server's base URL
 * @returns The type and id; undefined when the claim names a resource on another server
 */
export function fhirUserReference(
  fhirUser: string,
  fhirBaseUrl: string,
): { type: string; id: string } | undefined {
  const base = fhirBaseUrl.replace(/\/+$/, '');
  const relative = fhirUser.startsWith(base + '/')
    ? fhirUser.slice(base.length + 1)
    : /^[a-z][a-z0-9+.-]*:/i.test(fhirUser)
      ? undefined
      : fhirUser;
  const m =
    relative && /^([A-Z][A-Za-z]+)\/([A-Za-z0-9\-.]{1,64})$/.exec(relative);
  return m ? { type: m[1], id: m[2] } : undefined;
}
