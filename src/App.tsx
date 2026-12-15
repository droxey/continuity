import {useEffect,useRef,useState} from "react";
import type {ExtractedItem,ValidationReport} from "./domain/types";
import type {PrivacyPolicy} from "./privacy/types";
import {AnalysisClient,type Format} from "./state/worker";
import {availableStage,stages} from "./state/stages";
import {Dialog} from "./ui/common";
import {ImportView} from "./ui/import/Import";
import {Validation} from "./ui/import/Validation";
import {Privacy} from "./ui/review/Privacy";
import {SourceDialog} from "./ui/review/Source";
import {Extraction} from "./ui/review/Extraction";
import type {JevReceipt} from "./ui/review/Method";
import {PackageView} from "./ui/export/Package";
import "./styles/workspace.css";

const headings=["Import your export","Validate your export","Review privacy","Review extracted items","Preview your package"];
const descriptions=[
  "Choose a ChatGPT, Claude, Grok, Claude Code or Codex export to check its contents, review personal data and recover the context you want to keep.",
  "Check the supplied files and the parts of your conversations that can be reviewed.",
  "Choose what to keep, remove or replace before the app extracts useful information.",
  "Check each item against its source and decide what belongs in your continuity package.",
  "Inspect the reviewed text and source references before you save a copy."
];
const stageHints=["Choose local files","Check structure","Review personal data","Select useful items","Preview and download"];
type SourceView={id?:string,ids?:string[],itemId?:string,raw:boolean};

