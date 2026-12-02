// Set a new password for an account, typed by the operator (never echoed, never logged), and sign it out
// everywhere. Run it on the server in an interactive terminal:
//
//   ssh -t ubuntu@<host> 'cd /opt/cardichu/current && npm run user:set-password -- admin@cardichu.dev'
import { and, eq, inArray } from 'drizzle-orm';
import { db, getPool } from '@/server/db/client';
import { authTokens, sessions, users } from '@/server/db/schema';
import { hashPassword, isStrongEnough, PASSWORD_RULE } from '@/server/auth/password';

function askHidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (chunk: string) => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); process.stdout.write('\n');
          resolve(value); return;
        }
        if (c === '\u0003') { stdin.setRawMode(false); process.stdout.write('\n'); process.exit(130); } // Ctrl-C
        if (c === '\u007f' || c === '\b') { value = value.slice(0, -1); continue; }
        value += c;
      }
    };
    stdin.on('data', onData);
  });
}

async function main() {
  const email = (process.argv[2] ?? '').trim().toLowerCase();
  if (!email) throw new Error('Usage: npm run user:set-password -- <email>');
  if (!process.stdin.isTTY) throw new Error('Run this in an interactive terminal (ssh -t ...) so the password is not echoed or logged.');
  const [user] = await db.select({ id: users.id, kind: users.kind }).from(users).where(eq(users.email, email));
  if (!user) throw new Error(`No account with the email ${email}.`);

  const password = await askHidden(`New password for ${email} (${user.kind}): `);
  if (!isStrongEnough(password)) throw new Error(PASSWORD_RULE);
  if ((await askHidden('Type it again: ')) !== password) throw new Error('The two passwords did not match. Nothing was changed.');

  await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, user.id));
  const ended = await db.delete(sessions).where(eq(sessions.userId, user.id)).returning({ id: sessions.id });
  await db.delete(authTokens).where(and(eq(authTokens.userId, user.id), inArray(authTokens.kind, ['reset_password', 'trusted_device'])));
  console.log(`Password updated for ${email}. Signed out ${ended.length} session(s).`);
}

main()
  .catch((e) => { console.error((e as Error).message); process.exitCode = 1; })
  .finally(() => getPool().end());
