import {useState} from "react";
import {categories,type Category,type ExtractedItem} from "../../domain/types";
import {useRead} from "../../state/useRead";
import type {AnalysisClient,Page} from "../../state/worker";
import {Arrow,Dialog,Pagination} from "../common";
import {UnclassifiedRow} from "./Unclassified";
import {JevDialog,useGateway} from "./Jev";
import {Method,type JevReceipt} from "./Method";

type ReviewPatch=Omit<Partial<ExtractedItem>,"relationship"> & {relationship?:ExtractedItem["relationship"]|null};
export function RelationshipControls({chosen,onMark}:{chosen:string[],onMark:(kind:'superseded by'|'contradicts')=>void}) {
  if(chosen.length!==2)return <p className="subtle">Select two items in order to mark a relationship.</p>;
  return <div><p>Mark {chosen[0]} as related to {chosen[1]}:</p><button className="quiet" onClick={()=>onMark('superseded by')}>superseded by</button> <button className="quiet" onClick={()=>onMark('contradicts')}>contradicts</button></div>;
}
function EditDialog({item,onClose,onSave}:{item:ExtractedItem,onClose:()=>void,onSave:(text:string,category:Category)=>Promise<string|null>}) {
  const [text,setText]=useState(item.text);
  const [category,setCategory]=useState(item.category);
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  async function save() {
    setSaving(true);setError("");
    try {const failure=await onSave(text.trim(),category);if(failure)setError(failure);else onClose();}
    catch(e){setError(e instanceof Error?e.message:"The edit could not be saved.");}
    finally {setSaving(false);}
  }
  return <Dialog title="Edit extracted item" onClose={onClose}><label className="field">Category<select value={category} onChange={e=>setCategory(e.target.value as Category)}>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
    <label className="field">Item text<textarea rows={6} value={text} onChange={e=>setText(e.target.value)}/></label>
    <p className="subtle">Edited text is marked as user-derived. Your source evidence stays available.</p>
    {error&&<p role="alert" className="error">{error}</p>}
    <button className="primary" disabled={!text.trim()||saving} onClick={save}>Save edits</button></Dialog>;
}

