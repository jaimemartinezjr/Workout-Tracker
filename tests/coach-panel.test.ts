import assert from "node:assert/strict";
import {test} from "node:test";
import {chromium} from "@playwright/test";
import {createServer} from "vite";
test("coach immediately displays questions and keeps refusal visible when status refresh fails",async()=>{
  const vite=await createServer({server:{host:"127.0.0.1",port:0,strictPort:false}});
  let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined;
  try{
    await vite.listen();const addr=vite.httpServer?.address();assert.ok(addr&&typeof addr!=="string");
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH??"/repl/tools/bin/chromium",args:["--no-sandbox"]});
    const page=await browser.newPage({viewport:{width:360,height:800}});
    let submitted=false;let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});
    await page.route("**/api/coach",route=>route.fulfill({status:submitted?503:200,contentType:"application/json",body:JSON.stringify(submitted?{error:"Status unavailable"}:{available:true,owner:false,tier:"premium",limit:500,remaining:500,period:"UTC month",dailyLimit:50,dailyRemaining:50})}));
    await page.route("**/api/coach/chat",async route=>{submitted=true;await gate;await route.fulfill({status:422,contentType:"application/json",body:JSON.stringify({error:"Fitness questions only."})});});
    await page.goto("http://127.0.0.1:"+addr.port+"/tests/coach-panel.html");
    await page.getByText("Stride AI Coach",{exact:true}).click();
    const q="Write a college essay";
    await page.getByLabel("Ask about your training").fill(q);
    await page.getByRole("checkbox").check();
    await page.getByRole("button",{name:"Ask coach"}).click();
    const log=page.getByRole("log",{name:"Coaching conversation"});
    await log.getByText(q,{exact:true}).waitFor();
    await log.getByText("Processing your question and reviewing the answer…").waitFor();
    release();
    await log.getByText("Fitness questions only.",{exact:true}).waitFor();
    await page.getByRole("alert").getByText("Could not refresh coaching access.",{exact:false}).waitFor();
    assert.equal(await log.getByText(q,{exact:true}).count(),1);
    await page.getByRole("button",{name:"Clear chat"}).click();
    assert.equal(await log.getByText(q,{exact:true}).count(),0);
  }finally{await browser?.close();await vite.close();}
});

test("owner can load and refresh accounts with chat present and sees loading and auth feedback",async()=>{
  const vite=await createServer({server:{host:"127.0.0.1",port:0,strictPort:false}});
  let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined;
  try{
    await vite.listen();const addr=vite.httpServer?.address();assert.ok(addr&&typeof addr!=="string");
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH??"/repl/tools/bin/chromium",args:["--no-sandbox"]});
    const page=await browser.newPage({viewport:{width:900,height:850}});
    const status={available:true,owner:true,tier:"owner",limit:1500,remaining:1499,period:"UTC month",dailyLimit:150,dailyRemaining:149};
    await page.route("**/api/coach",route=>route.fulfill({status:200,json:status}));
    await page.route("**/api/coach/chat",route=>route.fulfill({status:200,json:{answer:"Try an easy session.",days:[]}}));
    let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});let requests=0;
    await page.route("**/api/coach/admin?*",async route=>{
      requests++;if(requests===1)await gate;
      await route.fulfill(requests===3?{status:401,json:{error:"Sign in first."}}:{status:200,json:{users:[],next:null,enabled:true,global:{month:1,day:1,reserved_tokens:40000},globalLimits:{monthly:500,daily:150,reservedTokens:20000000,budgetCents:500},budgetUsedCents:1,estimatedUsd:.001}});
    });
    await page.goto("http://127.0.0.1:"+addr.port+"/tests/coach-panel.html");
    await page.getByText("Stride AI Coach",{exact:true}).click();
    await page.getByLabel("Ask about your training").fill("Plan my next workout");
    await page.getByRole("checkbox").check();await page.getByRole("button",{name:"Ask coach"}).click();
    const log=page.getByRole("log",{name:"Coaching conversation"});
    await log.getByText("Try an easy session.").waitFor();
    await page.getByRole("button",{name:"Load / refresh accounts"}).click();
    await page.getByRole("button",{name:"Loading accounts…"}).waitFor();
    assert.equal(await page.getByRole("button",{name:"Loading accounts…"}).isDisabled(),true);
    release();await page.getByText("Estimated provider cost:",{exact:false}).waitFor();
    await page.getByRole("button",{name:"Load / refresh accounts"}).click();
    await page.getByRole("button",{name:"Load / refresh accounts"}).waitFor();
    await page.getByRole("button",{name:"Load / refresh accounts"}).click();
    await page.getByRole("alert").getByText("Session could not be verified.",{exact:false}).waitFor();
    assert.equal(await log.getByText("Try an easy session.").count(),1);
    assert.equal(requests,3);
  }finally{await browser?.close();await vite.close();}
});
