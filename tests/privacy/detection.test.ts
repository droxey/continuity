import { describe, expect, it } from 'vitest';
import { catalog } from '../../src/privacy/catalog';
import { hasLikelySecret, localMatches, scanPrivacy } from '../../src/privacy/detect';
import type { SourceText } from '../../src/domain/types';

const source = (text: string): SourceText => ({
  id: 's1', text, role: 'user', branch: 'active', conversation: 'c1', node: 'n1',
  part: 0, parent: null, file: 'File 1', time: null,
});

it('preserves all 100 documented categories, limits, examples and unique IDs', () => {
  expect(catalog.map(row => row.id)).toEqual(Array.from({ length: 100 }, (_, i) => 'PD-' + String(i + 1).padStart(3, '0')));
  expect(new Set(catalog.map(row => row.label)).size).toBe(100);
  expect(catalog.every(row => row.definition && row.example && row.context && row.handling && row.coverage)).toBe(true);
  expect(catalog.filter(row => row.support === 'local patterns').map(row => row.id)).toEqual(['PD-013', 'PD-014', 'PD-029', 'PD-032']);
  expect(catalog.find(row => row.id === 'PD-041')?.support).toBe('manual review');
});

const patternCases = [
  {category:'PD-013', positive:(n:number) => `review+${n}@sample-${n}.invalid`, negative:(n:number) => `sample${n}@localhost`},
  {category:'PD-014', positive:(n:number) => `+1 (202) 555-${String(100+n).padStart(4, '0')}`, negative:(n:number) => `task-555-${String(n).padStart(4,'0')}`},
  {category:'PD-029', positive:(n:number) => 'ghp_' + ('ExampleOnly' + n).padEnd(36,'x'), negative:(n:number) => 'ghp_short' + n},
  {category:'PD-032', positive:(n:number) => `192.0.2.${n+1}`, negative:(n:number) => `256.0.2.${n}`},
];

describe.each(patternCases)('$category local detector', ({category,positive,negative}) => {
  it('recognizes 25 distinct values with exact UTF-16 span offsets', () => {
    for (let n=0;n<25;n++) {
      const value=positive(n), text='🧶 Example ('+value+').';
      const matches=scanPrivacy([source(text)]).filter(f=>f.category===category);
      expect(matches.map(f => [f.value,text.slice(f.start,f.end)])).toEqual([[value,value]]);
    }
  });
  it('rejects 25 benign near misses', () => {
    for (let n=0;n<25;n++) expect(scanPrivacy([source(negative(n))]).filter(f=>f.category===category)).toEqual([]);
  });
  it.each(['quoted “%”', 'line\n%\nnext', '<%>', '|%|', '`%`','(%)','% and context','emoji 🪁 %','[%]',"'%'"])('resolves a contextual variant %s', template=>{
    expect(scanPrivacy([source(template.replace('%',positive(7)))]).some(f=>f.category===category&&f.value===positive(7))).toBe(true);
  });
});

it('does not extract a phone number embedded in a build identifier', () => {
  const identifier='build+1 (415) 555-0160-qa';
  expect([...localMatches(identifier)].filter(match => match.category==='PD-014')).toEqual([]);
  const suffixedContact='Contact: (415) 555-0160-mobile';
  expect([...localMatches(suffixedContact)].filter(match => match.category==='PD-014').map(match => match.value)).toEqual(['(415) 555-0160']);
  const associated='Fictional person Demo User has contact phone (415) 555-0160.';
  expect([...localMatches(associated)].filter(match => match.category==='PD-014').map(match => match.value)).toEqual(['(415) 555-0160']);
});

it('labels overlapping manual terms and only valid user-selected ranges', () => {
  const s=source('Call Juniper Vale.'); const decision={action:'remove'} as const;
  const findings=scanPrivacy([s], {terms:[{value:'Juniper',category:'PD-002',decision}],
    spans:[{sourceId:s.id,start:5,end:17,category:'PD-001',decision},
           {sourceId:s.id,start:-1,end:900,category:'PD-003',decision}]});
  expect(findings.map(f=>[f.category,f.value]).sort()).toEqual([['PD-001','Juniper Vale'],['PD-002','Juniper']]);
  expect(findings.every(f=>f.origin==='manual')).toBe(true);
});

it('binds override IDs to the original text and location', () => {
  const a=scanPrivacy([source('email a@example.invalid')]);
  const b=scanPrivacy([source('email b@example.invalid')]);
  expect(scanPrivacy([source('email a@example.invalid')])[0].id).toBe(a[0].id);
  expect(a[0].id).not.toBe(b[0].id);
});

it('blocks supported secret shapes in evaluator packets even with removal disabled', () => {
  for(const s of ['Authorization: Bearer EXAMPLE-012345678901234','password = "example only"','-----BEGIN PRIVATE KEY-----','ghp_'+'X'.repeat(36)])
    expect(hasLikelySecret(s)).toBe(true);
  expect(hasLikelySecret('Use a password manager for your accounts.')).toBe(false);
});

it('rejects unsupported categories, blank terms, excess overrides and oversized manual policies before scanning', () => {
  const rule={value:'map',category:'PD-001',decision:{action:'remove' as const}};
  for (const policy of [
    {terms:[{...rule,value:'  '}]}, {terms:[{...rule,value:'X'.repeat(257)}]},
    {terms:Array.from({length:65},()=>rule)}, {terms:[{...rule,category:'unknown'}]},
    {categories:{'bogus':rule.decision}}, {spans:Array(2049).fill({sourceId:'s1',start:0,end:1,category:'PD-001',decision:rule.decision})},
    {overrides:Object.fromEntries(Array.from({length:10_001},(_,i)=>[i,rule.decision]))},
  ]) expect(()=>scanPrivacy([],policy)).toThrow();
});

it('does not treat package version pins or scp-style git remotes as email addresses', () => {
  const emails=(text:string)=>[...localMatches(text)].filter(match=>match.category==='PD-013').map(match=>match.value);
  for (const text of ['Pin the dependency as fflate@3.4.7 in package.json.','npm i react@19.2.8 vitest@4.1.12','Use node@24.1.0 here.'])
    expect(emails(text)).toEqual([]);
  for (const text of ['git clone git@example.invalid:ops/api.git','git remote add origin git@code.example.com:team/site.git','deploy@host.example.invalid:~/apps'])
    expect(emails(text)).toEqual([]);
  expect(emails('Write to ops@example.invalid: today.')).toEqual(['ops@example.invalid']);
  expect(emails('Mail ops@example.invalid:')).toEqual(['ops@example.invalid']);
  expect(emails('Reach v2@release3.example.invalid soon.')).toEqual(['v2@release3.example.invalid']);
});
