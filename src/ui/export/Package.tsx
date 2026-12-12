import {useState} from "react";
import {useRead} from "../../state/useRead";
import type {AnalysisClient,Format,PackagePreview} from "../../state/worker";
import {bytes} from "../common";
import {PreviewText} from "./PreviewText";
type Counts={total:number,included:number,excluded:number,reviewed:number,approvedForReuse:number,unclassified:number};
export function PackageView({client,removal,fingerprint,onRemoval,onDownload,version}:{client:AnalysisClient,removal:boolean,fingerprint:string,onRemoval:(b:boolean)=>void,onDownload:(f:Format)=>void,version:number}) {
  const [format,setFormat]=useState<Format>("zip");
  const [ack,setAck]=useState(false);
  const preview=useRead<PackagePreview>(client,"packagePreview",{format},version);
  const counts=useRead<Counts>(client,"summary",{},version);
  return <>
    <section className="panel"><header className="split"><h2>Package contents</h2><span className="label">Current privacy policy</span></header>
      {counts.error&&<p role="alert">{counts.error}</p>}
      {counts.value&&<dl className="summary-grid">{Object.entries({Included:counts.value.included,Excluded:counts.value.excluded,"Unclassified passages":counts.value.unclassified,Unreviewed:counts.value.total-counts.value.reviewed,"Approved for reuse":counts.value.approvedForReuse}).map(([name,n])=><div key={name}><dt>{name}</dt><dd>{n}</dd></div>)}</dl>}
      <label className="check"><input type="checkbox" checked={removal} onChange={e=>onRemoval(e.target.checked)}/>Apply personal-data removal</label>
      <p className="subtle">Changing removal settings returns you to privacy review. The package includes text and source references. Original attachments are excluded.</p>
      <details><summary>Policy fingerprint</summary><code className="digest">{fingerprint}</code></details>
    </section>
    <section className="panel"><div className="split"><h2>File preview</h2><label>File format <select value={format} onChange={e=>{setAck(false);setFormat(e.target.value as Format);}}>
      <option value="zip">ZIP bundle</option><option value="markdown">Markdown</option><option value="json">JSON</option></select></label></div>
      {preview.error?<p role="alert">{preview.error}</p>:preview.value?<><p className="meta">{preview.value.filename} · {bytes(preview.value.bytes)}</p>
        <p>Final scan found {preview.value.manifest.remainingFindings} remaining pattern or custom-term matches across the selected evidence and items.</p>
        <p className="subtle">{preview.value.manifest.sourceCount} cited excerpts. {preview.value.manifest.coverage.manualCategories} personal-data categories require manual review.</p>
        <PreviewText text={preview.value.excerpt} truncated={preview.value.truncated}/></>:<p role="status">Preparing and scanning this format…</p>}
    </section>
    <div className="gate"><label className="check"><input type="checkbox" checked={ack} disabled={!preview.value} onChange={e=>setAck(e.target.checked)}/>I reviewed the package, remaining privacy risks and coverage limits.</label>
      <button className="primary" disabled={!ack||!preview.value} onClick={()=>onDownload(format)}>Download package <span aria-hidden="true">↓</span></button></div>
  </>;
}
