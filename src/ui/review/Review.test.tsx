import {renderToStaticMarkup} from "react-dom/server";
import {test,expect} from "vitest";
import {Method} from "./Method";
test("separates rule-based classification from actual Jev assistance",()=>{
  expect(renderToStaticMarkup(<Method/>)).toContain("Local rules");
  expect(renderToStaticMarkup(<Method receipt={{model:"jev-1.14.0",answers:{category:{choice:"knowledge",confidence:0.87}}}}/>)).toContain("87%");
});
test("manual classification is an explicit action and preserves the source",async()=>{
  const {UnclassifiedRow}=await import("./Unclassified").catch(()=>({UnclassifiedRow:null}));
  expect(UnclassifiedRow,"unclassified review control").toBeTruthy();
  const Row=UnclassifiedRow!;
  const html=renderToStaticMarkup(<Row item={{id:"unit-2",text:"Remember the cadence.",role:"user",branch:"active",sourceIds:["s2"]}} onClassify={()=>{}} onEvidence={()=>{}} onJev={()=>{}} jev={false}/>);
  expect(html).toContain("Classify item");expect(html).toContain("View evidence");
});
