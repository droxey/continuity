import type { SourceText } from '../domain/types';
import { decisionFor, localMatches, scanPrivacy } from './detect';
import { fold, LiteralIndex, matchSpanValue } from './literals';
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
  // A manual span that cuts a surrogate pair in half would leave half of a
  // character visible, so reject it before any scanning or projection.
  const sourceById = new Map(sources.map(source => [source.id, source.text] as const));
  const splitsSurrogate = (text: string, offset: number) => {
    if (offset <= 0 || offset >= text.length) return false;
    const before = text.charCodeAt(offset - 1), after = text.charCodeAt(offset);
    return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
  };
  for (const span of policy.spans ?? []) {
    const text = sourceById.get(span.sourceId);
    if (text && (splitsSurrogate(text, span.start) || splitsSurrogate(text, span.end)))
      throw new Error('Manual privacy spans must align with Unicode character boundaries.');
  }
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
    const replacements = new Set<string>();
    do {
      const f=findings[i++];
      const explicit = Object.hasOwn(policy.overrides ?? {}, f.id);
      const rule={category:f.category, decision:decisionFor(f,policy), priority:explicit ? 3 : f.origin==='manual' ? 2 : 1};
      if (rule.decision.action === 'replace') replacements.add(rule.decision.replacement?.trim() || '[removed]');
      if (!chosen || strongest(chosen,rule) ||
          (protection[rule.decision.action] === protection[chosen.decision.action] && rule.priority > chosen.priority))
        chosen=rule;
    } while (i<findings.length && findings[i].sourceId===first.sourceId && findings[i].start===first.start && findings[i].end===first.end);
    // Two different replacement labels for the same text cannot both win. Removal
    // or a stronger action settles it; a bare replace-versus-replace tie does not.
    if (removal && chosen!.decision.action === 'replace' && replacements.size > 1)
      throw new Error('Choose one replacement for the same text across all matching categories.');
    occurred.add(fold(first.value));
    add(first.value,chosen!);
  }
  for (const term of policy.terms ?? []) {
    if (!occurred.has(fold(term.value))) add(term.value,{category:term.category,decision:term.decision,priority:2});
  }
  const index = new LiteralIndex(removal ? rules.keys() : []);
  // Manual span values also match group by group, so a span still matches a
  // copy whose combining marks were reordered or gained an extra mark.
  const spanRules = new Map<string,Rule>();
  for (const finding of findings) {
    if (finding.origin !== 'manual') continue;
    const key = fold(finding.value);
    const rule = rules.get(key);
    if (rule && rule.decision.action !== 'keep') spanRules.set(key, rule);
  }
  const shared = {rules,index,spanRules};
  const aliases = new Map<string,string>();
  const projector = textProjector(shared,policy,removal,aliases);
  const sourceRanges = new Map<string,OriginMap>();
  const projected = sources.map(source=>{
    const origin = projector.projectWithOrigins(source.text);
    sourceRanges.set(source.id,origin.origins);
    // Unchanged text is the original string itself, so the projection holds no second copy.
    return {...source,text:origin.text};
  });
  const projectedById = new Map(projected.map(source=>[source.id,source.text] as const));
  // Cut an excerpt from a projected source by its original range. Returns
  // undefined when the source is unknown to this projection.
  const excerptFrom = (sourceId:string, start:number, end:number) => {
    const ranges = sourceRanges.get(sourceId);
    const text = projectedById.get(sourceId);
    if (!ranges || text === undefined) return undefined;
    const span = ranges.overlapping(start,end);
    return span ? text.slice(span[0],span[1]) : '';
  };
  // Aliases after the sources, so a fork projects later text exactly as a new projection would.
  const sourceAliases = new Map(aliases);
  return {
    sources:projected, findings, sourceRanges, excerptFrom, ...projector,
    /** A copy that shares the scan but not aliases given to text projected after the sources. */
    fork() { return {sources:projected, findings, sourceRanges, excerptFrom, ...textProjector(shared,policy,removal,new Map(sourceAliases))}; },
  };
}

