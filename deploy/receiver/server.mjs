#!/usr/bin/env node
// Cardichu deploy receiver: installs the releases that the CI deploy job uploads over HTTPS.
//
// GitHub's runners can't reach the server over SSH (its AWS security group only admits the owner's IP), but they can
// reach HTTPS. nginx proxies POST /__deploy to this process on 127.0.0.1 (deploy/setup-pull-deploy.sh sets it up).
// For each request the receiver:
//   1. authenticates it from its headers alone, before reading the body, in one of two ways:
//      - GitHub Actions OIDC (what CI uses): "Authorization: Bearer <token>", a short-lived token GitHub signs for the
//        deploy job. The receiver checks GitHub's signature, then that the token is for this repository, this
//        environment, the main branch, the deploy workflow and exactly the commit being deployed. No deploy secret
//        is stored in GitHub.
//      - a shared secret (manual deploys): an HMAC signature over the request (deploy/receiver/protocol.mjs).
//      It refuses stale timestamps, replays and a second deploy of an environment that is already deploying.
//   2. stores the upload and checks it against the declared SHA-256 and length
//   3. runs that release's own deploy/remote-deploy.sh for the environment, the same script the SSH flow used
//      (migration guard, migrate, atomic switch, health check, automatic rollback), streaming its output back
//   4. ends the response with "CARDICHU-DEPLOY-RESULT: success" or "CARDICHU-DEPLOY-RESULT: failure (...)"
//
// Config: JSON at $RECEIVER_CONFIG (default /etc/cardichu/deploy-receiver.json), for example
//   { "listen": { "host": "127.0.0.1", "port": 9100 }, "spoolDir": "/var/lib/cardichu-deploy", "maxBytes": 20971520,
//     "oidc": { "audience": "cardichu-deploy" },
//     "environments": { "production": {
//         "appRoot": "/opt/cardichu", "appPort": 3000, "servicePrefix": "cardichu",
//         "github": { "repository": "owner/repo", "environment": "production", "ref": "refs/heads/main",
//                     "workflow": ".github/workflows/deploy.yml" },
//         "secretFile": "/etc/cardichu/deploy-production.secret" } } }
// Each environment needs "github" (OIDC), "secretFile" (shared secret), or both.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HEADER, MAX_SKEW_SECONDS, RESULT_PREFIX, parseFields, verify } from './protocol.mjs';
import { OIDC_AUDIENCE, githubKeyStore, verifyGithubToken } from './github-oidc.mjs';

const NAME = /^[a-z][a-z0-9-]{0,31}$/;
const REPLAY_MEMORY_MS = 2 * MAX_SKEW_SECONDS * 1000;

export function loadConfig(file) {
  return validateConfig(JSON.parse(readFileSync(file, 'utf8')), file);
}

export function validateConfig(c, source = 'config') {
  const environments = c.environments ?? {};
  if (!Object.keys(environments).length) throw new Error(`${source}: no environments configured`);
  for (const [name, e] of Object.entries(environments)) {
    if (!NAME.test(name)) throw new Error(`${source}: invalid environment name "${name}"`);
    for (const key of ['appRoot', 'servicePrefix']) {
      if (typeof e[key] !== 'string' || !e[key]) throw new Error(`${source}: environments.${name}.${key} is required`);
    }
    if (!Number.isInteger(e.appPort)) throw new Error(`${source}: environments.${name}.appPort must be a port number`);
    if (!e.github && !e.secretFile) throw new Error(`${source}: environments.${name} needs "github" (OIDC) or "secretFile"`);
    if (e.github) {
      const g = e.github;
      if (typeof g.repository !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(g.repository)) throw new Error(`${source}: environments.${name}.github.repository must be owner/name`);
      if (typeof g.environment !== 'string' || !g.environment) throw new Error(`${source}: environments.${name}.github.environment is required`);
      if (typeof g.ref !== 'string' || !g.ref.startsWith('refs/')) throw new Error(`${source}: environments.${name}.github.ref must look like refs/heads/main`);
    }
  }
  return {
    listen: { host: c.listen?.host ?? '127.0.0.1', port: Number(c.listen?.port ?? 9100) },
    spoolDir: c.spoolDir ?? '/var/lib/cardichu-deploy',
    maxBytes: Number(c.maxBytes ?? 20 * 1024 * 1024),
    oidc: { audience: c.oidc?.audience ?? OIDC_AUDIENCE },
    environments,
  };
}

