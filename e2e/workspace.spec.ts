import {test, expect} from "@playwright/test";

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
