import { expect, it } from 'vitest';
import { privacyFingerprint, projectPrivacy, scanPrivacy, type PrivacyPolicy } from '../../src/privacy';
import { fold, LiteralIndex } from '../../src/privacy/literals';
import type { SourceText } from '../../src/domain/types';

const source = (id: string, text: string): SourceText => ({id,text,role:'user',branch:'active',conversation:'c',node:'n',part:1,parent:null,file:'File 1',time:null});
const remove = {action:'remove'} as const;
it('resolves overlapping labels as one change, preserves original ranges, and applies arbitrary removals to derived edits', () => {
  const raw=[source('A','Ask Juniper Vale about juniper@example.invalid.')];
  const policy:PrivacyPolicy={spans:[{sourceId:'A',start:4,end:16,category:'PD-001',decision:remove}],
    terms:[{value:'Vale',category:'PD-002',decision:{action:'pseudonym'}}]};
  const view=projectPrivacy(raw,policy,true);
  expect(view.sources[0].text).toBe('Ask [removed] about [removed].');
  expect(view.projectText('New title: JUNIPER VALE / new@example.invalid')).toBe('New title: [removed] / [removed]');
  expect(raw[0].text).toContain('Juniper Vale');
  expect(view.projectText(view.sources[0].text)).toBe(view.sources[0].text);
});
it('honors specific and category keep decisions across source and edited copies, including disabled mode', () => {
  const raw=[source('A','keep@example.invalid remove@example.invalid')];
  const id = scanPrivacy(raw).find(f=>f.value.startsWith('keep'))!.id;
  const view=projectPrivacy(raw,{categories:{'PD-013':remove},overrides:{[id]:{action:'keep'}}},true);
  expect(view.projectText(raw[0].text)).toBe('keep@example.invalid [removed]');
  expect(projectPrivacy(raw,{categories:{'PD-013':{action:'keep'}}},true).sources[0].text).toBe(raw[0].text);
  const off=projectPrivacy(raw,{},false); expect(off.projectText(raw[0].text)).toBe(raw[0].text);
});
it.each([
  {action:'replace' as const,replacement:'Person Q'},
  {action:'pseudonym' as const},
])('applies a per-finding $action override to source and derived text', decision => {
  const value='override@example.invalid';
  const raw=[source('A',value)];
  const finding=scanPrivacy(raw).find(f=>f.sourceId==='A' && f.value===value)!;
  const view=projectPrivacy(raw,{overrides:{[finding.id]:decision}},true);
  const expected=decision.action==='replace' ? decision.replacement : '[Alias 1]';
  expect(view.sources[0].text).toBe(expected);
  expect(view.projectText(`Title: ${value}`)).toBe(`Title: ${expected}`);
});
it('uses stronger protection for a kept local finding and a removed manual span on the same range', () => {
  const email='overlap@example.invalid';
  const raw=[source('A',email)];
  const local=scanPrivacy(raw).find(f=>f.origin==='local' && f.value===email)!;
  const policy:PrivacyPolicy={
    overrides:{[local.id]:{action:'keep'}},
    spans:[{sourceId:'A',start:0,end:email.length,category:'PD-013',decision:remove}],
  };
  const view=projectPrivacy(raw,policy,true);
  expect(view.sources[0].text).toBe('[removed]');
  expect(view.projectText(`Copy: ${email}`)).toBe('Copy: [removed]');
});

it('rejects a manual UTF-16 span that splits a surrogate pair',()=>{
  const text='Always use 😀.';
  const start='Always use '.length;
  const policy:PrivacyPolicy={spans:[{
    sourceId:'S1',start,end:start+1,expected:text.slice(start,start+1),category:'PD-001',decision:remove,
  }]};
  expect(()=>projectPrivacy([source('S1',text)],policy,true)).toThrow(/Unicode character boundaries/i);
});

it('settles four chained replacements in both the source and selected range',()=>{
  const raw=[source('S1','Alpha')];
  const terms=[
    ['Alpha','Bravo'],['Bravo','Charlie'],['Charlie','Delta'],['Delta','Echo'],
  ].map(([value,replacement])=>({value,category:'PD-001',decision:{action:'replace' as const,replacement}}));
  const view=projectPrivacy(raw,{terms},true);
  expect(view.sources[0].text).toBe('Echo');
  expect(view.projectRange(raw[0].text,0,raw[0].text.length,'S1')).toBe('Echo');
});

