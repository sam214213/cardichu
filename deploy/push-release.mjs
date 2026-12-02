#!/usr/bin/env node
// Uploads a release to the deploy receiver (deploy/receiver/server.mjs) and streams the server's deploy log.
// Used by .github/workflows/deploy.yml. Exits 0 only if the server reports a successful deploy.
//
//   DEPLOY_WEBHOOK_URL=https://<host>/__deploy DEPLOY_WEBHOOK_SECRET=<secret> \
//     node deploy/push-release.mjs <release.tgz> <revision> <environment>
//
// ALLOW_DESTRUCTIVE=1 lets the server apply migrations that drop or rewrite data (take a backup first).
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HEADER, RESULT_PREFIX, sign } from './receiver/protocol.mjs';

export async function pushRelease({ file, revision, environment, url, secret, allowDestructive = false, out = process.stdout, timeoutMs = 18 * 60_000 }) {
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
      [HEADER.signature]: sign(secret, fields),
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
  const secret = process.env.DEPLOY_WEBHOOK_SECRET;
  if (!file || !revision || !environment) {
    console.error('usage: node deploy/push-release.mjs <release.tgz> <revision> <environment>');
    process.exit(2);
  }
  if (!url || !secret) {
    console.error('DEPLOY_WEBHOOK_URL and DEPLOY_WEBHOOK_SECRET must be set');
    process.exit(2);
  }
  try {
    const { ok, status } = await pushRelease({ file, revision, environment, url, secret, allowDestructive: process.env.ALLOW_DESTRUCTIVE === '1' });
    if (status !== 200) console.error(`::error::The deploy receiver answered HTTP ${status} (see the message above). Nothing was deployed.`);
    else if (!ok) console.error('::error::The server did not report a successful deploy (see the log above).');
    process.exit(ok ? 0 : 1);
  } catch (e) {
    console.error(`::error::Could not complete the upload to ${url}: ${e.message}`);
    process.exit(1);
  }
}
