// The pull-deploy: the CI job (deploy/push-release.mjs) uploads a release over HTTPS and the server
// (deploy/receiver/server.mjs) only installs it if the credentials, timestamp and checksum all check out. CI
// authenticates with a GitHub Actions OIDC token; manual deploys can sign with a shared secret.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign as rsaSign, type KeyObject } from 'node:crypto';
import http from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { HEADER, RESULT_PREFIX, parseFields, sign, verify, type SignedFields } from '../deploy/receiver/protocol.mjs';
import { createReceiver, type DeployJob } from '../deploy/receiver/server.mjs';
import { githubActionsToken, pushRelease } from '../deploy/push-release.mjs';
import { githubKeyStore, verifyGithubToken } from '../deploy/receiver/github-oidc.mjs';

const REV = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
// Each test signs its own revision: identical fields signed in the same second are, correctly, refused as a replay.
const rev = (n: number) => `${n.toString(16)}`.padStart(40, 'c');
const dir = mkdtempSync(path.join(tmpdir(), 'cardichu-receiver-'));
const spool = path.join(dir, 'spool');
const secrets = { staging: randomBytes(32).toString('hex'), production: randomBytes(32).toString('hex') };
writeFileSync(path.join(dir, 'staging.secret'), `${secrets.staging}\n`);
writeFileSync(path.join(dir, 'production.secret'), secrets.production);
const release = path.join(dir, 'release.tgz');
writeFileSync(release, randomBytes(64 * 1024));
const releaseBytes = readFileSync(release);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const quiet = { write: () => true };

// A stand-in for GitHub's OIDC signing key: tokens are minted exactly like GitHub's (RS256 JWTs with its claims).
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const REPO = 'cardichu-org/cardichu';
const nowS = () => Math.floor(Date.now() / 1000);
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
function mint(claims: Record<string, unknown>, opts: { kid?: string; key?: KeyObject; alg?: string } = {}) {
  const input = `${b64({ alg: opts.alg ?? 'RS256', typ: 'JWT', kid: opts.kid ?? 'gh-key-1' })}.${b64(claims)}`;
  return `${input}.${rsaSign('RSA-SHA256', Buffer.from(input), opts.key ?? privateKey).toString('base64url')}`;
}
function ghClaims(environment: string, revision: string, over: Record<string, unknown> = {}) {
  const t = nowS();
  return {
    iss: 'https://token.actions.githubusercontent.com', aud: 'cardichu-deploy', sub: `repo:${REPO}:environment:${environment}`,
    repository: REPO, environment, ref: 'refs/heads/main', sha: revision, event_name: 'push', run_id: '123',
    job_workflow_ref: `${REPO}/.github/workflows/deploy.yml@refs/heads/main`, jti: randomUUID(), iat: t, nbf: t, exp: t + 300,
    ...over,
  };
}
const github = (environment: string) => ({ repository: REPO, environment, ref: 'refs/heads/main', workflow: '.github/workflows/deploy.yml' });

let jobs: DeployJob[] = [];
let exitCode = 0;
let gate: Promise<void> | null = null;

