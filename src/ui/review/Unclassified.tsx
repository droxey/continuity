import {useState} from "react";
import {Method,type JevReceipt} from "./Method";
import {categories, type Category} from "../../domain/types";
export type Unit = {id:string,text:string,role:string,branch:string,sourceIds:string[]};
export function UnclassifiedRow({item,onClassify,onEvidence,onJev,jev,receipt}:{item:Unit,onClassify:(c:Category)=>void,onEvidence:()=>void,onJev:()=>void,jev:boolean,receipt?:JevReceipt}) {
  const [category,setCategory]=useState<Category|"">("");
  const suggestion=categories.find(c=>c===receipt?.answers?.category?.choice);
  return <li><p className="item-text">{item.text}</p><p className="subtle">{item.role} · {item.branch} branch · Excluded from package</p>
    {receipt&&<details open><summary>Jev suggestion</summary><Method receipt={receipt}/><pre className="preview">{JSON.stringify(receipt,null,2)}</pre></details>}
    <label>Assign category <select value={category} onChange={e=>setCategory(e.target.value as Category)}><option value="">Choose a category</option>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
    <div className="actions">{suggestion&&<button className="quiet" onClick={()=>setCategory(suggestion)}>Use Jev suggestion</button>}<button className="quiet" disabled={!category} onClick={()=>{if(category)onClassify(category);}}>Classify item</button>
      <button className="quiet" onClick={onEvidence}>View evidence</button><button className="quiet" disabled={!jev} onClick={onJev}>Preview Jev packet</button></div>
  </li>;
}