export function Extraction({client,version,removal,onEdit,onMerge,onClassify,onEvidence,onPreview,online,receipts,onReceipt}:{
  client:AnalysisClient,version:number,removal:boolean,onEdit:(id:string,patch:ReviewPatch)=>Promise<string|null>,onMerge:(ids:string[])=>void,onClassify:(id:string,c:Category)=>void,onEvidence:(ids:string[],itemId?:string)=>void,onPreview:()=>void,online:boolean,
  receipts:Record<string,JevReceipt>,onReceipt:(id:string,r:JevReceipt)=>void
}) {
  const [category,setCategory]=useState("");
  const [offset,setOffset]=useState(0);
  const [chosen,setChosen]=useState<string[]>([]);
  const [draftCategories,setDraftCategories]=useState<Record<string,Category|"">>({});
  const [editing,setEditing]=useState<ExtractedItem|null>(null);
  const [jev,setJev]=useState("");
  const status=useGateway(online);
  const gateway=removal?status:{...status,available:false,reason:"Enable personal-data removal and confirm the policy to prepare a Jev packet."};
  const unsorted = category==="Unclassified";
  const page=useRead<Page<ExtractedItem>>(client,unsorted?"unclassified":"items",{offset,category:unsorted?undefined:category||undefined},version);
  return <>
    <section className="panel"><header className="split"><h2>Extraction queue</h2><label>Category <select value={category} onChange={e=>{setCategory(e.target.value);setOffset(0);}}>
      <option value="">All seven categories</option>{categories.map(c=><option key={c}>{c}</option>)}<option>Unclassified</option></select></label></header>
      <p className="subtle">Inspect the evidence behind each item. Instructions require your explicit approval before reuse.</p>
      <p className="note">Jev {gateway.available?"is available for individual projected items.":("is unavailable. "+(gateway.reason??"Local review is available."))}</p>
      {page.error&&<p role="alert">{page.error}</p>}
      {page.value&&<><div className="split"><strong>{page.value.total.toLocaleString()} matching items</strong>
        <button className="quiet" disabled={unsorted||chosen.length<2} onClick={()=>{onMerge(chosen);setChosen([]);}}>Merge selected ({chosen.length})</button></div>
        {unsorted&&!!page.value.omitted&&<p className="note">{page.value.omitted.toLocaleString()} more unclassified passages are counted in the package but not listed here.</p>}
        {!unsorted&&<RelationshipControls chosen={chosen} onMark={kind=>{void onEdit(chosen[0],{relationship:{kind,targetId:chosen[1]}});}}/>}
        {!page.value.rows.length&&<p>No items match this category. Choose a different category or continue with an empty package.</p>}
        <ul className="items">{page.value.rows.map(item=>unsorted?<UnclassifiedRow key={item.id} item={item} category={draftCategories[item.id]??""} onCategoryChange={c=>setDraftCategories(current=>({...current,[item.id]:c}))} receipt={receipts[item.id]} jev={gateway.available} onClassify={c=>{onClassify(item.id,c);setDraftCategories(current=>{const next={...current};delete next[item.id];return next;});}} onEvidence={()=>onEvidence(item.sourceIds)} onJev={()=>setJev(item.id)}/>:<li key={item.id} className={item.included?"":"excluded"}>
          <header className="split"><label className="check"><input type="checkbox" checked={chosen.includes(item.id)} onChange={e=>setChosen(e.target.checked?[...chosen,item.id]:chosen.filter(id=>id!==item.id))}/>Select for merge or relationship</label>
            <span className="category">{item.id} · {item.category}</span></header>
          <p className="item-text">{item.text}</p>
          <div className="item-meta"><Method receipt={receipts[item.id]}/><span>{item.role} · {item.branch} branch</span>
            {item.edited&&<span>User-edited</span>}{item.reviewed&&<span>Reviewed</span>}{!item.included&&<span>Excluded</span>}{item.decisionStatus&&<span>{item.decisionStatus}</span>}</div>
          {item.relationship&&<p>User marked: {item.relationship.kind} {item.relationship.targetId}. <button className="quiet" onClick={()=>onEdit(item.id,{relationship:null})}>Clear relationship</button></p>}
          {receipts[item.id]&&<details><summary>Classification receipt</summary><pre className="preview">{JSON.stringify(receipts[item.id],null,2)}</pre></details>}
          <div className="actions"><button className="quiet" onClick={()=>onEvidence([...new Set([...item.sourceIds,...(item.evidenceIds??[])])],(item as ExtractedItem & {sourceCount?:number}).sourceCount!>50?item.id:undefined)}>View evidence</button>
            <button className="quiet" onClick={()=>setEditing(item)}>Edit</button><button className="quiet" onClick={()=>onEdit(item.id,{included:!item.included})}>{item.included?"Exclude":"Include"}</button>
            <button className="quiet" disabled={item.reviewed} onClick={()=>onEdit(item.id,{reviewed:true})}>Mark reviewed</button>
            <button className="quiet" disabled={!gateway.available} onClick={()=>setJev(item.id)}>Preview Jev packet</button></div>
          {item.category==="instructions"&&<label className="check"><input type="checkbox" disabled={!item.included} checked={item.approvedForReuse} onChange={e=>onEdit(item.id,{approvedForReuse:e.target.checked})}/>Approve this instruction for reuse</label>}
        </li>)}</ul><Pagination offset={offset} count={page.value.rows.length} total={page.value.total} next={page.value.nextOffset} onChange={setOffset}/></>}
    </section>
    <div className="gate"><p>Preview the package using the current review decisions.</p><button className="primary" onClick={onPreview}>Preview package <Arrow/></button></div>
    {editing&&<EditDialog item={editing} onClose={()=>setEditing(null)} onSave={(text,category)=>onEdit(editing.id,{text,category})}/>}
    {jev&&<JevDialog key={jev+":"+version} client={client} itemId={jev} gateway={gateway} onClose={()=>setJev("")} onReceipt={r=>{onReceipt(jev,r);setJev("");}}/>}
  </>;
}
