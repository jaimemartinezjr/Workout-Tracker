import {useEffect,useState} from "react";
import type {LiftHistoryPoint} from "./progressApi";
import {getWorkout,type WorkoutListItem} from "./workoutsApi";
import {localWeekStart} from "./progressOverview";
import {calendarDays,shiftWeek,strengthAnalytics,weeklyMileage,workoutCsv,suggestWeek} from "./trainingTools";
import "./trainingPanel.css";
import CoachPanel from "./CoachPanel";
type Props={accountId?:string;workouts:WorkoutListItem[];getToken:()=>Promise<string|null>;liftHistory:LiftHistoryPoint[];historyAvailable:boolean;listAvailable:boolean;weightUnit:"kg"|"lb";distanceUnit:"km"|"mi"};
export default function TrainingPanel({accountId,workouts,getToken,liftHistory,historyAvailable,listAvailable,weightUnit,distanceUnit}:Props) {
  const [week,setWeek]=useState(()=>localWeekStart());
  const [plans,setPlans]=useState<Record<string,string>>({});
  const [goal,setGoal]=useState<"strength"|"balanced"|"running">("balanced");
  const [readiness,setReadiness]=useState<"normal"|"low">("normal");
  const [strengthDays,setStrengthDays]=useState("auto");
  const [runningDays,setRunningDays]=useState("auto");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [loaded,setLoaded]=useState(false);
  const [aiAvailable,setAiAvailable]=useState(false);
  const [aiBusy,setAiBusy]=useState(false);
  const [coachRefresh,setCoachRefresh]=useState(0);
  const [proposal,setProposal]=useState<{week:string;days:string[]}|null>(null);
  useEffect(()=>{
    let current=true;
    if(accountId)void (async()=>{
      try{
        const token=await getToken();
        const response=await fetch("/api/coach",{headers:token?{Authorization:"Bearer "+token}:{}});
        const payload=await response.json() as {available?:boolean};
        if(current)setAiAvailable(response.ok&&payload.available===true);
      }catch{if(current)setAiAvailable(false);}
    })();
    return ()=>{current=false;};
  },[accountId,getToken]);
  const key=accountId?"stride-plans-v1:"+accountId:null;
  const preferenceKey=accountId?"stride-ai-frequency-v1:"+accountId:null;
  useEffect(()=>{try{const p=preferenceKey?JSON.parse(localStorage.getItem(preferenceKey)??"{}"):{};setStrengthDays(["auto","1","2","3","4"].includes(p.strength)?p.strength:"auto");setRunningDays(["auto","0","1","2","3","4"].includes(p.running)?p.running:"auto");}catch{setStrengthDays("auto");setRunningDays("auto");}},[preferenceKey]);
  const saveFrequency=(strength:string,running:string)=>{setStrengthDays(strength);setRunningDays(running);if(preferenceKey)try{localStorage.setItem(preferenceKey,JSON.stringify({strength,running}));}catch{setError("Training preferences could not be saved on this device.");}};
  const frequencyValid=strengthDays==="auto"||runningDays==="auto"||Number(strengthDays)+Number(runningDays)<=6;
  useEffect(()=>{try{setPlans(key?JSON.parse(localStorage.getItem(key)??"{}"):{});}catch{setPlans({});}setLoaded(true);},[key]);
  const savePlans=(next:Record<string,string>)=>{setPlans(next);if(key)try{localStorage.setItem(key,JSON.stringify(next));}catch{setError("Calendar could not be saved on this device.");}};
  const days=calendarDays(week), end=days[6];
  const analytics=strengthAnalytics(liftHistory,week,end), factor=weightUnit==="lb"?1/0.45359237:1;
  const mileage=weeklyMileage(workouts,week,end)*(distanceUnit==="mi"?1/1.609344:1);
  const exportData=async()=>{setBusy(true);setError("");try{
    const details=[];for(const w of workouts)details.push(await getWorkout(getToken,w.id));
    const url=URL.createObjectURL(new Blob([workoutCsv(details)],{type:"text/csv;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download="stride-workouts.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch{setError("Export failed. No partial export was downloaded.");}finally{setBusy(false);}};
  const generate=()=>{if(days.some(d=>plans[d]?.trim())&&!window.confirm("Replace this week's existing plans?"))return;
    const suggested=suggestWeek(liftHistory,workouts,week,goal,readiness);
    savePlans({...plans,...Object.fromEntries(days.map((d,i)=>[d,suggested[i]]))});
  };
  const requestAI=async()=>{
    if(!aiAvailable||aiBusy||!historyAvailable||!listAvailable||!frequencyValid)return;
    if(!window.confirm("Send recent workout sets, run distances/pace, goals, units, selected week, goal, readiness and training frequency to OpenAI? Your notes, email, and account ID are not included. This uses one coaching allowance, even if the request fails."))return;
    setAiBusy(true);setError("");setProposal(null);
    try{
      const token=await getToken();
      const response=await fetch("/api/coach/weekly",{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify({goal,readiness,week_start:week,...(strengthDays==="auto"?{}:{strength_days:Number(strengthDays)}),...(runningDays==="auto"?{}:{running_days:Number(runningDays)}),consent:true})});
      const result=await response.json() as {days?:string[];error?:string};
      if(!response.ok||!Array.isArray(result.days)||result.days.length!==7||!result.days.every(d=>typeof d==="string"))throw Error(result.error??"AI planning failed.");
      setProposal({week,days:result.days});
    }catch(e){setError(e instanceof Error?e.message:"AI planning failed.");}finally{setAiBusy(false);setCoachRefresh(k=>k+1);}
  };
  const applyProposal=()=>{
    if(!proposal||proposal.week!==week)return;
    if(days.some(d=>plans[d]?.trim())&&!window.confirm("Replace this week's existing plans with the reviewed AI proposal?"))return;
    savePlans({...plans,...Object.fromEntries(days.map((d,i)=>[d,proposal.days[i]]))});
    setProposal(null);
  };
  return <section className="training-panel" aria-label="Training tools">
    <header><div><span className="workouts-overline">TRAINING TOOLS</span><h2>Plan &amp; measure</h2></div><button type="button" className="workouts-button workouts-button-quiet" disabled={busy||!listAvailable} onClick={()=>void exportData()}>{busy?"Exporting…":"Export workout CSV"}</button></header>
    {error&&<p role="alert">{error}</p>}
    <CoachPanel getToken={getToken} refreshKey={coachRefresh}/>
    <details><summary>Weekly analytics and personal records</summary>
      {(!historyAvailable||!listAvailable)&&<p role="status">Some history is still loading or unavailable; totals may be incomplete.</p>}
      <div className="training-stats"><span>Sets <strong>{analytics.sets}</strong></span><span>Lift volume <strong>{Math.round(analytics.volume*factor).toLocaleString()} {weightUnit}</strong></span><span>Run distance <strong>{mileage.toFixed(2)} {distanceUnit}</strong></span></div>
      <p>All-time records (estimated 1RM uses Epley for sets of 2–10 reps; estimates are not prescriptions).</p>
      <div className="training-records">{analytics.prs.map(p=><div key={p.name}><strong>{p.name}</strong><span>Best {Number((p.weight*factor).toFixed(2))} {weightUnit} · e1RM {p.estimated?Number((p.estimated*factor).toFixed(1)):"—"} {weightUnit}</span></div>)}</div>
    </details>
    <details><summary>Weekly training calendar</summary>
      <div className="training-week"><button type="button" onClick={()=>setWeek(shiftWeek(week,-1))}>Previous week</button><strong>{week} – {end}</strong><button type="button" onClick={()=>setWeek(shiftWeek(week,1))}>Next week</button></div>
      <div className="training-days">{days.map(d=><label key={d}><strong>{d}</strong><textarea rows={Math.max(4,Math.min(10,Math.ceil((plans[d]?.length??0)/30)+1))} maxLength={2000} value={plans[d]??""} onChange={e=>savePlans({...plans,[d]:e.target.value})} placeholder="Plan a session"/><small>{workouts.filter(w=>w.performed_on.slice(0,10)===d).map(w=>w.title).join(" · ")||"No logged sessions"}</small></label>)}</div>
      <p>Plans are stored on this browser only; completed sessions use your existing account history.</p>
      <div className="training-planner"><h3>Training plan assistant</h3><label>Goal <select value={goal} onChange={e=>setGoal(e.target.value as typeof goal)}><option value="balanced">Balanced</option><option value="strength">Strength</option><option value="running">Running</option></select></label><label>Readiness <select value={readiness} onChange={e=>setReadiness(e.target.value as typeof readiness)}><option value="normal">Normal</option><option value="low">Reduced workload</option></select></label><button type="button" className="workouts-button workouts-button-primary" disabled={!loaded||!historyAvailable||!listAvailable} onClick={generate}>Suggest week</button><label>AI strength days <select value={strengthDays} onChange={e=>saveFrequency(e.target.value,runningDays)}>{["auto","1","2","3","4"].map(v=><option key={v} value={v}>{v==="auto"?"Auto":v}</option>)}</select></label><label>AI running days <select value={runningDays} onChange={e=>saveFrequency(strengthDays,e.target.value)}>{["auto","0","1","2","3","4"].map(v=><option key={v} value={v}>{v==="auto"?"Auto":v}</option>)}</select></label><button type="button" className="workouts-button workouts-button-quiet" disabled={!aiAvailable||aiBusy||!historyAvailable||!listAvailable||!frequencyValid} onClick={()=>void requestAI()}>{aiBusy?"Generating…":"Generate with AI"}</button><p>AI plan for {week} – {end}. Frequency preferences are stored on this browser; Auto uses available history. {!frequencyValid?"Select at most six total training days to leave a rest day.":""}</p><p>Uses recent logged lifts and runs. Review all suggestions, keep effort comfortable when recovery is limited, and stop if an exercise causes pain. {aiAvailable?"AI proposals are optional and must be reviewed before applying.":"AI requires an enabled coach membership; rule-based suggestions work without an API key."}</p></div>
      {proposal&&<section aria-label="AI plan preview"><h3>Review AI proposal for {proposal.week}</h3><p>AI can make mistakes. Compare each day with your recent training and reduce or skip work if needed.</p>{calendarDays(proposal.week).map((d,i)=><label key={d} className="training-proposal-day"><strong>{d}</strong><textarea maxLength={1200} rows={3} value={proposal.days[i]} onChange={e=>setProposal({...proposal,days:proposal.days.map((p,j)=>i===j?e.target.value:p)})}/></label>)}<button type="button" disabled={week!==proposal.week} className="workouts-button workouts-button-primary" onClick={applyProposal}>Apply reviewed plan</button> <button type="button" className="workouts-button workouts-button-quiet" onClick={()=>setProposal(null)}>Discard proposal</button></section>}
    </details>
  </section>;
}
