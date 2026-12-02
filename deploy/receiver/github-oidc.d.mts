import type { KeyObject } from 'node:crypto';
export declare const GITHUB_ISSUER: string;
export declare const OIDC_AUDIENCE: string;
export interface GithubClaims {
  iss: string; aud: string | string[]; exp: number; iat?: number; nbf?: number; jti?: string;
  repository?: string; environment?: string; ref?: string; sha?: string; job_workflow_ref?: string;
  event_name?: string; run_id?: string; [claim: string]: unknown;
}
export type KeyLookup = (kid: string) => Promise<KeyObject | null>;
export declare function decodeJwt(token: string): { header: Record<string, unknown>; claims: GithubClaims; signingInput: string; signature: Buffer };
export declare function verifyGithubToken(
  token: string,
  opts: { getKey: KeyLookup; audience?: string; issuer?: string; now?: number; leeway?: number },
): Promise<GithubClaims>;
export declare function githubKeyStore(opts?: { jwksUrl?: string; fetchImpl?: typeof fetch }): KeyLookup;
