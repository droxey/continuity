import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import type { ExtractedItem, SourceText } from '../../src/domain/types';
import { buildContinuityPackage } from '../../src/export';
import { assertCanonicalJson, assertMarkdownCoverage } from '../../src/export/package';
import { scanPrivacy, type PrivacyPolicy } from '../../src/privacy';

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

// Ported from the old branch spec (dirty tests of Dec 19, 2026), adapted to
// main's Blob return shape via bytesOf and to the PD-001 catalog category.
it('rejects unknown raw fields added to serialized package data',()=>{
  const expected='{"manifest":{"schemaVersion":1},"items":[]}';
  const injected='{"manifest":{"schemaVersion":1},"items":[],"rawField":"Case Vale"}';
  expect(()=>assertCanonicalJson(injected,expected)).toThrow(/canonical package model/i);
});
it('rejects gaps in Markdown owner coverage',()=>{
  const lines=[{text:'# Continuity',owner:{kind:'fixed'} as const}];
  expect(()=>assertMarkdownCoverage('# Continuity\nraw payload',lines)).toThrow(/canonical package rendering/i);
  expect(assertMarkdownCoverage('# Continuity\n    safe',[
    lines[0],{text:'    safe',owner:{kind:'item',itemId:'I0001',start:0,end:4,field:'text'} as const},
  ])).toHaveLength(2);
});
it.each(['json','markdown','zip'] as const)('allows only public omission count fields in %s output', async format => {
  const counts = {excludedReviewItems:2,unclassifiedPassages:3,opaqueContent:4,unselectedFiles:5};
  const opaqueFilename = 'Private scan of medical records.pdf';
  const omissions = {...counts, [opaqueFilename]:1};
  const output = await buildContinuityPackage({...options, format, removal:true, omissions});
  expect(output.manifest.omissions).toEqual(counts);
  const files = format === 'zip' ? Object.values(unzipSync(await bytesOf(output))) : [await bytesOf(output)];
  for (const bytes of files) expect(strFromU8(bytes)).not.toContain(opaqueFilename);
});
it.each(['json','markdown','zip'] as const)('redacts email fragments clipped by citation boundaries in %s output',async format=>{
  const email='someone@example.invalid';
  const source={...raw('clipped'),text:'Contact '+email+' today.'};
  const emailStart=source.text.indexOf(email);
  const excerpts=[
    {text:'example.invalid today.',start:emailStart+8,end:source.text.length},
    {text:'Contact someone@examp',start:0,end:emailStart+13},
  ];
  const items=excerpts.map(({start,end},index)=>({...item(source.id),id:'clipped-'+index,text:'Reviewed statement '+index,spans:[{sourceId:source.id,start,end}]}));
  const out=await buildContinuityPackage({...options,sources:[source],items,format,removal:true});
  const files=format==='zip'?Object.values(unzipSync(await bytesOf(out))).map(strFromU8):[strFromU8(await bytesOf(out))];
  for(const body of files){
    expect(body).not.toContain('someone@');
    expect(body).not.toContain('example.invalid');
  }
  expect(files.some(body=>body.includes('[removed]'))).toBe(true);
});

it.each(['json','markdown','zip'] as const)('replaces clipped copies of a manual span from another source in %s', async format => {
  const original = {...raw('original'), text:'Contact Casey Vale.'};
  const cited = {...raw('cited'), text:'Treat CASEY VALE as the contact.'};
  const annotatedText = 'Casey Vale';
  const start = original.text.indexOf(annotatedText);
  const policy:PrivacyPolicy = {spans:[{
    sourceId:original.id, start, end:start + annotatedText.length, expected:annotatedText,
    category:'PD-001', decision:{action:'replace', replacement:'[contact]'},
  }]};
  const row = {...item(cited.id), text:'Reviewed contact note.', spans:[{
    sourceId:cited.id, start:cited.text.indexOf('VALE'), end:cited.text.length,
  }]};
  const output = await buildContinuityPackage({sources:[original,cited], items:[row], policy, format, removal:true});
  const files = format === 'zip' ? unzipSync(await bytesOf(output)) : {[output.filename]:await bytesOf(output)};
  for (const [name,bytes] of Object.entries(files)) {
    const body = strFromU8(bytes);
    expect(body).not.toContain('VALE');
    if (name !== 'manifest.json') expect(body).toContain('[contact] as the contact.');
  }
});

