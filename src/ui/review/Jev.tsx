import {useEffect,useRef,useState} from "react";
import type {AnalysisClient} from "../../state/worker";
import type {JevReceipt} from "./Method";
import {Dialog} from "../common";

interface Gateway {available:boolean, model:string,requiresToken:boolean,reason?:string,inputTokenBound?:number,priceUsdPerMillion?:string,priceVersion?:string,requestInputCostCapUsd?:string}
const consentFor=(gateway:Gateway)=>typeof gateway.inputTokenBound==="number"&&gateway.priceUsdPerMillion&&gateway.priceVersion
  ? {inputTokenBound:gateway.inputTokenBound,priceUsdPerMillion:gateway.priceUsdPerMillion,priceVersion:gateway.priceVersion,model:gateway.model} : undefined
export function useGateway(online:boolean) {
  const [status,setStatus]=useState<Gateway>({available:false,model:"jev-1.14.0",requiresToken:false,reason:"Checking gateway availability…"});
  useEffect(()=>{
    if(!online)return;
    const controller=new AbortController();
    fetch("/api/jev/status",{signal:controller.signal,cache:"no-store",credentials:"same-origin"}).then(async r=>{
      if(!r.ok)throw Error();
      const data=await r.json();
      if(typeof data.available!=="boolean"||typeof data.model!=="string") throw Error();
      if(!controller.signal.aborted)setStatus(data);
    }).catch(()=>{if(!controller.signal.aborted)setStatus({available:false,model:"jev-1.14.0",requiresToken:false,reason:"The Jev gateway is unavailable."});});
    return ()=>controller.abort();
  },[online]);
  return online ? status : {available:false,model:status.model,requiresToken:false,reason:"This device is offline."};
}

export function JevDialog({client,itemId,gateway,onReceipt,onClose}:{client:AnalysisClient,itemId:string,gateway:Gateway,onReceipt:(r:JevReceipt)=>void,onClose:()=>void}) {
  const [packet,setPacket]=useState<{body:string,fingerprint:string}>();
  const [token,setToken]=useState("");
  const [permitted,setPermitted]=useState(false);
  const [agreed,setAgreed]=useState(false);
  const [error,setError]=useState("");
  const [sending,setSending]=useState(false);
  const active=useRef<AbortController|null>(null);
  const live=useRef(false);
  useEffect(()=>{
    live.current=true;
    if(!permitted){setPacket(undefined);return ()=>{live.current=false;active.current?.abort();};}
    client.call<{body:string,fingerprint:string}>("packet",{itemId,permittedDeidentified:true,consent:consentFor(gateway)}).then(p=>{if(live.current)setPacket(p);})
      .catch(e=>{if(live.current)setError(e.message);});
    return ()=>{live.current=false;active.current?.abort();};
  },[client,itemId,permitted,gateway]);

  async function classify() {
    if(!permitted||!agreed||!packet||sending||!gateway.available) return;
    setSending(true);setError("");setAgreed(false);
    const abort=new AbortController();active.current=abort;
    try {
      const current=await client.call<typeof packet>("packet",{itemId,permittedDeidentified:true,consent:consentFor(gateway)});
      if(current.body!==packet.body||current.fingerprint!==packet.fingerprint) throw Error("This packet changed. Reopen the preview to authorize it.");
      if(abort.signal.aborted)return;
      const res=await fetch("/api/jev/classify",{method:"POST",body:current.body,signal:abort.signal,cache:"no-store",credentials:"same-origin",redirect:"error",
        headers:{"Content-Type":"application/json",...(gateway.requiresToken?{"Authorization":"Bearer "+token}:{})}});
      const answer=await res.json().catch(()=>({}));
      if(!res.ok)throw Error(typeof answer.error==="string"?answer.error:"The gateway declined this request.");
      if(!live.current||abort.signal.aborted)return;
      await client.call("applyJev",{itemId,fingerprint:current.fingerprint,answer});
      if(live.current)onReceipt(answer);
    } catch(e) {if(live.current&&!abort.signal.aborted)setError(e instanceof Error?e.message:"Classification could not finish.");}
    finally {if(live.current)setSending(false);}
  }
  return <Dialog title="Authorize a Jev request" onClose={onClose}><p>This exact packet goes to the configured TypeSafe gateway for one classification. Your provider may charge for this request.</p>
    <p>Model <code>{gateway.model}</code></p>
    {gateway.inputTokenBound&&gateway.requestInputCostCapUsd&&<p>Per-request cap <code>{gateway.inputTokenBound}</code> input tokens, at most <code>${gateway.requestInputCostCapUsd}</code> at <code>${gateway.priceUsdPerMillion}</code> per million input tokens.</p>}
    <label className="check"><input type="checkbox" checked={permitted} disabled={sending} onChange={e=>{setPermitted(e.target.checked);setAgreed(false);setPacket(undefined);setError("");}}/>I have permission to share this de-identified passage with Jev.</label>
    {packet&&<><pre className="preview">{packet.body}</pre><p className="fingerprint">Packet fingerprint <code>{packet.fingerprint}</code></p></>}
    {gateway.requiresToken&&<label className="field">Gateway access token<input type="password" autoComplete="off" value={token} onChange={e=>{setToken(e.target.value);setAgreed(false);}}/></label>}
    <label className="check"><input type="checkbox" checked={agreed} disabled={!packet||sending||!gateway.available} onChange={e=>setAgreed(e.target.checked)}/>I reviewed this passage. It is synthetic or approved to send without private content. I authorize this exact packet and any provider charge for one classification.</label>
    {error&&<p role="alert" className="error">{error}</p>}
    <button className="primary" disabled={!agreed||sending||!gateway.available||(gateway.requiresToken&&!token)} onClick={classify}>{sending?"Classifying…":"Send this packet"}</button>
  </Dialog>;
}
