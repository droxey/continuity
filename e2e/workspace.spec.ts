import {test, expect} from "@playwright/test";
import {createHash, randomUUID} from "node:crypto";

test("failed edits keep their draft available for correction and retry", async ({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Open sample export"}).click();
  await page.getByRole("checkbox",{name:/reviewed the validation/i}).check();
  await page.getByRole("button",{name:"Review privacy"}).click();
  await page.getByRole("button",{name:"Confirm privacy and extract"}).click();
  await page.getByRole("button",{name:"Edit",exact:true}).first().click();
  const dialog=page.getByRole("dialog",{name:"Edit extracted item"});
  const text=dialog.getByLabel("Item text");
  const draft="x".repeat(16001);
  await text.fill(draft);
  await dialog.getByRole("button",{name:"Save edits"}).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(text).toHaveValue(draft);
  await text.fill("A corrected edit.");
  await dialog.getByRole("button",{name:"Save edits"}).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("A corrected edit.")).toBeVisible();
});

test.describe("Jev interaction with a synthetic gateway",()=>{
test.use({serviceWorkers:"block"});
test("a Jev receipt preserves a manual selection and requires an explicit choice", async ({page}) => {
  await page.route("**/api/jev/status", route => route.fulfill({json:{available:true,model:"jev-1.14.0",requiresToken:false}}));
  await page.route("**/api/jev/classify", route => {
    const body=route.request().postData()!;
    const fingerprint=createHash("sha256").update(body).digest("hex");
    return route.fulfill({json:{model:"jev-1.14.0",requestId:null,packetFingerprint:fingerprint,usage:{input_tokens:1,output_tokens:1},answers:{category:{type:"choice",choice:"knowledge",confidence:1,probabilities:{knowledge:1}},fits:{type:"noul",noul:0.1},quality:{type:"score",score:1,confidence:1}}}});
  });
  const payload=[{id:"synthetic",title:"Example",current_node:"m1",mapping:{root:{id:"root",parent:null,children:["m1"],message:null},m1:{id:"m1",parent:"root",children:[],message:{id:"m1",author:{role:"user"},create_time:1700000000,content:{content_type:"text",parts:["The blue widget exists."]}}}}}];
  await page.goto("/");
  await page.getByLabel("Choose export files").setInputFiles({name:"conversations.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(payload))});
  await page.getByRole("checkbox",{name:/reviewed the validation/i}).check();
  await page.getByRole("button",{name:"Review privacy"}).click();
  await page.getByRole("button",{name:"Confirm privacy and extract"}).click();
  await page.getByRole("combobox",{name:"Category",exact:true}).selectOption("Unclassified");
  const row=page.locator("li").filter({hasText:"The blue widget exists."});
  const category=row.getByLabel("Assign category");
  await category.selectOption("tasks");
  await row.getByRole("button",{name:"Preview Jev packet"}).click();
  const dialog=page.getByRole("dialog");
  await dialog.getByRole("checkbox",{name:/permission to share/i}).check();
  await dialog.getByRole("checkbox",{name:/authorize this exact packet/i}).check();
  await dialog.getByRole("button",{name:"Send this packet"}).click();
  await expect(row.getByText(/Fit thresholds have not been validated/)).toBeVisible();
  await expect(category).toHaveValue("tasks");
  await category.selectOption("knowledge");
  await expect(category).toHaveValue("knowledge");
  await row.getByRole("button",{name:"Classify item"}).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("combobox",{name:"Category",exact:true}).selectOption("knowledge");
  await expect(page.getByText("The blue widget exists.")).toBeVisible();
});
});

test("selection survives category changes when linking statements", async ({page}) => {
  const payload=[{id:"links",title:"Links",current_node:"m1",mapping:{root:{id:"root",parent:null,children:["m1"],message:null},m1:{id:"m1",parent:"root",children:[],message:{id:"m1",author:{role:"user"},create_time:1700000000,content:{content_type:"text",parts:["I prefer Python.\n\nAlways use Rust."]}}}}}];
  await page.goto("/");
  await page.getByLabel("Choose export files").setInputFiles({name:"conversations.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(payload))});
  await page.getByRole("checkbox",{name:/reviewed the validation/i}).check();
  await page.getByRole("button",{name:"Review privacy"}).click();
  await page.getByRole("button",{name:"Confirm privacy and extract"}).click();
  await page.getByRole("combobox",{name:"Category",exact:true}).selectOption("preferences");
  await page.locator("li").filter({hasText:"I prefer Python."}).getByRole("checkbox",{name:/select/i}).check();
  await page.getByRole("combobox",{name:"Category",exact:true}).selectOption("instructions");
  await page.locator("li").filter({hasText:"Always use Rust."}).getByRole("checkbox",{name:/select/i}).check();
  await page.getByRole("button",{name:"superseded by"}).click();
  await page.getByRole("combobox",{name:"Category",exact:true}).selectOption("preferences");
  await expect(page.locator("li").filter({hasText:"I prefer Python."}).getByText(/User marked: superseded by/)).toBeVisible();
  async function downloadJSON() {
    await page.getByRole("button",{name:"Preview package"}).click();
    await page.getByLabel("File format").selectOption("json");
    await page.getByRole("checkbox",{name:/reviewed the package/i}).check();
    const pending=page.waitForEvent("download");
    await page.getByRole("button",{name:"Download package"}).click();
    const chunks:Buffer[]=[];
    for await(const chunk of (await (await pending).createReadStream())!) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString());
  }
  const before=await downloadJSON();
  const original=before.items.find((item:{text:string})=>item.text==="I prefer Python.");
  const target=before.items.find((item:{text:string})=>item.text==="Always use Rust.");
  expect(original.relationship).toEqual({kind:"superseded by",targetId:target.id});
  for(const item of [original,target]) {
    expect(item.sourceIds.length).toBeGreaterThan(0);
    for(const id of item.sourceIds) expect(before.sources.some((source:{id:string,text:string})=>source.id===id&&source.text.includes(item.text))).toBe(true);
  }
  await page.getByRole("navigation",{name:"Workflow stages"}).getByRole("button",{name:/Extract/}).click();
  await page.getByRole("combobox",{name:"Category",exact:true}).selectOption("instructions");
  await page.locator("li").filter({hasText:"Always use Rust."}).getByRole("button",{name:"Edit",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"Edit extracted item"});
  await dialog.getByLabel("Item text").fill("Always use Go.");
  await dialog.getByRole("button",{name:"Save edits"}).click();
  await expect(dialog).toBeHidden();
  const after=await downloadJSON();
  expect(after.items.find((item:{text:string})=>item.text==="I prefer Python.").relationship).toBeUndefined();
  expect(after.items.find((item:{text:string})=>item.text==="Always use Go.").edited).toBe(true);
});

test("malformed input can be replaced with the local synthetic sample", async ({page}) => {
  await page.goto("/");
  await page.getByLabel("Choose export files").setInputFiles({
    name: "conversations.json", mimeType: "application/json", buffer: Buffer.from("{")
  });
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", {name: "Open sample export"}).click();
  await expect(page.getByRole("heading", {name: "Validate your export"})).toBeVisible();
});

test("upload, confirm a privacy decision, review a source and download the approved package", async ({page}) => {
  const text = "Please always send the build notes to private@example.invalid.";
  const payload = [{id:"case-a",title:"Sprint",current_node:"m1",mapping:{
    root:{id:"root",parent:null,children:["m1"],message:null},
    m1:{id:"m1",parent:"root",children:[],message:{id:"m1",author:{role:"user"},create_time:1700000000,content:{content_type:"text",parts:[text]}}}
  }}];
  await page.goto("/");
  await page.getByLabel("Choose export files").setInputFiles({
    name:"conversations.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(payload))
  });
  await expect(page.getByRole("heading", {name:"Validate your export"})).toBeVisible();
  await page.getByRole("checkbox", {name:/reviewed the validation/i}).check();
  await page.getByRole("button", {name:"Review privacy"}).click();
  await expect(page.getByRole("heading", {name:"Review privacy"})).toBeVisible();
  await page.getByRole("button",{name:"Confirm privacy and extract"}).click();
  await expect(page.getByRole("heading",{name:"Review extracted items"})).toBeVisible();
  await page.getByRole("button",{name:"View evidence"}).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Preview package"}).click();
  await expect(page.getByRole("heading", {name:"Preview your package"})).toBeVisible();
  await page.getByRole("checkbox",{name:/reviewed the package/i}).check();
  await page.getByLabel("File format").selectOption("json");
  await expect(page.getByRole("button",{name:"Download package"})).toBeDisabled();
  await page.getByRole("checkbox",{name:/reviewed the package/i}).check();
  const pending = page.waitForEvent("download");
  await page.getByRole("button",{name:"Download package"}).click();
  const file = await pending;
  const chunks:Buffer[]=[];
  for await(const chunk of (await file.createReadStream())!) chunks.push(chunk);
  const bytes = Buffer.concat(chunks).toString();
  expect(bytes).not.toContain("private@example.invalid");
  expect(JSON.parse(bytes)).toBeTruthy();
});

test("private upload text stays out of requests and cached shell responses", async ({page,context}) => {
  const marker = `ac05-private-${randomUUID()}@example.invalid`;
  const requests: {url: string; postData: string | null}[] = [];
  context.on("request", request => requests.push({url: request.url(), postData: request.postData()}));
  const payload = [{id:"privacy-cache",title:"Private cache check",current_node:"m1",mapping:{
    root:{id:"root",parent:null,children:["m1"],message:null},
    m1:{id:"m1",parent:"root",children:[],message:{id:"m1",author:{role:"user"},create_time:1700000000,content:{content_type:"text",parts:[`Send private notes to ${marker}.`]}}}
  }}];

  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>(resolve => navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), {once:true}));
    }
  });
  await page.getByLabel("Choose export files").setInputFiles({
    name:"conversations.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(payload))
  });
  await expect(page.getByRole("heading",{name:"Validate your export"})).toBeVisible();
  await page.getByRole("checkbox",{name:/reviewed the validation/i}).check();
  await page.getByRole("button",{name:"Review privacy"}).click();
  await page.getByRole("button",{name:"Confirm privacy and extract"}).click();
  await expect(page.getByRole("heading",{name:"Review extracted items"})).toBeVisible();
  await page.getByRole("button",{name:"View evidence"}).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Preview package"}).click();
  await page.getByLabel("File format").selectOption("json");
  await page.getByRole("checkbox",{name:/reviewed the package/i}).check();
  const pending = page.waitForEvent("download");
  await page.getByRole("button",{name:"Download package"}).click();
  const chunks: Buffer[] = [];
  for await (const chunk of (await (await pending).createReadStream())!) chunks.push(chunk);
  const downloaded = Buffer.concat(chunks).toString();
  expect(downloaded).toContain("Send private notes");
  expect(downloaded).not.toContain(marker);

  expect(requests.filter(request => request.url.includes(marker) || request.postData?.includes(marker))).toEqual([]);
  const cacheEvidence = await page.evaluate(async privateMarker => {
    const names = await caches.keys();
    const leakedResponses: string[] = [];
    let inspectedResponses = 0;
    let hasShellIndex = false;
    for (const name of names) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        if (!response) throw new Error(`Missing cached response for ${request.url}`);
        inspectedResponses++;
        if (name.startsWith("continuity-shell-v1-") && new URL(request.url).pathname === "/index.html") hasShellIndex = true;
        if (new TextDecoder().decode(await response.arrayBuffer()).includes(privateMarker)) leakedResponses.push(request.url);
      }
    }
    return {names, inspectedResponses, hasShellIndex, leakedResponses};
  }, marker);
  expect(cacheEvidence.names.some(name => name.startsWith("continuity-shell-v1-"))).toBe(true);
  expect(cacheEvidence.hasShellIndex).toBe(true);
  expect(cacheEvidence.inspectedResponses).toBeGreaterThan(0);
  expect(cacheEvidence.leakedResponses).toEqual([]);
});