it.each(['json','markdown','zip'] as const)('removes an uppercase Greek manual value from every %s output member', async format => {
  const name = 'ΝΙΚΟΣ';
  const source = {...raw('greek'), text:`Contact ${name}.`};
  const start = source.text.indexOf(name);
  const policy:PrivacyPolicy = {spans:[{
    sourceId:source.id, start, end:start+name.length, expected:name,
    category:'PD-001', decision:{action:'remove'},
  }]};
  const output = await buildContinuityPackage({
    sources:[source], items:[{...item(source.id), text:source.text, spans:[{sourceId:source.id,start:0,end:source.text.length}]}],
    policy, format, removal:true,
  });
  const members = format === 'zip' ? Object.values(unzipSync(await bytesOf(output))) : [await bytesOf(output)];
  expect(members.length).toBe(format === 'zip' ? 3 : 1);
  for (const bytes of members) expect(strFromU8(bytes)).not.toContain(name);
});

it.each(['json','markdown','zip'] as const)('reports retained privacy matches in removal-disabled %s output', async format => {
  const value = 'RetainThisSyntheticValue';
  const source = {...raw('retained'), text:`${value} stays visible.`};
  const policy:PrivacyPolicy = {terms:[{value,category:'PD-001',decision:{action:'remove'}}]};
  const output = await buildContinuityPackage({
    sources:[source], items:[{...item(source.id),text:`Keep ${value}.`,spans:[{sourceId:source.id,start:0,end:source.text.length}]}],
    policy, format, removal:false,
  });
  expect(output.manifest.retainedFindings).toBeGreaterThan(0);
  const members = format === 'zip' ? unzipSync(await bytesOf(output)) : {[output.filename]:await bytesOf(output)};
  for (const [name,bytes] of Object.entries(members)) {
    const body = strFromU8(bytes);
    if (name === 'manifest.json') {
      expect(JSON.parse(body).retainedFindings).toBeGreaterThan(0);
      continue;
    }
    expect(body).toContain(value);
    if (name.endsWith('.md')) expect(body).toContain('Matches retained because personal-data removal is off: ');
    else expect(JSON.parse(body).manifest.retainedFindings).toBeGreaterThan(0);
  }
});

it.each(['json','markdown','zip'] as const)('honors a source finding Keep override in %s output', async format => {
  const value='KeepByFindingIdSynthetic';
  const source={...raw('keep-by-id'),text:`${value} remains by explicit review.`};
  const base:PrivacyPolicy={terms:[{value,category:'PD-001',decision:{action:'remove'}}]};
  const finding=scanPrivacy([source],base).find(row=>row.value===value)!;
  const policy:PrivacyPolicy={...base,overrides:{[finding.id]:{action:'keep'}}};
  const selected={...item(source.id),text:source.text,spans:[{sourceId:source.id,start:0,end:source.text.length}]};
  const output=await buildContinuityPackage({sources:[source],items:[selected],policy,format,removal:true});
  expect(output.manifest.remainingFindings).toBe(1);
  const members=format==='zip'?Object.values(unzipSync(await bytesOf(output))).map(strFromU8):[strFromU8(await bytesOf(output))];
  expect(members.some(body=>body.includes(value))).toBe(true);
});

it.each(['json','markdown','zip'] as const)('applies manual span protection to generated S0001 citations in %s', async format => {
  const marker='S0001';
  const source={...raw('manual-citation'),text:`Reference ${marker} in the original text.`};
  const start=source.text.indexOf(marker);
  const policy:PrivacyPolicy={spans:[{sourceId:source.id,start,end:start+marker.length,expected:marker,category:'PD-001',decision:{action:'remove'}}]};
  const selected={...item(source.id),text:source.text,spans:[{sourceId:source.id,start:0,end:source.text.length}]};
  await expect(buildContinuityPackage({sources:[source],items:[selected],policy,format,removal:true})).rejects.toThrow(/protected value/i);
});

