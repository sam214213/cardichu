export declare function githubActionsToken(audience?: string, env?: Record<string, string | undefined>): Promise<string | null>;
export declare function pushRelease(opts: {
  file: string;
  revision: string;
  environment: string;
  url: string;
  secret?: string;
  oidcToken?: string;
  allowDestructive?: boolean;
  out?: { write(text: string): unknown };
  timeoutMs?: number;
}): Promise<{ ok: boolean; status: number }>;
