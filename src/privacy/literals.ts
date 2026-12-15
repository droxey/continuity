// Match all reviewed values in one traversal, including nested and overlapping values.
// Folding each code point separately keeps offsets anchored to the original UTF-16 text.
export const fold = (text: string) => text.normalize('NFKD').toLowerCase();
// ASCII is unchanged by NFKD and lowercases to itself or a-z, so skip the slow path for it.
const ascii = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code).toLowerCase());
interface Node {
  next: Map<string, number>;
  fallback: number;
  suffix: number;
  terminal?: string;
}
const node = (): Node => ({ next: new Map(), fallback: 0, suffix: 0 });

export class LiteralIndex {
  private entries: Node[] = [node()];
  private lengths = new Map<string, number>();
  private maxLength = 1;
  /** Length in characters of the longest key, at least 1. */
  get longest() { return this.maxLength; }

  constructor(keys: Iterable<string>) {
    for (const key of keys) {
      if (!key) continue;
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
    if (!this.lengths.size) return;
    const entries = this.entries, max = this.maxLength;
    const starts: number[] = [];
    let state = 0, cursor = 0;
    // Walk code points by index; a lone surrogate counts as one character, as in for...of.
    for (let offset = 0; offset < text.length;) {
      const code = text.charCodeAt(offset);
      const width = code >= 0xd800 && code <= 0xdbff && (text.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1;
      const folded = code < 128 ? ascii[code] : fold(text.slice(offset, offset + width));
      for (let k = 0; k < folded.length;) {
        const step = (folded.codePointAt(k) ?? 0) > 0xffff ? 2 : 1;
        const symbol = folded.length === step ? folded : folded.slice(k, k + step);
        k += step;
        starts[cursor % max] = offset;
        cursor++;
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
            yield { key, start: starts[(cursor-length) % max], end: offset+width };
          }
          match = entries[match].suffix;
        }
      }
      offset += width;
    }
  }
}