it.each(['json','markdown','zip'] as const)('projects dynamic file labels that match private data in %s', async format => {
  const value='schemaVersion';
  const source={...raw('dynamic-file'),file:`${value}-export.json`,text:'Plain source text.'};
  const selected={...item(source.id),text:source.text,spans:[{sourceId:source.id,start:0,end:source.text.length}]};
  const output=await buildContinuityPackage({sources:[source],items:[selected],policy:{terms:[{value,category:'PD-001',decision:{action:'remove'}}]},format,removal:true});
  const members=format==='zip'?Object.values(unzipSync(await bytesOf(output))).map(strFromU8):[strFromU8(await bytesOf(output))];
  expect(members.some(body=>body.includes(`${value}-export.json`))).toBe(false);
});

it('counts source occurrences and separately owned unaligned edited field occurrences', async () => {
  const value='CanonicalCountProbe';
  const first={...raw('count-first'),text:`${value} and ${value}.`};
  const second={...raw('count-second'),text:`${value}.`};
  const policy:PrivacyPolicy={terms:[{value,category:'PD-001',decision:{action:'keep'}}]};
  const items=[first,second].map((source,index)=>({...item(source.id),id:`render-${index}`,text:`${source.text} ${source.text}`,spans:[{sourceId:source.id,start:0,end:source.text.length}]}));
  const output=await buildContinuityPackage({sources:[first,second],items,policy,removal:false,format:'json'});
  expect(output.manifest.retainedFindings).toBe(9);
});

it('counts a kept manual span again when it appears in an unaligned edited field',async()=>{
  const source={...raw('manual-field'),text:'Contact Casey Vale.'};
  const start=source.text.indexOf('Casey');
  const policy:PrivacyPolicy={spans:[{sourceId:source.id,start,end:start+10,expected:'Casey Vale',category:'PD-001',decision:{action:'keep'}}]};
  const selected={...item(source.id),text:'Edited copy still says Casey Vale.',spans:[{sourceId:source.id,start:0,end:source.text.length}]};
  const output=await buildContinuityPackage({sources:[source],items:[selected],policy,format:'json',removal:true});
  expect(output.manifest.remainingFindings).toBe(2);
});

it('does not exempt a dynamic citation just because its user data matches a fixed schema word', async () => {
  const value='schemaVersion';
  const source={...raw('citation-injection'),text:`${value} is private.`};
  const policy:PrivacyPolicy={terms:[{value,category:'PD-001',decision:{action:'remove'}}]};
  const injectedItem={...item(source.id),text:`Reviewed ${value}.`,spans:[{sourceId:source.id,start:0,end:source.text.length}],evidenceIds:[source.id]};
  const output=await buildContinuityPackage({sources:[source],items:[injectedItem],policy,removal:true,format:'json'});
  const data=JSON.parse(strFromU8(await bytesOf(output)));
  expect(data.manifest.schemaVersion).toBe(1);
  expect(data.items[0].text).not.toContain(value);
  expect(data.sources[0].text).not.toContain(value);
});

it('counts each retained source finding once across JSON and ZIP renderings', async () => {
  const value = 'CountOnceSyntheticValue';
  const source = {...raw('count-once'), text:`${value} stays visible.`};
  const selected = {...item(source.id), text:`${value} stays visible.`, spans:[{sourceId:source.id,start:0,end:source.text.length}]};
  const policy:PrivacyPolicy = {terms:[{value,category:'PD-001',decision:{action:'remove'}}]};
  const json = await buildContinuityPackage({sources:[source],items:[selected],policy,format:'json',removal:false});
  const zip = await buildContinuityPackage({sources:[source],items:[selected],policy,format:'zip',removal:false});
  const zipManifest = JSON.parse(strFromU8(unzipSync(await bytesOf(zip))['manifest.json']));
  expect(json.manifest.retainedFindings).toBe(1);
  expect(zip.manifest.retainedFindings).toBe(json.manifest.retainedFindings);
  expect(zipManifest.retainedFindings).toBe(json.manifest.retainedFindings);
});

