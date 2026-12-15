import type { SourceText } from '../domain/types';
import { decisionFor, localMatches, scanPrivacy } from './detect';
import { fold, LiteralIndex } from './literals';
import type { Decision, PrivacyPolicy } from './types';

type Rule = {category:string; decision:Decision; priority:number};
type Edit = {start:number; end:number; rule:Rule; key:string};
const protection = {keep:0, pseudonym:1, replace:2, remove:3} as const;
const defaultDecision:Decision = {action:'remove'};

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, child]) => [key, canonical(child)]));
  }
  return value;
}

export async function privacyFingerprint(policy: PrivacyPolicy, removal = true): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(canonical({version:1, removal, policy})));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2,'0')).join('');
}

export function projectPrivacy(sources: readonly SourceText[], policy: PrivacyPolicy, removal:boolean) {
  const findings = scanPrivacy(sources, policy);
  const rules = new Map<string,Rule>();
  // Resolve choices on one occurrence first. If identical private text has different
  // decisions across records, use the stronger protection for all derived copies.
  const strongest = (old:Rule | undefined, next:Rule) =>
    !old || protection[next.decision.action] > protection[old.decision.action];
  const add = (value:string, rule:Rule) => {
    const key = fold(value);
    if (strongest(rules.get(key),rule)) rules.set(key,rule);
  };
  const occurred = new Set<string>();
  for (let i=0; i<findings.length;) {
    const first=findings[i];
    let chosen:Rule | undefined;
    do {
      const f=findings[i++];
      const explicit = Object.hasOwn(policy.overrides ?? {}, f.id);
      const rule={category:f.category, decision:decisionFor(f,policy), priority:explicit ? 3 : f.origin==='manual' ? 2 : 1};
      if (!chosen || strongest(chosen,rule) ||
          (protection[rule.decision.action] === protection[chosen.decision.action] && rule.priority > chosen.priority))
        chosen=rule;
    } while (i<findings.length && findings[i].sourceId===first.sourceId && findings[i].start===first.start && findings[i].end===first.end);
    occurred.add(fold(first.value));
    add(first.value,chosen!);
  }
  for (const term of policy.terms ?? []) {
    if (!occurred.has(fold(term.value))) add(term.value,{category:term.category,decision:term.decision,priority:2});
  }
  const index = new LiteralIndex(removal ? rules.keys() : []);
  const shared = {rules,index};
  const aliases = new Map<string,string>();
  const projector = textProjector(shared,policy,removal,aliases);
  const projected = sources.map(source=>({...source,text:projector.projectText(source.text)}));
  // Aliases after the sources, so a fork projects later text exactly as a new projection would.
  const sourceAliases = new Map(aliases);
  return {
    sources:projected, findings, ...projector,
    /** A copy that shares the scan but not aliases given to text projected after the sources. */
    fork() { return {sources:projected, findings, ...textProjector(shared,policy,removal,new Map(sourceAliases))}; },
  };
}

function textProjector({rules,index}:{rules:Map<string,Rule>;index:LiteralIndex}, policy:PrivacyPolicy, removal:boolean, aliases:Map<string,string>) {
  function marker(edit:Edit) {
    const {action,replacement} = edit.rule.decision;
    if (action === 'replace') return replacement?.trim() || '[removed]';
    if (action !== 'pseudonym') return '[removed]';
    const previous = aliases.get(edit.key);
    if (previous) return previous;
    const next = '[Alias '+String(aliases.size + 1)+']';
    aliases.set(edit.key,next);
    return next;
  }
  function apply(text:string) {
    const edits: Edit[] = [];
    const push = (key:string, start:number, end:number, rule:Rule) => {
      if (rule.decision.action === 'keep') return;
      if (edits.length >= 100_000) throw new Error('Too many overlapping privacy matches. Review a smaller input.');
      edits.push({key,start,end,rule});
    };
    for (const m of localMatches(text)) {
      const key=fold(m.value);
      push(key, m.start, m.end, rules.get(key) ?? {category:m.category,decision:policy.categories?.[m.category] ?? defaultDecision,priority:1});
    }
    for (const m of index.matches(text)) push(m.key,m.start,m.end,rules.get(m.key)!);
    if (!edits.length) return {text, changed:false};
    edits.sort((a,b)=>a.start-b.start || b.end-a.end);
    let cursor = 0;
    const parts: string[] = [];
    for (let i = 0; i < edits.length;) {
      let chosen = edits[i++];
      const start = chosen.start;
      let end = chosen.end;
      while (i < edits.length && edits[i].start < end) {
        const other = edits[i++];
        end = Math.max(end,other.end);
        if (protection[other.rule.decision.action] > protection[chosen.rule.decision.action]) chosen = other;
      }
      parts.push(text.slice(cursor,start), marker(chosen));
      cursor = end;
    }
    parts.push(text.slice(cursor));
    return {text:parts.join(''), changed:true};
  }
  function projectText(text:string):string {
    if (!removal) return text;
    let output = text;
    for (let pass=0; pass<4; pass++) {
      const result=apply(output);
      if (!result.changed) return output;
      if (result.text===output) break;
      output=result.text;
    }
    throw new Error('A privacy replacement still contains a protected value. Change the replacement or review the selected term.');
  }
  function assertSafe(text:string) {
    if (removal && apply(text).changed)
      throw new Error('The finished file contains a protected value. Change the conflicting term or replacement before export.');
  }
  /**
   * Check a file written in pieces. Each piece is checked together with the end of the text before it,
   * so a protected value that spans two pieces is still found. Local patterns are bounded well below
   * the overlap; private terms are covered by adding the longest one.
   */
  function safetyCheck() {
    const overlap = 8192 + index.longest;
    let tail = '';
    return (text:string) => {
      if (!removal) return;
      const window = tail + text;
      assertSafe(window);
      tail = window.slice(-overlap);
    };
  }
  return {projectText,assertSafe,safetyCheck};
}
