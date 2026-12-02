// Upload security: magic-byte sniffing (never trust the client MIME type), size limits per purpose,
// random server-generated keys, SVG/HTML refused, private files served only after an ownership check.
import { eq } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { uploads } from '@/server/db/schema';
import { storage } from '@/server/adapters/storage';
import { badRequest } from '@/server/lib/errors';
import { randomToken } from '@/server/lib/crypto';

export type UploadPurpose = 'logo' | 'banner' | 'floor_background' | 'vendor_document' | 'photo';
const RULES: Record<UploadPurpose, { mimes: string[]; maxBytes: number; visibility: 'public' | 'private' }> = {
  logo: { mimes: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 5 * 1024 * 1024, visibility: 'public' },
  banner: { mimes: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 8 * 1024 * 1024, visibility: 'public' },
  photo: { mimes: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 8 * 1024 * 1024, visibility: 'public' },
  floor_background: { mimes: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 15 * 1024 * 1024, visibility: 'public' },
  vendor_document: { mimes: ['application/pdf', 'image/png', 'image/jpeg'], maxBytes: 10 * 1024 * 1024, visibility: 'private' },
};
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' };

export function sniffMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  return null;
}

export async function saveUpload(input: { data: Buffer; originalName: string; purpose: UploadPurpose; ownerUserId: string | null; vendorId?: string | null }) {
  const rule = RULES[input.purpose];
  if (!rule) throw badRequest('Unknown upload purpose.');
  if (input.data.length === 0) throw badRequest('The file is empty.');
  if (input.data.length > rule.maxBytes) throw badRequest(`Files for this field must be under ${Math.round(rule.maxBytes / 1024 / 1024)} MB.`);
  const mime = sniffMime(input.data);
  if (!mime || !rule.mimes.includes(mime)) throw badRequest(`Upload a ${rule.mimes.map((m) => EXT[m].toUpperCase()).join(', ')} file.`);
  const key = `${rule.visibility}/${input.purpose}/${new Date().toISOString().slice(0, 7)}/${randomToken(16)}.${EXT[mime]}`;
  await storage().put(key, input.data);
  const [row] = await db.insert(uploads).values({
    key, ownerUserId: input.ownerUserId, visibility: rule.visibility, purpose: input.purpose, mimeType: mime,
    sizeBytes: input.data.length, originalName: input.originalName.slice(0, 200), vendorId: input.vendorId ?? null,
  }).returning();
  return { key: row.key, url: fileUrl(row.key), mimeType: mime, sizeBytes: row.sizeBytes, originalName: row.originalName };
}

export const fileUrl = (key: string | null | undefined) => (key ? `/api/v1/files/${key}` : null);

export async function readUpload(key: string) {
  const [row] = await db.select().from(uploads).where(eq(uploads.key, key));
  if (!row) return null;
  const data = await storage().get(key);
  return data ? { row, data } : null;
}
