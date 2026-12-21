import { Zip, ZipDeflate } from 'fflate';
import { categories, type ExtractedItem, type SourceText } from '../domain/types';
import { catalog, decisionFor, fold, LiteralIndex, privacyFingerprint, projectPrivacy, scanPrivacy, type PrivacyPolicy } from '../privacy';
import { providerNames, type ProviderId } from '../core/providers/types';

export interface PackageOptions {
  /** Original sources. Item text and spans refer to their privacy projection, as the review builds them. */
  sources: readonly SourceText[];
  items: readonly ExtractedItem[];
  policy: PrivacyPolicy;
  removal: boolean;
  format: 'markdown' | 'json' | 'zip';
  excludedCount?: number;
  omissions?: {excludedReviewItems:number;unclassifiedPassages:number;opaqueContent:number;unselectedFiles:number};
  /** Characters buffered before a chunk is scanned and encoded. Tests set it low to cross chunk edges. */
  chunkChars?: number;
  /** Return this character window of one member, so a preview never decodes the whole file. */
  excerpt?: {member:string;offset:number;length:number};
  /** The export format the sources came from. */
  provider?: ProviderId;
  /** The confirmed projection of these sources, policy and removal setting. It is forked, not rescanned. */
  projection?: Projection;
}
type Projection = ReturnType<typeof projectPrivacy>;

const defaultChunkChars = 4 * 1024 ** 2;
// Text is scanned and encoded in pieces of at most 32 Ki UTF-16 units. That
// stays under V8's 128 KiB large-object limit, so each piece dies young
// instead of piling up in old space until a full collection.
const pieceChars = 32 * 1024;
type Excerpt = {text:string;offset:number;total:number};

/**
 * Buffers text, then scans and encodes it piece by piece, so no file ever
 * exists as one string. A chunk ends where at least `size` characters were
 * written; its last piece is marked, so a ZIP entry can compress whole chunks.
 */
class TextOut {
  private pending:string[]=[];
  private chars=0;
  private chunk=0;
  private total=0;
  private window='';
  private piece:number;
  constructor(private size:number, private check:(text:string)=>void, private emit:(bytes:Uint8Array,final:boolean,chunkEnd:boolean)=>void,
    private wanted?:{offset:number;length:number}) { this.piece=Math.min(size,pieceChars); }
  write(text:string) {
    this.pending.push(text);
    this.chars+=text.length; this.chunk+=text.length;
    if (this.chunk>=this.size) { this.flush(false,true); this.chunk=0; }
    else if (this.chars>=this.piece) this.flush(false,false);
  }
  private flush(final:boolean, chunkEnd:boolean) {
    const text=this.pending.join('');
    this.pending=[]; this.chars=0;
    // Cut one long write (a big record or the manifest) too, never inside a surrogate pair.
    let start=0;
    do {
      let end=Math.min(text.length,start+this.piece);
      const last=text.charCodeAt(end-1);
      if (end<text.length && last>=0xd800 && last<=0xdbff) end+=end-1>start ? -1 : 1;
      const done=end===text.length;
      this.out(text.slice(start,end),final && done,chunkEnd && done);
      start=end;
    } while (start<text.length);
  }
  private out(text:string, final:boolean, chunkEnd:boolean) {
    this.check(text);
    if (this.wanted) {
      const from=Math.max(this.wanted.offset,this.total), to=Math.min(this.wanted.offset+this.wanted.length,this.total+text.length);
      if (from<to) this.window+=text.slice(from-this.total,to-this.total);
    }
    this.total+=text.length;
    this.emit(utf8.encode(text),final,chunkEnd);
  }
  end():Excerpt|undefined {
    this.flush(true,true);
    return this.wanted && {text:this.window,offset:Math.min(this.wanted.offset,this.total),total:this.total};
  }
}

/** Collects output bytes into a Blob in batches, so the browser can move them out of the worker's heap. */
class FileParts {
  private blobs:Blob[]=[];
  private parts:Uint8Array<ArrayBuffer>[]=[];
  private pending=0;
  size=0;
  push(bytes:Uint8Array) {
    // Copy only a view into a larger buffer, so a Blob part never pins unrelated memory.
    const own=bytes.byteOffset===0 && bytes.byteLength===bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer
      ? bytes as Uint8Array<ArrayBuffer> : new Uint8Array(bytes);
    this.parts.push(own);
    this.pending+=own.length; this.size+=own.length;
    if (this.pending>=64*1024**2) this.batch();
  }
  private batch() { if (this.parts.length) this.blobs.push(new Blob(this.parts)); this.parts=[]; this.pending=0; }
  finish(type:string) { this.batch(); return {file:new Blob(this.blobs,{type}),size:this.size}; }
}

