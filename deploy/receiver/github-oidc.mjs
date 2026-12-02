// Verifies GitHub Actions OIDC ID tokens: short-lived RS256 JWTs that GitHub signs for a workflow job.
// The CI deploy job proves who it is with such a token, so no deploy secret has to be stored in GitHub at all.
// The receiver checks GitHub's signature here and then its own policy: repository, environment, branch, workflow and
// commit (deploy/receiver/server.mjs).
import { createPublicKey, verify as verifySignature } from 'node:crypto';

export const GITHUB_ISSUER = 'https://token.actions.githubusercontent.com';
export const OIDC_AUDIENCE = 'cardichu-deploy';

const fromB64url = (s) => Buffer.from(s, 'base64url');

export function decodeJwt(token) {
  if (typeof token !== 'string') throw new Error('missing token');
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) throw new Error('malformed token');
  let header;
  let claims;
  try {
    header = JSON.parse(fromB64url(parts[0]).toString('utf8'));
    claims = JSON.parse(fromB64url(parts[1]).toString('utf8'));
  } catch {
    throw new Error('malformed token');
  }
  if (!header || typeof header !== 'object' || !claims || typeof claims !== 'object') throw new Error('malformed token');
  return { header, claims, signingInput: `${parts[0]}.${parts[1]}`, signature: fromB64url(parts[2]) };
}

/** Returns the claims if GitHub signed the token for `audience` and it is valid now; throws otherwise. */
export async function verifyGithubToken(token, { getKey, audience = OIDC_AUDIENCE, issuer = GITHUB_ISSUER, now = Math.floor(Date.now() / 1000), leeway = 60 }) {
  const { header, claims, signingInput, signature } = decodeJwt(token);
  if (header.alg !== 'RS256') throw new Error('token must be signed with RS256');
  if (typeof header.kid !== 'string' || !header.kid) throw new Error('token has no key id');
  const key = await getKey(header.kid);
  if (!key) throw new Error('token was signed with an unknown key');
  if (!verifySignature('RSA-SHA256', Buffer.from(signingInput), key, signature)) throw new Error('token signature is invalid');
  if (claims.iss !== issuer) throw new Error('token was not issued by GitHub Actions');
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(audience)) throw new Error('token is for another audience');
  if (typeof claims.exp !== 'number' || now > claims.exp + leeway) throw new Error('token has expired');
  if (typeof claims.nbf === 'number' && now + leeway < claims.nbf) throw new Error('token is not valid yet');
  if (typeof claims.iat === 'number' && now + leeway < claims.iat) throw new Error('token was issued in the future');
  return claims;
}

/** GitHub's signing keys, cached for an hour; an unknown key id refetches them at most once a minute. */
export function githubKeyStore({ jwksUrl = `${GITHUB_ISSUER}/.well-known/jwks`, fetchImpl = fetch } = {}) {
  let keys = new Map();
  let fetchedAt = 0;
  async function refresh() {
    const res = await fetchImpl(jwksUrl, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`could not fetch GitHub's signing keys (HTTP ${res.status})`);
    const body = await res.json();
    const next = new Map();
    for (const k of body?.keys ?? []) {
      if (k?.kty === 'RSA' && typeof k.kid === 'string' && k.n && k.e) {
        next.set(k.kid, createPublicKey({ key: { kty: 'RSA', n: k.n, e: k.e }, format: 'jwk' }));
      }
    }
    keys = next;
    fetchedAt = Date.now();
  }
  return async (kid) => {
    const age = Date.now() - fetchedAt;
    if (!fetchedAt || age > 3_600_000 || (!keys.has(kid) && age > 60_000)) await refresh();
    return keys.get(kid) ?? null;
  };
}
