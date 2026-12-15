import { expect, it } from 'vitest';
import { fold, LiteralIndex } from '../../src/privacy/literals';

// The original matcher: fold every code point on its own, then walk the keys.
function reference(keys: string[], text: string) {
  const found: { key: string; start: number; end: number }[] = [];
  const folded: { symbol: string; start: number; end: number }[] = [];
  let offset = 0;
  for (const char of text) {
    for (const symbol of fold(char)) folded.push({ symbol, start: offset, end: offset + char.length });
    offset += char.length;
  }
  for (const key of keys) {
    const symbols = [...key];
    for (let i = 0; i + symbols.length <= folded.length; i++) {
      if (symbols.every((s, j) => folded[i + j].symbol === s))
        found.push({ key, start: folded[i].start, end: folded[i + symbols.length - 1].end });
    }
  }
  return found;
}
const sorted = (rows: { key: string; start: number; end: number }[]) =>
  [...rows].sort((a, b) => a.end - b.end || a.start - b.start || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

it('folds ASCII, accented, compatibility and multi-unit characters exactly like per-character NFKD plus lowercase', () => {
  const keys = ['moonlit', 'case vale', 'éclair', 'fin', 'i̇stanbul', 'ab', 'b', '😀x'].map(fold);
  const alphabet = ['A', 'b', 'B', 'x', ' ', 'É', 'é', 'é', 'ﬁ', 'n', 'İ', 'stanbul', '😀', 'X', 'Moonlit', 'CASE VALE', 'clair', '\n', '7', 'Ⓑ', '\uD800', '\uDC00'];
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const index = new LiteralIndex(keys);
  for (let run = 0; run < 300; run++) {
    let text = '';
    for (let i = 0; i < 40; i++) text += alphabet[Math.floor(random() * alphabet.length)];
    expect(sorted([...index.matches(text)])).toEqual(sorted(reference(keys, text)));
  }
});

it('treats every ASCII character the same as the full fold', () => {
  const keys = [...new Set(Array.from({ length: 128 }, (_, code) => fold(String.fromCharCode(code))))].filter(Boolean);
  const index = new LiteralIndex(keys);
  const text = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code)).join('');
  expect(sorted([...index.matches(text)])).toEqual(sorted(reference(keys, text)));
});
