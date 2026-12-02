export declare function pushRelease(opts: {
  file: string;
  revision: string;
  environment: string;
  url: string;
  secret: string;
  allowDestructive?: boolean;
  out?: { write(text: string): unknown };
  timeoutMs?: number;
}): Promise<{ ok: boolean; status: number }>;
