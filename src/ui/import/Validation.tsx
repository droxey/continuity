import {useState} from "react";
import type {AnalysisClient,Page} from "../../state/worker";
import {useRead} from "../../state/useRead";
import type {ValidationReport,Issue,FileEntry} from "../../domain/types";
import {Arrow, bytes,Pagination} from "../common";
import {providerNames} from "../../core/providers/types";
export function Validation({client,report,acknowledged,onAcknowledge,onNext,onSource,onReplace}:{
  client:AnalysisClient,report:ValidationReport,acknowledged:boolean,onAcknowledge:(v:boolean)=>void,onNext:()=>void,onSource:(id:string)=>void,onReplace:()=>void
}) {
  const totals=report.counts;
  const [issueOffset,setIssueOffset]=useState(0);
  const [fileOffset,setFileOffset]=useState(0);
  const issues=useRead<Page<Issue>>(client,"issues",{offset:issueOffset});
  const files=useRead<Page<FileEntry>>(client,"files",{offset:fileOffset});
  const metrics=[["Conversations",totals.conversations],["Text sources",totals.sources],["Alternative branches",totals.alternatives],["Unsupported content",totals.opaque]];
  return <>
    <section className="metric-grid" aria-label="Export inventory">{metrics.map(([label,n])=><div key={label}><strong>{n.toLocaleString()}</strong><span>{label}</span></div>)}</section>
    <section className="panel"><header className="panel-title"><h2>Validation findings</h2><span className="label">{report.issueCount+" reported "+(report.issueCount===1?"issue":"issues")}</span></header>
      {report.provider&&<p>Detected export: {providerNames[report.provider]}.</p>}
      {issues.error&&<p role="alert">{issues.error}</p>}
      {report.issueCount===0?<p>No structural issues were reported.</p>:<ul className="rows">{(issues.value?.rows??[]).map((issue,i)=><li key={i}><div>
        <span className={'label '+(issue.level==='error'?'danger':'')}>{issue.level}</span><p>{issue.detail}</p></div>
        {issue.sourceId&&<button className="quiet" onClick={()=>onSource(issue.sourceId!)}>View source</button>}</li>)}</ul>}
      {issues.value&&<Pagination offset={issueOffset} count={issues.value.rows.length} total={issues.value.total} next={issues.value.nextOffset} onChange={setIssueOffset}/>}
      <details><summary>Input inventory ({totals.files+" files"})</summary>{files.error&&<p role="alert">{files.error}</p>}<ul>{(files.value?.rows??[]).map((f,i)=><li key={i}>{f.name} · {bytes(f.bytes)} · {f.selected?"Selected":"Excluded"}</li>)}</ul>
        {files.value&&<Pagination offset={fileOffset} count={files.value.rows.length} total={files.value.total} next={files.value.nextOffset} onChange={setFileOffset}/>}
        <p>{totals.nodes} mapping nodes and {totals.duplicates} duplicates.</p></details>
      <p className="note">Only the supplied files can be checked. Attachment contents and unsupported message types are outside this review.</p>
    </section>
    <div className="actions"><button className="quiet" onClick={onReplace}>Replace input</button></div>
    {report.blocked?<p className="error" role="alert">Resolve the blocking issues and choose a corrected export.</p>:<div className="gate">
      <label className="check"><input type="checkbox" checked={acknowledged} onChange={e=>onAcknowledge(e.target.checked)}/>I reviewed the validation results and coverage limits.</label>
      <button className="primary" disabled={!acknowledged} onClick={onNext}>Review privacy <Arrow/></button>
    </div>}
  </>;
}