export default function App() {
  const [client]=useState(()=>new AnalysisClient());
  const [stage,setStage]=useState(0);
  const [report,setReport]=useState<ValidationReport|null>(null);
  const [ack,setAck]=useState(false);
  const [policy,setPolicy]=useState<PrivacyPolicy>({});
  const [removal,setRemoval]=useState(true);
  const [fingerprint,setFingerprint]=useState("");
  const [extracted,setExtracted]=useState(false);
  const [previewed,setPreviewed]=useState(false);
  const [version,setVersion]=useState(0);
  const [receipts,setReceipts]=useState<Record<string,JevReceipt>>({});
  const [busy,setBusy]=useState("");
  const [progress,setProgress]=useState<number|null>(null);
  const [error,setError]=useState("");
  const [status,setStatus]=useState("");
  const [source,setSource]=useState<SourceView|null>(null);
  const [resetDialog,setResetDialog]=useState(false);
  const [online,setOnline]=useState(navigator.onLine);
  const heading=useRef<HTMLHeadingElement>(null);
  const initial=useRef(true);
  const generation=useRef(0);
  const maxStage=availableStage(report,ack,extracted,previewed);
  const hasInput=report!==null;
  useEffect(()=>{
    const refresh=()=>setOnline(navigator.onLine);
    window.addEventListener("online",refresh);window.addEventListener("offline",refresh);
    return ()=>{window.removeEventListener("online",refresh);window.removeEventListener("offline",refresh);client.reset();};
  },[client]);
  useEffect(()=>{if(initial.current){initial.current=false;return;}heading.current?.focus({preventScroll:true});window.scrollTo(0,0);},[stage]);
  function reset(message="") {
    generation.current++;client.reset();setBusy("");setError("");setStatus(message);setSource(null);setReport(null);
    setAck(false);setPolicy({});setRemoval(true);setFingerprint("");setExtracted(false);setPreviewed(false);
    setReceipts({});setVersion(0);setStage(0);setResetDialog(false);
  }
  async function run(label:string,work:(assertCurrent:()=>void)=>Promise<void>) {
    const revision=++generation.current;
    setBusy(label);setProgress(null);setError("");setStatus("");
    const assertCurrent=()=>{if(revision!==generation.current)throw new Error("Operation cancelled.");};
    try {await work(assertCurrent);return null;}
    catch(e){const message=e instanceof Error?e.message:"This operation could not finish.";if(revision===generation.current)setError(message);return message;}
    finally {if(revision===generation.current){setBusy("");setProgress(null);}}
  }
  function intake(files?:File[]) {
    reset();
    void run("Reading and validating locally…",async current=>{
      await client.call(files?"import":"sample",files?{files}:{},percent=>{try{current();setProgress(percent);}catch{/* A newer operation replaced this import. */}});
      current();
      const result=await client.call<ValidationReport>("validate");
      current();setReport(result);setStage(1);
    });
  }
  function invalidate() {
    void client.call("invalidate").catch(e=>setError(e.message));
    setExtracted(false);setFingerprint("");setPreviewed(false);setReceipts({});setVersion(v=>v+1);
    if(extracted)setStatus("Privacy settings changed. Confirm them to refresh the extraction and package.");
  }
  function changePolicy(next:PrivacyPolicy) {invalidate();setPolicy(next);}
  function changeRemoval(value:boolean) {invalidate();setRemoval(value);setStage(2);}
  function extract() {
    void run("Applying privacy choices and extracting items…",async current=>{
      const confirmation=await client.call<{fingerprint:string}>("confirm",{policy,removal});current();
      await client.call("extract");current();setFingerprint(confirmation.fingerprint);setExtracted(true);setPreviewed(false);setVersion(v=>v+1);setStage(3);
    });
  }
  function modify(op:string,fields:Record<string,unknown>) {
    return run("Updating review…",async current=>{await client.call(op,fields);current();setPreviewed(false);
      setReceipts(list=>Object.fromEntries(Object.entries(list).filter(([id])=>id!==fields.itemId&&!(fields.itemIds as string[]|undefined)?.includes(id))));
      setVersion(v=>v+1);setStatus("Review updated.");});
  }
  function download(format:Format) {
    void run("Preparing the download…",async current=>{
      const result=await client.call<{filename:string,file:Blob}>("download",{format});current();
      const url=URL.createObjectURL(result.file);
      const link=document.createElement("a");link.href=url;link.download=result.filename;document.body.appendChild(link);link.click();link.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);setStatus("The package is ready in your browser downloads.");
    });
  }
  function navigate(next:number) {if(next<=maxStage){setError("");setStatus("");setStage(next);}}
  return <div className="workspace">
    <a className="skip" href="#main">Skip to workspace</a>
    <aside className="rail"><div className="brand"><span className="brandmark" aria-hidden="true"><i/><i/><i/></span>Continuity</div>
      <nav aria-label="Workflow stages"><div className="rail-caption">Export workspace</div><ol>
        {stages.map((s,i)=><li key={s}><button disabled={i>maxStage||!!busy} aria-current={i===stage?"step":undefined} onClick={()=>navigate(i)}>
          <span className="stage-no" aria-hidden="true">{i<maxStage?"✓":String(i+1).padStart(2,"0")}</span><span><strong>{s}</strong><small>{stageHints[i]}</small></span></button></li>)}
      </ol></nav>
      <div className="rail-foot"><span className="device-mark" aria-hidden="true"/><span>Current session<small>In memory on this device</small></span></div>
    </aside>
    <main id="main" tabIndex={-1}><header className="topbar"><div>Workspace <span aria-hidden="true">/</span> <strong>{stages[stage]}</strong></div><div className="top-actions">
      {hasInput&&<button className="text-button" onClick={()=>setResetDialog(true)}>Reset session</button>}
      <span className="local"><i/>{online?"Local workspace":"Offline"}</span></div></header>
      <div className="content"><div className="eyebrow">Step {String(stage+1).padStart(2,"0")} <span>/ 05</span></div>
        <h1 ref={heading} tabIndex={-1}>{headings[stage]}</h1><p className="lede">{descriptions[stage]}</p>
        {error&&<div className="error" role="alert">{error}</div>}
        {busy&&<div className="busy"><span role="status">{busy}</span>{progress!==null&&<progress max={100} value={progress} aria-label="Bytes read">{progress}%</progress>}<button className="quiet" onClick={()=>reset("Cancelled. Choose an export to start again.")}>Cancel</button></div>}
        <div role="status" className={status?"notice":"sr-only"}>{status}</div>
        <fieldset className="screen" disabled={!!busy}>
          {stage===0&&<ImportView onImport={intake} onSample={()=>intake()} busy={!!busy}/>}
          {stage===1&&report&&<Validation client={client} report={report} acknowledged={ack} onAcknowledge={value=>{setAck(value);}} onNext={()=>navigate(2)}
            onSource={id=>setSource({id,raw:true})} onReplace={()=>setResetDialog(true)}/>}
          {stage===2&&<Privacy client={client} policy={policy} removal={removal} changePolicy={changePolicy} changeRemoval={changeRemoval} onSource={id=>setSource({id,raw:true})} onNext={extract}/>}
          {stage===3&&<Extraction client={client} removal={removal} version={version} online={online} onEdit={(id,p)=>modify("edit",{itemId:id,patch:p})}
            onClassify={(itemId,category)=>modify("classifyUnit",{itemId,category})} onMerge={ids=>modify("merge",{itemIds:ids})} onEvidence={(ids,itemId)=>setSource({ids,itemId,raw:false})} onPreview={()=>{setPreviewed(true);setStage(4);}} receipts={receipts}
            onReceipt={(id,r)=>{setReceipts({...receipts,[id]:r});setVersion(v=>v+1);setPreviewed(false);setStatus("Jev classification received.");}}/>}
          {stage===4&&<PackageView key={fingerprint} client={client} version={version} removal={removal} fingerprint={fingerprint} onRemoval={changeRemoval} onDownload={download}/>}
        </fieldset>
      </div>
    </main>
    {source&&<SourceDialog {...source} client={client} policy={policy} removal={removal} onClose={()=>setSource(null)}
      onSpan={stage===2?s=>changePolicy({...policy,spans:[...(policy.spans??[]),s]}):undefined}/>}
    {resetDialog&&<Dialog title="Reset this session?" onClose={()=>setResetDialog(false)}><p>This clears the imported text, privacy rules and review decisions from this tab. Files on your device stay intact.</p>
      <div className="actions"><button className="quiet" onClick={()=>setResetDialog(false)}>Keep working</button><button className="primary" onClick={()=>reset("Session cleared.")}>Clear session</button></div></Dialog>}
  </div>;
}