export function createReceiver(config, deps = {}) {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const runDeploy = deps.runDeploy ?? runRemoteDeploy;
  const log = deps.log ?? ((message) => console.log(message));
  let getKey = deps.getKey; // GitHub's OIDC signing keys; fetched on first use unless injected (tests)
  const audience = config.oidc?.audience ?? OIDC_AUDIENCE;
  const seen = new Map(); // signature or token id -> forget after (ms)
  const busy = new Set();
  mkdirSync(config.spoolDir, { recursive: true, mode: 0o700 });

  const server = http.createServer((req, res) => {
    res.on('error', () => {}); // the client may hang up mid-deploy; the deploy itself carries on
    handle(req, res).catch((e) => {
      log(`receiver error: ${e?.stack ?? e}`);
      if (!res.headersSent) reply(res, 500, 'internal error');
      else res.end(`${RESULT_PREFIX} failure (receiver error)\n`);
    });
  });
  server.requestTimeout = 10 * 60_000;
  return server;

  async function handle(req, res) {
    const from = req.headers['x-real-ip'] ?? req.socket.remoteAddress;
    if (new URL(req.url ?? '/', 'http://receiver').pathname !== '/__deploy') return reply(res, 404, 'not found');
    if (req.method !== 'POST') return reply(res, 405, 'POST only', { allow: 'POST' });

    let f;
    try {
      f = parseFields(req.headers);
    } catch (e) {
      log(`rejected request from ${from}: ${e.message}`);
      return reply(res, 400, e.message);
    }
    if (!Object.hasOwn(config.environments, f.environment)) return reply(res, 404, `unknown environment "${f.environment}"`);
    const settings = config.environments[f.environment];
    if (Math.abs(now() - f.timestamp) > MAX_SKEW_SECONDS) {
      log(`rejected ${f.environment} from ${from}: timestamp outside the allowed window`);
      return reply(res, 401, 'timestamp outside the allowed window');
    }
    const bearer = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(req.headers.authorization ?? '')?.[1];
    let replayKey;
    let via;
    if (bearer) {
      // GitHub Actions OIDC: GitHub's signature, then this receiver's policy for the environment.
      if (!settings.github) return reply(res, 401, `GitHub OIDC is not enabled for ${f.environment}`);
      let claims;
      try {
        getKey ??= githubKeyStore();
        claims = await verifyGithubToken(bearer, { getKey, audience, now: now() });
      } catch (e) {
        log(`rejected ${f.environment} from ${from}: ${e.message}`);
        return reply(res, 401, e.message);
      }
      const g = settings.github;
      const mismatched = [];
      if (claims.repository !== g.repository) mismatched.push(`repository ${claims.repository}`);
      if (claims.environment !== g.environment) mismatched.push(`environment ${claims.environment ?? '(none)'}`);
      if (claims.ref !== g.ref) mismatched.push(`ref ${claims.ref}`);
      if (g.workflow && claims.job_workflow_ref !== `${g.repository}/${g.workflow}@${g.ref}`) mismatched.push(`workflow ${claims.job_workflow_ref ?? '(none)'}`);
      if (claims.sha !== f.revision) mismatched.push(`commit ${claims.sha}`);
      if (f.allowDestructive && claims.event_name !== 'workflow_dispatch') mismatched.push('destructive migrations need a manual (workflow_dispatch) run');
      if (mismatched.length) {
        log(`rejected ${f.environment} from ${from}: token not valid for this deploy (${mismatched.join('; ')})`);
        return reply(res, 401, `token not valid for this deploy: ${mismatched.join('; ')}`);
      }
      replayKey = `jti:${claims.jti ?? bearer.split('.')[2]}`;
      via = `GitHub Actions run ${claims.run_id ?? '?'} (${claims.event_name ?? '?'})`;
    } else if (req.headers[HEADER.signature]) {
      let secret = '';
      try { secret = settings.secretFile ? readFileSync(settings.secretFile, 'utf8').trim() : ''; } catch { /* reported below */ }
      if (!secret) return reply(res, 401, `shared-secret deploys are not enabled for ${f.environment}`);
      const signature = req.headers[HEADER.signature];
      if (!verify(secret, f, signature)) {
        log(`rejected ${f.environment} from ${from}: bad signature`);
        return reply(res, 401, 'signature does not match');
      }
      replayKey = `sig:${signature}`;
      via = 'shared secret';
    } else {
      return reply(res, 401, `missing credentials: an Authorization bearer token or ${HEADER.signature}`);
    }
    const t = Date.now();
    for (const [key, forgetAt] of seen) if (forgetAt < t) seen.delete(key);
    if (seen.has(replayKey)) return reply(res, 409, 'this signed request was already used');
    seen.set(replayKey, t + REPLAY_MEMORY_MS);
    if (f.contentLength > config.maxBytes) return reply(res, 413, `release is larger than ${config.maxBytes} bytes`);
    if (busy.has(f.environment)) return reply(res, 409, `a deploy of ${f.environment} is already running`);

    busy.add(f.environment);
    const workDir = mkdtempSync(path.join(config.spoolDir, `${f.environment}-`));
    try {
      const tgz = path.join(workDir, 'release.tgz');
      await receive(req, tgz, f);
      log(`deploying ${f.environment} revision ${f.revision} (from ${from}, authenticated by ${via})`);
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      res.write(`receiver: ${f.environment} release ${f.revision} received (${f.contentLength} bytes, checksum verified; authenticated by ${via})\n`);
      let code;
      try {
        code = await runDeploy({ environment: f.environment, settings, tgz, revision: f.revision, allowDestructive: f.allowDestructive, workDir }, (chunk) => res.write(chunk));
      } catch (e) {
        res.write(`receiver: could not run the deploy: ${e.message}\n`);
        code = 1;
      }
      const result = code === 0 ? 'success' : `failure (exit ${code})`;
      log(`deploy of ${f.environment} revision ${f.revision}: ${result}`);
      res.end(`${RESULT_PREFIX} ${result}\n`);
    } catch (e) {
      log(`rejected ${f.environment} upload from ${from}: ${e.message}`);
      if (!res.headersSent) reply(res, 400, e.message);
      else res.end(`${RESULT_PREFIX} failure (${e.message})\n`);
    } finally {
      busy.delete(f.environment);
      rmSync(workDir, { recursive: true, force: true });
    }
  }
}

