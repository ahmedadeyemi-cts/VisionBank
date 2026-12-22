/* Daily performance is independent of live status. Webex history is authoritative. */
(() => {
 'use strict';
 let snapshot=null,mode='today',chatMode='today',pending=false,next=0;
 let hideLoggedOut=true;
 try{hideLoggedOut=localStorage.getItem('vbHideLoggedOutAgents')!=='false';}catch{}
 const rosterReady=dashboard=>window.VB_SECURITY?.allowed===true&&dashboard?.success===true&&Array.isArray(dashboard.agents)&&Number.isFinite(dashboard.generatedAtEpoch)&&Date.now()-dashboard.generatedAtEpoch>=-5000&&Date.now()-dashboard.generatedAtEpoch<45000;
 function syncLoginButtons(){for(const button of document.querySelectorAll?.('[data-vb-hide-logged-out]')||[])button.setAttribute('aria-pressed',String(hideLoggedOut));}
 const day=stamp=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(stamp);
 const ready=()=>window.VB_SECURITY?.allowed===true&&snapshot?.success===true&&Date.now()-snapshot.observedAt<150000&&Date.now()-snapshot.observedAt>=-5000&&day(snapshot.dayStart)===day(Date.now());
 // Daily figures only. Keep them in memory through a short reporting outage.
 const confirmed=new Map();
 function clearReport(){snapshot=null;confirmed.clear();}
 function remember(data){
   if(day(data.dayStart)!==day(Date.now())||data.observedAt>Date.now()+5000)return;
   for(const [id,v] of confirmed)if(v.day!==data.dayStart||Date.now()-v.at>=600000)confirmed.delete(id);
   for(const row of data.rows){
     const t=row.voice;
     if(!row.agentId||!t)continue;
     const id=String(row.agentId);
     if(t.status==='ready'&&['inbound','missed','transferred','outbound'].every(k=>Number.isInteger(t[k])&&t[k]>=0)){
       confirmed.set(id,{day:data.dayStart,at:data.observedAt,voice:t});
     }else if(t.reason?.includes('midnight'))confirmed.delete(id);
   }
 }
 const rows=()=>ready()?snapshot.rows:[];
 const notify=()=>{window.dispatchEvent(new Event('vb-performance-change'));};
 const duration=n=>Number.isFinite(n)&&n>=0?[Math.floor(n/3600000),Math.floor(n/60000)%60,Math.floor(n/1000)%60].map(v=>String(v).padStart(2,'0')).join(':'):'Not reported';
 const metrics=(id,kind)=>rows().find(a=>String(a.agentId)===String(id))?.[kind];
 window.VB_AGENT_PERFORMANCE={
  mode:(kind='voice')=>kind==='chat'?chatMode:mode,ready,rows,
  hideLoggedOut:()=>hideLoggedOut,
  setHideLoggedOut(value){hideLoggedOut=value===true;try{localStorage.setItem('vbHideLoggedOutAgents',String(hideLoggedOut));}catch{}syncLoginButtons();notify();},
  syncLoginButtons,
  filterRows(items,dashboard){
   if(!hideLoggedOut||!rosterReady(dashboard))return items;
   const ids=new Set(dashboard.agents.map(a=>String(a.agentId||'')).filter(Boolean));
   return items.filter(a=>ids.has(String(a.agentId))||a.liveRecord===true);
  },
  filterMessage(dashboard){return !hideLoggedOut?'':rosterReady(dashboard)?'Showing agents with a current reported session or live Chat work. Daily history is retained.':'Login filter paused: current session data is unavailable or stale.';},
  setChatMode(value){chatMode=value==='session'?'session':'today';note();notify();},
  voice(agents){
   if(mode==='session')return agents;
   const merged=new Map(agents.map(a=>[String(a.agentId),a]));
   for(const a of rows())if(a.voice&&!merged.has(String(a.agentId)))merged.set(String(a.agentId),{...a,status:'History only',duration:'—',sessionStartCentral:'—'});
   return [...merged.values()].map(a=>{
    const current=metrics(a.agentId,'voice');
    const last=confirmed.get(String(a.agentId));
    const retained=window.VB_SECURITY?.allowed===true && a.sessionId && last && day(last.day)===day(Date.now()) &&
      Date.now()-last.at>=0 && Date.now()-last.at<600000 && current?.status!=='ready';
    const t=retained?last.voice:current;
    return {...a,retainedAt:retained?last.at:null,inbound:t?.inbound??null,missed:t?.missed??null,transferred:t?.transferred??null,outbound:t?.outbound??null,avgHandle:duration(t?.avgHandleMs),performanceReason:t?.reason||null};
   });
  },
  chat(presentation){
   const byId=new Map(presentation.rows.map(a=>[String(a.agentId),a]));
   if(chatMode==='today')for(const a of rows())if(a.chat&&!byId.has(String(a.agentId)))byId.set(String(a.agentId),{agentId:a.agentId,name:a.name,history:true,dataSource:'History only',routingState:'Not reported'});
   for(const a of byId.values()){
    const t=chatMode==='today'?metrics(a.agentId,'chat'):null;
    a.performanceOffered=chatMode==='today'?t?.offered??null:a.offeredSession;
    a.performanceMissed=chatMode==='today'?t?.missed??null:a.missedSession;
    const rona=chatMode==='today'?t?.rona:a.ronaSession;
    a.performanceMissedDisplay=a.performanceMissed==null?'Not reported':rona>0?`${a.performanceMissed} (RONA ${rona})`:String(a.performanceMissed);
   }
   presentation.rows=[...byId.values()];return presentation;
  }
 };
 function note(){const el=document.getElementById('agent-performance-note');if(el)el.textContent=mode==='session'?'Call and chat offered/missed totals show the current login session. Chat handled/completed remain daily totals.':ready()?`Today (Central): totals across all reported login sessions. Updated ${new Date(snapshot.observedAt).toLocaleTimeString('en-US',{timeZone:'America/Chicago'})}. Live status and state duration remain current. Sessions spanning midnight show Not reported where today cannot be isolated.`:'Today (Central): daily totals are loading or temporarily unavailable. Live status remains independent; unavailable totals are not zero.';}
 async function tick(){
  note();
  if(window.VB_SECURITY?.allowed!==true){if(snapshot||confirmed.size){clearReport();notify();}return;}
  if(document.hidden||pending||Date.now()<next)return;
  pending=true;const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),40000);
  try{
   const res=await fetch('https://visionbank-security.ahmedadeyemi.workers.dev/api/webex/agent-performance',{credentials:'omit',cache:'no-store',signal:controller.signal,headers:{Accept:'application/json'}});
   if([401,403].includes(res.status))clearReport();
   if(!res.ok){const retry=Number(res.headers.get('Retry-After'));next=Date.now()+Math.max(30000,Number.isFinite(retry)?retry*1000:0);throw Error('daily-performance-unavailable');}
   const data=await res.json();
   if(data.success!==true||data.schemaVersion!==1||data.timezone!=='America/Chicago'||!Array.isArray(data.rows)||!Number.isFinite(data.observedAt)||!Number.isFinite(data.dayStart))throw Error('daily-performance-contract');
   if(window.VB_SECURITY?.allowed===true && (!snapshot||data.observedAt>=snapshot.observedAt)){remember(data);snapshot=data;}
   next=Date.now()+30000;
  }catch{next=Math.max(next,Date.now()+30000);}
  finally{clearTimeout(timer);pending=false;note();notify();}
 }
 document.addEventListener('click',event=>{if(event.target?.closest?.('[data-vb-hide-logged-out]'))window.VB_AGENT_PERFORMANCE.setHideLoggedOut(!hideLoggedOut);});
 document.addEventListener('DOMContentLoaded',()=>{
  syncLoginButtons();
  document.getElementById('agent-performance-period')?.addEventListener('change',e=>{mode=e.target.value==='session'?'session':'today';chatMode=mode;note();notify();});
  void tick();setInterval(tick,5000);
 });
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){next=0;void tick();notify();}});
})();