const utf8 = new TextEncoder();
const supportedRoles = new Set(['user','assistant','tool','system','developer']);
const roleOf = (role:string) => supportedRoles.has(role) ? role : 'unknown';
const branchOf = (branch:string) => branch === 'alternative' ? 'alternative' : 'active';
const methods = new Set(['local rule','Jev suggestion','user edit']);
const statuses = new Set(['reported','accepted on branch','unconfirmed']);
const scope = 'Includes cited text excerpts. Attachments and opaque content are excluded. Contextual personal data may remain.';

function quoteText(text: string): string {
  // Indented literal blocks neutralize active HTML, links, headings and arbitrary fences.
  return text.replace(/\r\n?|\u2028|\u2029/g,'\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'\uFFFD')
    .split('\n').map(line => '    '+line).join('\n');
}

function utcDate(time:number|null):string {
  if (time===null || !Number.isFinite(time)) return 'unknown';
  const date=new Date(time*1000);
  return Number.isFinite(date.getTime()) ? date.toISOString() : 'unknown';
}

function packageIds(prefix:string) {
  const refs = new Map<string,string>();
  return (raw:string) => {
    let safe=refs.get(raw);
    if (!safe) { safe=prefix+String(refs.size+1).padStart(4,'0'); refs.set(raw,safe); }
    return safe;
  };
}

interface Evidence {
  id:string;
  text:string;
  time:number|null;
  role:string;
  branch:string;
  file:string;
  conversation:string;
  node:string;
  part:number | null;
}

/**
 * Streaming safety scan for one JSON member. String values are decoded and fed
 * to a fresh check per value as chunks arrive, so a protected value split
 * across chunks, or across an escape sequence, is still caught, while fixed
 * schema keys stay exempt. Only the current chunk, one bounded literal token,
 * and each check's overlap tail are retained; the member is never assembled.
 * Malformed JSON fails closed.
 */
export function createJsonValueScanner(newCheck:() => (text:string) => void) {
  type Frame = {kind:'{'|'['; phase:'keyOrEnd'|'key'|'colon'|'value'|'valueOrEnd'|'after'};
  const stack:Frame[] = [];
  let rootDone = false;
  let inString = false, stringIsKey = false;
  let check:((text:string) => void)|undefined;
  let escape = false, unicode = 0, unicodeValue = 0;
  let token = '';
  const fail = ():never => { throw new Error('The finished file could not be verified. Export it again.'); };
  const top = () => stack[stack.length-1];
  const canValue = () => stack.length ? top().phase === 'value' || top().phase === 'valueOrEnd' : !rootDone;
  const afterValue = () => { if (stack.length) top().phase = 'after'; else rootDone = true; };
  const endToken = () => {
    if (!token) return;
    if (!/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(token)) fail();
    token = ''; afterValue();
  };
  const escapes:Record<string,string> = {'"':'"','\\':'\\','/':'/','b':'\b','f':'\f','n':'\n','r':'\r','t':'\t'};
  function write(text:string) {
    const decoded:string[] = [];
    const flush = () => { if (check && decoded.length) check(decoded.join('')); decoded.length = 0; };
    let i = 0;
    while (i < text.length) {
      if (inString) {
        if (unicode) {
          const c = text[i++];
          if (!/[0-9a-fA-F]/.test(c)) fail();
          unicodeValue = unicodeValue * 16 + parseInt(c,16);
          if (--unicode === 0 && !stringIsKey) decoded.push(String.fromCharCode(unicodeValue));
          continue;
        }
        if (escape) {
          escape = false;
          const c = text[i++];
          if (c === 'u') { unicode = 4; unicodeValue = 0; }
          else if (Object.hasOwn(escapes,c)) { if (!stringIsKey) decoded.push(escapes[c]); }
          else fail();
          continue;
        }
        let j = i;
        while (j < text.length) { const c = text.charCodeAt(j); if (c === 0x22 || c === 0x5c || c < 0x20) break; j++; }
        if (j > i) { if (!stringIsKey) decoded.push(text.slice(i,j)); i = j; continue; }
        const c = text[i++];
        if (c === '"') {
          flush(); inString = false; check = undefined;
          if (stringIsKey) top().phase = 'colon'; else afterValue();
        } else if (c === '\\') escape = true;
        else fail();
        continue;
      }
      const c = text[i];
      if (token && !/[-+0-9.eEtruefalsn]/.test(c)) { endToken(); continue; }
      i++;
      if (c === ' ' || c === '\n' || c === '\r' || c === '\t') continue;
      if (token || /[-0-9tfn]/.test(c)) {
        if (!token && !canValue()) fail();
        token += c;
        if (token.length > 128) fail();
        continue;
      }
      if (c === '"') {
        stringIsKey = top()?.kind === '{' && (top().phase === 'keyOrEnd' || top().phase === 'key');
        if (!stringIsKey && !canValue()) fail();
        inString = true;
        check = stringIsKey ? undefined : newCheck();
      } else if (c === '{' || c === '[') {
        if (!canValue()) fail();
        stack.push({kind:c, phase:c === '{' ? 'keyOrEnd' : 'valueOrEnd'});
      } else if (c === '}' || c === ']') {
        const frame = top();
        if (!frame || frame.kind !== (c === '}' ? '{' : '[') ||
            !(frame.phase === 'after' || frame.phase === (c === '}' ? 'keyOrEnd' : 'valueOrEnd'))) fail();
        stack.pop(); afterValue();
      } else if (c === ':') {
        if (top()?.phase !== 'colon') fail();
        top().phase = 'value';
      } else if (c === ',') {
        if (top()?.phase !== 'after') fail();
        top().phase = top().kind === '{' ? 'key' : 'value';
      } else fail();
    }
    flush();
  }
  function end() {
    if (inString) fail();
    endToken();
    if (stack.length || !rootDone) fail();
  }
  return {write,end};
}

function evidenceIndex(sources:readonly SourceText[], projectText:(text:string)=>string, projectRange?:(text:string,start:number,end:number)=>string, originals?:ReadonlyMap<string,SourceText>, excerptFrom?:(sourceId:string,start:number,end:number)=>string|undefined, spansProjected=false) {
  const records=new Map<string,SourceText>();
  for (const source of sources) {
    if (records.has(source.id)) throw new Error('Two sources share one internal reference. Validate this file again.');
    records.set(source.id,source);
  }
  const ids=new Map<string,string>();
  const evidence:Evidence[]=[];
  const ranges:{sourceId:string;start:number;end:number}[]=[];
  const conversation=packageIds('C'), node=packageIds('N'), file=packageIds('F');

  function cite(item:ExtractedItem, references:readonly string[]) {
    const result=new Set<string>();
    for (const sourceId of new Set(references)) {
      const source=records.get(sourceId);
      if (!source) throw new Error('A selected item has an unresolved source. Return to review before exporting.');
      let spans=item.spans?.filter(span=>span.sourceId===sourceId) ?? [];
      if (!spans.length) {
        // Only an unchanged, exact, single-paragraph item can prove its own source range.
        if (item.edited || item.text !== source.text || /\r?\n\s*\r?\n/.test(source.text) || !source.text.length)
          throw new Error('The selected excerpt has no verified source range. Extract it again before export.');
        spans=[{sourceId,start:0,end:source.text.length}];
      }
      for (const {start,end} of spans) {
        // A caller that supplies its own projection extracted its items from
        // that projection, so their ranges are projected ranges. Otherwise the
        // ranges are recorded against the original source, which can be longer
        // or shorter than its projection, so validate against the original.
        const limit=spansProjected ? source.text.length : (originals?.get(sourceId)?.text.length ?? source.text.length);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<0 || end<=start || end>limit)
          throw new Error('The selected excerpt has a stale source range. Extract it again before export.');
        const key=JSON.stringify([sourceId,start,end]);
        let id=ids.get(key);
        if (!id) {
          id='S'+String(ids.size+1).padStart(4,'0');
          ids.set(key,id);
          ranges.push({sourceId,start,end});
          // An original range can run past the end of its shorter projection.
          // Cut those excerpts from the projection by original range, so
          // boundary-crossing matches stay removed.
          const byOrigin = end>source.text.length ? excerptFrom?.(sourceId,start,end) : undefined;
          evidence.push({
            id, text:byOrigin ?? (projectRange ? projectRange(source.text,start,end) : projectText(source.text.slice(start,end))), time:source.time, role:roleOf(source.role), branch:branchOf(source.branch),
            file:file(source.file), conversation:conversation(source.conversation),
            node:node(JSON.stringify([source.conversation,source.node])),
            part:Number.isSafeInteger(source.part) && source.part>=0 ? source.part : null,
          });
        }
        result.add(id);
      }
    }
    return [...result];
  }
  return {evidence,cite,ranges};
}

