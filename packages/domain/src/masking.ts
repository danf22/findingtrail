const PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g,
];
/** AWS secret access key after a context key; the key is kept and the value is masked. */
const AWS_SECRET_CONTEXT =
  /(\b(?:aws_secret_access_key|secret_access_key|SecretAccessKey)["']?\s*[=:]\s*["']?)[A-Za-z0-9/+=]{40}(?![A-Za-z0-9/+=])/gi;
/** Standalone 40-character base64 token between delimiters. */
const BARE_40 = /(?<![A-Za-z0-9/+=_-])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=_-])/g;
/** Requires an uppercase letter, a lowercase letter and a digit, and rejects hex-only strings (git SHA-1). */
function looksLikeAwsSecret(token: string): boolean {
  return /[A-Z]/.test(token) && /[a-z]/.test(token) && /\d/.test(token) && !/^[0-9a-fA-F]{40}$/.test(token);
}
export const MASK = '[REDACTED]';
export function maskSecrets(text: string): string {
  let out = PATTERNS.reduce((acc, re) => acc.replace(re, MASK), text);
  out = out.replace(AWS_SECRET_CONTEXT, (_m, prefix: string) => prefix + MASK);
  return out.replace(BARE_40, (m) => (looksLikeAwsSecret(m) ? MASK : m));
}
