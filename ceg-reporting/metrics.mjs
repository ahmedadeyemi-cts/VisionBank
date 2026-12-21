export const ZONE='America/Chicago', ENTRY='Production CEG', TEAMS=['CEG Agents','Back-Up CEG Agents','Retail CEG'];
const clock=new Intl.DateTimeFormat('en-CA',{timeZone:ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function central(t){const p=Object.fromEntries(clock.formatToParts(t).map(x=>[x.type,x.value]));return {date:p.year+'-'+p.month+'-'+p.day,hour:Number(p.hour),time:p.hour+':'+p.minute};}
export function addDays(d,n){return new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);}
export function validDate(d){return typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&addDays(d,0)===d;}
export function dayStart(d){if(!validDate(d))throw Error('Invalid report date');let t=Date.parse(d+'T06:00:00Z');for(let i=0;i<3;i++){const p=central(t);const delta=(Date.parse(d)-Date.parse(p.date))/86400000*24-p.hour;t+=delta*3600000;}return t;}
export function dates(from,to){if(!validDate(from)||!validDate(to)||from>to)throw Error('Invalid report range');const n=(Date.parse(to)-Date.parse(from))/86400000+1;if(n>93)throw Error('Select at most 93 days');return Array.from({length:n},(_,i)=>addDays(from,i));}
const norm=v=>String(v??'').toLowerCase().replace(/[^a-z0-9]/g,'');
// Retail may be named Retail CEG, Retail Group, or Retail Team in Webex.
 // Match complete normalized labels, never partial substrings.
const RETAIL_TEAMS=new Set(['retailceg','retailcegagents','retailgroup','retailteam','retailagents','retail']);
function teamBucket(name){return name===TEAMS[0]?'ceg':name===TEAMS[1]?'backup':RETAIL_TEAMS.has(norm(name))?'retail':'other';}
const num=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null;
const abandoned=t=>['abandoned','shortcall'].includes(norm(t.terminationType));
// These are additional IVR follow-up candidates, never Analyzer abandons.
export function ivrDeparture(t){
 const count=num(t.queueCount);
 return norm(t.terminationType)==='selfservice'&&norm(t.terminationReason)==='customerleft'&&norm(t.abandonedType)==='treatment'&&count===0;
}
export function scoped(t){return norm(t.channelType)==='telephony' || norm(t.channelType)==='voice' ? ['inbound','in'].includes(norm(t.direction)) && t.lastEntryPoint?.name===ENTRY : false;}
export function uniqueTasks(tasks){const m=new Map();for(const t of tasks){if(!scoped(t))continue;if(!t.id)throw Error('Missing contact ID');const id=String(t.id).toLowerCase();const old=m.get(id);if(!old||Number(t.lastActivityTime??t.endedTime??t.createdTime)>=Number(old.lastActivityTime??old.endedTime??old.createdTime))m.set(id,t);}return [...m.values()];}
export function abandonedIds(tasks){return uniqueTasks(tasks).filter(t=>t.isActive!==true&&abandoned(t)).map(t=>String(t.id).toLowerCase());}
export function followupIds(tasks){return uniqueTasks(tasks).filter(t=>t.operationalOutcome==='abandoned'||(t.isActive!==true&&(abandoned(t)||ivrDeparture(t)))).map(t=>String(t.id).toLowerCase());}
const countKeys=['inbound','queued','handled','pre','post','short','adjusted','unknownElapsed','callbackDone','adjustedRecovered','ivrDepartures','ivrCompleted','ceg','backup','retail','other','active','otherOutcome','unknownQueue','waitN','waitSum','handleN','handleSum','unknownWait','unknownHandle'];
function accumulator(){return {...Object.fromEntries(countKeys.map(k=>[k,0])),handledByTeam:new Map(),maxWait:null,volume:Array(24).fill(0),abandons:Array(24).fill(0)};}
function accumulate(a,t,done){const c=central(Number(t.createdTime));a.inbound++;const q=num(t.queueCount);const reached=q!==null?q>0:Boolean(t.firstQueueName||t.lastQueue?.name);
 if(q===null&&!reached)a.unknownQueue++;
 if(reached){a.queued++;a.volume[c.hour]++;const wait=num(t.queueDuration);if(wait!==null)a.maxWait=Math.max(a.maxWait??0,wait);else a.unknownWait++;}
 if(t.isActive===true){a.active++;return;}
 if(abandoned(t)){a.abandons[c.hour]++;a[reached?'post':'pre']++;const start=num(t.createdTime),end=num(t.endedTime);const elapsed=start!==null&&end!==null&&end>=start?end-start:null;if(elapsed===null)a.unknownElapsed++;else if(elapsed<15000)a.short++;else a.adjusted++;if(done){a.callbackDone++;if(elapsed!==null&&elapsed>=15000)a.adjustedRecovered++;}return;}
 if(ivrDeparture(t)){a.ivrDepartures++;if(done)a.ivrCompleted++;return;}
 if(norm(t.terminationType)==='normal'&&(t.isContactHandled===true||Number(t.isContactHandled)===1||Number(t.connectedCount)>0)){a.handled++;const team=t.lastTeam?.name;a[teamBucket(team)]++;const name=String(team??'').trim()||'(Unmapped)';a.handledByTeam.set(name,(a.handledByTeam.get(name)||0)+1);
 const w=num(t.queueDuration);if(reached&&w!==null){a.waitN++;a.waitSum+=w;}
 const talk=num(t.connectedDuration),wrap=num(t.wrapupDuration);if(t.originallyActive===true)return;if(talk!==null&&wrap!==null){a.handleN++;a.handleSum+=talk+wrap;}else a.unknownHandle++;
 }else a.otherOutcome++;
}
export function merge(rows){const result=accumulator();for(const a of rows){for(const k of countKeys)result[k]+=a[k];for(const [name,count] of a.handledByTeam)result.handledByTeam.set(name,(result.handledByTeam.get(name)||0)+count);if(a.maxWait!==null)result.maxWait=Math.max(result.maxWait??0,a.maxWait);for(let i=0;i<24;i++){result.volume[i]+=a.volume[i];result.abandons[i]+=a.abandons[i];}}return result;}
const ratio=(a,b)=>b?a/b:null;
const peak=h=>Math.max(...h)>0?h.flatMap((v,i)=>v===Math.max(...h)?[i]:[]):[];
export function summarize(a,callbacksAvailable){const total=a.pre+a.post;return {inbound:a.inbound,queued:a.queued,handled:a.handled,busiestHours:peak(a.volume),pre:a.pre,post:a.post,totalAbandoned:total,highAbandonHours:peak(a.abandons),abandonPct:ratio(total,a.inbound),queueAbandonPct:ratio(a.post,a.queued),legacyAbandonPct:ratio(total,a.queued),short:a.unknownElapsed?null:a.short,adjusted:a.unknownElapsed?null:a.adjusted,adjustedPct:a.unknownElapsed?null:ratio(a.adjusted,a.inbound),legacyAdjustedPct:a.unknownElapsed?null:ratio(a.adjusted,a.queued),averageWait:a.waitN?a.waitSum/a.waitN:null,maxWait:a.maxWait,averageHandle:a.handleN?a.handleSum/a.handleN:null,calledBack:callbacksAvailable?a.callbackDone:null,remainingAbandoned:callbacksAvailable?total-a.callbackDone:null,remainingAdjusted:callbacksAvailable&&!a.unknownElapsed?a.adjusted-a.adjustedRecovered:null,ivrDepartures:a.ivrDepartures,ivrCompleted:callbacksAvailable?a.ivrCompleted:null,ivrRemaining:callbacksAvailable?a.ivrDepartures-a.ivrCompleted:null,dashboardFollowups:total+a.ivrDepartures,dashboardCompleted:callbacksAvailable?a.callbackDone+a.ivrCompleted:null,dashboardRemaining:callbacksAvailable?total+a.ivrDepartures-a.callbackDone-a.ivrCompleted:null,ceg:a.ceg,backup:a.backup,retail:a.retail,other:a.other,cegPct:ratio(a.ceg,a.handled),backupPct:ratio(a.backup,a.handled),retailPct:ratio(a.retail,a.handled),handledByTeam:[...a.handledByTeam].sort(([a],[b])=>a.localeCompare(b)).map(([team,handled])=>({team,handled})),active:a.active,otherOutcome:a.otherOutcome,unknownElapsed:a.unknownElapsed,unknownQueue:a.unknownQueue,unknownWait:a.unknownWait,unknownHandle:a.unknownHandle,waitSamples:a.waitN,handleSamples:a.handleN,volume:a.volume,abandons:a.abandons};}
function week(d){const n=new Date(d+'T00:00:00Z').getUTCDay();return addDays(d,-(n+6)%7);}
// Delivery windows use the Central calendar, with current windows ending at the snapshot date.
export function deliveryPeriod(frequency,mode='current',now=Date.now()){
 const today=central(now).date,previous=addDays(today,-1),monday=week(today);
 if(!['current','previous'].includes(mode))throw Error('Invalid period mode');
 if(frequency==='daily')return {from:mode==='current'?today:previous,to:mode==='current'?today:previous,group:frequency};
 if(frequency==='weekly')return {from:mode==='current'?monday:addDays(monday,-7),to:mode==='current'?today:addDays(monday,-1),group:frequency};
 if(frequency==='monthly'){const first=today.slice(0,7)+'-01',last=addDays(first,-1);return {from:mode==='current'?first:last.slice(0,7)+'-01',to:mode==='current'?today:last,group:frequency};}
 throw Error('Invalid report frequency');
}
export function deliveryPeriodLabel(frequency,mode='current'){
 return (mode==='previous'?{daily:'Previous day',weekly:'Previous complete week',monthly:'Previous calendar month'}:{daily:'Today (day to date)',weekly:'Current week to date',monthly:'Current month to date'})[frequency];
}
export function centralStamp(t){const c=central(t);return c.date+' '+c.time+' CT';}
function buildAnalyzerReport(tasks,followups,from,to,group='daily',now=Date.now()){
 const dayList=dates(from,to);if(!['daily','weekly','monthly'].includes(group))throw Error('Invalid interval');
 const callbacksAvailable=Array.isArray(followups),done=new Set((followups||[]).filter(x=>x.done===true).map(x=>String(x.contactId).toLowerCase()));
 const byDay=new Map(dayList.map(d=>[d,accumulator()]));
 for(const t of uniqueTasks(tasks)){if(num(t.createdTime)===null)throw Error('Missing creation timestamp');const d=central(Number(t.createdTime)).date;const a=byDay.get(d);if(a)accumulate(a,t,done.has(String(t.id).toLowerCase()));}
 const groups=new Map();for(const [d,a] of byDay){const key=group==='daily'?d:group==='weekly'?week(d):d.slice(0,7);if(!groups.has(key))groups.set(key,[]);groups.get(key).push([d,a]);}
 const make=(label,entries)=>({label,from:entries[0][0],to:entries.at(-1)[0],...summarize(merge(entries.map(x=>x[1])),callbacksAvailable)});
 return {success:true,version:3,from,to,group,timezone:ZONE,entryPoint:ENTRY,asOf:new Date(now).toISOString(),partial:to>=central(now).date,callbacksAvailable,rows:[...groups].map(([k,v])=>make(k,v)),total:make('TOTAL',[...byDay]),daily:[...byDay].map(([k,a])=>make(k,[[k,a]]))};
}
export const hourLabel=h=>String(h%12||12)+(h<12?' AM':' PM');
export const peakLabel=h=>h?.length?h.map(hourLabel).join(', '):'—';

// Operational metrics use the same enriched evidence as the dashboard; retain
// the historical Analyzer termination classification as a separate audit view.
export function buildReport(tasks,followups,from,to,group='daily',now=Date.now(),aligned=false){
 const analyzer=buildAnalyzerReport(tasks,followups,from,to,group,now);
 if(!aligned)return analyzer;
 const scopedTasks=uniqueTasks(tasks);
 if(scopedTasks.some(t=>!['answered','abandoned','unresolved'].includes(t.operationalOutcome)))throw Error('missing-operational-evidence');
 const operational=scopedTasks.map(t=>({
   ...t,terminationType:t.operationalOutcome==='answered'?'normal':t.operationalOutcome==='abandoned'?'abandoned':'unresolved',
   // A connected active call is answered, but current-day duration may still change.
   isActive:t.operationalOutcome==='answered'?false:t.isActive,originallyActive:t.isActive===true,
   isContactHandled:t.operationalOutcome==='answered',
   lastTeam:{name:t.operationalTeam??t.lastTeam?.name??null}
 }));
 const report=buildAnalyzerReport(operational,followups,from,to,group,now);
 function reconcile(row,official){
  return {...row,analyzerHandled:official.handled,analyzerAbandoned:official.totalAbandoned,
    analyzerAbandonPct:official.abandonPct,analyzerPre:official.pre,analyzerPost:official.post,
    analyzerShort:official.short,analyzerAdjusted:official.adjusted,analyzerCalledBack:official.calledBack,
    analyzerRemaining:official.remainingAbandoned,
    ivrDepartures:official.ivrDepartures,ivrCompleted:official.ivrCompleted,ivrRemaining:official.ivrRemaining,
    activeContacts:official.active,activeAnswered:official.active-row.active,
    unresolved:row.active+row.otherOutcome,
    dashboardFollowups:row.totalAbandoned,dashboardCompleted:row.calledBack,dashboardRemaining:row.remainingAbandoned};
 }
 return {...report,version:4,classification:'dashboard-operational-v1',
  rows:report.rows.map((r,i)=>reconcile(r,analyzer.rows[i])),
  daily:report.daily.map((r,i)=>reconcile(r,analyzer.daily[i])),
  total:reconcile(report.total,analyzer.total)};
}
