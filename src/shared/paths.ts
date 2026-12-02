/**
 * Where to send someone after signing in. Only same-site paths are allowed: "/vendor/book/x" is fine, but
 * "//evil.example" (protocol-relative) and "/\evil.example" (browsers treat "\" as "/") would leave the site
 * and turn the login page into a phishing redirect.
 */
export function safeNextPath(next: string | null | undefined, fallback: string): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  return next;
}
