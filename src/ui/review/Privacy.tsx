import {useState} from "react";
import {catalog} from "../../privacy/catalog";
import type {Decision,PrivacyPolicy,Finding} from "../../privacy/types";
import type {AnalysisClient,Page} from "../../state/worker";
import {useRead} from "../../state/useRead";
import {Arrow,Pagination} from "../common";

function Choice({label,decision,onChange}:{label:string,decision:Decision,onChange:(d:Decision)=>void}) {
  return <div className="choice"><label>{label}<select value={decision.action} onChange={e=>onChange({action:e.target.value as Decision["action"],...(e.target.value==="replace"?{replacement:""}:{})})}>
    <option value="remove">Remove</option><option value="keep">Keep</option><option value="pseudonym">Pseudonymize</option><option value="replace">Replace with text</option></select></label>
    {decision.action==="replace"&&<label>Replacement text<input maxLength={256} value={decision.replacement??""} onChange={e=>onChange({...decision,replacement:e.target.value})}/></label>}</div>;
}

export function Privacy({client,policy,removal,changePolicy,changeRemoval,onSource,onNext}:{
  client:AnalysisClient,policy:PrivacyPolicy,removal:boolean,changePolicy:(p:PrivacyPolicy)=>void,changeRemoval:(enabled:boolean)=>void,onSource:(id?:string)=>void,onNext:()=>void
}) {
  const [category,setCategory]=useState("");
  const [catalogId,setCatalogId]=useState(catalog[0].id);
  const [offset,setOffset]=useState(0);
  const [term,setTerm]=useState("");
  const entry=catalog.find(c=>c.id===catalogId)!;
  const candidates=useRead<Page<Finding & {resolvedAction:Decision}>>(client,"findings",{offset,category:category||undefined,policy});
  const automatic=catalog.filter(row=>row.support==="local patterns");
  return <>
    <section className="panel"><div className="split"><div><h2>Personal-data removal</h2><p>Apply your choices to extracted text, evidence and downloads.</p></div>
      <label className="switch"><input type="checkbox" checked={removal} onChange={e=>changeRemoval(e.target.checked)}/><span>{removal?"Enabled":"Disabled"}</span></label></div>
      <p className="note">{automatic.length} of {catalog.length} catalog categories have local pattern detection. Review other personal details manually. Pseudonyms can still link records.</p>
    </section>
    <section className="panel"><div className="split"><h2>Detected findings</h2><button className="quiet" onClick={()=>onSource()}>Inspect local sources</button></div>
      <label className="field">Filter findings<select value={category} onChange={e=>{setCategory(e.target.value);setOffset(0);}}><option value="">All categories</option>
        {catalog.map(c=><option value={c.id} key={c.id}>{c.label}</option>)}</select></label>
      {candidates.error&&<p role="alert">{candidates.error}</p>}
      {candidates.value&&<>{!candidates.value.total&&<p>No findings match this filter. Review text for personal details that pattern checks can miss.</p>}
        <ul className="rows">{candidates.value.rows.map(f=><li key={f.id}><div><h3>{catalog.find(c=>c.id===f.category)?.label??f.category}</h3>
          <small>{f.origin==="manual"?"Manual finding":"Local pattern"} · {f.end-f.start} characters</small>
          <button className="text-button" onClick={()=>onSource(f.sourceId)}>Inspect source and preview</button></div>
          {removal&&<Choice label="Handling" decision={f.resolvedAction} onChange={d=>changePolicy({...policy,overrides:{...policy.overrides,[f.id]:d}})}/>}</li>)}</ul>
        <Pagination offset={offset} count={candidates.value.rows.length} total={candidates.value.total} next={candidates.value.nextOffset} onChange={setOffset}/></>}
    </section>
    <details className="panel"><summary>Category rules and manual terms</summary><label className="field">Privacy category<select value={catalogId} onChange={e=>setCatalogId(e.target.value)}>{catalog.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
      <p>{entry.definition} {entry.coverage}</p><p className="subtle">If the same value has conflicting choices, outgoing copies use the stronger protection.</p><p className="subtle">Example: {entry.example}</p>
      <Choice label="Category handling" decision={policy.categories?.[catalogId]??{action:"remove"}} onChange={d=>changePolicy({...policy,categories:{...policy.categories,[catalogId]:d}})}/>
      <form className="manual-range" onSubmit={e=>{e.preventDefault();if(term.trim()){changePolicy({...policy,terms:[...(policy.terms??[]),{category:catalogId,value:term,decision:{action:"remove"}}]});setTerm("");}}}>
        <label className="field">Missed word or phrase<input value={term} maxLength={256} onChange={e=>setTerm(e.target.value)}/></label><button className="quiet" disabled={!term.trim()}>Remove matches</button></form>
      {!!policy.terms?.length&&<ul>{policy.terms.map((t,i)=><li key={i}>Manual term {i+1} · {t.value.length} characters <button className="text-button" onClick={()=>changePolicy({...policy,terms:policy.terms?.filter((_,n)=>n!==i)})}>Undo</button></li>)}</ul>}
      {!!policy.spans?.length&&<ul>{policy.spans.map((s,i)=><li key={i}>Selected span {i+1} · {s.end-s.start} characters <button className="text-button" onClick={()=>changePolicy({...policy,spans:policy.spans?.filter((_,n)=>n!==i)})}>Undo</button></li>)}</ul>}
    </details>
    <div className="gate"><p>{removal?"Extraction will use your selected privacy changes.":"Removal is off. Extracted text and downloads may contain personal data."}</p>
      <button className="primary" onClick={onNext}>Confirm privacy and extract <Arrow/></button></div>
  </>;
}