const server = createReceiver(
  {
    listen: { host: '127.0.0.1', port: 0 },
    spoolDir: spool,
    maxBytes: 1024 * 1024,
    environments: {
      staging: { secretFile: path.join(dir, 'staging.secret'), github: github('staging'), appRoot: '/opt/cardichu-staging', appPort: 3001, servicePrefix: 'cardichu-staging' },
      production: { secretFile: path.join(dir, 'production.secret'), github: github('production'), appRoot: '/opt/cardichu', appPort: 3000, servicePrefix: 'cardichu' },
      'secret-only': { secretFile: path.join(dir, 'staging.secret'), appRoot: '/opt/x', appPort: 3009, servicePrefix: 'x' },
    },
  },
  {
    log: () => {},
    getKey: async (kid) => (kid === 'gh-key-1' ? publicKey : null),
    runDeploy: async (job, write) => {
      jobs.push(job);
      if (sha(readFileSync(job.tgz)) !== sha(releaseBytes)) throw new Error('stored upload differs from the release');
      write('[deploy] installing\n');
      if (gate) await gate;
      write('[deploy] done\n');
      return exitCode;
    },
  },
);
let url = '';

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/__deploy`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => { jobs = []; exitCode = 0; gate = null; });

function signed(body: Buffer, over: Partial<SignedFields> & { secret?: string } = {}) {
  const fields: SignedFields = {
    environment: over.environment ?? 'staging',
    revision: over.revision ?? REV,
    timestamp: over.timestamp ?? Math.floor(Date.now() / 1000),
    contentSha256: over.contentSha256 ?? sha(body),
    contentLength: over.contentLength ?? body.length,
    allowDestructive: over.allowDestructive ?? false,
  };
  const secret = over.secret ?? (fields.environment === 'production' ? secrets.production : secrets.staging);
  return {
    fields,
    headers: {
      [HEADER.environment]: fields.environment,
      [HEADER.revision]: fields.revision,
      [HEADER.timestamp]: String(fields.timestamp),
      [HEADER.contentSha256]: fields.contentSha256,
      [HEADER.allowDestructive]: fields.allowDestructive ? '1' : '0',
      [HEADER.signature]: sign(secret, fields),
    } as Record<string, string>,
  };
}

async function post(body: Buffer, headers: Record<string, string>, method = 'POST', target = url) {
  const res = await fetch(target, { method, body: method === 'POST' ? body : undefined, headers });
  return { status: res.status, text: await res.text() };
}

async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('signing protocol', () => {
  const fields: SignedFields = { environment: 'production', revision: REV, timestamp: 1_800_000_000, contentSha256: 'f'.repeat(64), contentLength: 10, allowDestructive: false };

  it('accepts its own signature and rejects any change to a signed field', () => {
    const sig = sign('k', fields);
    expect(verify('k', fields, sig)).toBe(true);
    expect(verify('other-key', fields, sig)).toBe(false);
    for (const change of [
      { environment: 'staging' }, { revision: 'b'.repeat(40) }, { timestamp: fields.timestamp + 1 },
      { contentSha256: 'e'.repeat(64) }, { contentLength: 11 }, { allowDestructive: true },
    ]) {
      expect(verify('k', { ...fields, ...change }, sig), JSON.stringify(change)).toBe(false);
    }
    for (const junk of ['', 'zz', sig.slice(0, 63), `${sig}0`, sig.toUpperCase(), undefined, ['a']]) {
      expect(verify('k', fields, junk)).toBe(false);
    }
  });

  it('validates every header before anything is trusted', () => {
    const ok = signed(releaseBytes).headers;
    const base = { ...ok, 'content-length': String(releaseBytes.length) };
    expect(parseFields(base)).toMatchObject({ environment: 'staging', revision: REV, contentLength: releaseBytes.length, allowDestructive: false });
    for (const [name, value] of [
      [HEADER.environment, 'Prod!'], [HEADER.revision, 'abc123'], [HEADER.timestamp, 'soon'],
      [HEADER.contentSha256, 'abc'], ['content-length', '0'], [HEADER.allowDestructive, 'yes'],
    ]) {
      expect(() => parseFields({ ...base, [name]: value }), name).toThrow();
    }
    expect(() => parseFields({ ...base, [HEADER.revision]: undefined })).toThrow(/missing/);
  });
});

describe('deploy receiver', () => {
  it('installs a correctly signed release and streams the deploy log back', async () => {
    let log = '';
    const result = await pushRelease({ file: release, revision: rev(1), environment: 'staging', url, secret: secrets.staging, out: { write: (t: string) => (log += t) } });
    expect(result).toEqual({ ok: true, status: 200 });
    expect(log).toContain('checksum verified');
    expect(log).toContain('[deploy] installing\n[deploy] done');
    expect(log.trim().endsWith(`${RESULT_PREFIX} success`)).toBe(true);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ environment: 'staging', revision: rev(1), allowDestructive: false, settings: { appRoot: '/opt/cardichu-staging', appPort: 3001, servicePrefix: 'cardichu-staging' } });
    expect(readdirSync(spool)).toEqual([]); // the upload is not left behind
  });

  it('reports a deploy that failed on the server as a failure', async () => {
    exitCode = 3;
    let log = '';
    const result = await pushRelease({ file: release, revision: rev(2), environment: 'production', url, secret: secrets.production, out: { write: (t: string) => (log += t) } });
    expect(result).toEqual({ ok: false, status: 200 });
    expect(log).toContain(`${RESULT_PREFIX} failure (exit 3)`);
    expect(jobs[0].settings.appRoot).toBe('/opt/cardichu');
  });

  it('refuses a request signed with the wrong secret, or for another environment', async () => {
    expect((await pushRelease({ file: release, revision: REV, environment: 'staging', url, secret: secrets.production, out: quiet })).status).toBe(401);
    expect((await post(releaseBytes, signed(releaseBytes, { secret: 'guessed' }).headers)).status).toBe(401);
    const forStaging = signed(releaseBytes).headers;
    expect((await post(releaseBytes, { ...forStaging, [HEADER.environment]: 'production' })).status).toBe(401);
    expect(jobs).toEqual([]);
  });

  it('refuses tampered fields: another revision, or a destructive-migrations flag that was not signed', async () => {
    const h = signed(releaseBytes).headers;
    expect((await post(releaseBytes, { ...h, [HEADER.revision]: 'f'.repeat(40) })).status).toBe(401);
    expect((await post(releaseBytes, { ...signed(releaseBytes, { timestamp: Math.floor(Date.now() / 1000) - 1 }).headers, [HEADER.allowDestructive]: '1' })).status).toBe(401);
    expect(jobs).toEqual([]);
  });

  it('refuses an upload whose bytes differ from the signed checksum, and leaves nothing behind', async () => {
    const other = randomBytes(releaseBytes.length);
    const res = await post(other, signed(releaseBytes, { revision: rev(5) }).headers);
    expect(res.status).toBe(400);
    expect(res.text).toMatch(/does not match its signed checksum/);
    expect(jobs).toEqual([]);
    expect(readdirSync(spool)).toEqual([]);
  });

  it('refuses stale and future timestamps', async () => {
    const now = Math.floor(Date.now() / 1000);
    expect((await post(releaseBytes, signed(releaseBytes, { timestamp: now - 600 }).headers)).status).toBe(401);
    expect((await post(releaseBytes, signed(releaseBytes, { timestamp: now + 600 }).headers)).status).toBe(401);
    expect(jobs).toEqual([]);
  });

  it('refuses to replay a request it already accepted', async () => {
    const h = signed(releaseBytes, { revision: rev(7) }).headers;
    expect((await post(releaseBytes, h)).status).toBe(200);
    const again = await post(releaseBytes, h);
    expect(again.status).toBe(409);
    expect(again.text).toMatch(/already used/);
    expect(jobs).toHaveLength(1);
  });

  it('runs one deploy per environment at a time', async () => {
    let open!: () => void;
    gate = new Promise<void>((resolve) => { open = resolve; });
    const first = pushRelease({ file: release, revision: rev(8), environment: 'staging', url, secret: secrets.staging, out: quiet });
    await until(() => jobs.length === 1);
    const second = await post(releaseBytes, signed(releaseBytes, { revision: rev(8), timestamp: Math.floor(Date.now() / 1000) - 3 }).headers);
    expect(second.status).toBe(409);
    expect(second.text).toMatch(/already running/);
    open();
    expect((await first).ok).toBe(true);
  });

  it('passes the destructive-migrations flag through only when it was signed', async () => {
    const h = signed(releaseBytes, { allowDestructive: true, revision: rev(9) }).headers;
    expect((await post(releaseBytes, h)).status).toBe(200);
    expect(jobs[0].allowDestructive).toBe(true);
  });

  it('answers 404/405/400/413 for the wrong path, method, environment, headers or size', async () => {
    const h = signed(releaseBytes).headers;
    expect((await post(releaseBytes, h, 'POST', url.replace('/__deploy', '/deploy'))).status).toBe(404);
    expect((await post(releaseBytes, {}, 'GET')).status).toBe(405);
    expect((await post(releaseBytes, signed(releaseBytes, { environment: 'qa' }).headers)).status).toBe(404);
    expect((await post(releaseBytes, { [HEADER.environment]: 'staging' })).status).toBe(400);
    const big = randomBytes(1024 * 1024 + 1);
    expect((await post(big, signed(big, { revision: rev(10) }).headers)).status).toBe(413);
    expect(jobs).toEqual([]);
  });
});

describe('deploy receiver with GitHub Actions OIDC (how CI deploys: no stored secret)', () => {
  async function oidcPost(token: string, over: Partial<SignedFields> = {}) {
    const fields = { environment: 'production', revision: rev(100), timestamp: nowS(), allowDestructive: false, ...over };
    return post(releaseBytes, {
      [HEADER.environment]: fields.environment,
      [HEADER.revision]: fields.revision,
      [HEADER.timestamp]: String(fields.timestamp),
      [HEADER.contentSha256]: sha(releaseBytes),
      [HEADER.allowDestructive]: fields.allowDestructive ? '1' : '0',
      authorization: `Bearer ${token}`,
    });
  }

  it('deploys with a token GitHub issued for this repository, environment, branch, workflow and commit', async () => {
    let log = '';
    const result = await pushRelease({ file: release, revision: rev(101), environment: 'production', url, oidcToken: mint(ghClaims('production', rev(101))), out: { write: (t: string) => (log += t) } });
    expect(result).toEqual({ ok: true, status: 200 });
    expect(log).toContain('authenticated by GitHub Actions run 123 (push)');
    expect(jobs[0]).toMatchObject({ environment: 'production', revision: rev(101), settings: { appRoot: '/opt/cardichu' } });
  });

  it('refuses tokens for another repository, environment, branch, workflow or commit', async () => {
    const cases: [string, Record<string, unknown>][] = [
      ['repository', { repository: 'someone/fork' }],
      ['environment', { environment: 'staging' }], // a staging token can't deploy production
      ['ref', { ref: 'refs/heads/feature' }],
      ['workflow', { job_workflow_ref: `${REPO}/.github/workflows/other.yml@refs/heads/main` }],
      ['commit', { sha: rev(999) }],
    ];
    for (const [what, over] of cases) {
      const res = await oidcPost(mint(ghClaims('production', rev(102), over)), { revision: rev(102) });
      expect(res.status, what).toBe(401);
      expect(res.text, what).toContain(what === 'ref' ? 'ref refs/heads/feature' : what);
    }
    expect(jobs).toEqual([]);
  });

  it('refuses forged, expired, wrong-audience, unknown-key and unsigned tokens', async () => {
    const r = rev(103);
    const forged = await oidcPost(mint(ghClaims('production', r), { key: otherKey }), { revision: r });
    expect([forged.status, forged.text]).toEqual([401, 'token signature is invalid\n']);
    expect((await oidcPost(mint(ghClaims('production', r, { exp: nowS() - 600 })), { revision: r })).text).toMatch(/expired/);
    expect((await oidcPost(mint(ghClaims('production', r, { aud: 'sts.amazonaws.com' })), { revision: r })).text).toMatch(/audience/);
    expect((await oidcPost(mint(ghClaims('production', r, { iss: 'https://evil.example' })), { revision: r })).text).toMatch(/not issued by GitHub/);
    expect((await oidcPost(mint(ghClaims('production', r), { kid: 'nope' }), { revision: r })).text).toMatch(/unknown key/);
    const unsigned = `${b64({ alg: 'none', typ: 'JWT', kid: 'gh-key-1' })}.${b64(ghClaims('production', r))}.x`;
    expect((await oidcPost(unsigned, { revision: r })).text).toMatch(/RS256/);
    expect((await oidcPost('not-a-token', { revision: r })).status).toBe(401);
    expect(jobs).toEqual([]);
  });

  it('refuses to replay a token, and allows destructive migrations only from a manual run', async () => {
    const token = mint(ghClaims('production', rev(104)));
    expect((await oidcPost(token, { revision: rev(104) })).status).toBe(200);
    expect((await oidcPost(token, { revision: rev(104) })).status).toBe(409);
    const pushed = await oidcPost(mint(ghClaims('production', rev(105))), { revision: rev(105), allowDestructive: true });
    expect(pushed.status).toBe(401);
    expect(pushed.text).toMatch(/manual \(workflow_dispatch\) run/);
    const manual = await oidcPost(mint(ghClaims('production', rev(106), { event_name: 'workflow_dispatch' })), { revision: rev(106), allowDestructive: true });
    expect(manual.status).toBe(200);
    expect(jobs.map((j) => j.allowDestructive)).toEqual([false, true]);
  });

  it('only accepts the kind of credentials an environment is configured for', async () => {
    expect((await oidcPost(mint(ghClaims('secret-only', rev(107))), { environment: 'secret-only', revision: rev(107) })).text).toMatch(/OIDC is not enabled/);
    expect((await post(releaseBytes, { ...signed(releaseBytes, { revision: rev(108) }).headers, [HEADER.signature]: '' })).text).toMatch(/missing credentials/);
  });
});

describe('GitHub OIDC helpers', () => {
  it('fetches and caches GitHub signing keys, refetching for an unknown key at most once a minute', async () => {
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'gh-key-1', alg: 'RS256', use: 'sig' };
    let fetches = 0;
    const getKey = githubKeyStore({ jwksUrl: 'https://example.test/jwks', fetchImpl: (async () => { fetches++; return new Response(JSON.stringify({ keys: [jwk] })); }) as typeof fetch });
    const claims = await verifyGithubToken(mint(ghClaims('production', rev(110))), { getKey });
    expect(claims.sha).toBe(rev(110));
    expect(await getKey('gh-key-1')).not.toBeNull();
    expect(await getKey('rotated-key')).toBeNull();
    expect(fetches).toBe(1);
  });

  it('asks the Actions runtime for a token with the receiver audience', async () => {
    let seen = '';
    const runtime = http.createServer((req, res) => { seen = `${req.url} ${req.headers.authorization}`; res.end(JSON.stringify({ value: 'the-token' })); });
    await new Promise<void>((resolve) => runtime.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(runtime.address() as AddressInfo).port}/token?api-version=2.0`;
    expect(await githubActionsToken(undefined, { ACTIONS_ID_TOKEN_REQUEST_URL: base, ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runtime' })).toBe('the-token');
    expect(seen).toBe('/token?api-version=2.0&audience=cardichu-deploy bearer runtime');
    expect(await githubActionsToken(undefined, {})).toBeNull();
    await new Promise((resolve) => runtime.close(resolve));
  });
});