it('uses one shared bounded replacement budget for eight chained replacements',()=>{
  const raw=[source('S1','Alpha')];
  const chain=['Alpha','Bravo','Charlie','Delta','Echo','Foxtrot','Golf','Hotel','India'];
  const terms=chain.slice(0,-1).map((value,index)=>({value,category:'PD-001',decision:{action:'replace' as const,replacement:chain[index+1]}}));
  const view=projectPrivacy(raw,{terms},true);
  expect(view.sources[0].text).toBe('India');
  expect(view.projectText(raw[0].text)).toBe('India');
  expect(view.projectRange(raw[0].text,0,raw[0].text.length,'S1')).toBe('India');
});

it('removes 2,048 distinct 257-unit accent-heavy spans across bounded sources', () => {
  const values=Array.from({length:2048},(_,index)=>String(index).padStart(5,'0')+'ắ'.repeat(252));
  expect(new Set(values).size).toBe(2048);
  expect(values.every(value=>value.length===257)).toBe(true);
  const sources=[] as ReturnType<typeof source>[];
  const spans:PrivacyPolicy['spans']=[];
  for(let offset=0;offset<values.length;offset+=64) {
    const group=values.slice(offset,offset+64);
    const id=`accent-${offset}`;
    const text=group.join('\n');
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(51*1024);
    sources.push(source(id,text));
    let cursor=0;
    for(const value of group) {
      spans.push({sourceId:id,start:cursor,end:cursor+value.length,expected:value,category:'PD-001',decision:remove});
      cursor+=value.length+1;
    }
  }
  const projected=projectPrivacy(sources,{spans},true);
  expect(projected.sources).toHaveLength(32);
  expect(projected.sources.map(row=>row.text)).toEqual(sources.map(row=>row.text.split('\n').map(()=> '[removed]').join('\n')));
},15_000);

