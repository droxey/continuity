import { zipSync } from 'fflate';
import { categories, type ExtractedItem, type SourceText } from '../domain/types';
import { catalog, privacyFingerprint, projectPrivacy, scanPrivacy, type PrivacyPolicy } from '../privacy';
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
  /** The export format the sources came from. */
  provider?: ProviderId;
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

function evidenceIndex(sources:readonly SourceText[], projectText:(text:string)=>string) {
  const records=new Map<string,SourceText>();
  for (const source of sources) {
    if (records.has(source.id)) throw new Error('Two sources share one internal reference. Validate this file again.');
    records.set(source.id,source);
  }
  const ids=new Map<string,string>();
  const evidence:Evidence[]=[];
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
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<0 || end<=start || end>source.text.length)
          throw new Error('The selected excerpt has a stale source range. Extract it again before export.');
        const key=JSON.stringify([sourceId,start,end]);
        let id=ids.get(key);
        if (!id) {
          id='S'+String(ids.size+1).padStart(4,'0');
          ids.set(key,id);
          evidence.push({
            id, text:projectText(source.text.slice(start,end)), time:source.time, role:roleOf(source.role), branch:branchOf(source.branch),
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
  return {evidence,cite};
}

export async function buildContinuityPackage(options:PackageOptions) {
  const {sources,items,policy,removal,format} = options;
  if (typeof removal !== 'boolean') throw new Error('Choose the privacy mode for this export.');
  const projection = projectPrivacy(sources,policy,removal);
  const selected = items.filter(item=>item.included);
  const selectedIds=new Map(selected.map((item,index)=>[item.id,'I'+String(index+1).padStart(4,'0')]));
  if(selectedIds.size!==selected.length && selected.some(item=>item.relationship)) throw new Error('Related items have ambiguous identifiers.');
  const {evidence,cite} = evidenceIndex(projection.sources,projection.projectText);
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
  const evidenceById=new Map(evidence.map(source=>[source.id,source]));
  const inputCount=options.excludedCount;
  const counts=options.omissions;
  if(counts && Object.values(counts).some(n=>!Number.isSafeInteger(n)||n<0)) throw new Error('Invalid omission counts.');
  const residuals=scanPrivacy([...outputItems,...evidence],{terms:policy.terms});
  const localPatternCategories=catalog.filter(row=>row.support==='local patterns').length;
  const manifest={
    schemaVersion:1, removal, sourceProvider:options.provider && Object.hasOwn(providerNames,options.provider) ? options.provider : null, policyFingerprint:await privacyFingerprint(policy,removal), scope,
    coverage:{catalogCategories:catalog.length,localPatternCategories,manualCategories:catalog.length-localPatternCategories},
    itemCount:outputItems.length, sourceCount:evidence.length,
    excludedCount:typeof inputCount==='number' && Number.isSafeInteger(inputCount) && inputCount>=0 ? inputCount : null,
    excludedCountMeaning:'Legacy caller-reported count, not a total of all omitted content. See omissions for separate units.',
    omissions:counts ? {...counts} : null,
    remainingFindings:residuals.length,
    instructionReuse:outputItems.filter(i=>i.category==='instructions').map(i=>({id:i.id,approvedForReuse:i.approvedForReuse})),
  };
  const document={manifest,items:outputItems,sources:evidence};
  const json=JSON.stringify(document,null,2)+'\n';
  const manifestJson=JSON.stringify(manifest,null,2)+'\n';
  const lines=[
    '# Continuity package','',scope,'',
    'Source export: '+(manifest.sourceProvider ? providerNames[manifest.sourceProvider] : 'unreported')+'.','',
    'Personal-data removal is '+(removal?'on.':'off.'),'',
    'Policy fingerprint: `'+manifest.policyFingerprint+'`.','',
    'Catalog coverage: '+localPatternCategories+' local pattern categories and '+manifest.coverage.manualCategories+' manual categories.','',
    'Included items: '+manifest.itemCount+'. Source records: '+manifest.sourceCount+'.',
    ...(counts ? ['Excluded review items: '+counts.excludedReviewItems+'. Unclassified passages: '+counts.unclassifiedPassages+'.',
      'Opaque content entries: '+counts.opaqueContent+'. Unselected files: '+counts.unselectedFiles+'.'] : ['Omission counts: unreported.']),
    'Remaining pattern or custom-term matches: '+manifest.remainingFindings+'.','',
  ];
  const sections:[string,typeof outputItems][]=[
    ['Approved reusable instructions',outputItems.filter(i=>i.approvedForReuse)],
    ['Instruction evidence',outputItems.filter(i=>i.category==='instructions' && !i.approvedForReuse)],
    ['Included items',outputItems.filter(i=>i.category!=='instructions')],
  ];
  for (const [heading,section] of sections) {
    lines.push('## '+heading,'');
    if (!section.length) lines.push('None.','');
    for (const item of section) {
      const citations=[...new Set([...item.sourceIds,...item.evidenceIds])]
        .map(id=>`${id} (Source date (UTC, ISO 8601): ${utcDate(evidenceById.get(id)?.time ?? null)})`).join(', ');
      lines.push('### '+item.id+' ('+item.category+')','',
        'Sources: '+citations+'. Speaker: '+item.role+'. Branch: '+item.branch+'.'+(item.edited?' Edited in review.':'')+(item.reviewed?' Reviewed by user.':' Awaiting review.')+' Method: '+item.method+'.'+(item.decisionStatus?' Decision status: '+item.decisionStatus+'.':'')+(item.relationship?' User marked: '+item.relationship.kind+' '+item.relationship.targetId+'.':''),'',
        quoteText(item.text),'');
    }
  }
  lines.push('## Source evidence','');
  for (const s of evidence) lines.push('### '+s.id,'',
    s.file+', conversation '+s.conversation+', node '+s.node+', part '+(s.part ?? 'unknown')+'. Speaker: '+s.role+'. Branch: '+s.branch+'. Source date (UTC, ISO 8601): '+utcDate(s.time)+'.','',
    quoteText(s.text),'');
  const markdown=lines.join('\n');
  // Recheck entire serialized artifacts, including all structural/metadata fields. If an
  // approved private term occurs in our fixed format itself, fail closed and explain it.
  for (const text of format==='zip' ? [json,manifestJson,markdown] : [format==='json'?json:markdown])
    projection.assertSafe(text);

  if (format==='json') return {bytes:utf8.encode(json),filename:'continuity.json',mime:'application/json',manifest};
  if (format==='markdown') return {bytes:utf8.encode(markdown),filename:'continuity.md',mime:'text/markdown',manifest};
  if (format!=='zip') throw new Error('Choose a supported export format.');
  const members={'continuity.json':utf8.encode(json),'continuity.md':utf8.encode(markdown),'manifest.json':utf8.encode(manifestJson)};
  const archive=zipSync(members,{level:3,mtime:new Date('2000-01-01T12:00:00Z')});
  return {bytes:new Uint8Array(archive), filename:'continuity.zip',mime:'application/zip',manifest};
}
