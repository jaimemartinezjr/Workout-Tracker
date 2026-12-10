// Exercise-specific retrieval over owned history; no provider call or client-supplied account ID.
import type {Pool} from "pg";
type Question={feature:"chat";question:string;history:{role:"user"|"coach";text:string}[]}|{feature:"weekly"};
const normalized=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const groups=[
  ["bench press","barbell bench press","bench press barbell","flat bench press","flat barbell bench press","barbell bench","flat bench","bench"],
  ["squat","barbell squat","back squat","barbell back squat"],
  ["deadlift","conventional deadlift","barbell deadlift"],
  ["romanian deadlift","rdl","romanian deadlift barbell","barbell romanian deadlift"],
  ["pull up","pull ups","pullup","pullups"],
  ["incline dumbbell press","incline db press","incline dumbbell bench press","incline db bench press","incline db bench","incline dumbbell bench"],
  ["incline barbell bench press","incline barbell press","incline bench press barbell"],
  ["dumbbell bench press","db bench press","flat dumbbell bench press","flat db bench press"],
  ["overhead press","barbell overhead press","ohp","military press"],
  ["dumbbell shoulder press","db shoulder press","dumbbell overhead press","db overhead press"]
];
const aliases=new Map(groups.flatMap(group=>group.map(name=>[name,group] as const)));
export function matchingExerciseNames(names:string[],text:string):string[]{
  const query=" "+normalized(text)+" ";
  const hits:{name:string;start:number;end:number}[]=[];
  for(const name of names){
    const key=normalized(name);
    if(!key)continue;
    for(const phrase of aliases.get(key)??[key]){
      const start=query.indexOf(" "+phrase+" ");
      if(start>=0)hits.push({name,start,end:start+phrase.length+2});
    }
  }
  // Prefer specific overlapping names (incline DB bench vs flat bench) without losing separate mentions.
  const ordered=hits.sort((a,b)=>(b.end-b.start)-(a.end-a.start)||a.start-b.start);
  const selected:typeof hits=[];
  for(const hit of ordered){
    const covered=selected.some(h=>h.start<=hit.start&&h.end>=hit.end&&(h.end-h.start)>(hit.end-hit.start));
    if(covered)continue;
    // Do not substitute flat barbell bench for explicitly different variants when no exact variant is logged.
    const prefix=query.slice(Math.max(0,hit.start-28),hit.start);
    const key=normalized(hit.name);
    if(aliases.get(key)===groups[0]&&/(?:incline|decline|dumbbell|db|smith|close grip)\s*(?:barbell\s*)?$/.test(prefix))continue;
    if(aliases.get(key)===groups[2]&&/romanian\s*$/.test(prefix))continue;
    selected.push(hit);
  }
  return [...new Set(selected.map(h=>h.name))].slice(0,12);
}
export function explicitlyPersonalized(text:string){
  return /\b(?:my\s+(?:logged|workout|training|recent|last|previous|performance|progress|goals?|history|bench|squat|deadlift|run)|(?:logged|previous|last|recent)\s+(?:workouts?|sessions?|sets?|performance)|(?:what|how much)\s+(?:weight|load)\s+should\s+i)\b/i.test(text);
}
export async function trainingContext(db:Pool,id:string,request:Question){
  const names=await db.query(`SELECT ls.exercise_name,max(w.performed_on) AS latest
    FROM lifting_sets ls JOIN workouts w ON w.id=ls.workout_id
    WHERE w.user_id=$1 GROUP BY ls.exercise_name ORDER BY latest DESC,ls.exercise_name LIMIT 300`,[id]);
  const known=names.rows.map(r=>String(r.exercise_name));
  let matches:string[]=[];
  if(request.feature==="chat"){
    matches=matchingExerciseNames(known,request.question);
    if(!matches.length){
      for(const prior of [...request.history].reverse()){
        if(prior.role!=="user")continue;
        matches=matchingExerciseNames(known,prior.text);
        if(matches.length)break;
      }
    }
  }
  const [target,recent,overview,runs,goals,units]=await Promise.all([
    matches.length?db.query(`WITH ranked AS (
      SELECT w.performed_on::text AS date,ls.exercise_name,ls.weight_kg,ls.reps,ls.set_number,
      dense_rank() OVER (PARTITION BY ls.exercise_name ORDER BY w.performed_on DESC,w.created_at DESC,w.id DESC) AS session_rank,
      w.created_at,w.id AS session_id
      FROM lifting_sets ls JOIN workouts w ON w.id=ls.workout_id
      WHERE w.user_id=$1 AND ls.exercise_name=ANY($2::text[])
      ) SELECT date,exercise_name,weight_kg,reps,set_number,session_rank
        FROM ranked WHERE session_rank<=3
        ORDER BY session_rank,date DESC,created_at DESC,session_id,exercise_name,set_number LIMIT 72`,[id,matches]):Promise.resolve({rows:[]}),
    db.query(`SELECT w.performed_on::text AS date,ls.exercise_name,ls.weight_kg,ls.reps,ls.set_number
      FROM lifting_sets ls JOIN workouts w ON w.id=ls.workout_id
      WHERE w.user_id=$1 AND NOT(ls.exercise_name=ANY($2::text[]))
      ORDER BY w.performed_on DESC,w.created_at DESC,w.id DESC,ls.exercise_name,ls.set_number LIMIT 42`,[id,matches]),
    db.query(`WITH ranked AS (
      SELECT w.performed_on::text AS date,ls.exercise_name,ls.weight_kg,ls.reps,ls.set_number,
      row_number() OVER (PARTITION BY ls.exercise_name ORDER BY w.performed_on DESC,w.created_at DESC,w.id DESC,ls.weight_kg DESC,ls.set_number) AS rn
      FROM lifting_sets ls JOIN workouts w ON w.id=ls.workout_id
      WHERE w.user_id=$1 AND NOT(ls.exercise_name=ANY($2::text[]))
      ) SELECT date,exercise_name,weight_kg,reps,set_number FROM ranked WHERE rn=1 ORDER BY date DESC,exercise_name LIMIT 32`,[id,matches]),
    db.query(`SELECT w.performed_on::text AS date,r.distance_km,r.pace_seconds_per_km
      FROM run_details r JOIN workouts w ON w.id=r.workout_id WHERE w.user_id=$1 ORDER BY w.performed_on DESC,w.created_at DESC LIMIT 8`,[id]),
    db.query(`SELECT goal_type,exercise_name,target_weight_kg,target_reps,target_distance_km,target_pace_seconds_per_km
      FROM goals WHERE user_id=$1 ORDER BY created_at DESC LIMIT 8`,[id]),
    db.query("SELECT weight_unit,distance_unit FROM users WHERE id=$1",[id])
  ]);
  const context={units:units.rows[0],matched_exercises:matches,targeted_lifts:target.rows,lifts:recent.rows,exercise_overview:overview.rows,runs:runs.rows,goals:goals.rows,
    coverage:"Bounded sample: targeted lifts are searched across all owned dates for matched names (up to three sessions per name); overview has one representative set per listed exercise; recent lifts are a sample. Not complete workout history. Missing from this sample does not prove no logs exist."};
  const bytes=()=>Buffer.byteLength(JSON.stringify(context),"utf8");
  // Preserve relevant recent sessions first; remove generic samples before trimming targeted rows.
  for(const rows of [context.lifts,context.exercise_overview,context.targeted_lifts]){
    while(bytes()>6500&&rows.length)rows.pop();
  }
  if(bytes()>6500)throw Error("Context exceeds limit");
  return context;
}
