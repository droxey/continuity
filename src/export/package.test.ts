import {expect,test} from 'vitest';
import type {ExtractedItem,SourceText} from '../domain/types';
import {buildContinuityPackage} from './package';

const source=(id:string,time:number|null):SourceText=>({
  id,text:`Source text ${id}.`,role:'user',branch:'active',conversation:'conversation-1',
  node:id,part:0,parent:null,file:'conversations.json',time,
});
const item=(id:string):ExtractedItem=>({
  id,text:`Source text ${id}.`,category:'knowledge',sourceIds:[id],role:'user',
  branch:'active',included:true,approvedForReuse:false,
});

test('keeps exact ChatGPT timestamps in JSON evidence and dates Markdown citations in UTC',async()=>{
  const options={sources:[source('timed',1704067200.125)],items:[item('timed')],policy:{},removal:false} as const;
  const json=await buildContinuityPackage({...options,format:'json'});
  const evidence=JSON.parse(new TextDecoder().decode(json.bytes)).sources[0];
  expect(evidence.time).toBe(1704067200.125);

  const markdown=await buildContinuityPackage({...options,format:'markdown'});
  const text=new TextDecoder().decode(markdown.bytes);
  expect(text).toContain('Sources: S0001 (Source date (UTC, ISO 8601): 2024-01-01T00:00:00.125Z).');
  expect(text).toContain('Branch: active. Source date (UTC, ISO 8601): 2024-01-01T00:00:00.125Z.');
});

test('leaves unknown source time null in JSON and labels it unknown in Markdown',async()=>{
  const options={sources:[source('untimed',null)],items:[item('untimed')],policy:{},removal:false} as const;
  const json=await buildContinuityPackage({...options,format:'json'});
  const evidence=JSON.parse(new TextDecoder().decode(json.bytes)).sources[0];
  expect(evidence.time).toBeNull();

  const markdown=await buildContinuityPackage({...options,format:'markdown'});
  const text=new TextDecoder().decode(markdown.bytes);
  expect(text).toContain('Sources: S0001 (Source date (UTC, ISO 8601): unknown).');
  expect(text).toContain('Branch: active. Source date (UTC, ISO 8601): unknown.');
  expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
});
