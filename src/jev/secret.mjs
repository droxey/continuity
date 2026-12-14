// These conservative transport checks are independent of the user's removal choices.
export const credentialPattern=/(?<![\w-])(?:sk-[a-z0-9_-]{16,}|ghp_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|xox[baprs]-[a-z0-9-]{12,})(?!\w)/giu;
export function hasLikelySecret(text) {
  if(text.matchAll(credentialPattern).next().value)return true;
  return /(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[a-z0-9._~+\/-]{8,}|\b(?:password|passwd|api[_-]?key|access[_-]?token|client[_-]?secret|authorization)["']?\s*[:=]\s*["']?[^\s"',}]{2,})/i.test(text);
}