it('counts identical retained values at separate source occurrences separately', async () => {
  const value = 'TwoOccurrencesSyntheticValue';
  const first = {...raw('same-first'), text:`${value} here.`};
  const second = {...raw('same-second'), text:`${value} here.`};
  const items = [first,second].map(source => ({...item(source.id),text:source.text,spans:[{sourceId:source.id,start:0,end:source.text.length}]}));
  const output = await buildContinuityPackage({sources:[first,second],items,policy:{terms:[{value,category:'PD-001',decision:{action:'remove'}}]},format:'json',removal:false});
  expect(output.manifest.retainedFindings).toBe(2);
});

it('scans dynamic package citations while ignoring fixed schema keys', async () => {
  const source = {...raw('citation-label'),text:'Public text.'};
  const selected = {...item(source.id),text:source.text,spans:[{sourceId:source.id,start:0,end:source.text.length}]};
  await expect(buildContinuityPackage({sources:[source],items:[selected],policy:{terms:[{value:'S0001',category:'PD-001',decision:{action:'remove'}}]},format:'json',removal:true})).rejects.toThrow(/protected value/i);
});

it.each(['json','zip'] as const)('exempts fixed schema keys but removes equal user data from %s', async format => {
  const value = 'schemaVersion';
  const source = {...raw('schema-label'),text:value};
  const policy:PrivacyPolicy = {spans:[{
    sourceId:source.id,start:0,end:value.length,expected:value,
    category:'PD-001',decision:{action:'remove'},
  }]};
  const output=await buildContinuityPackage({
    sources:[source],items:[{...item(source.id),text:value,spans:[{sourceId:source.id,start:0,end:value.length}]}],
    policy,format,removal:true,
  });
  const files=format==='zip'?unzipSync(await bytesOf(output)):{'continuity.json':await bytesOf(output)};
  const data=JSON.parse(strFromU8(files['continuity.json']));
  expect(data.manifest.schemaVersion).toBe(1);
  expect(data.sources[0].text).not.toContain(value);
  expect(data.items[0].text).not.toContain(value);
});

it('reports a retained privacy term found only in serialized package metadata', async () => {
  const source = {...raw('metadata-only'),text:'No selected term appears in this source.'};
  const selected = {...item(source.id),text:'schemaVersion',spans:[{sourceId:source.id,start:0,end:source.text.length}]};
  const output = await buildContinuityPackage({
    sources:[source],items:[selected],
    policy:{terms:[{value:'schemaVersion',category:'PD-001',decision:{action:'remove'}}]},
    format:'json',removal:false,
  });
  expect(output.manifest.retainedFindings).toBeGreaterThan(0);
});

it.each([true,false])('counts selected findings by original source range with removal=%s', async removal => {
  const remove='RemoveCountProbe', keep='KeepCountProbe';
  const first={...raw('count-a'),text:`${remove} ${keep} ${remove}`};
  const second={...raw('count-b'),text:`${remove} ${keep} ${remove}`};
  const excluded={...raw('count-excluded'),text:`${remove} ${keep} ${remove}`};
  const mk=(source:SourceText,id:string):ExtractedItem=>({...item(source.id),id,text:source.text,spans:[{sourceId:source.id,start:0,end:source.text.length}]});
  const output=await buildContinuityPackage({
    sources:[first,second,excluded],items:[mk(first,'a-1'),mk(first,'a-2'),mk(second,'b'),{...mk(excluded,'excluded'),included:false}],
    policy:{terms:[{value:remove,category:'PD-001',decision:{action:'remove'}},{value:keep,category:'PD-002',decision:{action:'keep'}}]},
    format:'json',removal,
  });
  expect(output.manifest.remainingFindings).toBe(removal?2:6);
  expect(output.manifest.retainedFindings).toBe(removal?0:6);
});

