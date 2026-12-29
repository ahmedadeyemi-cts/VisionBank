import {buildHoursReport,normalizeCalendar} from './calendar.mjs';
import {enrichEvidence} from './evidence.mjs';
import {buildReport,followupIds,central,dates,addDays,dayStart,validDate,deliveryPeriod,deliveryPeriodLabel,centralStamp,uniqueTasks,ENTRY} from './metrics.mjs';
import {attachment,base64,display} from './exports.mjs';
const defaults={enabled:false,frequency:'daily',time:'07:00',recipients:[],cc:[],periodMode:'current',formats:['pdf']};
const prefix='/api/webex/ceg-report';
const sendError=(code,status=503)=>Object.assign(Error(code),{status,code});
export function settings(input){const x={...defaults,...input};if(typeof x.enabled!=='boolean'||!['daily','weekly','monthly'].includes(x.frequency)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time))throw sendError('invalid-settings',400);
 const addresses=(values,code)=>{if(!Array.isArray(values)||values.length>20||values.some(t=>typeof t!=='string'))throw sendError(code,400);const normalized=[...new Set(values.map(t=>t.trim().toLowerCase()))];if(normalized.some(t=>t.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(t)||/[,;<>]/.test(t)||t.split('@').length!==2))throw sendError(code,400);return normalized;};
 const recipients=addresses(x.recipients,'invalid-recipients'),cc=addresses(x.cc,'invalid-cc').filter(t=>!recipients.includes(t));if(x.enabled&&!recipients.length)throw sendError('add-at-least-one-primary-recipient',400);
 if(!['current','previous'].includes(x.periodMode))throw sendError('invalid-period-mode',400);
 if(!Array.isArray(x.formats)||!x.formats.length||x.formats.some(f=>!['pdf','xlsx'].includes(f)))throw sendError('invalid-formats',400);
 return {enabled:x.enabled,frequency:x.frequency,time:x.time,recipients,cc,periodMode:x.periodMode,formats:[...new Set(x.formats)]};}
const frequencies=['daily','weekly','monthly'];
function defaultSchedules(legacy=defaults){const old=settings(legacy);return frequencies.map(f=>({...settings(f===old.frequency?old:{...defaults,frequency:f}),...(f==='weekly'?{sendDay:1}:f==='monthly'?{sendDay:1}:{})}));}
export function validateSchedules(input){
 if(!Array.isArray(input)||input.length!==frequencies.length||frequencies.some(f=>input.filter(x=>x?.frequency===f).length!==1))throw sendError('invalid-schedules',400);
 return frequencies.map(f=>{const raw=input.find(x=>x.frequency===f),conf=settings(raw);
  if(f==='daily')return conf;
  const sendDay=raw.sendDay??1,max=f==='weekly'?7:28;if(!Number.isInteger(sendDay)||sendDay<1||sendDay>max)throw sendError('invalid-delivery-day',400);
  return {...conf,sendDay};
 });
}
export async function loadTasks(search,from,to,now=Date.now(),aligned=false){dates(from,to);const start=dayStart(from),end=Math.min(now,dayStart(addDays(to,1))-1);if(start>end)throw sendError('future-date-range',400);let cursor=null;const results=[],seen=new Set();
 for(let i=0;i<100;i++){const query='{ taskDetails(from: '+start+' to: '+end+(cursor?' pagination: { cursor: '+JSON.stringify(cursor)+' }':'')+') { tasks { id isActive channelType direction createdTime endedTime lastActivityTime terminationType terminationReason abandonedType contactHandleType abandonedSlCount isContactHandled connectedCount connectedDuration wrapupDuration queueCount queueDuration firstQueueName lastQueue { id name } lastEntryPoint { id name } lastTeam { id name } } pageInfo { hasNextPage endCursor } } }';
 const data=await search(query);const root=data?.taskDetails;if(!Array.isArray(root?.tasks)||typeof root?.pageInfo?.hasNextPage!=='boolean')throw sendError('incomplete-webex-response');results.push(...root.tasks);if(!root.pageInfo.hasNextPage)return aligned?enrichEvidence(search,uniqueTasks(results),start,end):results;
 cursor=root.pageInfo.endCursor;if(!cursor||seen.has(cursor))throw sendError('incomplete-webex-pagination');seen.add(cursor);}
 throw sendError('report-too-large-select-shorter-range');}
