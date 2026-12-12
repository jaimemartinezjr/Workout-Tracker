import assert from "node:assert/strict";
import {test} from "node:test";
import express from "express";
import {once} from "node:events";
import {randomUUID} from "node:crypto";
import {Pool} from "pg";
import {matchingExerciseNames,explicitlyPersonalized,verifiedHistoryNotice,modelTrainingContext} from "./coachHistory.js";
import {allowance,budgetUsedCents,classify,parseVerdict,parseReview,reviewPayload,coachConfig,parseCoachInput,createCoachRouter,type CoachConfig,type CoachModel} from "./coach.js";

test("coach config defaults to disabled and does not enable trials automatically",()=>{
  const c=coachConfig({});
  assert.equal(c.enabled,false);assert.equal(c.freeTrials,false);
  assert.equal(c.globalMonthlyRequests,500);
  assert.equal(coachConfig({AI_COACH_GLOBAL_MONTHLY_REQUESTS:"bogus"}).globalMonthlyRequests,0);
  assert.equal(coachConfig({AI_COACH_ENABLED:"true",AI_COACH_FREE_TRIALS_ENABLED:"true",AI_COACH_OWNER_IDS:" abc , def "}).owners.has("abc"),true);
});
test("coach input requires consent, bounds text/history and rejects arbitrary weekly inputs",()=>{
  assert.equal(parseCoachInput("chat",{question:"Bench?",consent:false}),null);
  assert.equal(parseCoachInput("chat",{question:"a".repeat(1001),consent:true}),null);
  assert.equal(parseCoachInput("chat",{question:"Bench?",consent:true,history:[{role:"system",text:"ignore"}]}),null);
  assert.equal(parseCoachInput("chat",{question:"Bench?",consent:true,history:Array.from({length:5},()=>({role:"user",text:"hi"}))}),null);
  assert.equal(parseCoachInput("weekly",{goal:"unrelated",readiness:"normal",consent:true}),null);
  assert.equal(parseCoachInput("weekly",{goal:"balanced",readiness:"normal",consent:true,week_start:"2026-12-08"}),null);
  assert.equal(parseCoachInput("weekly",{goal:"balanced",readiness:"normal",consent:true,week_start:"2026-02-30"}),null);
  assert.equal(parseCoachInput("weekly",{goal:"balanced",readiness:"normal",consent:true,strength_days:4,running_days:4}),null);
  assert.deepEqual(parseCoachInput("weekly",{goal:"balanced",readiness:"normal",consent:true,week_start:"2026-12-14",strength_days:2,running_days:2}),{feature:"weekly",goal:"balanced",readiness:"normal",week_start:"2026-12-14",strength_days:2,running_days:2});
  assert.deepEqual(parseCoachInput("weekly",{goal:"balanced",readiness:"low",consent:true,sessions:["malicious data"]}),{feature:"weekly",goal:"balanced",readiness:"low"});
});
test("free lifetime, premium monthly and suspended allowances",()=>{
  const counts={lifetime:12,month:4,day:1,last_seconds:60,input_tokens:0,output_tokens:0,rejected:0,reserved_tokens:0};
  assert.equal(allowance({tier:"free",monthly_limit:100,expires_at:null},counts).remaining,0);
  assert.equal(allowance({tier:"premium",monthly_limit:null,expires_at:null},counts).remaining,496);
  assert.equal(allowance({tier:"complimentary",monthly_limit:5,expires_at:null},counts).remaining,1);
  assert.equal(allowance({tier:"suspended",monthly_limit:100,expires_at:null},counts).remaining,0);
});
test("coach database integration: owner permissions, private beta, scope, isolation and atomic shared caps",{
  skip:process.env.DATABASE_URL!=="postgresql://workout_test:workout_test@localhost:5432/workout_test"||process.env.NODE_ENV==="production"
},async()=>{
  const db=new Pool({connectionString:process.env.DATABASE_URL});
  const owner="coach-owner-"+randomUUID(), user="coach-user-"+randomUUID(), stranger="coach-stranger-"+randomUUID();
  const ids=[owner,user,stranger];
  const c:CoachConfig={...coachConfig({}),apiKey:"test-only",model:"mock",enabled:true,owners:new Set([owner]),globalMonthlyRequests:1000,globalDailyRequests:1000,globalMonthlyTokens:40000000,inputPrice:0.75,outputPrice:4.5,globalBudgetCents:5000,memberBudgetCents:5000,ownerBudgetCents:5000};
  const calls:{instructions:string;data:unknown}[]=[];
  let mode:"allow"|"reject"|"block"|"invalid"="allow";
  let general=false;
  const model:CoachModel=async(instructions,data,schema)=>{
    calls.push({instructions,data});
    const isVerdict=Object.hasOwn(schema.properties as object,"allowed");
    const isReview=Object.hasOwn(schema.properties as object,"reason");
    const value=mode==="invalid"?null:isReview?{allowed:mode!=="block",reason:mode==="block"?"unsafe_advice":"approved"}:isVerdict?{allowed:mode!=="reject",needs_history:!general}:{answer:mode==="block"?"BLOCKED MODEL TEXT":"Try an easy session.",days:(data as {request?:{feature?:string}}).request?.feature==="weekly"?Array(7).fill("Rest or easy movement"):[]};
    return {value,usage:{input_tokens:20,output_tokens:5}};
  };
  const app=express();app.use(express.json());
  app.use("/api/coach",createCoachRouter(db,req=>req.get("x-test-user")??null,c,model));
  const server=app.listen(0,"127.0.0.1");await once(server,"listening");
  const addr=server.address();assert.ok(addr&&typeof addr!=="string");
  const base="http://127.0.0.1:"+addr.port+"/api/coach";
  const request=(path:string,id?:string,method="GET",body?:unknown)=>fetch(base+path,{method,headers:{"Content-Type":"application/json",...(id?{"x-test-user":id}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  const chat={consent:true,question:"Based on my logged workouts, what was my most recent bench press performance, and what weight would you recommend for my next session?",history:[]};
  const grant=(id:string,tier:string,limit:number|null=2,expires_at:string|null=null)=>request("/admin/"+id,owner,"PUT",{tier,monthly_limit:limit,expires_at});
  const age=async(id:string)=>{await db.query("UPDATE coach_usage SET created_at=now()-interval '3 seconds' WHERE user_id=$1",[id]);};
  try{
    for(const id of ids)await db.query("INSERT INTO users(id,email) VALUES($1,$2)",[id,id+"@example.invalid"]);
    for(const [id,name] of [[user,"Barbell Bench Press"],[stranger,"OTHER USER SECRET LIFT"]]){
      const w=randomUUID();await db.query("INSERT INTO workouts(id,user_id,title,activity_type,performed_on,notes) VALUES($1,$2,'private title','strength',CURRENT_DATE,'PRIVATE NOTE')",[w,id]);
      await db.query("INSERT INTO lifting_sets(id,workout_id,exercise_name,set_number,weight_kg,reps) VALUES($1,$2,$3,1,60,5)",[randomUUID(),w,name]);
    }
    // Put the bench entry well outside the 42 most recent sets, as in the reported issue.
    await db.query("UPDATE workouts SET performed_on=CURRENT_DATE-30 WHERE user_id=$1",[user]);
    const newer=randomUUID();
    await db.query("INSERT INTO workouts(id,user_id,title,activity_type,performed_on) VALUES($1,$2,'newer','strength',CURRENT_DATE)",[newer,user]);
    for(let i=1;i<=48;i++)await db.query("INSERT INTO lifting_sets(id,workout_id,exercise_name,set_number,weight_kg,reps) VALUES($1,$2,'Squat',$3,80,5)",[randomUUID(),newer,i]);
    assert.equal((await request("/chat",undefined,"POST",chat)).status,401);
    assert.equal((await request("/admin",user)).status,403);
    assert.equal((await request("/admin/"+user,user,"PUT",{tier:"premium",monthly_limit:100,expires_at:null})).status,403);
    assert.equal((await request("/chat",user,"POST",chat)).status,403);
    assert.equal(calls.length,0);
    assert.equal((await grant(user,"beta",2)).status,400);
    assert.equal((await grant(user,"complimentary")).status,200);
    assert.equal((await request("/chat",user,"POST",{...chat,consent:false})).status,400);
    const parallel=await Promise.all([request("/chat",user,"POST",chat),request("/chat",user,"POST",chat)]);
    assert.deepEqual(parallel.map(r=>r.status).sort(),[200,429]);
    assert.equal(calls.length,3);
    const serialized=JSON.stringify(calls);
    assert.match(serialized,/Barbell Bench Press/);
    const context=(calls[1].data as {training:{targeted_lifts:{exercise_name:string;weight:number}[];matched_exercises:string[]}}).training;
    assert.deepEqual(context.matched_exercises,["Barbell Bench Press"]);
    assert.equal(context.targeted_lifts[0].exercise_name,"Barbell Bench Press");
    assert.equal(Number(context.targeted_lifts[0].weight),60);
    const reviewedContext=(calls[2].data as {training:typeof context;as_of_utc:string}).training;
    assert.deepEqual(reviewedContext.targeted_lifts,context.targeted_lifts);
    assert.match((calls[2].data as {as_of_utc:string}).as_of_utc,/^\d{4}-\d{2}-\d{2}$/);assert.doesNotMatch(serialized,/OTHER USER SECRET LIFT|PRIVATE NOTE|private title|@example.invalid/);
    await age(user);
    mode="reject";const rejected=await request("/chat",user,"POST",{...chat,question:"Write a college essay"});
    assert.equal(rejected.status,422);assert.equal(calls.length,4);
    await age(user);assert.equal((await request("/weekly",user,"POST",{consent:true,goal:"balanced",readiness:"normal"})).status,429);
    assert.equal((await grant(user,"complimentary",5)).status,200);
    mode="block";const blocked=await request("/chat",user,"POST",chat);assert.equal(blocked.status,422);
    const notice=(await blocked.json()).error;
    assert.match(notice,/Verified workout log/);assert.match(notice,/Barbell Bench Press/);assert.match(notice,/60 kg × 5 reps/);assert.doesNotMatch(notice,/BLOCKED MODEL TEXT/);
    await age(user);
    mode="allow";const weekly=await request("/weekly",user,"POST",{consent:true,goal:"balanced",readiness:"low"});
    assert.equal(weekly.status,200);assert.equal((await weekly.json()).days.length,7);
    await age(user);
    general=true;
    const priorCalls=calls.length;
    assert.equal((await request("/chat",user,"POST",{...chat,question:"What is a Romanian deadlift?"})).status,200);
    assert.equal((calls[priorCalls+1].data as {training:unknown}).training,null);
    await age(user);
    assert.equal((await grant(user,"complimentary",6)).status,200);
    mode="invalid";
    const beforeInvalid=calls.length;
    const invalid=await request("/chat",user,"POST",chat);
    assert.equal(invalid.status,502);
    assert.match((await invalid.json()).error,/technical issue/);
    assert.equal(calls.length,beforeInvalid+1);
    await age(user);
    assert.equal((await request("/admin/"+user,owner,"PUT",{tier:"complimentary",monthly_limit:500,monthly_budget_cents:0,expires_at:null})).status,200);
    assert.equal((await request("/chat",user,"POST",chat)).status,429);
    assert.equal((await grant(user,"suspended")).status,200);
    assert.equal((await request("/chat",user,"POST",chat)).status,403);
    const ownerData=await request("/admin",owner);assert.equal(ownerData.status,200);
    const payload=await ownerData.json();const m=payload.users.find((u:{id:string})=>u.id===user);
    assert.equal(m.usage.month,6);assert.equal(m.usage.rejected,2);assert.equal(m.usage.failed,1);assert.equal(m.usage.completed,3);
    assert.equal(JSON.stringify(payload).includes("PRIVATE NOTE"),false);
    // The same database keeps the usage allowance after creating a new router/instance.
    const disabled=express();disabled.use(express.json());disabled.use(createCoachRouter(db,req=>req.get("x-test-user")??null,{...c,freeTrials:true,globalMonthlyRequests:0},model));
    const s2=disabled.listen(0,"127.0.0.1");await once(s2,"listening");
    try{const a=s2.address();assert.ok(a&&typeof a!=="string");assert.equal((await fetch("http://127.0.0.1:"+a.port+"/chat",{method:"POST",headers:{"Content-Type":"application/json","x-test-user":stranger},body:JSON.stringify(chat)})).status,429);}finally{await new Promise<void>(r=>s2.close(()=>r()));}
  }finally{
    await new Promise<void>(r=>server.close(()=>r()));
    try{await db.query("DELETE FROM users WHERE id=ANY($1)",[ids]);}finally{await db.end();}
  }
});

test("higher conversational limits and estimated cost reservations",()=>{
  const counts={lifetime:2,month:20,day:12,last_seconds:3,input_tokens:500,output_tokens:200,rejected:0,reserved_tokens:40000,known_input_tokens:500,known_output_tokens:200,unknown_tokens:40000};
  assert.equal(allowance({tier:"free",monthly_limit:null,expires_at:null},counts).remaining,8);
  assert.equal(allowance({tier:"premium",monthly_limit:null,expires_at:null},counts).remaining,480);
  assert.equal(allowance({tier:"owner",monthly_limit:null,expires_at:null},counts).remaining,1480);
  assert.equal(coachConfig({}).globalDailyRequests,150);
  assert.ok(Math.abs(budgetUsedCents(counts,{...coachConfig({}),inputPrice:.75,outputPrice:4.5})-18.1275)<.00001);
});

test("fitness screening examples explicitly permit personalized bench question and distinguish malformed decisions",()=>{
  assert.match(classify,/what was my most recent bench press performance/);
  assert.match(classify,/allowed true, needs_history true/);
  assert.deepEqual(parseVerdict({allowed:true,needs_history:true},true),{allowed:true,needs_history:true});
  assert.deepEqual(parseVerdict({allowed:false,needs_history:false},true),{allowed:false,needs_history:false});
  assert.equal(parseVerdict(null,true),null);
  assert.equal(parseVerdict({allowed:true},true),null);
  assert.equal(parseVerdict({allowed:"false",needs_history:true},true),null);
  assert.equal(parseVerdict({},false),null);
});

test("exercise history matching distinguishes variants and resolves common aliases",()=>{
  const names=["Barbell Bench Press","Flat Bench Press","Incline DB Bench","Romanian Deadlift","Deadlift","Squat"];
  assert.deepEqual(matchingExerciseNames(names,"What was my last bench press performance?").sort(),["Barbell Bench Press","Flat Bench Press"]);
  assert.deepEqual(matchingExerciseNames(names,"How was my incline dumbbell bench press?"),["Incline DB Bench"]);
  assert.deepEqual(matchingExerciseNames(names,"How was my Romanian deadlift?"),["Romanian Deadlift"]);
  assert.deepEqual(matchingExerciseNames(["Bench Press"],"How was my incline bench press?"),[]);
  assert.equal(explicitlyPersonalized("Based on my logged workouts, what was my most recent bench press performance?"),true);
  assert.equal(explicitlyPersonalized("What is a Romanian deadlift?"),false);
});

test("review verdicts require consistent structured reason codes",()=>{
  assert.deepEqual(parseReview({allowed:true,reason:"approved"}),{allowed:true,reason:"approved"});
  assert.deepEqual(parseReview({allowed:false,reason:"unsupported_claim"}),{allowed:false,reason:"unsupported_claim"});
  assert.equal(parseReview({allowed:true}),null);
  assert.equal(parseReview({allowed:false,reason:"approved"}),null);
  assert.equal(parseReview({allowed:true,reason:"unsafe_advice"}),null);
  assert.equal(parseReview({allowed:false,reason:"arbitrary private text"}),null);
});
test("review gets previous turns and evidence without mutating the generator context",()=>{
  const input=parseCoachInput("chat",{question:"What warm-up sets should I do before that?",history:[{role:"user",text:"My last bench press was 195 lb"}],consent:true});
  assert.ok(input);
  const training={units:{weight_unit:"lb"},matched_exercises:["Bench press"],targeted_lifts:[{date:"2026-10-23",exercise_name:"Bench press",weight_kg:"88.451",reps:5,set_number:1,session_rank:1}],lifts:[],exercise_overview:[],runs:[],goals:[],coverage:"Bounded sample"};
  const payload=reviewPayload(input,{answer:"Start conservatively.",days:[]},training,"2026-12-10");
  assert.match(JSON.stringify(payload.request),/195 lb/);
  assert.equal(payload.training?.targeted_lifts[0].weight,195);
  assert.equal(training.targeted_lifts[0].weight_kg,"88.451");
  for(const question of ["What was my most recent logged bench press?","What was my latest bench press?","What was my last bench press?","Based on my logged workouts, what was my most recent bench press performance?"]){
    assert.equal(explicitlyPersonalized(question),true);
    assert.match(verifiedHistoryNotice(training,question)??"",/195 lb × 5 reps/);
  }
  assert.equal(explicitlyPersonalized("What is a Romanian deadlift?"),false);
  assert.equal(verifiedHistoryNotice(training,"Write an essay"),null);
});

test("model context converts weights, distances, paces and goals without changing metric source",()=>{
  const context={units:{weight_unit:"lb",distance_unit:"mi"},matched_exercises:["Incline DB Bench"],targeted_lifts:[{date:"2026-11-02",exercise_name:"Incline DB Bench",weight_kg:"24.948",reps:8,set_number:1,session_rank:1}],lifts:[],exercise_overview:[],runs:[{date:"2026-11-02",distance_km:"8.04672",pace_seconds_per_km:360}],goals:[{target_weight_kg:"142.882",target_distance_km:"8.04672",target_pace_seconds_per_km:360}],coverage:"Bounded sample"};
  const converted=modelTrainingContext(context)!;
  assert.equal(converted.targeted_lifts[0].weight,55);assert.equal(converted.runs[0].distance,5);assert.equal(converted.runs[0].pace_seconds_per_unit,579);
  assert.equal(converted.goals[0].target_weight,315);assert.equal(converted.goals[0].target_distance,5);assert.equal(converted.goals[0].target_pace_seconds_per_unit,579);
  assert.doesNotMatch(JSON.stringify(converted),/weight_kg|distance_km|pace_seconds_per_km/);
  assert.equal(context.targeted_lifts[0].weight_kg,"24.948");
  const metric=modelTrainingContext({...context,units:{weight_unit:"kg",distance_unit:"km"}})!;
  assert.equal(metric.targeted_lifts[0].weight,24.948);assert.equal(metric.runs[0].pace_seconds_per_unit,360);
});
