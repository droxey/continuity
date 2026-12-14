import {renderToStaticMarkup} from "react-dom/server";
import {test,expect} from "vitest";
import {Method} from "./Method";
import {RelationshipControls} from "./Extraction";
test("offers explicit directional relationship controls for two selected items",()=>{
  const html=renderToStaticMarkup(<RelationshipControls chosen={["I1","I2"]} onMark={()=>{}}/>);
  expect(html).toContain("I1");expect(html).toContain("I2");expect(html).toContain("superseded by");expect(html).toContain("contradicts");
});
test("separates rule-based classification from actual Jev assistance",()=>{
  expect(renderToStaticMarkup(<Method/>)).toContain("Local rules");
  expect(renderToStaticMarkup(<Method receipt={{model:"jev-1.14.0",answers:{category:{choice:"knowledge",confidence:0.87}}}}/>)).toContain("87%");
});
test("manual classification is an explicit action and preserves the source",async()=>{
  const {UnclassifiedRow}=await import("./Unclassified").catch(()=>({UnclassifiedRow:null}));
  expect(UnclassifiedRow,"unclassified review control").toBeTruthy();
  const Row=UnclassifiedRow!;
  const html=renderToStaticMarkup(<Row item={{id:"unit-2",text:"Remember the cadence.",role:"user",branch:"active",sourceIds:["s2"]}} category="" onCategoryChange={()=>{}} onClassify={()=>{}} onEvidence={()=>{}} onJev={()=>{}} jev={false}/>);
  expect(html).toContain("Classify item");expect(html).toContain("View evidence");
});
test("Jev fit is shown without treating choice confidence as proof of a category",async()=>{
  const {UnclassifiedRow}=await import("./Unclassified");
  for(const fit of [0.02,0.5,0.98]) {
    const html=renderToStaticMarkup(<UnclassifiedRow item={{id:"unit-2",text:"Remember the cadence.",role:"user",branch:"active",sourceIds:["s2"]}} category="" onCategoryChange={()=>{}} onClassify={()=>{}} onEvidence={()=>{}} onJev={()=>{}} jev={true} receipt={{answers:{category:{choice:"knowledge",confidence:0.99},fits:{noul:fit}}}}/>);
    expect(html).toContain(`${Math.round(fit*100)}%`);
    expect(html).toContain("Review the passage and choose a category manually");
    expect(html).not.toContain("Use Jev suggestion");
    expect(html).not.toContain('<option selected="">knowledge</option>');
  }
  const other=renderToStaticMarkup(<Method receipt={{answers:{category:{choice:"other"},fits:{noul:0.1}}}}/>);
  expect(other).toContain("other");expect(other).toContain("10%");
  expect(renderToStaticMarkup(<Method receipt={{answers:{category:{choice:"knowledge"}}}}/>)).toContain("Fit unavailable");
});