// A shared, organization-scoped cache reuses complete day slices across reports.
 // Only the scoped reporting fields returned by Webex are retained, never ANI or customer names.
const CACHE_PREFIX='ceg-call-day:v1:',CACHE_INDEX='ceg-call-index:v1',CACHE_LEASE='ceg-call-lease:v1',CACHE_COOLDOWN='ceg-call-cooldown:v1';
// Compact only the fields the metric engine needs. This also removes unused queue/team IDs.
const CACHE_FIELDS=['id','isActive','createdTime','endedTime','lastActivityTime','terminationType','terminationReason','abandonedType','isContactHandled','connectedCount','connectedDuration','wrapupDuration','queueCount','queueDuration'];
function packCache(entry){return {at:entry.at,complete:entry.complete,evidenceVersion:entry.evidenceVersion??0,packed:entry.rows.map(t=>[...CACHE_FIELDS.map(k=>t[k]??null),Boolean(t.firstQueueName||t.lastQueue?.name),t.lastTeam?.name??null,t.operationalOutcome??null,t.operationalTeam??null])};}
function unpackCache(entry){if(!entry||!Array.isArray(entry.packed))return null;return {at:entry.at,complete:entry.complete,evidenceVersion:entry.evidenceVersion??0,rows:entry.packed.map(a=>({...Object.fromEntries(CACHE_FIELDS.map((k,i)=>[k,a[i]])),channelType:'telephony',direction:'inbound',lastEntryPoint:{name:ENTRY},firstQueueName:a[CACHE_FIELDS.length],lastTeam:{name:a[CACHE_FIELDS.length+1]},operationalOutcome:a[CACHE_FIELDS.length+2],operationalTeam:a[CACHE_FIELDS.length+3]}))};}
const CURRENT_TTL=45_000,RECENT_TTL=300_000,HISTORICAL_TTL=3_600_000,MAX_STALE=86_400_000;
function cacheEntryValid(entry,day,now,aligned=false){return entry&&(!aligned||entry.evidenceVersion===1)&&Array.isArray(entry.rows)&&Number.isFinite(entry.at)&&entry.at<=now&&now-entry.at<=MAX_STALE&&(day===central(now).date||entry.complete===true);}
function cacheFresh(entry,day,now,aligned=false){if(!cacheEntryValid(entry,day,now,aligned))return false;const today=central(now).date,ttl=day===today||entry.rows.some(t=>t.isActive===true)?CURRENT_TTL:day>=addDays(today,-2)?RECENT_TTL:HISTORICAL_TTL;return now-entry.at<=ttl;}
function cacheRetry(code,retry){return Object.assign(sendError(code,code==='upstream-rate-limited'?429:503),{retryAfter:Math.max(1,Math.ceil(retry||5))});}
function reportTaskResult(entries,days,now,used,stale=false){
 const rows=days.flatMap(d=>entries[d].rows),oldest=Math.min(...days.map(d=>entries[d].at));
 return {tasks:rows,cache:{cachedDays:used,stale,oldestFetchedAt:new Date(oldest).toISOString(),currentDayThrough:days.includes(central(now).date)?new Date(entries[central(now).date].at).toISOString():null}};
}
async function loadReportTasks(deps,from,to,now,allowStale){
 const days=dates(from,to),today=central(now).date,aligned=deps.operational===true;
 if(!deps.store)return {tasks:await loadTasks(deps.search,from,to,now,aligned),cache:null};
 let entries;
 try{const r=await deps.store('cache-read',{days});if(!r.entries||typeof r.entries!=='object')throw Error('cache-unavailable');entries=r.entries;}
 catch{return {tasks:await loadTasks(deps.search,from,to,now,aligned),cache:null};}
 const fresh=()=>days.filter(d=>cacheFresh(entries[d],d,now,aligned));
 if(fresh().length===days.length)return reportTaskResult(entries,days,now,days.length);
 // Only a fully fetched closed date range may use a recent last-known snapshot on rate limit.
 const fallback=()=>allowStale&&days.every(d=>d!==today&&cacheEntryValid(entries[d],d,now,aligned));
 const token=crypto.randomUUID();let lock;
 try{lock=await deps.store('cache-lease',{token});}catch{return {tasks:await loadTasks(deps.search,from,to,now,aligned),cache:null};}
 if(!lock.acquired){if(fallback())return reportTaskResult(entries,days,now,days.length,true);throw cacheRetry(lock.rateLimited?'upstream-rate-limited':'report-busy',lock.retryAfterSeconds);}
 let cooldown=0;
 try{
  // Another request may have populated the cache between the read and lease acquisition.
  try{const latest=await deps.store('cache-read',{days});if(latest.entries)entries=latest.entries;}catch{}
  const used=fresh().length,missing=days.filter(d=>!cacheFresh(entries[d],d,now,aligned)),runs=[];
  for(const d of missing){const last=runs.at(-1);if(last&&last.length<(aligned?14:30)&&addDays(last.at(-1),1)===d)last.push(d);else runs.push([d]);}
  // Fetch contiguous missing days as one paginated request, not one request per day.
  for(const run of runs){
   const tasks=uniqueTasks(await loadTasks(deps.search,run[0],run.at(-1),now,aligned)),batch={};
   for(const d of run)batch[d]={at:now,complete:d!==today,evidenceVersion:aligned?1:0,rows:[]};
   for(const t of tasks){if(t.createdTime===null||t.createdTime===undefined||t.createdTime===''||!Number.isFinite(Number(t.createdTime))||Number(t.createdTime)<0)throw Error('Missing creation timestamp');const d=central(Number(t.createdTime)).date;if(batch[d])batch[d].rows.push(t);}
   Object.assign(entries,batch);
   try{await deps.store('cache-write',{entries:batch});}catch{} // A cache write must never invalidate a successful source read.
  }
  return reportTaskResult(entries,days,now,used);
 }catch(e){
  if(e.code==='upstream-rate-limited'){cooldown=Math.max(1,Math.ceil(e.retryAfter||15));if(fallback())return reportTaskResult(entries,days,now,days.length,true);throw cacheRetry('upstream-rate-limited',cooldown);}
  throw e;
 }finally{try{await deps.store('cache-release',{token,cooldown});}catch{}}
}
// Cache the complete Webex calendar separately from call records. A calendar
// failure must never silently turn an all-hours report into a business-hours report.
async function currentCalendar(deps,now){
 if(!deps.calendar)return null;
 let cached=null;
 try{cached=(await deps.store('calendar-read')).calendar;}catch{}
 const age=now-Date.parse(cached?.fetchedAt);
 if(cached&&Number.isFinite(age)&&age>=-10000&&age<60000){normalizeCalendar(cached);return cached;}
 const calendar=await deps.calendar();
 if(!calendar||!Number.isFinite(Date.parse(calendar.fetchedAt)))throw sendError('webex-business-calendar-unavailable');
 normalizeCalendar(calendar);
 try{await deps.store('calendar-write',{calendar});}catch{}
 return calendar;
}
export async function reportFor(deps,from,to,group,now=Date.now(),allowStale=true){if(!validDate(from)||!validDate(to)||from>to||to>central(now).date||!['daily','weekly','monthly'].includes(group))throw sendError('invalid-report-range',400);try{dates(from,to);}catch{throw sendError('select-at-most-93-days',400);}
 const calendar=await currentCalendar(deps,now);const {tasks,cache}=await loadReportTasks(deps,from,to,now,allowStale);let followups=null;try{followups=await deps.followups(followupIds(tasks));if(!Array.isArray(followups))followups=null;}catch{}
 const report=calendar?buildHoursReport(tasks,followups,from,to,group,now,deps.operational===true,calendar):buildReport(tasks,followups,from,to,group,now,deps.operational===true);if(cache)report.webexCache=cache;return report;}
