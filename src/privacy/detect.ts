import { catalog } from './catalog';
import type { Decision, Finding, ManualSpan, PrivacyPolicy } from './types';

type TextRecord = {id: string; text: string};
export type Match = { category: string; start: number; end: number; value: string };
const knownCategories = new Set(catalog.map(row => row.id));
const defaultDecision: Decision = { action: 'remove' };

const patterns = [
  { category: 'PD-013', pattern: /(?<![\w.%+@-])[a-z0-9_][a-z0-9.!#$%&'*+/=?^_`{|}~-]{0,63}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?){1,10}(?![\w@-])/giu },
  { category: 'PD-014', pattern: /(?<![\w+])(?:\+?1[ .-]?)?(?:\([2-9]\d{2}\)[ .-]?|[2-9]\d{2}[ .-])[2-9]\d{2}[ .-]\d{4}(?:[ \t]*(?:x|ext\.?)[ \t]*\d{1,7})?(?!\w)/giu },
  { category: 'PD-029', pattern: /(?<![\w-])(?:sk-[a-z0-9_-]{16,}|ghp_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|xox[baprs]-[a-z0-9-]{12,})(?!\w)/giu },
  { category: 'PD-032', pattern: /(?<![\w.]|\.\d)(?:\d{1,3}\.){3}\d{1,3}(?!\w|\.\d)/gu },
];

export function* localMatches(text: string): Generator<Match> {
  for (const {category, pattern} of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = match[0];
      if (category === 'PD-032' && value.split('.').some(octet => Number(octet) > 255)) continue;
      yield {start: match.index, end: match.index + value.length, category, value};
    }
  }
}

export function hasLikelySecret(text: string): boolean {
  if (/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[a-z0-9._~+\/-]{8,}|\b(?:password|passwd|api[_-]?key|access[_-]?token|client[_-]?secret|authorization)["']?\s*[:=]\s*["']?[^\s"',}]{2,})/i.test(text)) return true;
  for (const match of localMatches(text)) if (match.category === 'PD-029') return true;
  return false;
}

// A local decision token, never a cryptographic digest or a portable source ID.
function reviewTag(text: string): string {
  let a = 0x811c9dc5, b = 5381;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ text.charCodeAt(i);
  }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}

export function literalPattern(value: string): RegExp {
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
}

export function validatePolicy(policy: PrivacyPolicy): void {
  if ((policy.terms?.length ?? 0) > 64 || (policy.spans?.length ?? 0) > 2048 ||
      Object.keys(policy.overrides ?? {}).length > 10_000 || Object.keys(policy.categories ?? {}).length > 100)
    throw new Error('Review supports 64 custom terms, 2,048 manual spans and 10,000 individual decisions per session.');
  const category = (key: string) => {
    if (!knownCategories.has(key)) throw new Error('Choose a category from the privacy catalog.');
  };
  const decision = (value: Decision) => {
    if (!value || !['keep','remove','replace','pseudonym'].includes(value.action) ||
        (value.replacement !== undefined && (typeof value.replacement !== 'string' || value.replacement.length > 256)))
      throw new Error('Choose a supported privacy action and a replacement of at most 256 characters.');
  };
  for (const [key, choice] of Object.entries(policy.categories ?? {})) { category(key); decision(choice); }
  for (const choice of Object.values(policy.overrides ?? {})) decision(choice);
  for (const term of policy.terms ?? []) {
    if (!term.value?.trim() || term.value.length > 256) throw new Error('Enter a custom term of 1 to 256 characters.');
    category(term.category); decision(term.decision);
  }
  for (const span of policy.spans ?? []) { category(span.category); decision(span.decision); }
}

export function scanPrivacy(sources: readonly TextRecord[], policy: PrivacyPolicy = {}): Finding[] {
  const findings: Finding[] = [];
  validatePolicy(policy);
  const terms = (policy.terms ?? []).map(t => ({category: t.category, pattern: literalPattern(t.value)}));
  const spansBySource = new Map<string, ManualSpan[]>();
  for (const span of policy.spans ?? []) {
    const spans = spansBySource.get(span.sourceId) ?? [];
    spans.push(span);
    spansBySource.set(span.sourceId, spans);
  }
  for (const source of sources) {
    const originTag = reviewTag(source.text);
    const add = (match: Match, origin: Finding['origin']) => {
      if (findings.length >= 100_000) throw new Error('Privacy review exceeds 100,000 findings. Select a smaller input.');
      findings.push({...match, sourceId: source.id, origin,
        id: [source.id, originTag, origin, match.category, match.start, match.end].join(':')});
    };
    for (const match of localMatches(source.text)) add(match, 'local');
    for (const term of terms) {
      for (const match of source.text.matchAll(term.pattern)) {
        add({category: term.category, start: match.index, end: match.index + match[0].length, value: match[0]}, 'manual');
      }
    }
    for (const span of spansBySource.get(source.id) ?? []) {
      if (!knownCategories.has(span.category) || !Number.isInteger(span.start) || !Number.isInteger(span.end) ||
          span.start < 0 || span.end <= span.start || span.end > source.text.length) continue;
      const value = source.text.slice(span.start, span.end);
      if (span.expected !== undefined && value !== span.expected) continue;
      add({category: span.category, start: span.start, end: span.end, value}, 'manual');
    }
  }
  return findings.sort((a,b) => a.sourceId.localeCompare(b.sourceId) || a.start - b.start || b.end - a.end || a.category.localeCompare(b.category));
}

export function decisionFor(finding: Finding, policy: PrivacyPolicy): Decision {
  if (Object.hasOwn(policy.overrides ?? {}, finding.id)) return policy.overrides![finding.id];
  if (finding.origin === 'manual') {
    const span = policy.spans?.find(s => s.sourceId === finding.sourceId && s.start === finding.start && s.end === finding.end && s.category === finding.category);
    if (span) return span.decision;
    const term = policy.terms?.find(t => t.category === finding.category && t.value.toLowerCase() === finding.value.toLowerCase());
    if (term) return term.decision;
  }
  return policy.categories?.[finding.category] ?? defaultDecision;
}
