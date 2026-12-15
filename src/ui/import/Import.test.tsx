import {renderToStaticMarkup} from "react-dom/server";
import {test,expect} from "vitest";
import {ImportView} from "./Import";
test("shows limits before intake and provides both local import and a labeled synthetic sample",()=>{
  const html=renderToStaticMarkup(<ImportView onImport={()=>{}} onSample={()=>{}} busy={false}/>);
  expect(html).toContain("Choose export files");
  expect(html).toContain("over 1 GB");
  expect(html).toContain("4 GiB");
  expect(html).not.toContain("32 MiB");
  expect(html).toContain("Open sample export");
  expect(html).toContain("ynthetic");
});

test("reports actual issue and file counts when initial issue samples are empty",async()=>{
  const {Validation}=await import("./Validation");
  const {AnalysisClient}=await import("../../state/worker");
  const html=renderToStaticMarkup(<Validation client={new AnalysisClient()} report={{issueCount:175,issues:[],files:[],blocked:true,counts:{files:78,conversations:1,nodes:1,sources:1,opaque:0,alternatives:0,duplicates:0}}} acknowledged={false} onAcknowledge={()=>{}} onNext={()=>{}} onReplace={()=>{}} onSource={()=>{}}/>);
  expect(html).toContain("175 reported issues");
  expect(html).toContain("78 files");
  expect(html).not.toContain("No structural issues");
});

test("lists every supported export and accepts session logs",()=>{
  const html=renderToStaticMarkup(<ImportView onImport={()=>{}} onSample={()=>{}} busy={false}/>);
  for (const name of ["ChatGPT","Claude","Grok","Claude Code","Codex CLI",".jsonl"]) expect(html).toContain(name);
});

test("names the detected export provider",async()=>{
  const {Validation}=await import("./Validation");
  const {AnalysisClient}=await import("../../state/worker");
  const html=renderToStaticMarkup(<Validation client={new AnalysisClient()} report={{issueCount:0,issues:[],files:[],blocked:false,provider:"claude-code",counts:{files:1,conversations:1,nodes:1,sources:1,opaque:0,alternatives:0,duplicates:0}}} acknowledged={false} onAcknowledge={()=>{}} onNext={()=>{}} onReplace={()=>{}} onSource={()=>{}}/>);
  expect(html).toContain("Detected export: Claude Code.");
});
