// Match all reviewed values in one traversal, including nested and overlapping values.
// Folding each code point separately keeps offsets anchored to the original UTF-16 text.
// Final sigma folds to sigma, so a value folded as a whole string (which yields ς)
// still matches text folded code point by code point (which yields σ).
export const fold = (text: string) => text.normalize('NFKD').toLowerCase().replaceAll('ς', 'σ');
// ASCII is unchanged by NFKD and lowercases to itself or a-z, so skip the slow path for it.
const ascii = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code).toLowerCase());
interface Node {
  next: Map<string, number>;
  fallback: number;
  suffix: number;
  terminal?: string;
}
const node = (): Node => ({ next: new Map(), fallback: 0, suffix: 0 });

interface SymbolGroup {
  starter: string | null;
  starterStart: number;
  starterEnd: number;
  marks: {symbol:string; start:number; end:number}[];
}
// Split text into starter-plus-marks groups in folded form, keeping the
// original UTF-16 range of every folded symbol.
function symbolGroups(text: string): SymbolGroup[] {
  const isMark = (char: string) => /^\p{M}$/u.test(char);
  const groups: SymbolGroup[] = [];
  for (let offset = 0; offset < text.length;) {
    const first = text.codePointAt(offset)!;
    const firstWidth = first > 0xffff ? 2 : 1;
    let groupEnd = offset + firstWidth;
    const groupOffsets: number[] = [offset];
    if (first < 128 && !isMark(String.fromCodePoint(first))) {
      groups.push({starter:ascii[first], starterStart:offset, starterEnd:groupEnd, marks:[]});
      offset = groupEnd;
      continue;
    }
    while (groupEnd < text.length) {
      const code = text.codePointAt(groupEnd)!;
      const char = String.fromCodePoint(code);
      if (!isMark(char)) break;
      groupOffsets.push(groupEnd);
      groupEnd += code > 0xffff ? 2 : 1;
    }
    const folded = fold(text.slice(offset, groupEnd));
    const symbols: string[] = [];
    for (let k = 0; k < folded.length;) {
      const code = folded.codePointAt(k)!;
      const step = code > 0xffff ? 2 : 1;
      symbols.push(folded.slice(k, k + step));
      k += step;
    }
    // Folding can reorder marks, so a folded symbol takes the range of the
    // source character that folds to the same symbol, not its position.
    const rangesBySymbol = new Map<string, {start:number; end:number}[]>();
    for (const sourceOffset of groupOffsets) {
      const sourceChar = text.codePointAt(sourceOffset)!;
      const range = {start:sourceOffset, end:sourceOffset + (sourceChar > 0xffff ? 2 : 1)};
      for (const symbol of fold(String.fromCodePoint(sourceChar))) {
        const queue = rangesBySymbol.get(symbol) ?? [];
        queue.push(range);
        rangesBySymbol.set(symbol, queue);
      }
    }
    const rangeOf = (symbolIndex: number) => {
      const queue = rangesBySymbol.get(symbols[symbolIndex]);
      if (queue?.length) return queue.shift()!;
      const sourceOffset = groupOffsets[Math.min(symbolIndex, groupOffsets.length - 1)];
      const sourceChar = text.codePointAt(sourceOffset)!;
      return {start:sourceOffset, end:sourceOffset + (sourceChar > 0xffff ? 2 : 1)};
    };
    if (isMark(String.fromCodePoint(first))) {
      groups.push({starter:null, starterStart:offset, starterEnd:offset,
        marks:symbols.map((symbol, i) => ({symbol, ...rangeOf(i)}))});
    } else {
      groups.push({starter:symbols[0] ?? '', starterStart:groupOffsets[0], starterEnd:rangeOf(0).end,
        marks:symbols.slice(1).map((symbol, i) => ({symbol, ...rangeOf(i + 1)}))});
    }
    offset = groupEnd;
  }
  return groups;
}

/**
 * Match one reviewed span value against text, group by group. A key group
 * matches when its starter is equal and its combining marks are a subset of
 * the text group's marks, so a value still matches when the text carries
 * extra marks or the marks were written in another order. The returned range
 * ends at the last matched mark, leaving unmatched marks in place.
 */
export function* matchSpanValue(text: string, foldedKey: string) {
  if (!foldedKey) return;
  const keyGroups = symbolGroups(foldedKey);
  const textGroups = symbolGroups(text);
  if (!keyGroups.length || keyGroups.length > textGroups.length) return;
  const subset = (need: {symbol:string}[], have: {symbol:string}[]) => {
    const counts = new Map<string, number>();
    for (const mark of have) counts.set(mark.symbol, (counts.get(mark.symbol) ?? 0) + 1);
    for (const mark of need) {
      const left = counts.get(mark.symbol) ?? 0;
      if (!left) return false;
      counts.set(mark.symbol, left - 1);
    }
    return true;
  };
  for (let g = 0; g + keyGroups.length <= textGroups.length; g++) {
    let ok = true;
    for (let j = 0; j < keyGroups.length && ok; j++) {
      const key = keyGroups[j], found = textGroups[g + j];
      if (key.starter !== found.starter || !subset(key.marks, found.marks)) ok = false;
    }
    if (!ok) continue;
    const first = textGroups[g], lastKey = keyGroups[keyGroups.length - 1], last = textGroups[g + keyGroups.length - 1];
    let end = last.starterEnd;
    if (lastKey.marks.length) {
      const remaining = lastKey.marks.map(mark => mark.symbol);
      for (const mark of last.marks) {
        const at = remaining.indexOf(mark.symbol);
        if (at >= 0) { remaining.splice(at, 1); end = Math.max(end, mark.end); }
      }
    }
    const start = first.starter === null && first.marks.length ? first.marks[0].start : first.starterStart;
    yield {start, end};
    g += keyGroups.length - 1;
  }
}

