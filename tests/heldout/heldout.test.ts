import {expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {evaluatePrivacy} from '../../scripts/evaluate-privacy.mjs';
import {evaluateExtraction, CATEGORIES} from '../../scripts/evaluate-extraction.mjs';
import {localMatches} from '../../src/privacy/detect';
import {extractCandidates} from '../../src/core/extract';
import {projectPrivacy} from '../../src/privacy/transform';
import type {SourceText} from '../../src/domain/types';

const load = (name:string) => JSON.parse(readFileSync(new URL('./'+name, import.meta.url), 'utf8'));
const privacy = load('privacy-heldout.json');
const extraction = load('extraction-heldout.json');
const digest = 'a'.repeat(64);
const source = (text:string): SourceText => ({id:'S1',text,role:'user',branch:'active',conversation:'heldout',node:'n1',part:0,parent:null,file:'heldout',time:null});

it('privacy held-out set meets rubric sizes for every claimed type', () => {
  const report = evaluatePrivacy(privacy, localMatches, digest);
  expect(report.groups).toHaveLength(4);
  for (const g of report.groups) {
    expect(g.sampleSizeSufficient, g.category).toBe(true);
    expect(g.positive, g.category).toBeGreaterThanOrEqual(25);
    expect(g.negative, g.category).toBeGreaterThanOrEqual(25);
    expect(g.adversarial, g.category).toBeGreaterThanOrEqual(10);
  }
});

it('approved-removal invariant: no labeled span survives projection', () => {
  let checked = 0;
  for (const c of privacy.cases) {
    if (!c.spans.length) continue;
    const projection = projectPrivacy([source(c.text)], {}, true);
    const projected = projection.projectText(c.text);
    for (const [start,end] of c.spans) {
      const value = c.text.slice(start,end);
      expect(projected.includes(value), `${c.id} leaked ${c.category}`).toBe(false);
      checked++;
    }
    expect(() => projection.assertSafe(projected)).not.toThrow();
  }
  expect(checked).toBe(124);
});

it('extraction held-out set meets rubric sizes for all seven categories', () => {
  const extractor = (text:string) => extractCandidates([source(text)]).items.map(i => i.category);
  const report = evaluateExtraction(extraction, extractor, digest);
  expect(report.distinctExamples).toBe(extraction.cases.length);
  for (const g of report.groups) {
    expect(CATEGORIES).toContain(g.category);
    expect(g.sampleSizeSufficient, g.category).toBe(true);
    expect(g.positive, g.category).toBe(50);
    expect(g.negative, g.category).toBeGreaterThanOrEqual(50);
  }
});
