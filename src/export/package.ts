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
  /** Keep model reasoning, such as Grok thinking traces. Off unless the user opts in. */
  includeReasoning?: boolean;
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
const supportedRoles = new Set(['user','assistant','reasoning','tool','system','developer']);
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
  // Numbers, not id strings, so a large export keeps one small entry per distinct value.
  const refs = new Map<string,number>();
  return (raw:string) => {
    let n=refs.get(raw);
    if (n===undefined) { n=refs.size+1; refs.set(raw,n); }
    return prefix+String(n).padStart(4,'0');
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

/**
 * Assigns one evidence id per cited range. Only the range and its package ids are
 * kept; the evidence record is rendered on demand while the package is written,
 * so a large export does not hold a rendered copy of every cited range.
 */
function evidenceIndex(sources:readonly SourceText[], projectText:(text:string)=>string, projectRange?:(text:string,start:number,end:number)=>string, originals?:ReadonlyMap<string,SourceText>, excerptFrom?:(sourceId:string,start:number,end:number)=>string|undefined, spansProjected=false, unchanged?:(sourceId:string)=>boolean) {
  const records=new Map<string,SourceText>();
  for (const source of sources) {
    if (records.has(source.id)) throw new Error('Two sources share one internal reference. Validate this file again.');
    records.set(source.id,source);
  }
  // The first cited range of each source, then any further ones, so a repeated range gets its first id.
  const firstOf=new Map<string,number>(), moreOf=new Map<string,number[]>();
  // One entry per cited range, in the order ranges were first cited.
  const sourceIds:string[]=[], starts:number[]=[], ends:number[]=[];
  const find=(sourceId:string, start:number, end:number)=>{
    const first=firstOf.get(sourceId);
    if (first===undefined) return undefined;
    if (starts[first]===start && ends[first]===end) return first;
    return moreOf.get(sourceId)?.find(i=>starts[i]===start && ends[i]===end);
  };
  const conversation=packageIds('C'), node=packageIds('N'), file=packageIds('F');
  const idOf=(index:number)=>'S'+String(index+1).padStart(4,'0');

  function text(index:number) {
    const sourceId=sourceIds[index], source=records.get(sourceId)!, start=starts[index], end=ends[index];
    // An original range can run past the end of its shorter projection.
    // Cut those excerpts from the projection by original range, so
    // boundary-crossing matches stay removed.
    const byOrigin = end>source.text.length ? excerptFrom?.(sourceId,start,end) : undefined;
    if (byOrigin !== undefined) return byOrigin;
    // The projection found nothing to change in this whole source, so a range of it has nothing to change either.
    if (projectRange && unchanged?.(sourceId)) return source.text.slice(start,end);
    return projectRange ? projectRange(source.text,start,end) : projectText(source.text.slice(start,end));
  }
  function evidence(index:number):Evidence {
    const source=records.get(sourceIds[index])!;
    return {
      id:idOf(index), text:text(index), time:source.time, role:roleOf(source.role), branch:branchOf(source.branch),
      // Ids were assigned when the range was first cited, so these only look them up.
      file:file(source.file), conversation:conversation(source.conversation), node:node(JSON.stringify([source.conversation,source.node])),
      part:Number.isSafeInteger(source.part) && source.part>=0 ? source.part : null,
    };
  }
  const timeOf=(id:string)=>{
    const index=Number(id.slice(1))-1;
    return index>=0 && index<sourceIds.length ? records.get(sourceIds[index])!.time : null;
  };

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
        let index=find(sourceId,start,end);
        if (index===undefined) {
          index=sourceIds.length;
          if (!firstOf.has(sourceId)) firstOf.set(sourceId,index);
          else { const more=moreOf.get(sourceId); if (more) more.push(index); else moreOf.set(sourceId,[index]); }
          sourceIds.push(sourceId); starts.push(start); ends.push(end);
          // Render once now, in citation order, so pseudonym aliases are numbered
          // as they first appear; later renders reuse the same aliases.
          text(index);
          file(source.file); conversation(source.conversation); node(JSON.stringify([source.conversation,source.node]));
        }
        result.add(idOf(index));
      }
    }
    return [...result];
  }
  /** The cited ranges of each wanted source, by evidence position, for counting findings inside cited ranges. */
  function bySource(wanted:ReadonlySet<string>) {
    const map=new Map<string,number[]>();
    sourceIds.forEach((sourceId,index)=>{
      if (!wanted.has(sourceId)) return;
      const list=map.get(sourceId); if (list) list.push(index); else map.set(sourceId,[index]);
    });
    return map;
  }
  return {cite,evidence,text,timeOf,bySource,starts,ends,get count() { return sourceIds.length; }};
}