export class LiteralIndex {
  private entries: Node[] = [node()];
  private lengths = new Map<string, number>();
  private maxLength = 1;
  // Very long values would explode the trie (thousands of near-identical
  // accent-heavy spans share no prefixes), so they match by a native scan
  // of the folded text instead. Their symbol counts are kept here.
  private longKeys = new Map<string, number>();
  /** Length in characters of the longest key, at least 1. */
  get longest() { return this.maxLength; }

  constructor(keys: Iterable<string>) {
    for (const key of keys) {
      if (!key) continue;
      if ([...key].length > 128) { this.longKeys.set(key, [...key].length); this.maxLength = Math.max(this.maxLength, [...key].length); continue; }
      let state = 0, length = 0;
      for (const symbol of key) {
        let next = this.entries[state].next.get(symbol);
        if (next === undefined) {
          if (this.entries.length >= 250_000) throw new Error('Too many distinct private values. Review a smaller input.');
          next = this.entries.length;
          this.entries.push(node());
          this.entries[state].next.set(symbol, next);
        }
        state = next;
        length++;
      }
      this.entries[state].terminal = key;
      this.lengths.set(key, length);
      this.maxLength = Math.max(this.maxLength, length);
    }
    const queue = [...this.entries[0].next.values()];
    for (let i = 0; i < queue.length; i++) {
      const state = queue[i];
      for (const [symbol, child] of this.entries[state].next) {
        let fallback = this.entries[state].fallback;
        while (fallback && !this.entries[fallback].next.has(symbol)) fallback = this.entries[fallback].fallback;
        const next = this.entries[fallback].next.get(symbol) ?? 0;
        this.entries[child].fallback = next;
        this.entries[child].suffix = this.entries[next].terminal ? next : this.entries[next].suffix;
        queue.push(child);
      }
    }
  }

  *matches(text: string) {
    if (!this.lengths.size && !this.longKeys.size) return;
    const entries = this.entries;
    // Build the folded symbol stream first. A starter plus its combining marks folds
    // as one group, so marks in a different source order still match the canonically
    // ordered key. Each symbol keeps the UTF-16 start and end of its source character.
    const symbols: string[] = [], starts: number[] = [], ends: number[] = [];
    const isMark = (char: string) => /^\p{M}$/u.test(char);
    for (let offset = 0; offset < text.length;) {
      const first = text.codePointAt(offset)!;
      const firstWidth = first > 0xffff ? 2 : 1;
      let groupEnd = offset + firstWidth;
      const groupOffsets: number[] = [offset];
      if (first < 128 && !isMark(String.fromCodePoint(first))) {
        symbols.push(ascii[first]); starts.push(offset); ends.push(groupEnd);
        offset = groupEnd;
        continue;
      }
      while (groupEnd < text.length) {
        const code = text.codePointAt(groupEnd)!;
        const char = String.fromCodePoint(code);
        if (!isMark(char)) break;
        groupOffsets.push(groupEnd);
        groupEnd += code > 0xffff ? 2 : 1;
      }
      const folded = fold(text.slice(offset, groupEnd));
      let k = 0, symbolIndex = 0;
      for (; k < folded.length; symbolIndex++) {
        const code = folded.codePointAt(k)!;
        const step = code > 0xffff ? 2 : 1;
        symbols.push(folded.slice(k, k + step));
        const sourceOffset = groupOffsets[Math.min(symbolIndex, groupOffsets.length - 1)];
        starts.push(sourceOffset);
        const sourceChar = text.codePointAt(sourceOffset)!;
        ends.push(sourceOffset + (sourceChar > 0xffff ? 2 : 1));
        k += step;
      }
      offset = groupEnd;
    }
    if (this.longKeys.size) {
      const foldedText = symbols.join('');
      const unitStarts: number[] = [];
      let unit = 0;
      for (const symbol of symbols) { unitStarts.push(unit); unit += symbol.length; }
      const symbolAt = (unitOffset: number) => {
        let lo = 0, hi = unitStarts.length - 1;
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (unitStarts[mid] <= unitOffset) lo = mid; else hi = mid - 1; }
        return lo;
      };
      for (const [key, count] of this.longKeys) {
        for (let pos = foldedText.indexOf(key); pos >= 0; pos = foldedText.indexOf(key, pos + 1)) {
          const first = symbolAt(pos);
          yield { key, start: starts[first], end: ends[first + count - 1] };
        }
      }
    }
    let state = 0;
    for (let cursor = 0; cursor < symbols.length; cursor++) {
      const symbol = symbols[cursor];
      let next = entries[state].next.get(symbol);
      while (next === undefined && state) {
        state = entries[state].fallback;
        next = entries[state].next.get(symbol);
      }
      state = next ?? 0;
      let match = state;
      while (match) {
        const key = entries[match].terminal;
        if (key) {
          const length = this.lengths.get(key)!;
          if (cursor - length + 1 >= 0)
            yield { key, start: starts[cursor - length + 1], end: ends[cursor] };
        }
        match = entries[match].suffix;
      }
    }
  }
}