it.each([
  {action:'remove' as const,expected:'[removed]'},
  {action:'replace' as const,replacement:'[masked]',expected:'[masked]'},
  {action:'pseudonym' as const,expected:'[Alias 1]'},
])('applies strongest duplicate span action $action over Keep',({action,replacement,expected})=>{
  const value='DuplicateSensitiveName';
  const sources=[source('keep-copy',value),source('protected-copy',value)];
  const policy:PrivacyPolicy={spans:[
    {sourceId:sources[0].id,start:0,end:value.length,expected:value,category:'PD-001',decision:{action:'keep'}},
    {sourceId:sources[1].id,start:0,end:value.length,expected:value,category:'PD-001',decision:{action,replacement}},
  ]};
  expect(projectPrivacy(sources,policy,true).sources.map(row=>row.text)).toEqual([expected,expected]);
});
it('requires one replacement for the same span without exposing the text or either label',()=>{
  const raw=[source('A','Juniper')];
  const range={sourceId:'A',start:0,end:7};
  const policy:PrivacyPolicy={spans:[
    {...range,category:'PD-002',decision:{action:'replace',replacement:'Person Q'}},
    {...range,category:'PD-022',decision:{action:'replace',replacement:'Account R'}},
  ]};
  expect(()=>projectPrivacy(raw,policy,true)).toThrowError(
    /^Choose one replacement for the same text across all matching categories\.$/);
  expect(projectPrivacy(raw,policy,false).sources[0].text).toBe('Juniper');
});
it('accepts matching replacement labels and lets removal override competing labels',()=>{
  const raw=[source('A','Juniper')];
  const range={sourceId:'A',start:0,end:7};
  const replace=(category:string,replacement:string)=>({...range,category,decision:{action:'replace' as const,replacement}});
  const alias=replace('PD-002','Account Q');
  expect(projectPrivacy(raw,{spans:[alias,replace('PD-022',' Account Q ')]},true).sources[0].text).toBe('Account Q');
  const policy:PrivacyPolicy={spans:[alias,replace('PD-022','Account R'),
    {...range,category:'PD-028',decision:remove},{...range,category:'PD-097',decision:{action:'keep'}}]};
  const view=projectPrivacy(raw,policy,true);
  expect(view.sources[0].text).toBe('[removed]');
  expect(view.projectText('Copy of Juniper')).toBe('Copy of [removed]');
});
it('uses stable stand-ins during each reviewed session and rescans replacement text', () => {
  const raw=[source('A','one@example.invalid and two@example.invalid plus One@example.invalid')];
  const view=projectPrivacy(raw,{categories:{'PD-013':{action:'pseudonym'}}},true);
  const words=view.sources[0].text.split(/ and | plus /);
  expect(words[0]).toBe(words[2]);expect(words[0]).not.toBe(words[1]);expect(words[0]).not.toContain('@');
  expect(view.projectText('one@example.invalid')).toBe(words[0]);
  const replace=projectPrivacy([source('B','MissedName')],{terms:[{value:'MissedName',category:'PD-001',decision:{action:'replace',replacement:'new@example.invalid'}}]},true);
  expect(replace.sources[0].text).toBe('[removed]');
});
it('extends approved literal redactions to canonical and compatibility Unicode in newly edited text', () => {
  const view=projectPrivacy([], {terms:[{value:'Café Noir',category:'PD-001',decision:remove}]},true);
  expect(view.projectText('CAFE\u0301 NOIR and ＣＡＦÉ ＮＯＩＲ')).toBe('[removed] and [removed]');
});
it('fingerprints stable policy order and invalidates changed choices', async()=>{
  const a:PrivacyPolicy={categories:{'PD-013':remove,'PD-014':{action:'keep'}}};
  const b:PrivacyPolicy={categories:{'PD-014':{action:'keep'},'PD-013':remove}};
  expect(await privacyFingerprint(a)).toMatch(/^[0-9a-f]{64}$/);
  expect(await privacyFingerprint(a)).toBe(await privacyFingerprint(b));
  expect(await privacyFingerprint(a)).not.toBe(await privacyFingerprint({}));
});
it('does not let keeping a single occurrence expose a repeated value from another protected source',()=>{
  const sources=[source('A','One: repeat@example.invalid'),source('B','Two: repeat@example.invalid')];
  const kept=scanPrivacy(sources).find(f=>f.sourceId==='A')!;
  const view=projectPrivacy(sources,{overrides:{[kept.id]:{action:'keep'}}},true);
  expect(view.sources[1].text).not.toContain('repeat@example.invalid');
  expect(view.projectText('Title: repeat@example.invalid')).not.toContain('repeat@example.invalid');
});
it('includes explicit removal mode in the policy fingerprint',async()=>{
  expect(await privacyFingerprint({},false)).not.toBe(await privacyFingerprint({},true));
});
it('applies the matched term choice when a stale manual span at the same location was rejected',()=>{
  const raw=[source('A','Elara')];
  const p:PrivacyPolicy={terms:[{value:'Elara',category:'PD-001',decision:remove}],spans:[{sourceId:'A',start:0,end:5,expected:'other',category:'PD-001',decision:{action:'keep'}}]};
  expect(projectPrivacy(raw,p,true).sources[0].text).toBe('[removed]');
});
it('remembers the original term choice across case-fold equivalent spellings and derived edits',()=>{
  const raw=[source('A','ſample')];
  const p:PrivacyPolicy={categories:{'PD-001':{action:'keep'}},terms:[{value:'sample',category:'PD-001',decision:remove}]};
  const view=projectPrivacy(raw,p,true);
  expect(view.sources[0].text).toBe('[removed]');expect(view.projectText('A ſample and SAMPLE.')).toBe('A [removed] and [removed].');
});
it('removes uppercase Greek final-sigma values from source and derived text and rejects them in assertSafe',()=>{
  const value='ΝΙΚΟΣ';
  const raw=[source('A',value)];
  const view=projectPrivacy(raw,{terms:[{value,category:'PD-001',decision:remove}]},true);
  expect(view.findings).toHaveLength(1);
  expect(view.findings[0]).toMatchObject({value,origin:'manual',start:0,end:value.length});
  expect(view.findings[0].end-view.findings[0].start).toBe(value.length);
  expect(view.sources[0].text).toBe('[removed]');
  expect(view.projectText('Derived: ΝΙΚΟΣ')).toBe('Derived: [removed]');
  expect(()=>view.assertSafe('Unsafe copy: ΝΙΚΟΣ')).toThrow(/protected value/i);
});
it('counts a manual span finding once and includes it in residual safety checks',()=>{
  const text='Prefix ΝΙΚΟΣ suffix';
  const start=text.indexOf('ΝΙΚΟΣ');
  const raw=[source('A',text)];
  const view=projectPrivacy(raw,{spans:[{sourceId:'A',start,end:start+5,category:'PD-001',decision:remove}]},true);
  expect(view.findings).toHaveLength(1);
  expect(view.findings[0]).toMatchObject({origin:'manual',value:'ΝΙΚΟΣ',start,end:start+5});
  expect(view.sources[0].text).toBe('Prefix [removed] suffix');
  expect(()=>view.assertSafe(text)).toThrow(/protected value/i);
});
it('matches canonical and decomposed combining-mark order with exact original UTF-16 offsets',()=>{
  const pairs=[
    ['a\u0301\u0323','prefix a\u0323\u0301 suffix'],
    ['a\u0323\u0301','prefix a\u0301\u0323 suffix'],
  ];
  for(const [value,sourceText] of pairs) {
    const start=sourceText.indexOf('a');
    const key=fold(value);
    expect([...new LiteralIndex([key]).matches(sourceText)]).toEqual([{key,start,end:start+3}]);
    const view=projectPrivacy([source('A',sourceText)],{terms:[{value,category:'PD-001',decision:remove}]},true);
    expect(view.sources[0].text).toBe('prefix [removed] suffix');
    expect(()=>view.assertSafe(sourceText)).toThrow(/protected value/i);
  }
});