test("mobile layout keeps the import action keyboard accessible and fits its viewport", async ({page})=>{
  await page.setViewportSize({width:360,height:780});
  await page.goto("/");
  const sample = page.getByRole("button",{name:"Open sample export"});
  await sample.focus();
  await expect(sample).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading",{name:"Validate your export"})).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("installed shell reloads and performs sample review offline",async({page,context})=>{
  await page.goto("/");
  await page.evaluate(async()=>{await navigator.serviceWorker.ready; if(!navigator.serviceWorker.controller) await new Promise<void>(resolve=>navigator.serviceWorker.addEventListener("controllerchange",()=>resolve(),{once:true}));});
  await context.setOffline(true);await page.reload();
  await expect(page.getByText("Offline",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Open sample export"}).click();
  await page.getByRole("checkbox",{name:/reviewed the validation/}).check();
  await page.getByRole("button",{name:"Review privacy"}).click();
  await page.getByRole("button",{name:"Confirm privacy and extract"}).click();
  await expect(page.getByText(/device is offline/i)).toBeVisible();
  const names=await page.evaluate(async()=>{const cache=await caches.open((await caches.keys()).find(k=>k.startsWith("continuity-shell-v1-"))!); return (await cache.keys()).map(r=>new URL(r.url).pathname);});
  expect(names.some(path=>path.includes("api/")||path.includes("conversations.json"))).toBe(false);
});

test("large downloads preserve selected text and package-owned references after reset",async({page})=>{
  const texts=Array.from({length:45},(_,i)=>"I prefer the "+i+" edition of "+"evening reading ".repeat(155));
  const records=texts.map((text,i)=>({id:"private-conv-"+i,current_node:"msg",mapping:{
    root:{id:"root",parent:null,children:["msg"],message:null},
    msg:{id:"msg",parent:"root",children:[],message:{id:"message"+i,author:{role:"user"},content:{content_type:"text",parts:[text]}}}
  }}));
  await page.goto("/");
  await page.getByLabel("Choose export files").setInputFiles({name:"conversations.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(records))});
  await page.getByRole("checkbox",{name:/reviewed the validation/i}).check();
  await page.getByRole("button",{name:"Review privacy"}).click();
  await page.getByRole("button",{name:"Confirm privacy and extract"}).click();
  await page.getByRole("button",{name:"Preview package"}).click();
  await page.getByLabel("File format").selectOption("json");
  await page.getByRole("checkbox",{name:/reviewed the package/i}).check();
  const waiting=page.waitForEvent("download");
  await page.getByRole("button",{name:"Download package"}).click();
  const out=await waiting;
  const chunks:Buffer[]=[];
  for await(const bytes of (await out.createReadStream())!) chunks.push(bytes);
  const payload=Buffer.concat(chunks);
  expect(payload.length).toBeGreaterThan(128*1024);
  await page.getByRole("button",{name:"Reset session"}).click();
  await page.getByRole("button",{name:"Clear session"}).click();
  await expect(page.getByRole("heading",{name:"Import your export"})).toBeVisible();
  const data=JSON.parse(payload.toString());
  expect(data.items).toHaveLength(texts.length);
  expect(payload.toString()).not.toContain("private-conv-");
  for(const [i,item] of data.items.entries()){
    expect(item.text).toBe(texts[i].trim());
    expect(data.sources.find((s:{id:string})=>s.id===item.sourceIds[0]).text.trim()).toBe(texts[i].trim());
  }
});

test("keyboard controls on import pass WCAG AA checks",async({page})=>{
  const {default:AxeBuilder}=await import("@axe-core/playwright");
  await page.goto("/");
  await expect(page.getByRole("heading",{name:"Import your export"})).toBeVisible();
  const result=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
  expect(result.violations.map(v=>v.id)).toEqual([]);
});

test("Grok reasoning stays out of the package until the user includes it", async ({page}) => {
  const r=(id:string,parent:string|null,sender:string,message:string,extra={})=>({response:{_id:id,parent_response_id:parent,sender,message,create_time:1700000000,...extra}});
  const payload={conversations:[{conversation:{id:"g1"},responses:[
    r("q",null,"human","We decided to pilot the list in January."),
    r("a","q","assistant","January works.",{thinking_trace:"We decided to compare the March list first."}),
  ]}]};
  await page.goto("/");
  await page.getByLabel("Choose export files").setInputFiles({name:"prod-grok-backend.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(payload))});
  await page.getByRole("checkbox",{name:/reviewed the validation/i}).check();
  await page.getByRole("button",{name:"Review privacy"}).click();
  await page.getByRole("button",{name:"Confirm privacy and extract"}).click();
  await page.getByRole("button",{name:"Preview package"}).click();
  await page.getByLabel("File format").selectOption("json");
  const include=page.getByRole("checkbox",{name:"Include model reasoning"});
  await expect(include).not.toBeChecked();
  await expect(page.getByText(/1 selected item uses the model's thinking traces/)).toBeVisible();
  async function download() {
    await page.getByRole("checkbox",{name:/reviewed the package/i}).check();
    const pending=page.waitForEvent("download");
    await page.getByRole("button",{name:"Download package"}).click();
    const chunks:Buffer[]=[];
    for await(const chunk of (await (await pending).createReadStream())!) chunks.push(chunk);
    return Buffer.concat(chunks).toString();
  }
  expect(await download()).not.toContain("March list");
  await include.check();
  // Changing the choice clears the review acknowledgement.
  await expect(page.getByRole("checkbox",{name:/reviewed the package/i})).not.toBeChecked();
  expect(await download()).toContain("March list");
});
