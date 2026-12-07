import type { LiftHistoryPoint } from "./progressApi";
import type { WorkoutDetail, WorkoutListItem } from "./workoutsApi";
const catalog = ["Bench press","Squat","Deadlift","Incline dumbbell press","Dumbbell shoulder press","Overhead press","Pull-up","Lat pulldown","Barbell row","Dumbbell row","Romanian deadlift","Leg press","Split squat","Lunge","Hamstring curl","Calf raise","Hammer curl","Biceps curl","Triceps pushdown","Plank"];
const aliases: Record<string,string> = {"barbell bench press":"bench press","flat bench press":"bench press","barbell squat":"squat","back squat":"squat","conventional deadlift":"deadlift","pullups":"pull-up","pull ups":"pull-up"};
export function exerciseKey(name:string) {
  const key=name.trim().toLowerCase().replace(/\s+/g," ");
  return aliases[key] ?? key;
}
export function exerciseSuggestions(history:LiftHistoryPoint[]) {
  const names=new Map<string,string>();
  for(const name of [...catalog,...history.map(p=>p.exercise_name)]) if(!names.has(exerciseKey(name))) names.set(exerciseKey(name),name);
  return [...names.values()].sort((a,b)=>a.localeCompare(b));
}
export function previousSets(history:LiftHistoryPoint[],name:string,date:string,exclude?:string) {
  const candidates=history.filter(p=>exerciseKey(p.exercise_name)===exerciseKey(name)&&p.performed_on.slice(0,10)<=date&&p.workout_id!==exclude).sort((a,b)=>b.performed_on.localeCompare(a.performed_on)||b.workout_id.localeCompare(a.workout_id));
  return candidates.length?candidates.filter(p=>p.workout_id===candidates[0].workout_id).sort((a,b)=>a.set_number-b.set_number):[];
}
export function strengthAnalytics(history:LiftHistoryPoint[],start:string,end:string) {
  const sets=history.filter(p=>p.performed_on.slice(0,10)>=start&&p.performed_on.slice(0,10)<=end);
  const prs=new Map<string,{name:string;weight:number;estimated:number}>();
  for(const p of history) {
    const key=exerciseKey(p.exercise_name), prev=prs.get(key);
    const estimated=p.reps===1?p.weight_kg:p.reps<=10?p.weight_kg*(1+p.reps/30):0;
    prs.set(key,{name:prev?.name??p.exercise_name,weight:Math.max(prev?.weight??0,p.weight_kg),estimated:Math.max(prev?.estimated??0,estimated)});
  }
  return {sets:sets.length,volume:sets.reduce((sum,p)=>sum+p.weight_kg*p.reps,0),prs:[...prs.values()].sort((a,b)=>a.name.localeCompare(b.name))};
}
export function calendarDays(start:string) {
  const date=new Date(start+"T12:00:00Z");
  return Array.from({length:7},(_,i)=>{const d=new Date(date);d.setUTCDate(d.getUTCDate()+i);return d.toISOString().slice(0,10)});
}
export function shiftWeek(start:string,offset:number) {
  const d=new Date(start+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+offset*7);return d.toISOString().slice(0,10);
}
export function weeklyMileage(workouts:WorkoutListItem[],start:string,end:string) {
  return workouts.filter(w=>w.activity_type==="run"&&w.performed_on.slice(0,10)>=start&&w.performed_on.slice(0,10)<=end).reduce((sum,w)=>sum+Number(w.distance_km??0),0);
}
export function csvCell(value:unknown) {
  let str=String(value??"");
  if(typeof value==="string" && /^[\s\u0000-\u001f]*[=+\-@]/.test(str)) str="'"+str;
  return '"'+str.replace(/"/g,'""')+'"';
}
export function workoutCsv(details:WorkoutDetail[]) {
  const rows:unknown[][]=[["workout_id","date","title","activity","notes","exercise","set","weight_kg","reps","distance_km","pace_seconds_per_km","calories","superset_group"]];
  for(const d of details) {
    const w=d.workout, common=[w.id,w.performed_on.slice(0,10),w.title,w.activity_type,w.notes];
    if(d.sets.length) for(const s of d.sets) rows.push([...common,s.exercise_name,s.set_number,Number(s.weight_kg),s.reps,"","","",s.superset_group??""]);
    else rows.push([...common,"","","","",d.runDetails?.distance_km??"",d.runDetails?.pace_seconds_per_km??"",d.runDetails?.calories??"",""]);
  }
  return rows.map(row=>row.map(csvCell).join(",")).join("\r\n");
}
export function suggestWeek(history:LiftHistoryPoint[],workouts:WorkoutListItem[],start:string,goal:"strength"|"balanced"|"running",readiness:"normal"|"low") {
  const prior=history.filter(p=>p.performed_on.slice(0,10)<start);
  const names=exerciseSuggestions(prior);
  const familiar=names.filter(n=>prior.some(p=>exerciseKey(p.exercise_name)===exerciseKey(n)));
  const lifts=familiar.slice(0,4).map(name=>{
    const sets=previousSets(prior,name,start);
    const last=sets.reduce<LiftHistoryPoint|undefined>((best,s)=>!best||s.weight_kg>best.weight_kg?s:best,undefined);
    return last?name+": "+Math.min(3,sets.length)+" sets × "+last.reps+" reps at "+(last.weight_kg*(readiness==="low"?0.8:1)).toFixed(1)+" kg":name;
  });
  const strength=lifts.length?"Strength: "+lifts.join("; "):"Strength: choose familiar exercises and comfortable loads";
  const recent=workouts.filter(w=>w.activity_type==="run"&&w.performed_on.slice(0,10)<start).sort((a,b)=>b.performed_on.localeCompare(a.performed_on))[0];
  const run=recent?.distance_km?"Easy run up to "+(Number(recent.distance_km)*(readiness==="low"?0.6:0.8)).toFixed(1)+" km":"Easy run or walk, conversational effort";
  const plan=goal==="running"?[run,"Recovery / mobility",strength,"Easy run or walk","Rest",run,"Rest"]:goal==="strength"?[strength,"Easy walk",strength,"Rest",strength,"Recovery / mobility","Rest"]:[strength,run,"Recovery / mobility",strength,"Rest",run,"Rest"];
  return readiness==="low"?plan.map((p,i)=>i===2||i===4||i===5?"Rest / recovery":p):plan;
}
