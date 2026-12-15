import { catalog } from './catalog';
import {credentialPattern} from '../jev/secret.mjs';
export {hasLikelySecret} from '../jev/secret.mjs';
import type { Decision, Finding, ManualSpan, PrivacyPolicy } from './types';

type TextRecord = {id: string; text: string};
export type Match = { category: string; start: number; end: number; value: string };
const knownCategories = new Set(catalog.map(row => row.id));
const defaultDecision: Decision = { action: 'remove' };

const patterns = [
  { category: 'PD-013', pattern: /(?<![\w.%+@-])[a-z0-9_][a-z0-9.!#$%&'*+/=?^_`{|}~-]{0,63}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?){1,10}(?![\w@-])/giu },
  { category: 'PD-014', pattern: /(?<![\w+])(?:\+?1[ .-]?)?(?:\([2-9]\d{2}\)[ .-]?|[2-9]\d{2}[ .-])[2-9]\d{2}[ .-]\d{4}(?:[ \t]*(?:x|ext\.?)[ \t]*\d{1,7})?(?!\w)/giu },
  { category: 'PD-029', pattern: credentialPattern },
  { category: 'PD-032', pattern: /(?<![\w.]|\.\d)(?:\d{1,3}\.){3}\d{1,3}(?!\w|\.\d)/gu },
];

function isPhoneInBuildIdentifier(text: string, start: number, end: number): boolean {
  const prefix = text.slice(Math.max(0, start - 32), start);
  const suffix = text.slice(end, end + 16);
  return /(?:^|\b)build\+\d+[ \t]*$/i.test(prefix) && /^-[a-z][a-z0-9]*\b/i.test(suffix);
}

// A version pin (pkg@1.2.3) has no letter in its last label, and an scp-style
// remote (git@host:path) runs straight into a path after the colon.
function isPinOrRemote(text: string, end: number, value: string): boolean {
  const lastLabel = value.slice(value.lastIndexOf('.') + 1);
  return !/[a-z]/i.test(lastLabel) || /^:[\w~./-]/.test(text.slice(end, end + 2));
}

export function* localMatches(text: string): Generator<Match> {
  for (const {category, pattern} of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = match[0];
      if (category === 'PD-032' && value.split('.').some(octet => Number(octet) > 255)) continue;
      if (category === 'PD-013' && isPinOrRemote(text, match.index + value.length, value)) continue;
      if (category === 'PD-014' && isPhoneInBuildIdentifier(text, match.index, match.index + value.length)) continue;
      yield {start: match.index, end: match.index + value.length, category, value};
    }
  }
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
  const terms = (policy.terms ?? []).map((t,index) => ({category: t.category, pattern: literalPattern(t.value),decision:t.decision,tag:'term-'+index}));
  const spansBySource = new Map<string, ManualSpan[]>();
  for (const span of policy.spans ?? []) {
    const spans = spansBySource.get(span.sourceId) ?? [];
    spans.push(span);
    spansBySource.set(span.sourceId, spans);
  }
  for (const source of sources) {
    const originTag = reviewTag(source.text);
    const add = (match: Match, origin: Finding['origin'], tag = origin as string, manualDecision?: Decision) => {
      if (findings.length >= 100_000) throw new Error('Privacy review exceeds 100,000 findings. Select a smaller input.');
      findings.push({...match, sourceId: source.id, origin, manualDecision,
        id: [source.id, originTag, tag, match.category, match.start, match.end].join(':')});
    };
    for (const match of localMatches(source.text)) add(match, 'local');
    for (const term of terms) {
      for (const match of source.text.matchAll(term.pattern)) {
        add({category: term.category, start: match.index, end: match.index + match[0].length, value: match[0]}, 'manual',term.tag,term.decision);
      }
    }
    for (const [index,span] of (spansBySource.get(source.id) ?? []).entries()) {
      if (!knownCategories.has(span.category) || !Number.isInteger(span.start) || !Number.isInteger(span.end) ||
          span.start < 0 || span.end <= span.start || span.end > source.text.length) continue;
      const value = source.text.slice(span.start, span.end);
      if (span.expected !== undefined && value !== span.expected) continue;
      add({category: span.category, start: span.start, end: span.end, value}, 'manual','span-'+index,span.decision);
    }
  }
  return findings.sort((a,b) => a.sourceId.localeCompare(b.sourceId) || a.start - b.start || b.end - a.end || a.category.localeCompare(b.category));
}

export function decisionFor(finding: Finding, policy: PrivacyPolicy): Decision {
  if (Object.hasOwn(policy.overrides ?? {}, finding.id)) return policy.overrides![finding.id];
  if (finding.manualDecision) return finding.manualDecision;
  return policy.categories?.[finding.category] ?? defaultDecision;
}
