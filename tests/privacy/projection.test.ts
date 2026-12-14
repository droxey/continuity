import { expect, it } from 'vitest';
import { privacyFingerprint, projectPrivacy, scanPrivacy, type PrivacyPolicy } from '../../src/privacy';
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
