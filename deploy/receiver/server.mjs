#!/usr/bin/env node
// Cardichu deploy receiver: installs the releases that the CI deploy job uploads over HTTPS.
//
// GitHub's runners can't reach the server over SSH (its AWS security group only admits the owner's IP), but they can
// reach HTTPS. nginx proxies POST /__deploy to this process on 127.0.0.1 (deploy/setup-pull-deploy.sh sets it up).
// For each request the receiver:
//   1. authenticates the signed headers (deploy/receiver/protocol.mjs) with that environment's secret before reading
//      the body, and refuses stale timestamps, replayed signatures and a second deploy of a busy environment
//   2. stores the upload and checks it against the signed SHA-256 and length
//   3. runs that release's own deploy/remote-deploy.sh for the environment, the same script the SSH flow used
//      (migration guard, migrate, atomic switch, health check, automatic rollback), streaming its output back
//   4. ends the response with "CARDICHU-DEPLOY-RESULT: success" or "CARDICHU-DEPLOY-RESULT: failure (...)"
//
// Config: JSON at $RECEIVER_CONFIG (default /etc/cardichu/deploy-receiver.json), for example
//   { "listen": { "host": "127.0.0.1", "port": 9100 }, "spoolDir": "/var/lib/cardichu-deploy", "maxBytes": 20971520,
//     "environments": { "production": { "secretFile": "/etc/cardichu/deploy-production.secret",
//                                       "appRoot": "/opt/cardichu", "appPort": 3000, "servicePrefix": "cardichu" } } }
import http from 'node:http';
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HEADER, MAX_SKEW_SECONDS, RESULT_PREFIX, parseFields, verify } from './protocol.mjs';

const NAME = /^[a-z][a-z0-9-]{0,31}$/;
const REPLAY_MEMORY_MS = 2 * MAX_SKEW_SECONDS * 1000;

export function loadConfig(file) {
  const c = JSON.parse(readFileSync(file, 'utf8'));
  const environments = c.environments ?? {};
  if (!Object.keys(environments).length) throw new Error(`${file}: no environments configured`);
  for (const [name, e] of Object.entries(environments)) {
    if (!NAME.test(name)) throw new Error(`${file}: invalid environment name "${name}"`);
    for (const key of ['secretFile', 'appRoot', 'servicePrefix']) {
      if (typeof e[key] !== 'string' || !e[key]) throw new Error(`${file}: environments.${name}.${key} is required`);
    }
    if (!Number.isInteger(e.appPort)) throw new Error(`${file}: environments.${name}.appPort must be a port number`);
  }
  return {
    listen: { host: c.listen?.host ?? '127.0.0.1', port: Number(c.listen?.port ?? 9100) },
    spoolDir: c.spoolDir ?? '/var/lib/cardichu-deploy',
    maxBytes: Number(c.maxBytes ?? 20 * 1024 * 1024),
    environments,
  };
}

export function createReceiver(config, deps = {}) {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const runDeploy = deps.runDeploy ?? runRemoteDeploy;
  const log = deps.log ?? ((message) => console.log(message));
  const seen = new Map(); // signature -> forget after (ms)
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
    let secret = '';
    try { secret = readFileSync(settings.secretFile, 'utf8').trim(); } catch { /* reported below */ }
    if (!secret) return reply(res, 500, `the receiver has no secret for ${f.environment}`);
    const signature = req.headers[HEADER.signature];
    if (!verify(secret, f, signature)) {
      log(`rejected ${f.environment} from ${from}: bad signature`);
      return reply(res, 401, 'signature does not match');
    }
    const t = Date.now();
    for (const [sig, forgetAt] of seen) if (forgetAt < t) seen.delete(sig);
    if (seen.has(signature)) return reply(res, 409, 'this signed request was already used');
    seen.set(signature, t + REPLAY_MEMORY_MS);
    if (f.contentLength > config.maxBytes) return reply(res, 413, `release is larger than ${config.maxBytes} bytes`);
    if (busy.has(f.environment)) return reply(res, 409, `a deploy of ${f.environment} is already running`);

    busy.add(f.environment);
    const workDir = mkdtempSync(path.join(config.spoolDir, `${f.environment}-`));
    try {
      const tgz = path.join(workDir, 'release.tgz');
      await receive(req, tgz, f);
      log(`deploying ${f.environment} revision ${f.revision} (requested from ${from})`);
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      res.write(`receiver: ${f.environment} release ${f.revision} received (${f.contentLength} bytes, checksum verified)\n`);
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
