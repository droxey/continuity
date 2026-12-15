import {unzipSync} from 'fflate';
import {expect,test} from 'vitest';
import type {ExtractedItem,SourceText} from '../domain/types';
import type {PrivacyPolicy} from '../privacy';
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

test('includes review provenance in standalone and ZIP Markdown',async()=>{
  const options={
    sources:[source('edited',null)],
    items:[{...item('edited'),method:'user edit',decisionStatus:'unconfirmed'}],
    policy:{},removal:false,
  } as const;
  const markdown=await buildContinuityPackage({...options,format:'markdown'});
  const zip=await buildContinuityPackage({...options,format:'zip'});
  const markdownText=new TextDecoder().decode(markdown.bytes);
  const zippedMarkdown=new TextDecoder().decode(unzipSync(zip.bytes)['continuity.md']);

  expect(markdownText).toContain('Method: user edit. Decision status: unconfirmed.');
  expect(zippedMarkdown).toBe(markdownText);
});

const protectedTerm='Moonlit Cartographer';
const protectedText=`A fictional note names ${protectedTerm}.`;
const protectedSource:SourceText={
  ...source('private',null),text:protectedText,
  file:`${protectedTerm}.json`,conversation:protectedTerm,node:protectedTerm,
};
// Review items carry projected text and spans, as extractCandidates builds them from the projection.
const projectedText='A fictional note names [removed].';
const protectedItem:ExtractedItem={
  ...item('private'),text:projectedText,
  spans:[{sourceId:'private',start:0,end:projectedText.length}],
};
const removalPolicy:PrivacyPolicy={
  terms:[{value:protectedTerm,category:'PD-002',decision:{action:'remove'}}],
};
const decode=(bytes:Uint8Array)=>new TextDecoder().decode(bytes);

test('removes a protected term from final JSON, Markdown, and every ZIP member',async()=>{
  const options={sources:[protectedSource],items:[protectedItem],policy:removalPolicy,removal:true} as const;
  const json=await buildContinuityPackage({...options,format:'json'});
  const markdown=await buildContinuityPackage({...options,format:'markdown'});
  const zip=await buildContinuityPackage({...options,format:'zip'});
  const jsonText=decode(json.bytes);
  const markdownText=decode(markdown.bytes);
  const members=unzipSync(zip.bytes);

  expect(Object.keys(members).sort()).toEqual(['continuity.json','continuity.md','manifest.json']);
  for (const text of [jsonText,markdownText,...Object.values(members).map(decode)]) {
    expect(text).not.toContain(protectedTerm);
  }
  expect(decode(members['continuity.json'])).toBe(jsonText);
  expect(decode(members['continuity.md'])).toBe(markdownText);
  expect(JSON.parse(jsonText).items[0].text).toContain('[removed]');
  expect(JSON.parse(jsonText).sources[0].text).toContain('[removed]');
  expect(markdownText).toContain('[removed]');
});

test.each(['json','markdown','zip'] as const)(
  'rejects a %s export when a replacement contains its protected original',async(format)=>{
    const policy:PrivacyPolicy={
      terms:[{value:protectedTerm,category:'PD-002',decision:{action:'replace',replacement:`Alias for ${protectedTerm}`}}],
    };
    await expect(buildContinuityPackage({
      sources:[protectedSource],items:[protectedItem],policy,removal:true,format,
    })).rejects.toThrow(/privacy replacement still contains a protected value/i);
  },
);