function textProjector({rules,index,spanRules}:{rules:Map<string,Rule>;index:LiteralIndex;spanRules:Map<string,Rule>}, policy:PrivacyPolicy, removal:boolean, aliases:Map<string,string>) {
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
  function editsFor(text:string): Edit[] {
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
    // Long span values are already matched by the index's native folded scan;
    // the group matcher is only needed for short values with reordered marks.
    for (const [key,rule] of spanRules) {
      if ([...key].length > 128) continue;
      for (const m of matchSpanValue(text,key)) push(key,m.start,m.end,rule);
    }
    edits.sort((a,b)=>a.start-b.start || b.end-a.end);
    return edits;
  }
  function apply(text:string) {
    const edits = editsFor(text);
    if (!edits.length) return {text, changed:false};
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
  // One shared budget of changing passes settles chained replacements
  // (Alpha to Bravo to Charlie and so on) in sources, derived text, and ranges.
  const maxPasses = 8;
  function projectText(text:string, usedPasses = 0):string {
    if (!removal) return text;
    let output = text;
    for (let pass=usedPasses; pass<maxPasses; pass++) {
      const result=apply(output);
      if (!result.changed) return output;
      if (result.text===output) break;
      output=result.text;
    }
    if (!apply(output).changed) return output;
    throw new Error('A privacy replacement still contains a protected value. Change the replacement or review the selected term.');
  }
  // Project a source while remembering, for every projected character, the
  // original range it came from. A marker inherits the whole range it replaced,
  // so an excerpt can be cut from the projection by original range even when a
  // match crossed the excerpt boundary or marks were reordered by folding.
  function projectWithOrigins(text:string) {
    let origins = OriginMap.identity(text.length);
    if (!removal) return {text, origins};
    let output = text;
    for (let pass=0; pass<maxPasses; pass++) {
      const edits = editsFor(output);
      if (!edits.length) break;
      const parts: string[] = [];
      const next = new OriginBuilder(origins);
      let cursor = 0;
      for (let i=0; i<edits.length;) {
        let chosen = edits[i++];
        const start = chosen.start;
        let end = chosen.end;
        while (i < edits.length && edits[i].start < end) {
          const other = edits[i++];
          end = Math.max(end,other.end);
          if (protection[other.rule.decision.action] > protection[chosen.rule.decision.action]) chosen = other;
        }
        parts.push(output.slice(cursor,start)); next.copy(cursor,start);
        const label = marker(chosen);
        // One origin entry per UTF-16 unit, matching indexing elsewhere;
        // an astral label character (emoji) occupies two units.
        parts.push(label); next.label(start,end,label.length);
        cursor = end;
      }
      parts.push(output.slice(cursor)); next.copy(cursor,output.length);
      const joined = parts.join('');
      output = joined; origins = next.finish();
      if (joined === text && pass === 0) break;
    }
    if (apply(output).changed)
      throw new Error('A privacy replacement still contains a protected value. Change the replacement or review the selected term.');
    return {text:output, origins};
  }
  function projectRange(text:string, start:number, end:number):string {
    if (!removal) return text.slice(start,end);
    // Find matches in the whole text first, then keep only the part of each
    // change that falls inside the range, so a range never leaks a value that
    // a match crossing its boundary would have removed.
    const edits: Edit[] = [];
    const push = (key:string, from:number, to:number, rule:Rule) => {
      if (rule.decision.action === 'keep') return;
      edits.push({key,start:from,end:to,rule});
    };
    for (const m of localMatches(text)) {
      const key=fold(m.value);
      push(key, m.start, m.end, rules.get(key) ?? {category:m.category,decision:policy.categories?.[m.category] ?? defaultDecision,priority:1});
    }
    for (const m of index.matches(text)) push(m.key,m.start,m.end,rules.get(m.key)!);
    for (const [key,rule] of spanRules) {
      if ([...key].length > 128) continue;
      for (const m of matchSpanValue(text,key)) push(key,m.start,m.end,rule);
    }
    if (!edits.length) return text.slice(start,end);
    edits.sort((a,b)=>a.start-b.start || b.end-a.end);
    let cursor = start;
    const parts: string[] = [];
    let changed = false;
    for (let i = 0; i < edits.length;) {
      let chosen = edits[i++];
      const matchStart = chosen.start;
      let matchEnd = chosen.end;
      while (i < edits.length && edits[i].start < matchEnd) {
        const other = edits[i++];
        matchEnd = Math.max(matchEnd,other.end);
        if (protection[other.rule.decision.action] > protection[chosen.rule.decision.action]) chosen = other;
      }
      if (matchEnd <= start || matchStart >= end) continue;
      parts.push(text.slice(cursor, Math.max(start,matchStart)), marker(chosen));
      cursor = Math.min(end, matchEnd);
      changed = true;
    }
    parts.push(text.slice(cursor,end));
    const first = parts.join('');
    return changed ? projectText(first, 1) : first;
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
  return {projectText,projectRange,projectWithOrigins,assertSafe,safetyCheck};
}

/**
 * Maps each UTF-16 unit of projected text to the original range it came from.
 * Copied runs map one to one with an offset and a label maps to the whole
 * range it replaced, so the map grows with the number of edits, not the text.
 */
export class OriginMap {
  /** Projected start of each segment, then for copies the offset to the original, or for labels its original range. */
  private constructor(readonly length:number, private readonly at:number[], private readonly delta:number[], private readonly from:number[], private readonly to:number[]) {}
  static identity(length:number) { return new OriginMap(length,[0],[0],[NaN],[NaN]); }
  static build(length:number, at:number[], delta:number[], from:number[], to:number[]) { return new OriginMap(length,at,delta,from,to); }
  get segmentCount() { return this.at.length; }
  private segment(i:number) {
    let lo = 0, hi = this.at.length-1;
    while (lo < hi) { const mid = (lo+hi+1)>>1; if (this.at[mid] <= i) lo = mid; else hi = mid-1; }
    return lo;
  }
  start(i:number) { const k=this.segment(i); return Number.isNaN(this.from[k]) ? i+this.delta[k] : this.from[k]; }
  end(i:number) { const k=this.segment(i); return Number.isNaN(this.from[k]) ? i+this.delta[k]+1 : this.to[k]; }
  /** Every segment as projected [start,end) with its original mapping. */
  *segments() {
    for (let k=0; k<this.at.length; k++) {
      const end = k+1 < this.at.length ? this.at[k+1] : this.length;
      if (end > this.at[k]) yield {start:this.at[k], end, delta:this.delta[k], from:this.from[k], to:this.to[k]};
    }
  }
  /** The projected [first,last+1) whose original ranges overlap [start,end), or undefined. */
  overlapping(start:number, end:number):[number,number] | undefined {
    let first = Infinity, last = -Infinity;
    for (const seg of this.segments()) {
      let a:number, b:number;
      if (Number.isNaN(seg.from)) { a = Math.max(seg.start,start-seg.delta); b = Math.min(seg.end,end-seg.delta); }
      else if (seg.to > start && seg.from < end) { a = seg.start; b = seg.end; }
      else continue;
      if (a < b) { first = Math.min(first,a); last = Math.max(last,b); }
    }
    return first < last ? [first,last] : undefined;
  }
}

/** Builds the origin map of one projection pass on top of the previous pass's map. */
class OriginBuilder {
  private at:number[] = []; private delta:number[] = []; private from:number[] = []; private to:number[] = [];
  private length = 0;
  private readonly previous:{start:number;end:number;delta:number;from:number;to:number}[];
  private next = 0;
  constructor(previous:OriginMap) { this.previous = [...previous.segments()]; }
  /** Previous segments overlapping [start,end); calls come in increasing order, so skip what earlier calls passed. */
  private *overlapping(start:number, end:number) {
    while (this.next < this.previous.length && this.previous[this.next].end <= start) this.next++;
    for (let k=this.next; k<this.previous.length && this.previous[k].start < end; k++) yield this.previous[k];
  }
  private push(len:number, delta:number, from:number, to:number) {
    if (len <= 0) return;
    const k = this.at.length-1;
    const sameCopy = k >= 0 && Number.isNaN(from) && Number.isNaN(this.from[k]) && this.delta[k] === delta;
    const sameLabel = k >= 0 && !Number.isNaN(from) && this.from[k] === from && this.to[k] === to;
    if (!sameCopy && !sameLabel) { this.at.push(this.length); this.delta.push(delta); this.from.push(from); this.to.push(to); }
    this.length += len;
  }
  /** Copy previous-pass units [start,end) unchanged. */
  copy(start:number, end:number) {
    for (const seg of this.overlapping(start,end)) {
      const a = Math.max(seg.start,start), b = Math.min(seg.end,end);
      if (a >= b) continue;
      if (Number.isNaN(seg.from)) this.push(b-a, seg.delta+a-this.length, NaN, NaN);
      else this.push(b-a, 0, seg.from, seg.to);
    }
  }
  /** Replace previous-pass units [start,end) with a label of the given length. */
  label(start:number, end:number, length:number) {
    let from = Infinity, to = -Infinity;
    for (const seg of this.overlapping(start,end)) {
      const a = Math.max(seg.start,start), b = Math.min(seg.end,end);
      if (a >= b) continue;
      if (Number.isNaN(seg.from)) { from = Math.min(from,a+seg.delta); to = Math.max(to,b+seg.delta); }
      else { from = Math.min(from,seg.from); to = Math.max(to,seg.to); }
    }
    this.push(length, 0, from, to);
  }
  finish() { return OriginMap.build(this.length,this.at,this.delta,this.from,this.to); }
}
