import { eq, sql } from 'drizzle-orm';
import { db, type Executor } from '@/server/db/client';
import { creditLedger, vendors } from '@/server/db/schema';
import { badRequest } from '@/server/lib/errors';

/** Append to the credit ledger and keep the cached balance in step (same transaction). Debits can't overdraw. */
export async function postCredit(x: Executor, e: { vendorId: string; amountCents: number; reason: string; refType?: string; refId?: string; createdBy?: string | null }) {
  if (e.amountCents === 0) return;
  const [v] = await x.update(vendors)
    .set({ creditBalanceCents: sql`${vendors.creditBalanceCents} + ${e.amountCents}` })
    .where(e.amountCents < 0 ? sql`${vendors.id} = ${e.vendorId} and ${vendors.creditBalanceCents} + ${e.amountCents} >= 0` : eq(vendors.id, e.vendorId))
    .returning({ balance: vendors.creditBalanceCents });
  if (!v) throw badRequest('Not enough account credit.');
  await x.insert(creditLedger).values({ vendorId: e.vendorId, amountCents: e.amountCents, reason: e.reason, refType: e.refType ?? null, refId: e.refId ?? null, createdBy: e.createdBy ?? null });
  return v.balance;
}

export const creditHistory = (vendorId: string) => db.select().from(creditLedger).where(eq(creditLedger.vendorId, vendorId)).orderBy(sql`${creditLedger.createdAt} desc`);