it('keeps origin ranges aligned after an astral replacement label',()=>{
  const text='Casey Vale went home today.';
  const view=projectPrivacy([source('A',text)],{terms:[{value:'Casey Vale',category:'PD-001',decision:{action:'replace',replacement:'\u{1F600} Person'}}]},true);
  const projected=view.sources[0].text;
  expect(projected).toBe('\u{1F600} Person went home today.');
  const ranges=view.sourceRanges.get('A')!;
  expect(ranges.starts).toHaveLength(projected.length);
  expect(ranges.ends).toHaveLength(projected.length);
  // Excerpts cut by original range after the label must not shift by the surrogate pair.
  expect(view.excerptFrom('A',text.indexOf('went'),text.length)).toBe('went home today.');
  expect(view.excerptFrom('A',0,text.indexOf('went'))).toBe('\u{1F600} Person ');
});
it('keeps origin arrays only for changed sources and maps unchanged sources to themselves',()=>{
  const changed='Ask Casey Vale today.', plain='The lantern glows at dusk.';
  const policy:PrivacyPolicy={terms:[{value:'Casey Vale',category:'PD-001',decision:remove}]};
  const view=projectPrivacy([source('A',changed),source('B',plain)],policy,true);
  expect(view.sources.map(s=>s.text)).toEqual(['Ask [removed] today.',plain]);
  expect([...view.sourceRanges.keys()]).toEqual(['A']);
  // An unchanged source maps a projected range to the same original range.
  expect(view.originRange('B',4,11)).toEqual({start:4,end:11});
  expect(view.excerptFrom('B',4,11)).toBe('lantern');
  expect(view.excerptFrom('B',21,99)).toBe('dusk.');
  expect(view.excerptFrom('B',plain.length,plain.length+5)).toBe('');
  // A marker maps back to the whole value it replaced.
  const marker=view.sources[0].text.indexOf('[removed]');
  expect(view.originRange('A',marker,marker+'[removed]'.length)).toEqual({start:4,end:14});
  expect(view.originRange('A',0,3)).toEqual({start:0,end:3});
  // Unknown sources and ranges outside the projection have no origin.
  for(const [id,start,end] of [['C',0,1],['B',-1,2],['B',3,3],['B',0,plain.length+1],['A',0,view.sources[0].text.length+1]] as const)
    expect(view.originRange(id,start,end)).toBeUndefined();
  expect(view.excerptFrom('C',0,1)).toBeUndefined();
  // Without removal nothing changes, so no source needs origin arrays.
  const off=projectPrivacy([source('A',changed),source('B',plain)],policy,false);
  expect(off.sourceRanges.size).toBe(0);
  expect(off.originRange('A',4,14)).toEqual({start:4,end:14});
  expect(off.fork().originRange('B',0,3)).toEqual({start:0,end:3});
});