const response=(obj,status=200,headers={})=>new Response(JSON.stringify(obj),{status,headers:{...headers,'Content-Type':'application/json','Cache-Control':'no-store'}});
const calendarKey='ceg-report-calendar:v1',stateKey='ceg-report-settings:v1',schedulesKey='ceg-report-schedules:v2',deliveryPrefix='ceg-report-delivery:';
export async function reportingStore(request,storage){const u=new URL(request.url),op=u.pathname.split('/').at(-1);
 // Cache endpoints are internal to this organization-scoped Durable Object.
 if(op==='calendar-read'&&request.method==='GET')return response({success:true,calendar:await storage.get(calendarKey)||null});
 if(op==='calendar-write'&&request.method==='POST'){
  const {calendar}=await request.json();normalizeCalendar(calendar);
  if(!Number.isFinite(Date.parse(calendar.fetchedAt))||JSON.stringify(calendar).length>90000)return response({success:false,error:'invalid-calendar'},400);
  await storage.transaction(async tx=>{const old=await tx.get(calendarKey);if(!old||Date.parse(calendar.fetchedAt)>=Date.parse(old.fetchedAt))await tx.put(calendarKey,calendar);});return response({success:true});
 }

 if(op==='cache-read'&&request.method==='POST'){
  const {days}=await request.json();if(!Array.isArray(days)||days.length>93||days.some(d=>!validDate(d)))return response({success:false,error:'invalid-cache-days'},400);
  const entries={};for(const day of days){const entry=unpackCache(await storage.get(CACHE_PREFIX+day));if(entry)entries[day]=entry;}return response({success:true,entries});
 }
 if(op==='cache-write'&&request.method==='POST'){
  const {entries}=await request.json();if(!entries||typeof entries!=='object'||Object.keys(entries).length>93)return response({success:false,error:'invalid-cache-entries'},400);
  // Keep values comfortably below the Durable Object per-value limit. Large days remain uncached.
  const saved=await storage.transaction(async tx=>{
   const index=await tx.get(CACHE_INDEX)||{},at=Date.now();let n=0;
   for(const [day,entry] of Object.entries(entries)){if(!validDate(day)||!entry||!Array.isArray(entry.rows)||!Number.isFinite(entry.at)||typeof entry.complete!=='boolean')continue;
    const packed=packCache(entry);if(new TextEncoder().encode(JSON.stringify(packed)).length>100_000)continue;
    const old=await tx.get(CACHE_PREFIX+day);if(old&&old.at>entry.at)continue;
    await tx.put(CACHE_PREFIX+day,packed);index[day]=entry.at;n++;
   }
   if(typeof tx.delete==='function'){
    const ranked=Object.keys(index).sort((a,b)=>index[b]-index[a]),expired=ranked.filter((d,i)=>at-index[d]>MAX_STALE||i>=120);
    for(const d of expired){await tx.delete(CACHE_PREFIX+d);delete index[d];}
   }
   await tx.put(CACHE_INDEX,index);return n;
  });return response({success:true,saved});
 }
 if(op==='cache-lease'&&request.method==='POST'){
  const {token}=await request.json();if(typeof token!=='string'||!/^[a-f0-9-]{36}$/.test(token))return response({success:false,error:'invalid-cache-token'},400);
  const result=await storage.transaction(async tx=>{const now=Date.now(),cooldown=await tx.get(CACHE_COOLDOWN)||0,lease=await tx.get(CACHE_LEASE);
   if(cooldown>now)return {acquired:false,rateLimited:true,retryAfterSeconds:Math.ceil((cooldown-now)/1000)};
   if(lease&&lease.until>now)return {acquired:false,retryAfterSeconds:Math.min(10,Math.ceil((lease.until-now)/1000))};
   await tx.put(CACHE_LEASE,{token,until:now+95_000});return {acquired:true};});return response({success:true,...result});
 }
 if(op==='cache-release'&&request.method==='POST'){
  const {token,cooldown}=await request.json();await storage.transaction(async tx=>{const lease=await tx.get(CACHE_LEASE);if(lease?.token!==token)return;
   if(Number.isFinite(cooldown)&&cooldown>0)await tx.put(CACHE_COOLDOWN,Date.now()+Math.ceil(cooldown)*1000);
   await tx.put(CACHE_LEASE,{token:'',until:0});});return response({success:true});
 }
 if(op==='schedules'&&request.method==='GET'){const saved=await storage.get(schedulesKey);const schedules=saved?validateSchedules(saved):defaultSchedules(await storage.get(stateKey)||defaults);return response({success:true,schedules});}
 if(op==='schedules'&&request.method==='POST'){const schedules=validateSchedules((await request.json()).schedules);await storage.put(schedulesKey,schedules);return response({success:true,schedules});}
 if(op==='settings'&&request.method==='GET')return response({success:true,settings:await storage.get(stateKey)||defaults});
 if(op==='settings'&&request.method==='POST'){if(await storage.get(schedulesKey))return response({success:false,error:'reload-scheduling-page'},409);const conf=settings(await request.json());await storage.put(stateKey,conf);return response({success:true,settings:conf});}
 if(op==='history'&&request.method==='GET'){const all=await storage.list({prefix:deliveryPrefix,reverse:true,limit:50});return response({success:true,history:[...all.values()].sort((a,b)=>b.at.localeCompare(a.at)).slice(0,30)});}
 if(op==='claim'&&request.method==='POST'){const body=await request.json();if(!/^[a-z0-9:-]{1,100}$/.test(body.key))return response({success:false},400);const key=deliveryPrefix+body.key;
 const entry=await storage.transaction(async tx=>{if(await tx.get(key))return null;if(body.testFrequency){if(!frequencies.includes(body.testFrequency))return null;const lock='ceg-report-test-last:'+body.testFrequency,now=Date.now(),last=await tx.get(lock);if(typeof last==='number'&&now-last<300000)return null;await tx.put(lock,now);}const row={key:body.key,period:body.period,formats:body.formats,recipientCount:body.recipientCount,ccCount:body.ccCount??0,frequency:body.frequency,periodMode:body.periodMode,at:new Date().toISOString(),status:'sending'};await tx.put(key,row);return row;});
 return response({success:true,claimed:!!entry});}
 if(op==='finish'&&request.method==='POST'){const body=await request.json();if(!/^[a-z0-9:-]{1,100}$/.test(body.key)||!['sent','uncertain'].includes(body.status))return response({success:false},400);const key=deliveryPrefix+body.key;await storage.transaction(async tx=>{const old=await tx.get(key);if(old?.status==='sending')await tx.put(key,{...old,status:body.status,finishedAt:new Date().toISOString()});});return response({success:true});}
 return response({success:false,error:'unknown-report-storage-operation'},404);}
