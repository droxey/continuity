import {useRef, useState} from "react";
import {Arrow} from "../common";

export function ImportView({onImport,onSample,busy}:{onImport:(files:File[])=>void,onSample:()=>void,busy:boolean}) {
  const input = useRef<HTMLInputElement>(null);
  const [drag,setDrag] = useState(false);
  return <>
    <section className="import-frame" aria-label="Import options">
      <div className="intake">
        <div className="panel-title"><span className="folder-icon" aria-hidden="true"/><h2>Export files</h2></div>
        <div className={"drop"+(drag?" drag":"")} onDragOver={event=>{event.preventDefault();if(!busy) setDrag(true);}}
          onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))setDrag(false);}}
          onDrop={event=>{event.preventDefault();setDrag(false);if(!busy&&event.dataTransfer.files.length)onImport(Array.from(event.dataTransfer.files));}}>
          <span className="file-symbol" aria-hidden="true"><span>↑</span></span>
          <h3>Drop your export here</h3>
          <p>ZIP archives, conversation JSON files or session JSONL files</p>
          <input ref={input} type="file" multiple accept=".zip,.json,.jsonl,application/zip,application/json"
            aria-label="Choose export files" className="sr-only" tabIndex={-1} disabled={busy}
            onChange={event=>{const files=Array.from(event.target.files??[]);event.target.value="";if(files.length)onImport(files);}}/>
          <button className="primary" disabled={busy} onClick={()=>input.current?.click()}>Choose files <span aria-hidden="true">↑</span></button>
        </div>
      </div>
      <aside className="intake-note"><h2>Before you import</h2>
        <dl><dt>Accepted formats</dt><dd>ChatGPT or Claude export ZIP or <code>conversations.json</code>, ChatGPT numbered JSON shards, Grok <code>prod-grok-backend.json</code>, or Claude Code and Codex CLI session <code>.jsonl</code> files.</dd>
          <dt>File size limits</dt><dd>ChatGPT and Claude exports of 2 GB and more can work, up to 4 GiB of conversation JSON and 600 million characters of message text. Each conversation or Grok file is limited to 128 MiB. Session logs are limited to 128 MiB of parsed line bytes, excluding skipped lines and line feed separators. Attachments are only listed.</dd>
          <dt>File handling</dt><dd>Your browser reads the files on this device. Your original export stays intact.</dd></dl>
      </aside>
    </section>
    <section className="sample-row"><span className="sample-icon" aria-hidden="true">▤</span>
      <div><h2>Try a sample export</h2><p>Walk through the review with synthetic conversations.</p></div>
      <button className="quiet" disabled={busy} onClick={onSample}>Open sample export <Arrow/></button></section>
  </>;
}
