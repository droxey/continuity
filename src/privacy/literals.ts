// Match all reviewed values in one traversal, including nested and overlapping values.
// Folding each code point separately keeps offsets anchored to the original UTF-16 text.
export const fold = (text: string) => text.normalize('NFKD').toLowerCase();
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
    let state = 0, cursor = 0, offset = 0;
    const starts: number[] = [];
    for (const char of text) {
      for (const symbol of fold(char)) {
        starts[cursor % this.maxLength] = offset;
        cursor++;
        while (state && !this.entries[state].next.has(symbol)) state = this.entries[state].fallback;
        state = this.entries[state].next.get(symbol) ?? 0;
        let match = state;
        while (match) {
          const key = this.entries[match].terminal;
          if (key) {
            const length = this.lengths.get(key)!;
            yield { key, start: starts[(cursor-length) % this.maxLength], end: offset+char.length };
          }
          match = this.entries[match].suffix;
        }
      }
      offset += char.length;
    }
  }
}
