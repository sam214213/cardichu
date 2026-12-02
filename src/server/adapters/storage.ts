// Object storage boundary. Local disk for development; S3/R2 adapter slots in behind the same interface.
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface StorageProvider { put(key: string, data: Buffer): Promise<void>; get(key: string): Promise<Buffer | null>; remove(key: string): Promise<void> }

class LocalDiskStorage implements StorageProvider {
  constructor(private root: string) {}
  private resolve(key: string) {
    if (!/^[a-z0-9][a-z0-9/_.-]*$/i.test(key) || key.includes('..')) throw new Error('Invalid storage key');
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Invalid storage key');
    return p;
  }
  async put(key: string, data: Buffer) { const p = this.resolve(key); await mkdir(path.dirname(p), { recursive: true }); await writeFile(p, data); }
  async get(key: string) { try { return await readFile(this.resolve(key)); } catch { return null; } }
  async remove(key: string) { try { await unlink(this.resolve(key)); } catch { /* already gone */ } }
}

let provider: StorageProvider | null = null;
export function storage(): StorageProvider {
  if (!provider) provider = new LocalDiskStorage(path.resolve(process.cwd(), process.env.STORAGE_DIR ?? './storage/uploads'));
  return provider;
}
