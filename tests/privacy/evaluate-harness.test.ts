import {expect,it} from 'vitest';
import {evaluatePrivacy} from '../../scripts/evaluate-privacy.mjs';
import {localMatches} from '../../src/privacy/detect';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

const make = (id:string,text:string,kind:string,spans:number[][]) => ({id,category:'PD-013',format:'email',kind,text,spans,split:'heldout',annotator:'reviewer-a',origin:'synthetic'});
const dataset = (cases:unknown[]) => ({version:'1',datasetId:'sample',cases});

it('counts exact UTF-16 spans and reports insufficient evidence without a pass',()=>{
  const report=evaluatePrivacy(dataset([make('a','🧶 a@example.invalid','positive',[[3,20]]),make('b','no address','negative',[]),make('c','x a@example.invalid','adversarial',[[2,19]])]),localMatches,'a'.repeat(64));
  expect(report.groups[0]).toMatchObject({tp:2,fp:0,fn:0,positive:1,negative:1,adversarial:1,assessable:false});
  expect(report.groups[0].precision).toBe(1);
});

it('counts partial span matches as both false positive and false negative',()=>{
  const report=evaluatePrivacy(dataset([make('a','a@example.invalid','positive',[[0,1]])]),localMatches,'a'.repeat(64));
  expect(report.groups[0]).toMatchObject({tp:0,fp:1,fn:1,precision:0,recall:0});
});

it('rejects duplicate examples, non-heldout splits and invalid annotation',()=>{
  const example=make('a','a@example.invalid','positive',[[0,17]]);
  for(const cases of [[example,{...example,id:'b'}],[{...example,split:'development'}],[{...example,annotator:''}],[{...example,spans:[[0,100]]}],[{...example,kind:'negative'}]])
    expect(()=>evaluatePrivacy(dataset(cases),localMatches,'a'.repeat(64))).toThrow();
});

it('emits valid JSON from the CLI and labels the supplied file digest as unverified',()=>{
  const dir=mkdtempSync(join(tmpdir(),'privacy-eval-'));
  try {
    const input=join(dir,'input.json'), supplied=join(dir,'supplied.txt');
    writeFileSync(input,JSON.stringify(dataset([make('a','a@example.invalid','positive',[[0,17]])])));
    writeFileSync(supplied,'not the running detector');
    const report=JSON.parse(execFileSync(process.execPath,['scripts/evaluate-privacy.mjs',input,supplied],{encoding:'utf8'}));
    expect(report.suppliedFileDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(report.artifactDigest).toBeUndefined();
    expect(report.digestScope).toMatch(/not verified/i);
    expect(report.groups[0].tp).toBe(1);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
