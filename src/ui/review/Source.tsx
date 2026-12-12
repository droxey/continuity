import {useState} from "react";
import {catalog} from "../../privacy/catalog";
import type {ManualSpan,PrivacyPolicy} from "../../privacy/types";
import type {SourceText} from "../../domain/types";
import type {AnalysisClient,Page} from "../../state/worker";
import {useRead} from "../../state/useRead";
import {Dialog,Pagination} from "../common";

type Slice = SourceText & {charOffset?:number,textLength?:number,nextCharOffset?:number|null};
export function SourceSlice({client,source,policy,removal,raw,onSpan}:{
  client:AnalysisClient,source:Slice,policy:PrivacyPolicy,removal:boolean,raw:boolean,onSpan?:(span:ManualSpan)=>void
}) {
  const [offset,setOffset]=useState(0);
  const [projectedOffset,setProjectedOffset]=useState(0);
  const record=useRead<Page<Slice>>(client,"sources",{sourceId:source.id,raw,charOffset:offset});
  const projection=useRead<Slice>(client,"preview",{sourceId:source.id,policy,removal,charOffset:projectedOffset});
  const [category,setCategory]=useState(catalog[0].id);
  const [selection,setSelection]=useState([0,0]);
  const slice=record.value?.rows[0];
  const date=source.time===null?null:new Date(source.time*1000);
  const utcDate=date&&Number.isFinite(date.getTime())?date.toISOString():"unknown";
  return <article><div className="source-meta"><span>{source.role}</span><span>{source.branch} branch</span><span>Source date (UTC, ISO 8601): {utcDate}</span><code>{source.id}</code></div>
    {record.error&&<p role="alert">{record.error}</p>}
    {raw&&slice&&<><label className="field">Local original text<textarea readOnly value={slice.text} rows={5}
      onSelect={event=>setSelection([event.currentTarget.selectionStart,event.currentTarget.selectionEnd])}/></label>
      {(slice.nextCharOffset!=null||offset>0)&&<Pagination unit="characters" offset={offset} count={slice.text.length} total={slice.textLength??slice.text.length} next={slice.nextCharOffset??null} onChange={n=>{setOffset(n);setSelection([0,0]);}}/>}
      {onSpan&&<div className="manual-range"><label className="field">Selected span category<select value={category} onChange={e=>setCategory(e.target.value)}>{catalog.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
        <button className="quiet" disabled={selection[0]===selection[1]} onClick={()=>{onSpan({sourceId:source.id,category,start:offset+selection[0],end:offset+selection[1],
          expected:slice.text.slice(selection[0],selection[1]),decision:{action:"remove"}});}}>Remove selected span</button></div>}</>}
    <h3>Privacy preview</h3>{projection.error?<p role="alert">{projection.error}</p>:<pre className="preview">{projection.value?.text??"Preparing preview…"}</pre>}
    {projection.value&&(projection.value.nextCharOffset!=null||projectedOffset>0)&&<Pagination unit="characters" offset={projectedOffset} count={projection.value.text.length} total={projection.value.textLength??projection.value.text.length} next={projection.value.nextCharOffset??null} onChange={setProjectedOffset}/>}
  </article>;
}

export function SourceDialog({client,id,ids,itemId,policy,removal,raw,onClose,onSpan}:{
  client:AnalysisClient,id?:string,ids?:string[],itemId?:string,policy:PrivacyPolicy,removal:boolean,raw:boolean,onClose:()=>void,onSpan?:(span:ManualSpan)=>void
}) {
  const [selected,setSelected]=useState(id??ids?.[0]??"");
  const [offset,setOffset]=useState(0);
  const all=useRead<Page<Slice|string>>(client,itemId?"itemSources":"sources",itemId?{itemId,offset}:id||ids?{sourceId:id??ids?.[0],raw}:{offset,raw});
  const list=(all.value?.rows??[]).map(s=>typeof s==="string"?s:s.id);
  const options=itemId||!ids?list:ids;
  const current=selected&&options.includes(selected)?selected:options[0];
  const initial=useRead<Page<Slice>>(client,"sources",{sourceId:current??"unavailable",raw});
  const chosen=initial.value?.rows[0];
  return <Dialog title={raw?"Local source viewer":"Source evidence"} onClose={onClose}>
    <p>{raw?(onSpan?"Original text is visible in this local viewer. Select a passage to add a missed privacy finding.":"Original text is visible in this local viewer."):"Evidence uses the current privacy settings. Source labels identify the original conversation branch."}</p>
    {!!options.length&&<label className="field">Evidence source<select value={current??""} onChange={e=>setSelected(e.target.value)}>{options.map(i=><option key={i}>{i}</option>)}</select></label>}
    {all.error&&<p role="alert">{all.error}</p>}
    {!options.length&&all.value&&<p>No matching text source.</p>}
    {chosen&&<SourceSlice key={chosen.id} source={chosen} client={client} policy={policy} removal={removal} raw={raw} onSpan={onSpan}/>}
    {initial.error&&current&&<p role="alert">{initial.error}</p>}
    {all.value&&(!id&&!ids||itemId)&&<Pagination offset={offset} count={all.value.rows.length} total={all.value.total} next={all.value.nextOffset} onChange={n=>{setSelected("");setOffset(n);}}/>}
  </Dialog>;
}
