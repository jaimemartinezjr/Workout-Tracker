import {useEffect,useRef,useState} from "react";
type Token=()=>Promise<string|null>;
type Status={available:boolean;owner:boolean;tier:string;limit:number;remaining:number;period:string;usedThisMonth:number;dailyLimit:number;dailyRemaining:number};
type Turn={role:"user"|"coach";text:string};
type DisplayTurn={role:"user"|"coach"|"notice";text:string};
type Usage={month:number;day:number;rejected:number;failed?:number;completed?:number;input_tokens:number;output_tokens:number;reserved_tokens:number};
type Member={id:string;email:string;tier:string;monthly_limit:number|null;monthly_budget_cents:number|null;budgetCents:number;budgetUsedCents:number;expires_at:string|null;remaining:number;usage:Usage;estimatedUsd:number|null};
type Admin={users:Member[];next:string|null;global:Usage;estimatedUsd:number|null;globalLimits:{monthly:number;daily:number;reservedTokens:number;budgetCents:number};budgetUsedCents:number;enabled:boolean};
async function api<T>(getToken:Token,path:string,options?:RequestInit):Promise<T>{
  // Bound read-only dashboard/status requests, including token retrieval. Never retry paid calls or writes automatically.
  const read=!options?.method||options.method==="GET";
  const controller=new AbortController();
  let timer:ReturnType<typeof setTimeout>|undefined;
  const timeout=new Promise<never>((_,reject)=>{if(read)timer=setTimeout(()=>{controller.abort();reject(Error("Request timed out. Try refreshing again."));},15000);});
  const request=async()=>{
    const token=await getToken();
    if(controller.signal.aborted)throw Error("Request timed out. Try refreshing again.");
    const r=await fetch("/api/coach"+path,{...options,signal:controller.signal,headers:{...(token?{Authorization:"Bearer "+token}:{}),...(options?.body?{"Content-Type":"application/json"}:{})}});
    if(r.status===401)throw Error("Session could not be verified. Try again or sign in.");
    if(r.status===403)throw Error("Access is not permitted for this account.");
    const p=await r.json();if(!r.ok)throw Error(p.error??"Coach unavailable.");return p as T;
  };
  try{return await (read?Promise.race([request(),timeout]):request());}
  finally{if(timer!==undefined)clearTimeout(timer);}
}
const prompts=["Plan today's workout","Analyze my recent progress","Adjust my training for recovery","Help me improve my running","General nutrition guidance","Suggest exercise substitutions"];
const trimHistory=(turns:Turn[])=>{
  const last=turns.slice(-4).map(t=>({...t,text:t.text.slice(0,600)}));
  while(new TextEncoder().encode(JSON.stringify(last)).length>4000)last.shift();
  return last;
};
function MemberEditor({member,onSave,busy}:{member:Member;onSave:(id:string,tier:string,limit:number|null,expires:string|null,budget:number|null)=>void;busy:boolean}){
  const [tier,setTier]=useState(member.tier==="owner"?"complimentary":member.tier);
  const [limit,setLimit]=useState(member.monthly_limit===null?"":String(member.monthly_limit));
  const [expires,setExpires]=useState(member.expires_at?member.expires_at.slice(0,10):"");
  const [budget,setBudget]=useState(member.monthly_budget_cents==null?"":String(member.monthly_budget_cents/100));
  const valid=(limit===""||(/^\d+$/.test(limit)&&Number(limit)<=5000))&&(budget===""||(/^\d+(\.\d{1,2})?$/.test(budget)&&Number(budget)<=10000));
  return <div className="coach-member">
    <strong>{member.email}</strong><small>{member.tier} · {member.remaining} remaining · {member.usage.month} this month · {member.usage.completed??0} answered · {member.usage.rejected} rejected · {member.usage.failed??0} technical failures · {member.estimatedUsd===null?"Price not configured":"Estimated $"+member.estimatedUsd.toFixed(4)}</small>
    {member.tier==="owner"?<p>Owner (server-configured; cannot be suspended here)</p>:<label>Membership<select value={tier} onChange={e=>setTier(e.target.value)}>{["free","complimentary","premium","beta","suspended"].map(t=><option key={t} value={t}>{t}</option>)}</select></label>}
    <label>Monthly limit (blank = default)<input type="number" min="0" max="5000" value={limit} onChange={e=>setLimit(e.target.value)}/></label>
    <label>Monthly AI budget USD (blank = default)<input type="number" min="0" max="10000" step="0.01" value={budget} onChange={e=>setBudget(e.target.value)}/></label><small>Estimated budget usage: ${(member.budgetUsedCents/100).toFixed(2)} / ${(member.budgetCents/100).toFixed(2)}</small>
    {member.tier!=="owner"&&<label>Expiration (UTC date; required for beta)<input type="date" value={expires} onChange={e=>setExpires(e.target.value)}/></label>}
    <button type="button" disabled={busy||!valid||(tier==="beta"&&!expires)} className="workouts-button workouts-button-quiet" onClick={()=>onSave(member.id,tier,limit===""?null:Number(limit),member.tier==="owner"||!expires?null:expires+"T00:00:00Z",budget===""?null:Math.round(Number(budget)*100))}>Save membership</button>
  </div>;
}
export default function CoachPanel({getToken,refreshKey=0}:{getToken:Token;refreshKey?:number}){
  const [status,setStatus]=useState<Status|null>(null);
  const [turns,setTurns]=useState<Turn[]>([]);
  const [display,setDisplay]=useState<DisplayTurn[]>([]);
  const chatRef=useRef<HTMLDivElement>(null);
  const [statusError,setStatusError]=useState("");
  const [question,setQuestion]=useState("");
  const [consent,setConsent]=useState(false);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{const el=chatRef.current;if(el)el.scrollTop=el.scrollHeight;},[display,busy]);

  const [admin,setAdmin]=useState<Admin|null>(null);
  const [adminBusy,setAdminBusy]=useState(false);
  const [adminError,setAdminError]=useState("");
  const [after,setAfter]=useState("");
  const refresh=async()=>{try{setStatus(await api<Status>(getToken,""));setStatusError("");}catch(e){setStatus(null);setStatusError("Could not refresh coaching access. Your conversation is still shown below. "+(e instanceof Error?e.message:"Try again."));}};
  useEffect(()=>{let current=true;void api<Status>(getToken,"").then(s=>{if(current){setStatus(s);setStatusError("");}}).catch(()=>{if(current){setStatus(null);setStatusError("Could not load coaching access. Try Refresh allowance.");}});return()=>{current=false;};},[getToken,refreshKey]);
  const send=async()=>{
    const q=question.trim();if(!q||!consent||busy||!status?.available||status.remaining<=0)return;
    setBusy(true);setDisplay(t=>[...t,{role:"user",text:q}]);setQuestion("");
    try{
      const result=await api<{answer:string}>(getToken,"/chat",{method:"POST",body:JSON.stringify({question:q,history:trimHistory(turns),consent:true})});
      if(typeof result.answer!=="string"||!result.answer.trim())throw Error("The coach returned an empty answer. Please try again.");
      setTurns(t=>[...t,{role:"user",text:q},{role:"coach",text:result.answer}]);setDisplay(t=>[...t,{role:"coach",text:result.answer}]);
    }catch(e){setDisplay(t=>[...t,{role:"notice",text:e instanceof Error?e.message:"Coach unavailable."}]);}
    finally{await refresh();setBusy(false);}
  };
  const loadAdmin=async(cursor="")=>{setAdminBusy(true);setAdminError("");try{setAdmin(await api<Admin>(getToken,"/admin?after="+encodeURIComponent(cursor)));setAfter(cursor);}catch(e){setAdminError(e instanceof Error?e.message:"Dashboard unavailable.");}finally{setAdminBusy(false);}};
  const saveMember=async(id:string,tier:string,monthly_limit:number|null,expires_at:string|null,monthly_budget_cents:number|null)=>{
    setAdminBusy(true);setAdminError("");
    try{await api(getToken,"/admin/"+encodeURIComponent(id),{method:"PUT",body:JSON.stringify({tier,monthly_limit,expires_at,monthly_budget_cents})});await loadAdmin(after);await refresh();}catch(e){setAdminError(e instanceof Error?e.message:"Membership update failed.");}finally{setAdminBusy(false);}
  };
  return <details className="coach-panel"><summary>Stride AI Coach</summary>
    <div className="coach-heading"><strong>{status?.tier??"Coaching"} membership</strong><button type="button" className="workouts-text-button" onClick={()=>void refresh()}>Refresh allowance</button></div>
    {status&&<p>{status.remaining} of {status.limit} attempts remaining ({status.period}). {status.dailyRemaining} of {status.dailyLimit} attempts remaining today (UTC). Weekly AI plans share these allowances. Rejected or failed requests also count.</p>}
    {statusError&&<p role="alert">{statusError}</p>}
    {!status?.available?<p>{status?"AI coaching is not enabled for this account.":"Coaching access is unavailable."} Workout logging and the basic planner remain free.</p>:<>
      <p>Fitness, training, general nutrition and recovery only. AI can make mistakes; it is not medical care.</p>
      <div className="coach-prompts">{prompts.map(p=><button key={p} type="button" className="workouts-button workouts-button-quiet" disabled={busy} onClick={()=>setQuestion(p)}>{p}</button>)}</div>
    </>}
    <div ref={chatRef} className="coach-chat" role="log" aria-label="Coaching conversation" aria-live="polite">{display.map((t,i)=><div key={i} className={"coach-turn "+t.role}><strong>{t.role==="user"?"You":t.role==="notice"?"Coach notice":"Stride Coach"}</strong><p>{t.text}</p></div>)}{busy&&<p role="status">Processing your question and reviewing the answer…</p>}</div>
    {status?.available&&<>
      <label>Ask about your training<textarea rows={3} maxLength={1000} value={question} disabled={busy} onChange={e=>setQuestion(e.target.value)} placeholder="What should I train today?"/></label>
      <label className="coach-consent"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/> I agree to send my question, recent chat context, recent logged lifts/runs, goals and units to OpenAI for coaching. No account identifiers, email or workout notes are sent automatically.</label>
      <p>Do not enter private identifiers or medical records. Chat is kept only in this open app view; clearing or refreshing removes it here. Provider data handling is separate.</p>
      <div className="coach-heading"><button type="button" className="workouts-button workouts-button-primary" disabled={!consent||busy||!question.trim()||status.remaining<=0} onClick={()=>void send()}>{busy?"Coaching…":"Ask coach"}</button></div>
    </>}
    {(status?.available||display.length>0)&&<button type="button" className="workouts-text-button" disabled={busy} onClick={()=>{setTurns([]);setDisplay([]);setQuestion("");setConsent(false);}}>Clear chat</button>}
    {status?.owner&&<section className="coach-admin" aria-label="Owner membership dashboard"><h3>Owner membership dashboard</h3><p>Membership grants are independent of payments. No private chat messages are shown.</p>
      <button type="button" className="workouts-button workouts-button-quiet" disabled={adminBusy} aria-busy={adminBusy} onClick={()=>void loadAdmin()}>{adminBusy?"Loading accounts…":"Load / refresh accounts"}</button>
      {adminBusy&&<p role="status">Loading owner accounts and usage…</p>}{adminError&&<p role="alert">{adminError} {admin?"Previously loaded account information is shown below.":""}</p>}
      {admin&&<><p>{admin.enabled?"AI enabled":"AI disabled"} · Global usage: {admin.global.month}/{admin.globalLimits.monthly} month, {admin.global.day}/{admin.globalLimits.daily} day. Reserved token units: {admin.global.reserved_tokens.toLocaleString()}/{admin.globalLimits.reservedTokens.toLocaleString()}. Estimated budget usage: ${(admin.budgetUsedCents/100).toFixed(2)} / ${(admin.globalLimits.budgetCents/100).toFixed(2)}. Estimated provider cost: {admin.estimatedUsd===null?"rates not configured":"$"+admin.estimatedUsd.toFixed(4)}.</p>
        {admin.users.map(m=><MemberEditor key={m.id+":"+m.tier+":"+m.monthly_limit+":"+m.expires_at+":"+m.monthly_budget_cents} member={m} busy={adminBusy} onSave={(...args)=>void saveMember(...args)}/>)}
        {admin.next&&<button type="button" disabled={adminBusy} onClick={()=>void loadAdmin(admin.next!)}>Next accounts</button>}
        {after&&<button type="button" disabled={adminBusy} onClick={()=>void loadAdmin()}>First page</button>}
      </>}
    </section>}
  </details>;
}