/**
 * Leave out model reasoning unless the user opted in. An item built from any reasoning
 * source is dropped, since merged text can carry it. Reasoning cited only as evidence
 * is removed from the item. `available` counts included items that hold any reasoning.
 */
function withoutReasoning(sources:readonly SourceText[], items:readonly ExtractedItem[], include:boolean) {
  const thought=new Set(sources.flatMap(source=>source.role==='reasoning' ? [source.id] : []));
  const built=(item:ExtractedItem)=>item.role==='reasoning' || item.sourceIds.some(id=>thought.has(id));
  const cites=(item:ExtractedItem)=>(item.evidenceIds ?? []).some(id=>thought.has(id));
  const available=items.filter(item=>item.included && (built(item) || cites(item))).length;
  const dropped=new Set<string>();
  if (include || !thought.size) return {items,available,dropped,present:thought.size>0};
  const kept=items.flatMap(item=>{
    if (built(item)) { if (item.included) dropped.add(item.id); return []; }
    if (!cites(item)) return [item];
    return [{...item,evidenceIds:item.evidenceIds!.filter(id=>!thought.has(id)),spans:item.spans?.filter(span=>!thought.has(span.sourceId))}];
  });
  return {items:kept,available,dropped,present:true};
}

export async function buildContinuityPackage(options:PackageOptions) {
  const {sources,policy,removal,format} = options;
  if (typeof removal !== 'boolean') throw new Error('Choose the privacy mode for this export.');
  const projection = options.projection?.fork() ?? projectPrivacy(sources,policy,removal);
  const reasoning = withoutReasoning(sources,options.items,options.includeReasoning === true);
  const items = reasoning.items;
  const selected = items.filter(item=>item.included);
  // Only relationships look items up by id, so the map is built only when one exists.
  const related=selected.some(item=>item.relationship);
  const selectedIds=new Map(related ? selected.map((item,index)=>[item.id,'I'+String(index+1).padStart(4,'0')]) : []);
  if(related && selectedIds.size!==selected.length) throw new Error('Related items have ambiguous identifiers.');
  const index = evidenceIndex(projection.sources,projection.projectText,projection.projectRange,new Map(sources.map(source=>[source.id,source] as const)),projection.excerptFrom,options.projection!==undefined,
    sourceId=>!projection.sourceRanges.has(sourceId));
  const {cite} = index;
  // Each output item is rendered on demand. The first pass below renders every
  // item once in order, so errors, evidence ids and pseudonym aliases come out
  // exactly as before; writing renders each item again and keeps none of them.
  const outputItem = (item:ExtractedItem, index:number) => {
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
        if(reasoning.dropped.has(item.relationship.targetId)) return undefined;
        const targetId=selectedIds.get(item.relationship.targetId);
        if(!targetId || item.relationship.targetId===item.id || !['superseded by','contradicts'].includes(item.relationship.kind)) throw new Error('A relationship needs a different included item. Return to review.');
        return {kind:item.relationship.kind,targetId};
      })() : undefined,
    };
  };
  selected.forEach((item,i)=>{ outputItem(item,i); });
  const sourceCount=index.count;
  const approvedForReuse=(item:ExtractedItem)=>item.category === 'instructions' && item.approvedForReuse === true;
  // Safety is checked on the dynamic values, not on the serialized file. A
  // private value that happens to equal a fixed schema key (for example a term
  // whose text is "schemaVersion") must still be removed from user data, while
  // the fixed key itself stays. Scanning the whole file cannot tell those
  // apart, so every rendered user value is checked before it is written.
  if (removal) {
    for (const item of selected) projection.assertSafe(projection.projectText(item.text));
    for (let i=0; i<sourceCount; i++) projection.assertSafe(index.text(i));
  }
  const inputCount=options.excludedCount;
  const counts=options.omissions;
  if(counts && Object.values(counts).some(n=>!Number.isSafeInteger(n)||n<0)) throw new Error('Invalid omission counts.');
  // Count retained matches the way a reader meets them: once per cited source
  // occurrence, however many items cite it or formats render it, plus matches in
  // edited item text that no cited range owns. With removal on, only findings a
  // review explicitly kept remain; with removal off, every selected finding is
  // retained and reported as such. One pass counts both totals.
  const citedBySource=index.bySource(new Set(projection.findings.map(finding=>finding.sourceId)));
  const countFindings=()=>{
    let total=0, kept=0;
    const count=(keep:()=>boolean)=>{ total++; if (removal && keep()) kept++; };
    for (const finding of projection.findings) {
      if (citedBySource.get(finding.sourceId)?.some(i=>finding.start>=index.starts[i] && finding.end<=index.ends[i]))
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
    itemCount:selected.length, sourceCount,
    // Present only when the sources hold reasoning, so other packages keep their bytes.
    ...(reasoning.present ? {reasoning:{included:options.includeReasoning === true, available:reasoning.available, excludedItems:reasoning.dropped.size}} : {}),
    excludedCount:typeof inputCount==='number' && Number.isSafeInteger(inputCount) && inputCount>=0 ? inputCount : null,
    excludedCountMeaning:'Legacy caller-reported count, not a total of all omitted content. See omissions for separate units.',
    omissions:counts ? {excludedReviewItems:counts.excludedReviewItems,unclassifiedPassages:counts.unclassifiedPassages,opaqueContent:counts.opaqueContent,unselectedFiles:counts.unselectedFiles} : null,
    remainingFindings:remainingTotal,
    retainedFindings:removal ? 0 : retainedTotal,
    instructionReuse:selected.flatMap((item,i)=>item.category==='instructions' ? [{id:'I'+String(i+1).padStart(4,'0'),approvedForReuse:approvedForReuse(item)}] : []),
  };
  const manifestJson=JSON.stringify(manifest,null,2)+'\n';
  // Each section lists positions in the selected items, in order.
  const positions=(keep:(item:ExtractedItem)=>boolean)=>selected.flatMap((item,i)=>keep(item) ? [i] : []);
  const sections:[string,number[]][]=[
    ['Approved reusable instructions',positions(approvedForReuse)],
    ['Instruction evidence',positions(item=>item.category==='instructions' && !approvedForReuse(item))],
    ['Included items',positions(item=>item.category!=='instructions')],
  ];

  // Same text as JSON.stringify({manifest,items,sources},null,2)+'\n', written one record at a time.
  function writeJson(out:TextOut) {
    const nested=(value:unknown,pad:string)=>JSON.stringify(value,null,2).replace(/\n/g,'\n'+pad);
    out.write('{\n  "manifest": '+nested(manifest,'  '));
    for (const [key,length,entry] of [
      ['items',selected.length,(i:number)=>outputItem(selected[i],i)],
      ['sources',sourceCount,(i:number)=>index.evidence(i)],
    ] as const) {
      if (!length) { out.write(',\n  "'+key+'": []'); continue; }
      out.write(',\n  "'+key+'": [');
      for (let i=0; i<length; i++) out.write((i?',':'')+'\n    '+nested(entry(i),'    '));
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
      for (const position of section) {
        const item=outputItem(selected[position],position);
        const citations=[...new Set([...item.sourceIds,...item.evidenceIds])]
          .map(id=>`${id} (Source date (UTC, ISO 8601): ${utcDate(index.timeOf(id))})`).join(', ');
        line('### '+item.id+' ('+item.category+')','',
          'Sources: '+citations+'. Speaker: '+item.role+'. Branch: '+item.branch+'.'+(item.edited?' Edited in review.':'')+(item.reviewed?' Reviewed by user.':' Awaiting review.')+' Method: '+item.method+'.'+(item.decisionStatus?' Decision status: '+item.decisionStatus+'.':'')+(item.relationship?' User marked: '+item.relationship.kind+' '+item.relationship.targetId+'.':''),'',
          quoteText(item.text),'');
      }
    }
    line('## Source evidence','');
    for (let i=0; i<sourceCount; i++) { const s=index.evidence(i); line('### '+s.id,'',
      s.file+', conversation '+s.conversation+', node '+s.node+', part '+(s.part ?? 'unknown')+'. Speaker: '+s.role+'. Branch: '+s.branch+'. Source date (UTC, ISO 8601): '+utcDate(s.time)+'.','',
      quoteText(s.text),''); }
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
