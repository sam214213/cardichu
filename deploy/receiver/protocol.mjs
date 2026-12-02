// Signed release uploads between the CI deploy job (deploy/push-release.mjs) and the deploy receiver on the server
// (deploy/receiver/server.mjs).
//
// The signature is HMAC-SHA256, keyed with the environment's shared secret, over every field the receiver acts on:
// environment, revision, timestamp, the upload's SHA-256 and length, and whether destructive migrations are allowed.
// Because the body's checksum is part of the signed headers, the receiver can reject a forged request before it
// reads a single byte of the upload, and can then prove the bytes it received are the ones that were signed.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const HEADER = Object.freeze({
  environment: 'x-cardichu-environment',
  revision: 'x-cardichu-revision',
  timestamp: 'x-cardichu-timestamp',
  contentSha256: 'x-cardichu-content-sha256',
  allowDestructive: 'x-cardichu-allow-destructive',
  signature: 'x-cardichu-signature',
});

/** A signed request is only accepted within this many seconds of its timestamp (replays are also remembered). */
export const MAX_SKEW_SECONDS = 300;

/** The receiver ends every accepted deploy's log with this marker followed by "success" or "failure (...)". */
export const RESULT_PREFIX = 'CARDICHU-DEPLOY-RESULT:';

export function canonical(f) {
  return [
    'cardichu-deploy-v1',
    f.environment,
    f.revision,
    String(f.timestamp),
    f.contentSha256,
    String(f.contentLength),
    f.allowDestructive ? '1' : '0',
  ].join('\n');
}

export function sign(secret, fields) {
  if (!secret) throw new Error('missing deploy secret');
  return createHmac('sha256', secret).update(canonical(fields)).digest('hex');
}

/** Constant-time check of a hex signature. */
export function verify(secret, fields, signature) {
  const expected = Buffer.from(sign(secret, fields), 'hex');
  const given = Buffer.from(typeof signature === 'string' && /^[0-9a-f]{64}$/.test(signature) ? signature : '', 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Reads and validates the signed fields from Node's lower-cased request headers. Throws on anything malformed. */
export function parseFields(headers) {
  const get = (name) => {
    const v = headers[name];
    if (typeof v !== 'string' || v === '') throw new Error(`missing ${name} header`);
    return v;
  };
  const environment = get(HEADER.environment);
  const revision = get(HEADER.revision);
  const timestamp = Number(get(HEADER.timestamp));
  const contentSha256 = get(HEADER.contentSha256);
  const contentLength = Number(get('content-length'));
  const destructive = headers[HEADER.allowDestructive] ?? '0';
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(environment)) throw new Error('invalid environment name');
  if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error('revision must be a full 40-character commit SHA');
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) throw new Error('invalid timestamp');
  if (!/^[0-9a-f]{64}$/.test(contentSha256)) throw new Error('invalid content checksum');
  if (!Number.isSafeInteger(contentLength) || contentLength <= 0) throw new Error('a non-empty body with Content-Length is required');
  if (destructive !== '0' && destructive !== '1') throw new Error(`invalid ${HEADER.allowDestructive} header`);
  return { environment, revision, timestamp, contentSha256, contentLength, allowDestructive: destructive === '1' };
}
