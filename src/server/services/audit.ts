import { db, type Executor } from '@/server/db/client';
import { auditLogs } from '@/server/db/schema';
import { actorLabel, type Actor } from '@/server/auth/actors';

export async function audit(x: Executor | null, e: { actor: Actor | null; action: string; entityType: string; entityId?: string | null; summary: string; data?: Record<string, unknown>; ip?: string | null }) {
  await (x ?? db).insert(auditLogs).values({
    actorUserId: e.actor?.userId ?? null, actorLabel: actorLabel(e.actor), action: e.action, entityType: e.entityType,
    entityId: e.entityId ?? null, summary: e.summary, data: e.data ?? {}, ip: e.ip ?? null,
  });
}
