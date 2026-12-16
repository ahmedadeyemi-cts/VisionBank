import {buildReport,followupIds,central,dates,addDays,dayStart,validDate,deliveryPeriod,deliveryPeriodLabel,centralStamp} from './metrics.mjs';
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
export async function loadTasks(search,from,to,now=Date.now()){dates(from,to);const start=dayStart(from),end=Math.min(now,dayStart(addDays(to,1))-1);if(start>end)throw sendError('future-date-range',400);let cursor=null;const results=[],seen=new Set();
 for(let i=0;i<100;i++){const query='{ taskDetails(from: '+start+' to: '+end+(cursor?' pagination: { cursor: '+JSON.stringify(cursor)+' }':'')+') { tasks { id isActive channelType direction createdTime endedTime lastActivityTime terminationType terminationReason abandonedType isContactHandled connectedCount connectedDuration wrapupDuration queueCount queueDuration firstQueueName lastQueue { id name } lastEntryPoint { id name } lastTeam { id name } } pageInfo { hasNextPage endCursor } } }';
 const data=await search(query);const root=data?.taskDetails;if(!Array.isArray(root?.tasks)||typeof root?.pageInfo?.hasNextPage!=='boolean')throw sendError('incomplete-webex-response');results.push(...root.tasks);if(!root.pageInfo.hasNextPage)return results;
 cursor=root.pageInfo.endCursor;if(!cursor||seen.has(cursor))throw sendError('incomplete-webex-pagination');seen.add(cursor);}
 throw sendError('report-too-large-select-shorter-range');}
export async function reportFor(deps,from,to,group,now=Date.now()){if(!validDate(from)||!validDate(to)||from>to||to>central(now).date||!['daily','weekly','monthly'].includes(group))throw sendError('invalid-report-range',400);try{dates(from,to);}catch{throw sendError('select-at-most-93-days',400);}
 const tasks=await loadTasks(deps.search,from,to,now);let followups=null;try{followups=await deps.followups(followupIds(tasks));if(!Array.isArray(followups))followups=null;}catch{}
 return buildReport(tasks,followups,from,to,group,now);}
const response=(obj,status=200,headers={})=>new Response(JSON.stringify(obj),{status,headers:{...headers,'Content-Type':'application/json','Cache-Control':'no-store'}});
const stateKey='ceg-report-settings:v1',schedulesKey='ceg-report-schedules:v2',deliveryPrefix='ceg-report-delivery:';
export async function reportingStore(request,storage){const u=new URL(request.url),op=u.pathname.split('/').at(-1);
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
async function mail(deps,conf,range,test=false,now=Date.now()){if(!conf.recipients.length)throw sendError('add-at-least-one-recipient',400);
 const key=test?'test:'+crypto.randomUUID():range.group+':'+range.from+':'+range.to;
 // Read the data before taking the send lock. Failed reads remain retryable.
 const report=await reportFor(deps,range.from,range.to,range.group,now);
 if(!report.callbacksAvailable||report.total.unknownElapsed||report.total.unknownQueue||report.total.unknownHandle||report.total.unknownWait||(!report.partial&&report.total.active))throw sendError('report-incomplete-email-not-sent');
 const periodLabel=deliveryPeriodLabel(range.group,conf.periodMode),reportType=range.group[0].toUpperCase()+range.group.slice(1),period=range.from===range.to?range.from:range.from+' to '+range.to;
 const snapshot=centralStamp(Date.parse(report.asOf));report.deliveryPeriod=periodLabel;
 const files=conf.formats.map(f=>attachment(report,f));
 const claim=await deps.store('claim',{key,period,frequency:range.group,periodMode:conf.periodMode,formats:conf.formats,recipientCount:conf.recipients.length,ccCount:conf.cc.length,testFrequency:test?conf.frequency:undefined});if(!claim.claimed)return {success:true,skipped:true,reason:test?'test-recently-attempted':'already-attempted'};
 const subject=(test?'TEST | ':'')+'VisionBank CEG '+reportType+' Performance | '+period+' | '+periodLabel;
 const text='VisionBank CEG '+reportType+' Performance Report\nReporting period: '+period+' (Central time)\nCoverage: '+periodLabel+'\nData as of: '+snapshot+'\n'+(report.partial?'Status: In progress — includes current-day data through the snapshot; results may change.\n':'Status: Closed date range; callback status can still change.\n')+'\nPerformance summary\nInbound: '+report.total.inbound+'\nQueued: '+report.total.queued+'\nTotal abandoned: '+report.total.totalAbandoned+' ('+display(report.total.abandonPct,'pct')+')\nAbandoned under 15 seconds: '+display(report.total.short)+'\nAdjusted abandoned: '+display(report.total.adjusted)+' ('+display(report.total.adjustedPct,'pct')+')\nCalled back and answered: '+report.total.calledBack+'\nAbandons after callbacks: '+report.total.remainingAbandoned+'\nAdjusted 15s+ after callbacks: '+display(report.total.remainingAdjusted)+'\nAdditional IVR customer departures: '+report.total.ivrDepartures+'\nDashboard follow-up eligible (Analyzer + IVR): '+report.total.dashboardFollowups+'\nDashboard follow-ups completed: '+report.total.dashboardCompleted+'\nDashboard follow-ups pending: '+report.total.dashboardRemaining+'\n'+(report.partial?'Active calls at snapshot (outcomes not finalized): '+report.total.active+'\n':'')+'\nAttached: '+conf.formats.map(f=>f==='xlsx'?'Excel (.xlsx)':'PDF').join(' and ')+' report(s) covering the reporting period above. Callback status as of '+snapshot+'.';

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
 if((op===''||op==='/export')&&method==='GET'){const report=await reportFor(deps,u.searchParams.get('from'),u.searchParams.get('to'),u.searchParams.get('group')||'daily');if(op==='')return response(report,200,cors);
 const f=attachment(report,u.searchParams.get('format'));return new Response(f.bytes,{headers:{...cors,'Cache-Control':'no-store','Content-Type':f.mime,'Content-Disposition':'attachment; filename="'+f.name+'"','Access-Control-Expose-Headers':'Content-Disposition'}});}
 return response({success:false,error:'unknown-report-endpoint'},404,cors);
 }catch(e){return response({success:false,error:e.code||'report-unavailable'},e.status||503,cors);}}
