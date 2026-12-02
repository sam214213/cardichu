#!/usr/bin/env node
// Uploads a release to the deploy receiver (deploy/receiver/server.mjs) and streams the server's deploy log.
// Exits 0 only if the server reports a successful deploy.
//
// In GitHub Actions (.github/workflows/deploy.yml, with `permissions: id-token: write`) it authenticates with a
// short-lived OIDC token that GitHub signs for the job, so no deploy secret is stored anywhere:
//   DEPLOY_WEBHOOK_URL=https://<host>/__deploy node deploy/push-release.mjs <release.tgz> <revision> <environment>
// Anywhere else, sign with the environment's shared secret (/etc/cardichu/deploy-<environment>.secret):
//   DEPLOY_WEBHOOK_URL=... DEPLOY_WEBHOOK_SECRET=<secret> node deploy/push-release.mjs <release.tgz> <revision> <env>
//
// ALLOW_DESTRUCTIVE=1 lets the server apply migrations that drop or rewrite data (take a backup first); with OIDC the
// receiver accepts that only from a manual (workflow_dispatch) run.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HEADER, RESULT_PREFIX, sign } from './receiver/protocol.mjs';
import { OIDC_AUDIENCE } from './receiver/github-oidc.mjs';

/** Asks GitHub for this job's OIDC token (needs `permissions: id-token: write`); null outside GitHub Actions. */
export async function githubActionsToken(audience = OIDC_AUDIENCE, env = process.env) {
  const requestUrl = env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) return null;
  const sep = requestUrl.includes('?') ? '&' : '?';
  const res = await fetch(`${requestUrl}${sep}audience=${encodeURIComponent(audience)}`, {
    headers: { authorization: `bearer ${requestToken}`, accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`GitHub refused an OIDC token (HTTP ${res.status}); does the job have "permissions: id-token: write"?`);
  const { value } = await res.json();
  if (typeof value !== 'string' || !value) throw new Error('GitHub returned no OIDC token');
  return value;
}

export async function pushRelease({ file, revision, environment, url, secret, oidcToken, allowDestructive = false, out = process.stdout, timeoutMs = 18 * 60_000 }) {
  if (!secret && !oidcToken) throw new Error('no credentials: run in GitHub Actions with id-token: write, or set DEPLOY_WEBHOOK_SECRET');
  const body = readFileSync(file);
  const fields = {
    environment,
    revision,
    timestamp: Math.floor(Date.now() / 1000),
    contentSha256: createHash('sha256').update(body).digest('hex'),
    contentLength: body.length,
    allowDestructive,
  };
  const res = await fetch(url, {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/gzip',
      [HEADER.environment]: environment,
      [HEADER.revision]: revision,
      [HEADER.timestamp]: String(fields.timestamp),
      [HEADER.contentSha256]: fields.contentSha256,
      [HEADER.allowDestructive]: allowDestructive ? '1' : '0',
      ...(secret ? { [HEADER.signature]: sign(secret, fields) } : { authorization: `Bearer ${oidcToken}` }),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  let tail = '';
  const decoder = new TextDecoder();
  if (res.body) {
    for await (const chunk of res.body) {
      const text = decoder.decode(chunk, { stream: true });
      out.write(text);
      tail = (tail + text).slice(-4000);
    }
  }
  const ok = res.status === 200 && tail.split('\n').some((line) => line.trim() === `${RESULT_PREFIX} success`);
  return { ok, status: res.status };
}

const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const [file, revision, environment] = process.argv.slice(2);
  const url = process.env.DEPLOY_WEBHOOK_URL;
  const secret = process.env.DEPLOY_WEBHOOK_SECRET || undefined;
  if (!file || !revision || !environment) {
    console.error('usage: node deploy/push-release.mjs <release.tgz> <revision> <environment>');
    process.exit(2);
  }
  if (!url) {
    console.error('DEPLOY_WEBHOOK_URL must be set');
    process.exit(2);
  }
  try {
    const oidcToken = secret ? undefined : await githubActionsToken();
    if (!secret && !oidcToken) {
      console.error('No credentials: run in GitHub Actions with "permissions: id-token: write", or set DEPLOY_WEBHOOK_SECRET.');
      process.exit(2);
    }
    console.log(`Authenticating with ${secret ? 'the shared deploy secret' : "this job's GitHub OIDC token"}.`);
    const { ok, status } = await pushRelease({ file, revision, environment, url, secret, oidcToken, allowDestructive: process.env.ALLOW_DESTRUCTIVE === '1' });
    if (status !== 200) console.error(`::error::The deploy receiver answered HTTP ${status} (see the message above). Nothing was deployed.`);
    else if (!ok) console.error('::error::The server did not report a successful deploy (see the log above).');
    process.exit(ok ? 0 : 1);
  } catch (e) {
    console.error(`::error::Could not complete the upload to ${url}: ${e.message}`);
    process.exit(1);
  }
}
