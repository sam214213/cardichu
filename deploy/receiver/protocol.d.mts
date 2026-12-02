export interface SignedFields {
  environment: string;
  revision: string;
  timestamp: number;
  contentSha256: string;
  contentLength: number;
  allowDestructive: boolean;
}
export declare const HEADER: Readonly<{
  environment: 'x-cardichu-environment';
  revision: 'x-cardichu-revision';
  timestamp: 'x-cardichu-timestamp';
  contentSha256: 'x-cardichu-content-sha256';
  allowDestructive: 'x-cardichu-allow-destructive';
  signature: 'x-cardichu-signature';
}>;
export declare const MAX_SKEW_SECONDS: number;
export declare const RESULT_PREFIX: string;
export declare function canonical(fields: SignedFields): string;
export declare function sign(secret: string, fields: SignedFields): string;
export declare function verify(secret: string, fields: SignedFields, signature: unknown): boolean;
export declare function parseFields(headers: Record<string, string | string[] | undefined>): SignedFields;