export async function buildContinuityPackage(options:PackageOptions) {
  const {sources,items,policy,removal,format} = options;
  if (typeof removal !== 'boolean') throw new Error('Choose the privacy mode for this export.');
  const projection = options.projection?.fork() ?? projectPrivacy(sources,policy,removal);
  const selected = items.filter(item=>item.included);
  const selectedIds=new Map(selected.map((item,index)=>[item.id,'I'+String(index+1).padStart(4,'0')]));
  if(selectedIds.size!==selected.length && selected.some(item=>item.relationship)) throw new Error('Related items have ambiguous identifiers.');
  // The index's lookup maps are only needed to cite; drop them before writing.
  let {evidence,cite,ranges} = evidenceIndex(projection.sources,projection.projectText,projection.projectRange,new Map(sources.map(source=>[source.id,source] as const)),projection.excerptFrom,options.projection!==undefined);
  const outputItems = selected.map((item,index)=>{
    if (!item.sourceIds.length || !categories.includes(item.category))
      throw new Error('Each selected item needs a known category and a source.');
    return {
      id:'I'+String(index+1).padStart(4,'0'), category:item.category, text:projection.projectText(item.text),
      sourceIds:cite(item,item.sourceIds),
      evidenceIds:cite(item,item.evidenceIds ?? []),
      role:roleOf(item.role), branch:branchOf(item.branch), edited:item.edited === true,
      reviewed:item.reviewed === true,
      approvedForReuse:item.category === 'instructions' && item.approvedForReuse === true,
      method:item.method && methods.has(item.method) ? item.method : 'local rule',
      decisionStatus:item.decisionStatus && statuses.has(item.decisionStatus) ? item.decisionStatus : undefined,
      relationship:item.relationship ? (()=>{
        const targetId=selectedIds.get(item.relationship.targetId);
        if(!targetId || item.relationship.targetId===item.id || !['superseded by','contradicts'].includes(item.relationship.kind)) throw new Error('A relationship needs a different included item. Return to review.');
        return {kind:item.relationship.kind,targetId};
      })() : undefined,
    };
  });
  cite=undefined as never;
  const evidenceById=new Map(evidence.map(source=>[source.id,source]));
  // Safety is checked on the dynamic values, not on the serialized file. A
  // private value that happens to equal a fixed schema key (for example a term
  // whose text is "schemaVersion") must still be removed from user data, while
  // the fixed key itself stays. Scanning the whole file cannot tell those
  // apart, so every rendered user value is checked before it is written.
  if (removal) {
    for (const item of outputItems) projection.assertSafe(item.text);
    for (const source of evidence) projection.assertSafe(source.text);
  }
  const inputCount=options.excludedCount;
  const counts=options.omissions;
  if(counts && Object.values(counts).some(n=>!Number.isSafeInteger(n)||n<0)) throw new Error('Invalid omission counts.');
  // Count retained matches the way a reader meets them: once per cited source
  // occurrence, however many items cite it or formats render it, plus matches in
  // edited item text that no cited range owns. With removal on, only findings a
  // review explicitly kept remain; with removal off, every selected finding is
  // retained and reported as such. One pass counts both totals.
  const countFindings=()=>{
    let total=0, kept=0;
    const count=(keep:()=>boolean)=>{ total++; if (removal && keep()) kept++; };
    for (const finding of projection.findings) {
      if (ranges.some(range=>range.sourceId===finding.sourceId && finding.start>=range.start && finding.end<=range.end))
        count(()=>decisionFor(finding,policy).action==='keep');
    }
    const sourceById=new Map(sources.map(source=>[source.id,source] as const));
    for (const item of selected) {
      const cited=[...new Set([...item.sourceIds,...(item.evidenceIds ?? [])])].flatMap(sourceId=>{
        const source=sourceById.get(sourceId);
        if (!source) return [];
        const spans=item.spans?.filter(span=>span.sourceId===sourceId) ?? [];
        return spans.length ? spans.map(span=>source.text.slice(span.start,span.end)) : [source.text];
      });
      if (cited.some(text=>text===item.text) || cited.join('')===item.text) continue;
      // Count occurrences of each distinct reviewed value in the unaligned text.
      // A plain rescan would miss manual spans, whose policy entries name the
      // original source, not this edited field.
      const values=new Map<string,boolean>();
      for (const finding of projection.findings) {
        const key=fold(finding.value);
        if (!values.has(key)) values.set(key, decisionFor(finding,policy).action==='keep');
      }
      for (const finding of scanPrivacy([{id:item.id,text:item.text}],policy)) {
        const key=fold(finding.value);
        if (!values.has(key)) values.set(key, decisionFor(finding,policy).action==='keep');
      }
      const index=new LiteralIndex([...values.keys()]);
      for (const match of index.matches(item.text)) {
        count(()=>values.get(match.key)!);
      }
    }
    return {total,kept};
  };
  const found=countFindings();
  const retainedTotal=found.total;
  const remainingTotal=removal ? found.kept : retainedTotal;
  const localPatternCategories=catalog.filter(row=>row.support==='local patterns').length;
  const manifest={
    schemaVersion:1, removal, sourceProvider:options.provider && Object.hasOwn(providerNames,options.provider) ? options.provider : null, policyFingerprint:await privacyFingerprint(policy,removal), scope,
    coverage:{catalogCategories:catalog.length,localPatternCategories,manualCategories:catalog.length-localPatternCategories},
    itemCount:outputItems.length, sourceCount:evidence.length,
    excludedCount:typeof inputCount==='number' && Number.isSafeInteger(inputCount) && inputCount>=0 ? inputCount : null,
    excludedCountMeaning:'Legacy caller-reported count, not a total of all omitted content. See omissions for separate units.',
    omissions:counts ? {excludedReviewItems:counts.excludedReviewItems,unclassifiedPassages:counts.unclassifiedPassages,opaqueContent:counts.opaqueContent,unselectedFiles:counts.unselectedFiles} : null,
    remainingFindings:remainingTotal,
    retainedFindings:removal ? 0 : retainedTotal,
    instructionReuse:outputItems.filter(i=>i.category==='instructions').map(i=>({id:i.id,approvedForReuse:i.approvedForReuse})),
  };
  const manifestJson=JSON.stringify(manifest,null,2)+'\n';
  const sections:[string,typeof outputItems][]=[
    ['Approved reusable instructions',outputItems.filter(i=>i.approvedForReuse)],
    ['Instruction evidence',outputItems.filter(i=>i.category==='instructions' && !i.approvedForReuse)],
    ['Included items',outputItems.filter(i=>i.category!=='instructions')],
  ];

  // Same text as JSON.stringify({manifest,items,sources},null,2)+'\n', written one record at a time.
  function writeJson(out:TextOut) {
    const nested=(value:unknown,pad:string)=>JSON.stringify(value,null,2).replace(/\n/g,'\n'+pad);
    out.write('{\n  "manifest": '+nested(manifest,'  '));
    for (const [key,list] of [['items',outputItems],['sources',evidence]] as const) {
      if (!list.length) { out.write(',\n  "'+key+'": []'); continue; }
      out.write(',\n  "'+key+'": [');
      list.forEach((entry,index)=>out.write((index?',':'')+'\n    '+nested(entry,'    ')));
      out.write('\n  ]');
    }
    out.write('\n}\n');
  }
  // Same text as joining every line with '\n'.
  function writeMarkdown(out:TextOut) {
    let first=true;
    const line=(...lines:string[])=>{ for (const text of lines) { out.write(first?text:'\n'+text); first=false; } };
    line('# Continuity package','',scope,'',
      'Source export: '+(manifest.sourceProvider ? providerNames[manifest.sourceProvider] : 'unreported')+'.','',
      'Personal-data removal is '+(removal?'on.':'off.'),'',
      'Policy fingerprint: `'+manifest.policyFingerprint+'`.','',
      'Catalog coverage: '+localPatternCategories+' local pattern categories and '+manifest.coverage.manualCategories+' manual categories.','',
      'Included items: '+manifest.itemCount+'. Source records: '+manifest.sourceCount+'.',
      ...(counts ? ['Excluded review items: '+counts.excludedReviewItems+'. Unclassified passages: '+counts.unclassifiedPassages+'.',
        'Opaque content entries: '+counts.opaqueContent+'. Unselected files: '+counts.unselectedFiles+'.'] : ['Omission counts: unreported.']),
      'Remaining pattern or custom-term matches: '+manifest.remainingFindings+'.',
      ...(removal ? [] : ['Matches retained because personal-data removal is off: '+manifest.retainedFindings+'.']),'');
    for (const [heading,section] of sections) {
      line('## '+heading,'');
      if (!section.length) line('None.','');
      for (const item of section) {
        const citations=[...new Set([...item.sourceIds,...item.evidenceIds])]
          .map(id=>`${id} (Source date (UTC, ISO 8601): ${utcDate(evidenceById.get(id)?.time ?? null)})`).join(', ');
        line('### '+item.id+' ('+item.category+')','',
          'Sources: '+citations+'. Speaker: '+item.role+'. Branch: '+item.branch+'.'+(item.edited?' Edited in review.':'')+(item.reviewed?' Reviewed by user.':' Awaiting review.')+' Method: '+item.method+'.'+(item.decisionStatus?' Decision status: '+item.decisionStatus+'.':'')+(item.relationship?' User marked: '+item.relationship.kind+' '+item.relationship.targetId+'.':''),'',
          quoteText(item.text),'');
      }
    }
    line('## Source evidence','');
    for (const s of evidence) line('### '+s.id,'',
      s.file+', conversation '+s.conversation+', node '+s.node+', part '+(s.part ?? 'unknown')+'. Speaker: '+s.role+'. Branch: '+s.branch+'. Source date (UTC, ISO 8601): '+utcDate(s.time)+'.','',
      quoteText(s.text),'');
  }

  // Dynamic values were checked above before writing; each member is also
  // scanned as it streams out, below, so generated labels are covered too.
  const file=new FileParts();
  const chunkChars=options.chunkChars ?? defaultChunkChars;
  let excerpt:Excerpt|undefined;
  const member=(name:string,write:(out:TextOut)=>void,emit:(bytes:Uint8Array,final:boolean,chunkEnd:boolean)=>void)=>{
    const wanted=options.excerpt?.member===name ? options.excerpt : undefined;
    // Generated labels (citation and item references) are dynamic values too:
    // a protected value equal to one of them must fail the export. JSON members
    // are scanned by decoded string value as chunks stream out, so fixed schema
    // keys stay exempt; Markdown members are scanned whole-text incrementally,
    // since their fixed lines are package-owned prose. Neither path retains
    // the member: each check keeps only an overlap tail.
    const json = removal && name.endsWith('.json')
      ? createJsonValueScanner(() => projection.safetyCheck()) : undefined;
    const out = new TextOut(chunkChars, json ? json.write : projection.safetyCheck(), emit, wanted);
    write(out);
    const shown = out.end();
    if (shown) excerpt = shown;
    json?.end();
  };
  const writers={'continuity.json':writeJson,'continuity.md':writeMarkdown,'manifest.json':(out:TextOut)=>out.write(manifestJson)};
  if (format==='json' || format==='markdown') {
    const name=format==='json'?'continuity.json':'continuity.md';
    member(name,writers[name],bytes=>file.push(bytes));
    const [filename,mime]=format==='json'?['continuity.json','application/json']:['continuity.md','text/markdown'];
    return {...file.finish(mime),filename,mime,manifest,excerpt};
  }
  if (format!=='zip') throw new Error('Choose a supported export format.');
  let failure:Error|undefined;
  const zip=new Zip((error,bytes)=>{ if (error) failure??=error; else file.push(bytes); });
  for (const [name,write] of Object.entries(writers)) {
    const entry=new ZipDeflate(name,{level:3});
    entry.mtime=new Date('2000-01-01T12:00:00Z');
    zip.add(entry);
    // Deflate whole chunks, as before pieces existed, so the ZIP keeps its size and bytes.
    let parts:Uint8Array[]=[];
    member(name,write,(bytes,final,chunkEnd)=>{
      parts.push(bytes);
      if (!chunkEnd) return;
      const whole=parts.length===1 ? parts[0] : new Uint8Array(parts.reduce((n,p)=>n+p.length,0));
      if (parts.length>1) { let at=0; for (const p of parts) { whole.set(p,at); at+=p.length; } }
      parts=[];
      entry.push(whole,final);
    });
  }
  zip.end();
  if (failure) throw failure;
  return {...file.finish('application/zip'),filename:'continuity.zip',mime:'application/zip',manifest,excerpt};
}
