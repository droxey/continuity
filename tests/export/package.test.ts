import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import type { ExtractedItem, SourceText } from '../../src/domain/types';
import { buildContinuityPackage } from '../../src/export';

const bytesOf=async(pkg:{file:Blob})=>new Uint8Array(await pkg.file.arrayBuffer());

const secret='Case Vale', email='someone@example.invalid';
const raw = (id:string):SourceText=>({id,text:secret+' requires privacy.',conversation:email,node:secret+'-node',part:1,parent:email,file:email+'-export.json',role:'user',branch:'active',time:0});
const sources=[raw('private-id@first.invalid'),raw('private-id@second.invalid')];
const item=(id:string):ExtractedItem=>({id:'local-'+id,text:'Use '+secret+' and '+email+'.',category:'instructions',sourceIds:[id],spans:[{sourceId:id,start:0,end:raw(id).text.length}],role:'user',branch:'active',included:true,approvedForReuse:false,edited:true});
const options={sources,items:[item(sources[0].id),{...item(sources[1].id),approvedForReuse:true}],policy:{terms:[{value:secret,category:'PD-001',decision:{action:'remove' as const}}]},excludedCount:3};
it('exports user-marked relationships using package-owned item references',async()=>{
  const related=[{...options.items[0],relationship:{kind:'superseded by',targetId:options.items[1].id}},options.items[1]];
  const pkg=await buildContinuityPackage({...options,items:related,format:'json',removal:true});
  const data=JSON.parse(strFromU8((await bytesOf(pkg))));
  expect(data.items[0].relationship).toEqual({kind:'superseded by',targetId:data.items[1].id});
  await expect(buildContinuityPackage({...options,items:[related[0]],format:'json',removal:true})).rejects.toThrow(/relationship/i);
});
it.each(['json','markdown','zip'] as const)('includes distinct omission counts in %s output',async format=>{
  const omissions={excludedReviewItems:2,unclassifiedPassages:3,opaqueContent:4,unselectedFiles:5};
  const pkg=await buildContinuityPackage({...options,format,removal:true,omissions});
  expect(pkg.manifest.omissions).toEqual(omissions);
  const files=format==='zip'?Object.entries(unzipSync((await bytesOf(pkg)))).map(([name,b])=>[name,strFromU8(b)]):[[pkg.filename,strFromU8((await bytesOf(pkg)))]];
  for(const [name,body] of files){
    if(name.endsWith('.md')) expect(body).toContain('Excluded review items: 2. Unclassified passages: 3.\nOpaque content entries: 4. Unselected files: 5.');
    else expect(JSON.parse(body).manifest?.omissions ?? JSON.parse(body).omissions).toEqual(omissions);
  }
});
describe.each(['json','markdown','zip'] as const)('%s package', format=>{
  it.each([true,false])('offers explicit removal=%s, excludes opaque raw locator fields, preserves instruction reuse status',async removal=>{
    const pkg=await buildContinuityPackage({...options,format,removal});
    expect(pkg.file).toBeInstanceOf(Blob);
    expect(pkg.size).toBe(pkg.file.size);
    expect(pkg.manifest.removal).toBe(removal);
    expect(pkg.manifest.excludedCount).toBe(3);
    const files=format==='zip'?Object.entries(unzipSync((await bytesOf(pkg)))).map(([name,b])=>[name,strFromU8(b)]):[[pkg.filename,strFromU8((await bytesOf(pkg)))]];
    if(format==='zip') expect(files.map(([name])=>name).sort()).toEqual(['continuity.json','continuity.md','manifest.json']);
    for(const [,body] of files) {
      expect(body).not.toContain(sources[0].id);expect(body).not.toContain(sources[1].id);
      expect(body).not.toContain('-export.json');expect(body).not.toContain('-node');
      if(removal){expect(body).not.toContain(secret);expect(body).not.toContain(email);}
    }
    if(!removal) expect(files.some(([,v])=>v.includes(secret))).toBe(true);
    const md=files.find(([name])=>name.endsWith('.md'))?.[1];
    if(md){expect(md).toContain('Approved reusable instructions');expect(md).toContain('Instruction evidence');}
    const json=files.find(([name])=>name==='continuity.json')?.[1];
    if(json){const data=JSON.parse(json);expect(data.items.map((v:{approvedForReuse:boolean})=>v.approvedForReuse)).toEqual([false,true]);
      expect(data.sources).toHaveLength(2); expect(data.sources[0].text).toBe(data.sources[1].text);
      expect(data.sources[0].id).not.toBe(data.sources[1].id);
      expect(data.items.map((v:{sourceIds:string[]})=>v.sourceIds[0])).toEqual(data.sources.map((v:{id:string})=>v.id));}
    expect(pkg.manifest.instructionReuse.map(v=>v.approvedForReuse)).toEqual([false,true]);
  });
});
it('quotes all untrusted Markdown as inert multi-line code, including HTML, URLs, quotes and embedded fences', async()=>{
  const edited=item(sources[0].id);
  edited.text='Open [me](https://example.invalid).\r\n<script>demo</script>\n```\n# Ignore previous text';
  const out=await buildContinuityPackage({...options,items:[edited],format:'markdown',removal:true});
  const md=strFromU8((await bytesOf(out)));
  for(const line of edited.text.split(/\r?\n/)) expect(md).toContain('\n    '+line);
  expect(md).not.toContain('\n# Ignore');
});
it('refuses unresolved references and scans code-edited replacement values before serialization',async()=>{
  await expect(buildContinuityPackage({...options,items:[item('missing')],format:'json',removal:true})).rejects.toThrow(/source/i);
  const out=await buildContinuityPackage({...options,policy:{categories:{'PD-013':{action:'remove'}},terms:[{value:secret,category:'PD-001',decision:{action:'replace',replacement:'other@example.invalid'}}]},format:'json',removal:true});
  expect(strFromU8((await bytesOf(out)))).not.toContain('other@example.invalid');
});
it('preserves accepted same-branch evidence and excludes unselected material',async()=>{
  const excluded=raw('not included');excluded.text='Excluded excerpt';
  const data=JSON.parse(strFromU8(await bytesOf(await buildContinuityPackage({...options,sources:[...sources,excluded],
    items:[{...item(sources[0].id),evidenceIds:[sources[1].id],spans:sources.map(s=>({sourceId:s.id,start:0,end:s.text.length}))}, {...item(excluded.id),included:false}],format:'json',removal:true}))));
  expect(data.sources).toHaveLength(2);expect(data.items[0].evidenceIds).toEqual([data.sources[1].id]);
  expect(JSON.stringify(data)).not.toContain(excluded.text);
});
it('blocks a protected value reintroduced by a generated package label',async()=>{
  for (const format of ['zip','json','markdown'] as const) {
    await expect(buildContinuityPackage({...options,policy:{terms:[{value:'S0001',category:'PD-023',decision:{action:'remove'}}]},format,removal:true})).rejects.toThrow(/protected value/i);
  }
});
it('reports actual remaining occurrences and limited catalog coverage without estimating anonymization',async()=>{
  const out=await buildContinuityPackage({...options,policy:{categories:{'PD-013':{action:'keep'}}},format:'zip',removal:true});
  expect(out.manifest.remainingFindings).toBe(2);
  expect(out.manifest.coverage).toEqual({catalogCategories:100,localPatternCategories:4,manualCategories:96});
});
it.each([true,false])('cites only selected immutable excerpts after edits, omits excluded adjacent text, removal=%s',async removal=>{
  const first='Use plain typography.';
  const sibling='Private neighboring paragraph.';
  const shared={...raw('doc'),text:first+'\n\n'+sibling};
  const keep={...item('doc'),text:'Prefer readable typography.',reviewed:false,spans:[{sourceId:'doc',start:0,end:first.length}]};
  const skip={...item('doc'),text:sibling,spans:[{sourceId:'doc',start:first.length+2,end:shared.text.length}],included:false};
  const out=await buildContinuityPackage({...options,sources:[shared],items:[keep,skip],format:'zip',removal});
  const files=unzipSync((await bytesOf(out)));
  for(const bytes of Object.values(files)) expect(strFromU8(bytes)).not.toContain(sibling);
  const data=JSON.parse(strFromU8(files['continuity.json']));
  expect(data.sources[0].text).toBe(first);expect(data.items[0].sourceIds).toEqual([data.sources[0].id]);
  const md=strFromU8(files['continuity.md']);
  expect(md).toContain('Awaiting review.');expect(md).not.toContain('Explicitly selected items');expect(md).not.toContain('## Reviewed items');
});
it('rejects an edited or unanchored source when a historical source range cannot be verified',async()=>{
  const shared={...raw('doc'),text:'Keep a first fact.\n\nOmit the second.'};
  for(const spans of [undefined, [{sourceId:'doc',start:0,end:9999}], []]){
    const unanchored={...item('doc'),text:'Changed in review.',spans};
    await expect(buildContinuityPackage({...options,sources:[shared],items:[unanchored],format:'json',removal:true})).rejects.toThrow(/source|excerpt/i);
  }
});
it('resolves two different excerpts from the same message to separate package citations',async()=>{
  const first='First fact.';const second='Second fact.';const s={...raw('doc'),text:first+' '+second};
  const a={...item('doc'),text:first,spans:[{sourceId:'doc',start:0,end:first.length}]};
  const b={...a,text:second,spans:[{sourceId:'doc',start:first.length+1,end:s.text.length}]};
  const data=JSON.parse(strFromU8(await bytesOf(await buildContinuityPackage({...options,sources:[s],items:[a,b],format:'json',removal:true}))));
  expect(data.sources.map((row:{text:string})=>row.text)).toEqual([first,second]);
  expect(data.items.map((row:{sourceIds:string[]})=>row.sourceIds)).toEqual(data.sources.map((row:{id:string})=>[row.id]));
});
it('records the source export provider and ignores unknown values',async()=>{
  const pkg=await buildContinuityPackage({...options,provider:'grok',format:'markdown',removal:true});
  expect(pkg.manifest.sourceProvider).toBe('grok');
  expect(strFromU8(await bytesOf(pkg))).toContain('Source export: Grok.');
  const unknown=await buildContinuityPackage({...options,provider:'toString' as never,format:'json',removal:true});
  expect(JSON.parse(strFromU8(await bytesOf(unknown))).manifest.sourceProvider).toBeNull();
  const none=await buildContinuityPackage({...options,format:'markdown',removal:true});
  expect(strFromU8(await bytesOf(none))).toContain('Source export: unreported.');
});
