import assert from "node:assert/strict";
import {once} from "node:events";
import {test} from "node:test";
import express from "express";
import {createPlannerRouter} from "./planner.js";

test("AI planner is authenticated, allowlisted, validated and rate limited",async()=>{
  let calls=0;
  const app=express();app.use(express.json());
  app.use("/api/planner",createPlannerRouter(r=>r.header("x-test-user")??null,{apiKey:"test-not-real",model:"test",allowedUsers:new Set(["owner"])},async input=>{calls++;return input.sessions;}));
  const server=app.listen(0,"127.0.0.1");await once(server,"listening");
  const address=server.address();assert.ok(address&&typeof address!=="string");
  const url="http://127.0.0.1:"+address.port+"/api/planner";
  const data={goal:"balanced",readiness:"normal",sessions:Array(7).fill("Rest or easy walk")};
  const post=(user:string,body:unknown)=>fetch(url,{method:"POST",headers:{"Content-Type":"application/json",...(user?{"x-test-user":user}:{})},body:JSON.stringify(body)});
  try {
    assert.equal((await post("",data)).status,401);
    assert.equal((await post("other",data)).status,403);
    assert.equal((await post("owner",{...data,sessions:["invalid"]})).status,400);
    assert.equal(calls,0);
    const r=await post("owner",data);assert.equal(r.status,200);assert.deepEqual((await r.json()).days,data.sessions);
    assert.equal((await post("owner",data)).status,429);assert.equal(calls,1);
  }finally{server.close();await once(server,"close");}
});