it.each([true,false])('supports 64 terms and 2,048 257-character PD-001 spans with removal=%s', async removal => {
  const values = Array.from({length:2048}, (_, index) => {
    let seed=index+1, value='';
    for (let char=0; char<257; char++) {
      seed=(seed*48271)%2147483647;
      value+=String.fromCharCode(97+(seed%26));
    }
    return value;
  });
  const text=values.join('\n');
  const source={...raw('max-manual-spans'),text};
  let cursor=0;
  const spans=values.map(value=>{
    const start=cursor;
    cursor+=value.length+1;
    return {sourceId:source.id,start,end:start+value.length,expected:value,category:'PD-001',decision:{action:'remove' as const}};
  });
  const policy:PrivacyPolicy={
    terms:Array.from({length:64},(_,index)=>({value:`custom-term-${index}-sentinel`,category:'PD-001',decision:{action:'remove' as const}})),
    spans,
  };
  const output=await buildContinuityPackage({
    sources:[source],
    items:[{...item(source.id),text,spans:[{sourceId:source.id,start:0,end:text.length}]}],
    policy,format:'json',removal,
  });
  const body=strFromU8(await bytesOf(output));
  if (removal) {
    for (const value of values) expect(body).not.toContain(value);
  } else {
    for (const value of values) expect(body).toContain(value);
  }
});

it.each(['json','markdown'] as const)('removes the exact original range across reordered marks in %s',async format=>{
  const text='Private-a\u0301\u0323';
  const selected=text.slice(0,10);
  const source={...raw('reordered-manual-span'),text};
  const output=await buildContinuityPackage({
    sources:[source],items:[{...item(source.id),text,spans:[{sourceId:source.id,start:0,end:text.length}]}],
    policy:{spans:[{sourceId:source.id,start:0,end:10,expected:selected,category:'PD-001',decision:{action:'remove'}}]},
    format,removal:true,
  });
  const body=strFromU8(await bytesOf(output));
  expect(body).not.toContain(selected);
  expect(body).toContain('[removed]');
});

it.each(['json','markdown'] as const)('keeps unselected base characters when removing only a combining mark in %s',async format=>{
  const text='😀a\u0301';
  const source={...raw('combining-only-manual-span'),text};
  const output=await buildContinuityPackage({
    sources:[source],items:[{...item(source.id),text,spans:[{sourceId:source.id,start:0,end:text.length}]}],
    policy:{spans:[{sourceId:source.id,start:3,end:4,expected:'\u0301',category:'PD-001',decision:{action:'remove'}}]},
    format,removal:true,
  });
  expect(strFromU8(await bytesOf(output))).toContain('😀a[removed]');
});

it.each(['json','markdown','zip'] as const)('projects an edited copy of a reordered manual span exactly in %s',async format=>{
  const text='Private-a\u0301\u0323';
  const selected=text.slice(0,10);
  const source={...raw('copy-reordered-span'),text};
  const output=await buildContinuityPackage({
    sources:[source],items:[{...item(source.id),text:'Copy '+text,edited:true,spans:[{sourceId:source.id,start:0,end:text.length}]}],
    policy:{spans:[{sourceId:source.id,start:0,end:10,expected:selected,category:'PD-001',decision:{action:'remove'}}]},
    format,removal:true,
  });
  const members=format==='zip'?Object.entries(unzipSync(await bytesOf(output))):[[output.filename,await bytesOf(output)] as const];
  for(const [name,bytes] of members){
    const body=strFromU8(bytes);
    expect(body).not.toContain(selected);
    if(name!=='manifest.json') expect(body).toContain('[removed]\u0323');
  }
});

it.each(['json','markdown','zip'] as const)('removes only a copied combining mark and preserves each base character in %s',async format=>{
  const text='😀a\u0301';
  const first={...raw('copy-mark-a'),text},second={...raw('copy-mark-b'),text};
  const items=[first,second].map((source,index)=>({...item(source.id),text:`Copy ${index}: ${text}`,edited:true,spans:[{sourceId:source.id,start:0,end:text.length}]}));
  const output=await buildContinuityPackage({
    sources:[first,second],items,
    policy:{spans:[{sourceId:first.id,start:3,end:4,expected:'\u0301',category:'PD-001',decision:{action:'remove'}}]},
    format,removal:true,
  });
  const members=format==='zip'?Object.entries(unzipSync(await bytesOf(output))):[[output.filename,await bytesOf(output)] as const];
  for(const [name,bytes] of members){
    const body=strFromU8(bytes);
    expect(body).not.toContain('😀[removed]');
    if(name!=='manifest.json') expect(body).toContain('😀a[removed]');
  }
});