/** Streams the body to `file`, then proves it is exactly the signed upload (length and SHA-256). */
async function receive(req, file, f) {
  const hash = createHash('sha256');
  let bytes = 0;
  const meter = new Transform({
    transform(chunk, _encoding, done) {
      bytes += chunk.length;
      if (bytes > f.contentLength) return done(new Error('upload is larger than its signed length'));
      hash.update(chunk);
      done(null, chunk);
    },
  });
  await pipeline(req, meter, createWriteStream(file, { flags: 'wx', mode: 0o600 }));
  if (bytes !== f.contentLength) throw new Error('upload is shorter than its signed length');
  if (hash.digest('hex') !== f.contentSha256) throw new Error('upload does not match its signed checksum');
}

function reply(res, status, message, headers = {}) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', connection: 'close', ...headers });
  res.end(`${message}\n`);
}

/** Runs the release's own deploy/remote-deploy.sh for one environment; resolves with its exit code. */
export function runRemoteDeploy({ settings, tgz, revision, allowDestructive, workDir }, write) {
  const extracted = spawnSync('tar', ['-xzf', tgz, '-C', workDir, 'deploy/remote-deploy.sh'], { encoding: 'utf8' });
  if (extracted.status !== 0) {
    write(`receiver: the release has no deploy/remote-deploy.sh (${(extracted.stderr ?? '').trim()})\n`);
    return Promise.resolve(1);
  }
  return new Promise((resolve) => {
    const child = spawn('bash', [path.join(workDir, 'deploy/remote-deploy.sh'), tgz, revision], {
      cwd: workDir,
      env: {
        PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
        HOME: process.env.HOME ?? '/home/ubuntu',
        LANG: 'C.UTF-8',
        APP_ROOT: settings.appRoot,
        APP_PORT: String(settings.appPort),
        SERVICE_PREFIX: settings.servicePrefix,
        ALLOW_DESTRUCTIVE_MIGRATIONS: allowDestructive ? '1' : '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', write);
    child.stderr.on('data', write);
    child.on('error', (e) => { write(`receiver: ${e.message}\n`); resolve(1); });
    child.on('close', (code, signal) => resolve(code ?? (signal ? 128 : 1)));
  });
}

const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const config = loadConfig(process.env.RECEIVER_CONFIG ?? '/etc/cardichu/deploy-receiver.json');
  const server = createReceiver(config);
  server.listen(config.listen.port, config.listen.host, () => {
    console.log(`cardichu deploy receiver on ${config.listen.host}:${config.listen.port} for ${Object.keys(config.environments).join(', ')}`);
  });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(() => process.exit(0)));
}
