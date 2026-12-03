import {useEffect,useState} from "react";
import type {LiftHistoryPoint} from "./progressApi";
import {getWorkout,type WorkoutListItem} from "./workoutsApi";
import {localWeekStart} from "./progressOverview";
import {calendarDays,shiftWeek,strengthAnalytics,weeklyMileage,workoutCsv,suggestWeek} from "./trainingTools";
import "./trainingPanel.css";
type Props={accountId?:string;workouts:WorkoutListItem[];getToken:()=>Promise<string|null>;liftHistory:LiftHistoryPoint[];historyAvailable:boolean;listAvailable:boolean;weightUnit:"kg"|"lb";distanceUnit:"km"|"mi"};
export default function TrainingPanel({accountId,workouts,getToken,liftHistory,historyAvailable,listAvailable,weightUnit,distanceUnit}:Props) {
  const [week,setWeek]=useState(()=>localWeekStart());
  const [plans,setPlans]=useState<Record<string,string>>({});
  const [goal,setGoal]=useState<"strength"|"balanced"|"running">("balanced");
  const [readiness,setReadiness]=useState<"normal"|"low">("normal");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [loaded,setLoaded]=useState(false);
  const key=accountId?"stride-plans-v1:"+accountId:null;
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
  return <section className="training-panel" aria-label="Training tools">
    <header><div><span className="workouts-overline">TRAINING TOOLS</span><h2>Plan &amp; measure</h2></div><button type="button" className="workouts-button workouts-button-quiet" disabled={busy||!listAvailable} onClick={()=>void exportData()}>{busy?"Exporting…":"Export workout CSV"}</button></header>
    {error&&<p role="alert">{error}</p>}
    <details><summary>Weekly analytics and personal records</summary>
      {(!historyAvailable||!listAvailable)&&<p role="status">Some history is still loading or unavailable; totals may be incomplete.</p>}
      <div className="training-stats"><span>Sets <strong>{analytics.sets}</strong></span><span>Lift volume <strong>{Math.round(analytics.volume*factor).toLocaleString()} {weightUnit}</strong></span><span>Run distance <strong>{mileage.toFixed(2)} {distanceUnit}</strong></span></div>
      <p>All-time records (estimated 1RM uses Epley for sets of 2–10 reps; estimates are not prescriptions).</p>
      <div className="training-records">{analytics.prs.map(p=><div key={p.name}><strong>{p.name}</strong><span>Best {Number((p.weight*factor).toFixed(2))} {weightUnit} · e1RM {p.estimated?Number((p.estimated*factor).toFixed(1)):"—"} {weightUnit}</span></div>)}</div>
    </details>
    <details><summary>Weekly training calendar</summary>
      <div className="training-week"><button type="button" onClick={()=>setWeek(shiftWeek(week,-1))}>Previous week</button><strong>{week} – {end}</strong><button type="button" onClick={()=>setWeek(shiftWeek(week,1))}>Next week</button></div>
      <div className="training-days">{days.map(d=><label key={d}><strong>{d}</strong><textarea rows={2} maxLength={2000} value={plans[d]??""} onChange={e=>savePlans({...plans,[d]:e.target.value})} placeholder="Plan a session"/><small>{workouts.filter(w=>w.performed_on.slice(0,10)===d).map(w=>w.title).join(" · ")||"No logged sessions"}</small></label>)}</div>
      <p>Plans are stored on this browser only; completed sessions use your existing account history.</p>
      <div className="training-planner"><h3>Training plan assistant (rule-based preview)</h3><label>Goal <select value={goal} onChange={e=>setGoal(e.target.value as typeof goal)}><option value="balanced">Balanced</option><option value="strength">Strength</option><option value="running">Running</option></select></label><label>Readiness <select value={readiness} onChange={e=>setReadiness(e.target.value as typeof readiness)}><option value="normal">Normal</option><option value="low">Reduced workload</option></select></label><button type="button" className="workouts-button workouts-button-primary" disabled={!loaded||!historyAvailable||!listAvailable} onClick={generate}>Suggest week</button><p>Uses recent logged lifts and runs. Review suggestions, adjust for recovery, and stop if an exercise causes pain. No external AI service is connected.</p></div>
    </details>
  </section>;
}