function scheduledDay(frequency,now,sendDay=1){const today=central(now).date;
 return frequency==='daily'||(frequency==='weekly'&&(new Date(today+'T00:00:00Z').getUTCDay()||7)===sendDay)||(frequency==='monthly'&&Number(today.slice(-2))===sendDay);}
export function previousPeriod(frequency,now,sendDay=1){return scheduledDay(frequency,now,sendDay)?deliveryPeriod(frequency,'previous',now):null;}
function performanceLines(t){
 const f=(key,type)=>display(t[key],type);
 return [
  'Inbound: '+f('inbound'),'Queued: '+f('queued'),'Answered: '+f('handled'),'Abandoned: '+f('totalAbandoned')+' ('+f('abandonPct','pct')+')',
  'Abandoned before / after queue: '+f('pre')+' / '+f('post'),'Under 15 seconds: '+f('short'),'Adjusted abandoned: '+f('adjusted')+' ('+f('adjustedPct','pct')+')',
  'Busiest hour(s): '+f('busiestHours','peak'),'Highest abandonment hour(s): '+f('highAbandonHours','peak'),'Average / maximum wait: '+f('averageWait','time')+' / '+f('maxWait','time'),'Average handle: '+f('averageHandle','time'),
  'Called back and answered: '+f('calledBack'),'Abandons after callbacks: '+f('remainingAbandoned'),'Adjusted after callbacks (15s+): '+f('remainingAdjusted'),
  'CEG answered: '+f('ceg')+' ('+f('cegPct','pct')+')','Back-Up CEG answered: '+f('backup')+' ('+f('backupPct','pct')+')','Retail CEG answered: '+f('retail')+' ('+f('retailPct','pct')+')',
  'Unresolved: '+f('unresolved'),'Analyzer handled / abandoned: '+f('analyzerHandled')+' / '+f('analyzerAbandoned')
 ].join('\n');
}
async function mail(deps,conf,range,test=false,now=Date.now()){if(!conf.recipients.length)throw sendError('add-at-least-one-recipient',400);
 const key=test?'test:'+crypto.randomUUID():range.group+':'+range.from+':'+range.to;
 // Read the data before taking the send lock. Failed reads remain retryable.
 const report=await reportFor(deps,range.from,range.to,range.group,now,false);
 if(!report.callbacksAvailable||report.total.unknownElapsed||report.total.unknownQueue||report.total.unknownHandle||report.total.unknownWait||(!report.partial&&(report.total.activeContacts??report.total.active)))throw sendError('report-incomplete-email-not-sent');
 const periodLabel=deliveryPeriodLabel(range.group,conf.periodMode),reportType=range.group[0].toUpperCase()+range.group.slice(1),period=range.from===range.to?range.from:range.from+' to '+range.to;
 const snapshot=centralStamp(Date.parse(report.asOf)),webexSnapshot=report.webexCache?.currentDayThrough?centralStamp(Date.parse(report.webexCache.currentDayThrough)):snapshot;report.deliveryPeriod=periodLabel;
 const files=conf.formats.map(f=>attachment(report,f));
 const claim=await deps.store('claim',{key,period,frequency:range.group,periodMode:conf.periodMode,formats:conf.formats,recipientCount:conf.recipients.length,ccCount:conf.cc.length,testFrequency:test?conf.frequency:undefined});if(!claim.claimed)return {success:true,skipped:true,reason:test?'test-recently-attempted':'already-attempted'};
 const subject=(test?'TEST | ':'')+'VisionBank CEG '+reportType+' Performance | '+period+' | '+periodLabel+(report.afterHours?' | Business hours + after hours':'');
 const after=report.afterHours?.total,all=report.allHours?.total,cal=report.hoursCalendar;
 const summaryExtra=after?'\n\nAfter-hours activity (excluded from business-hours KPIs)\n'+performanceLines(after)+'\n\nAll-hours reconciliation: '+all.inbound+' inbound; '+all.handled+' answered; '+all.totalAbandoned+' abandoned; '+display(all.unresolved)+' unresolved.\nCalendar: Webex '+cal.name+' (Central); fetched '+centralStamp(Date.parse(cal.fetchedAt))+'. Calls are assigned by entry time. See attachments for actual open windows and exceptions.':'';
 const text='VisionBank CEG '+reportType+' Performance Report\nReporting period: '+period+' (Central time)\nCoverage: '+periodLabel+'\nData as of: '+webexSnapshot+'\n'+(report.webexCache?.cachedDays?'Webex cache: '+report.webexCache.cachedDays+' day(s) reused; oldest source fetch '+centralStamp(Date.parse(report.webexCache.oldestFetchedAt))+'\n':'')+(report.partial?'Status: In progress — includes current-day data through the snapshot; results may change.\n':'Status: Closed date range; callback status can still change.\n')+'\n'+(after?'Business-hours performance (dashboard-aligned; excludes closed hours)':'Performance summary'+(report.classification?' (dashboard-aligned)':''))+'\nInbound: '+report.total.inbound+'\nQueued: '+report.total.queued+'\nCalls handled: '+report.total.handled+'\nCEG answered: '+report.total.ceg+' ('+display(report.total.cegPct,'pct')+')\nBack-Up CEG answered: '+report.total.backup+' ('+display(report.total.backupPct,'pct')+')\nRetail CEG answered: '+report.total.retail+' ('+display(report.total.retailPct,'pct')+')'+(report.total.other?'\nOther/unmapped handled (audit): '+report.total.other:'')+'\nTotal abandoned: '+report.total.totalAbandoned+' ('+display(report.total.abandonPct,'pct')+')\nAbandoned under 15 seconds: '+display(report.total.short)+'\nAdjusted abandoned: '+display(report.total.adjusted)+' ('+display(report.total.adjustedPct,'pct')+')\nCalled back and answered: '+report.total.calledBack+'\nAbandons after callbacks: '+report.total.remainingAbandoned+'\nAdjusted 15s+ after callbacks: '+display(report.total.remainingAdjusted)+'\nIVR customer departures (Analyzer category): '+report.total.ivrDepartures+(report.classification?'\n\nAnalyzer reconciliation (termination-based):\nHandled: '+report.total.analyzerHandled+'\nAbandoned: '+report.total.analyzerAbandoned+' ('+display(report.total.analyzerAbandonPct,'pct')+')\nUnresolved operational contacts: '+report.total.unresolved:'')+'\nDashboard follow-up eligible: '+report.total.dashboardFollowups+'\nDashboard follow-ups completed: '+report.total.dashboardCompleted+'\nDashboard follow-ups pending: '+report.total.dashboardRemaining+'\n'+(report.partial?'Active calls at snapshot (outcomes not finalized): '+(report.total.activeContacts??report.total.active)+'\n':'')+summaryExtra+'\nAttached: '+conf.formats.map(f=>f==='xlsx'?'Excel (.xlsx)':'PDF').join(' and ')+' report(s) covering the reporting period above. Callback status as of '+snapshot+'.';

 try{const result=await deps.send({to:conf.recipients.join(','),cc:conf.cc.join(','),subject,text,html:'<p>'+text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\n','<br>')+'</p>',attachments:files.map(f=>({name:f.name,content:base64(f.bytes)}))});if(result?.success!==true)throw Error('Email provider did not confirm');await deps.store('finish',{key,status:'sent'});return {success:true,status:'sent',frequency:range.group,period,coverage:periodLabel,asOf:report.asOf};}
 catch{try{await deps.store('finish',{key,status:'uncertain'});}catch{}throw sendError('delivery-uncertain-review-history-before-retry');}}
export async function scheduled(deps,now=Date.now()){
 const {schedules}=await deps.store('schedules');const configs=validateSchedules(schedules);
 const minute=t=>{const [h,m]=t.split(':').map(Number);return h*60+m;};const currentMinute=minute(central(now).time);
 const due=configs.filter(c=>c.enabled&&currentMinute>=minute(c.time)&&currentMinute<minute(c.time)+15).filter(c=>scheduledDay(c.frequency,now,c.sendDay)).map(c=>({c,range:deliveryPeriod(c.frequency,c.periodMode,now)}));
 if(!due.length)return;
 const history=(await deps.store('history')).history;const results=[];
 for(const {c,range} of due){
  const key=range.group+':'+range.from+':'+range.to;if(history.some(x=>x.key===key))continue;
  try{results.push(await mail(deps,c,range,false,now));}catch(e){results.push({success:false,frequency:c.frequency,error:e.code||'report-unavailable'});}
 }
 return results;
}
export async function handle(request,deps,cors,now=Date.now()){const u=new URL(request.url),op=u.pathname.slice(prefix.length),method=request.method;try{
 const admin=op==='/settings';const auth=await deps.authorize(request,admin);if(!auth.ok)return response({success:false,error:auth.error},auth.status,cors);
 // Reporting delivery follows the same network/hour/license checks as the dashboard.
 // Browser writes and test sends must originate from the approved dashboard site.
 if(method==='POST'&&['/schedules','/test'].includes(op)&&request.headers.get('Origin')!=='https://visionbank-dashboard.onrender.com')return response({success:false,error:'invalid-origin'},403,cors);
 if(op==='/delivery-summary'&&method==='GET'){
  const {schedules}=await deps.store('schedules');const configs=validateSchedules(schedules);
  return response({success:true,schedules:configs.map(conf=>({...conf,timezone:'America/Chicago'}))},200,cors);
 }
 if(op==='/schedules'&&method==='GET')return response(await deps.store('schedules'),200,cors);
 if(op==='/schedules'&&method==='POST')return response(await deps.store('schedules',{schedules:validateSchedules((await request.json()).schedules)}),200,cors);
 if(op==='/settings'&&method==='GET')return response(await deps.store('settings'),200,cors);
 if(op==='/settings'&&method==='POST')return response(await deps.store('settings',settings(await request.json())),200,cors);
 if(op==='/history'&&method==='GET')return response(await deps.store('history'),200,cors);
 if(op==='/test'&&method==='POST'){const body=await request.json();const configs=validateSchedules((await deps.store('schedules')).schedules);const conf=configs.find(c=>c.frequency===(body.schedule||body.group||'daily'));if(!conf)throw sendError('invalid-test-schedule',400);return response(await mail(deps,conf,deliveryPeriod(conf.frequency,conf.periodMode,now),true,now),200,cors);}
 if((op===''||op==='/export')&&method==='GET'){const report=await reportFor(deps,u.searchParams.get('from'),u.searchParams.get('to'),u.searchParams.get('group')||'daily',now);if(op==='')return response(report,200,cors);
 const f=attachment(report,u.searchParams.get('format'));return new Response(f.bytes,{headers:{...cors,'Cache-Control':'no-store','Content-Type':f.mime,'Content-Disposition':'attachment; filename="'+f.name+'"','Access-Control-Expose-Headers':'Content-Disposition'}});}
 return response({success:false,error:'unknown-report-endpoint'},404,cors);
 }catch(e){const retry=e.retryAfter?Math.max(1,Math.ceil(e.retryAfter)):undefined;return response({success:false,error:e.code||'report-unavailable',...(retry?{retryAfterSeconds:retry}:{})},e.code==='upstream-rate-limited'?429:e.status||503,{...cors,...(retry?{'Retry-After':String(retry)}:{})});}}
