import {unzipSync} from 'fflate';
import {expect,test,vi} from 'vitest';
import type {ExtractedItem,SourceText} from '../domain/types';
import type {PrivacyPolicy} from '../privacy';
import {buildContinuityPackage, createJsonValueScanner} from './package';

type Built=Awaited<ReturnType<typeof buildContinuityPackage>>;
const decode=(bytes:Uint8Array)=>new TextDecoder().decode(bytes);
const bytesOf=async(result:Built)=>new Uint8Array(await result.file.arrayBuffer());
const textOf=async(result:Built)=>decode(await bytesOf(result));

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
  const evidence=JSON.parse(await textOf(json)).sources[0];
  expect(evidence.time).toBe(1704067200.125);

  const markdown=await buildContinuityPackage({...options,format:'markdown'});
  const text=await textOf(markdown);
  expect(text).toContain('Sources: S0001 (Source date (UTC, ISO 8601): 2024-01-01T00:00:00.125Z).');
  expect(text).toContain('Branch: active. Source date (UTC, ISO 8601): 2024-01-01T00:00:00.125Z.');
});

test('leaves unknown source time null in JSON and labels it unknown in Markdown',async()=>{
  const options={sources:[source('untimed',null)],items:[item('untimed')],policy:{},removal:false} as const;
  const json=await buildContinuityPackage({...options,format:'json'});
  const evidence=JSON.parse(await textOf(json)).sources[0];
  expect(evidence.time).toBeNull();

  const markdown=await buildContinuityPackage({...options,format:'markdown'});
  const text=await textOf(markdown);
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
  const markdownText=await textOf(markdown);
  const zippedMarkdown=new TextDecoder().decode(unzipSync(await bytesOf(zip))['continuity.md']);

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

test('removes a protected term from final JSON, Markdown, and every ZIP member',async()=>{
  const options={sources:[protectedSource],items:[protectedItem],policy:removalPolicy,removal:true} as const;
  const json=await buildContinuityPackage({...options,format:'json'});
  const markdown=await buildContinuityPackage({...options,format:'markdown'});
  const zip=await buildContinuityPackage({...options,format:'zip'});
  const jsonText=await textOf(json);
  const markdownText=await textOf(markdown);
  const members=unzipSync(await bytesOf(zip));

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

const many=(n:number)=>{
  const sources=Array.from({length:n},(_,i)=>({...source(`s${i}`,i%2?null:1704067200+i),text:`Source text s${i} "quoted" \u{1F600}.`}));
  const items=sources.map((s,i)=>({...item(s.id),text:s.text,category:i%3?'knowledge':'instructions',
    spans:[{sourceId:s.id,start:0,end:s.text.length}]} as ExtractedItem));
  return {sources,items,policy:{},removal:false} as const;
};

test('encodes the package in chunks small enough for the young generation',async()=>{
  // V8 puts any object over 128 KiB in old space, where it stays as garbage
  // until a full collection. Big package chunks piled up that way and set the
  // worker's memory peak on large exports.
  const options=many(5000);
  const encode=vi.spyOn(TextEncoder.prototype,'encode');
  try {
    for (const format of ['json','markdown'] as const) {
      encode.mockClear();
      const result=await buildContinuityPackage({...options,format});
      expect(result.size).toBeGreaterThan(1024**2);
      const longest=Math.max(...encode.mock.calls.map(([text])=>text?.length ?? 0));
      expect(longest*2).toBeLessThan(128*1024);
    }
  } finally { encode.mockRestore(); }
});

test('writes the same files whatever the chunk size',async()=>{
  const options=many(40);
  for (const format of ['json','markdown'] as const) {
    const whole=await textOf(await buildContinuityPackage({...options,format}));
    for (const chunkChars of [1,7,500]) expect(await textOf(await buildContinuityPackage({...options,format,chunkChars}))).toBe(whole);
  }
  const json=await textOf(await buildContinuityPackage({...options,format:'json'}));
  expect(json).toBe(JSON.stringify(JSON.parse(json),null,2)+'\n');
  expect(JSON.parse(json).items).toHaveLength(40);
  const markdown=await textOf(await buildContinuityPackage({...options,format:'markdown'}));
  const members=unzipSync(await bytesOf(await buildContinuityPackage({...options,format:'zip',chunkChars:7})));
  expect(decode(members['continuity.json'])).toBe(json);
  expect(decode(members['continuity.md'])).toBe(markdown);
  expect(JSON.parse(decode(members['manifest.json']))).toEqual(JSON.parse(json).manifest);
});

test('writes empty item and source lists like JSON.stringify',async()=>{
  const json=await textOf(await buildContinuityPackage({sources:[],items:[],policy:{},removal:false,format:'json',chunkChars:3}));
  expect(json).toBe(JSON.stringify(JSON.parse(json),null,2)+'\n');
  expect(json).toContain('"items": []');
});

test('returns a bounded excerpt of one member without decoding the whole file',async()=>{
  const options=many(40);
  const markdown=await textOf(await buildContinuityPackage({...options,format:'markdown'}));
  const result=await buildContinuityPackage({...options,format:'zip',chunkChars:50,excerpt:{member:'continuity.md',offset:100,length:300}});
  expect(result.excerpt).toEqual({text:markdown.slice(100,400),offset:100,total:markdown.length});
  expect(result.size).toBe((await bytesOf(result)).length);
});

test('finds a protected value written across two chunks',async()=>{
  const sourceText='Plain words before the term.';
  const sources:SourceText[]=[{...source('p',null),text:sourceText,conversation:'Moonlit',file:'Cartographer.json'}];
  const items:ExtractedItem[]=[{...item('p'),text:sourceText,spans:[{sourceId:'p',start:0,end:sourceText.length}]}];
  const policy:PrivacyPolicy={terms:[{value:'Moonlit Cartographer',category:'PD-002',decision:{action:'remove'}}]};
  const options={sources,items,policy,removal:true};
  // Each value is safe alone. The package must still scan text across chunk edges.
  const {projectPrivacy}=await import('../privacy');
  const check=projectPrivacy(options.sources,options.policy,true).safetyCheck();
  check('... Moonlit Carto');
  expect(()=>check('grapher ...')).toThrow(/protected value/);
  for (const chunkChars of [1,5,1000]) await buildContinuityPackage({...options,format:'markdown',chunkChars});
});

test('writes the same files from a reused projection, even after it projected other text',async()=>{
  const sources:SourceText[]=[{...source('p',null),text:'Moonlit Cartographer wrote this note.'}];
  const projected='[Alias 1] wrote this note.';
  const items:ExtractedItem[]=[
    {...item('p'),text:projected,spans:[{sourceId:'p',start:0,end:projected.length}]},
    {...item('p'),id:'edit',text:'Silver Heron joined later.',edited:true,spans:[{sourceId:'p',start:0,end:projected.length}]},
  ];
  const pseudonym={action:'pseudonym'} as const;
  const policy:PrivacyPolicy={terms:['Moonlit Cartographer','Golden Finch','Silver Heron'].map(value=>({value,category:'PD-001',decision:pseudonym}))};
  const {projectPrivacy}=await import('../privacy');
  const reused=projectPrivacy(sources,policy,true);
  // A review edit projects new text, so the projection now holds an extra alias.
  expect(reused.projectText('Golden Finch')).toBe('[Alias 2]');
  for (const format of ['json','markdown','zip'] as const) {
    const fresh=await buildContinuityPackage({sources,items,policy,removal:true,format});
    const again=await buildContinuityPackage({sources,items,policy,removal:true,format,projection:reused});
    expect(await bytesOf(again)).toEqual(await bytesOf(fresh));
    expect(again.manifest).toEqual(fresh.manifest);
  }
  expect(await textOf(await buildContinuityPackage({sources,items,policy,removal:true,format:'markdown',projection:reused}))).toContain('[Alias 2] joined later.');
});

test('JSON safety scan catches a protected value split across chunks and escapes, keys exempt',async()=>{
  const {projectPrivacy}=await import('../privacy');
  const view=projectPrivacy([protectedSource],removalPolicy,true);
  const scan=()=>createJsonValueScanner(()=>view.safetyCheck());
  // Value split across chunk boundaries.
  const split=scan();
  split.write('{"text":"Moonlit Carto');
  expect(()=>split.write('grapher"}')).toThrow(/protected value/);
  // Value split inside a \u escape that decodes to the space.
  const escaped=scan();
  escaped.write('{"text":"Moonlit\\u00');
  expect(()=>escaped.write('20Cartographer"}')).toThrow(/protected value/);
  // The same text as a fixed schema key is exempt; safe values pass.
  const keyed=createJsonValueScanner(()=>projectPrivacy([source('k',null)],
    {terms:[{value:'schemaVersion',category:'PD-001',decision:{action:'remove'}}]},true).safetyCheck());
  keyed.write('{"schemaVer');
  keyed.write('sion":1,"items":[]}');
  keyed.end();
  // Malformed JSON fails closed instead of passing unscanned.
  for (const bad of ['{"text":"unterminated}','{"a":1,}','[1 2]','{"a":tru}','{"a":"bad\\x"}','{} {}']) {
    const scanner=scan();
    expect(()=>{ scanner.write(bad); scanner.end(); }).toThrow(/could not be verified/);
  }
});

test('JSON safety scan feeds large values in bounded pieces, never one assembled member',()=>{
  const pieces:number[]=[];
  let checks=0;
  const scanner=createJsonValueScanner(()=>{ checks++; return (text:string)=>pieces.push(text.length); });
  const whole='{"text":"'+'x'.repeat(100_000)+'"}';
  for (let i=0;i<whole.length;i+=1000) scanner.write(whole.slice(i,i+1000));
  scanner.end();
  expect(checks).toBe(1);
  expect(pieces.length).toBeGreaterThan(50);
  expect(Math.max(...pieces)).toBeLessThanOrEqual(1000);
  expect(pieces.reduce((a,b)=>a+b,0)).toBe(100_000);
});

test.each(['json','markdown','zip'] as const)(
  'rejects a %s export whose generated citation is protected, even at tiny chunk sizes',async(format)=>{
    const text='Public text.';
    await expect(buildContinuityPackage({
      sources:[{...source('p',null),text}],
      items:[{...item('p'),text,spans:[{sourceId:'p',start:0,end:text.length}]}],
      policy:{terms:[{value:'S0001',category:'PD-001',decision:{action:'remove'}}]},
      removal:true,format,chunkChars:1,
    })).rejects.toThrow(/protected value/i);
  },
);

test('leaves model reasoning out unless the export opts in',async()=>{
  const thought={...source('thought',null),role:'reasoning'};
  const reply={...source('reply',null),role:'assistant'};
  const items:ExtractedItem[]=[
    item('said'),
    {...item('thought'),role:'reasoning'},
    // A merged item whose text can carry reasoning.
    {...item('merged'),sourceIds:['said','thought'],spans:[{sourceId:'said',start:0,end:5},{sourceId:'thought',start:0,end:5}]},
    // Reasoning cited only as evidence is removed from the item.
    {...item('reply'),role:'assistant',evidenceIds:['reply','thought'],spans:[{sourceId:'reply',start:0,end:17},{sourceId:'thought',start:0,end:5}]},
    {...item('related'),relationship:{kind:'contradicts',targetId:'thought'}},
  ];
  const options={sources:[source('said',null),thought,reply,source('merged',null),source('related',null)],items,policy:{},removal:false,format:'json'} as const;
  const out=await buildContinuityPackage(options);
  const text=await textOf(out);
  expect(text).not.toContain('Source text thought.');
  expect(out.manifest.itemCount).toBe(3);
  expect(out.manifest.reasoning).toEqual({included:false,available:3,excludedItems:2});
  const parsed=JSON.parse(text);
  expect(parsed.items.find((i:{text:string})=>i.text==='Source text related.').relationship).toBeUndefined();

  const opted=await buildContinuityPackage({...options,includeReasoning:true});
  expect(await textOf(opted)).toContain('Source text thought.');
  expect(opted.manifest.itemCount).toBe(5);
  expect(opted.manifest.reasoning).toEqual({included:true,available:3,excludedItems:0});
});
