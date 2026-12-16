import {buildReport,followupIds,central,dates,addDays,dayStart,validDate} from './metrics.mjs';
import {attachment,base64,display} from './exports.mjs';
const defaults={enabled:false,frequency:'daily',time:'07:00',recipients:[],formats:['pdf']};
const prefix='/api/webex/ceg-report';
const sendError=(code,status=503)=>Object.assign(Error(code),{status,code});
export function settings(input){const x={...defaults,...input};if(typeof x.enabled!=='boolean'||!['daily','weekly','monthly'].includes(x.frequency)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time))throw sendError('invalid-settings',400);
 if(!Array.isArray(x.recipients)||x.recipients.length>20)throw sendError('invalid-recipients',400);
 const recipients=[...new Set(x.recipients.map(t=>String(t).trim().toLowerCase()))];if(recipients.some(t=>t.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(t)||t.includes(','))||(x.enabled&&!recipients.length))throw sendError('invalid-recipients',400);
 if(!Array.isArray(x.formats)||!x.formats.length||x.formats.some(f=>!['pdf','xlsx'].includes(f)))throw sendError('invalid-formats',400);
 return {enabled:x.enabled,frequency:x.frequency,time:x.time,recipients,formats:[...new Set(x.formats)]};}
export async function loadTasks(search,from,to,now=Date.now()){dates(from,to);const start=dayStart(from),end=Math.min(now,dayStart(addDays(to,1))-1);if(start>end)throw sendError('future-date-range',400);let cursor=null;const results=[],seen=new Set();
 for(let i=0;i<100;i++){const query='{ taskDetails(from: '+start+' to: '+end+(cursor?' pagination: { cursor: '+JSON.stringify(cursor)+' }':'')+') { tasks { id isActive channelType direction createdTime endedTime lastActivityTime terminationType terminationReason abandonedType isContactHandled connectedCount connectedDuration wrapupDuration queueCount queueDuration firstQueueName lastQueue { id name } lastEntryPoint { id name } lastTeam { id name } } pageInfo { hasNextPage endCursor } } }';
 const data=await search(query);const root=data?.taskDetails;if(!Array.isArray(root?.tasks)||typeof root?.pageInfo?.hasNextPage!=='boolean')throw sendError('incomplete-webex-response');results.push(...root.tasks);if(!root.pageInfo.hasNextPage)return results;
 cursor=root.pageInfo.endCursor;if(!cursor||seen.has(cursor))throw sendError('incomplete-webex-pagination');seen.add(cursor);}
 throw sendError('report-too-large-select-shorter-range');}
export async function reportFor(deps,from,to,group,now=Date.now()){if(!validDate(from)||!validDate(to)||from>to||to>central(now).date||!['daily','weekly','monthly'].includes(group))throw sendError('invalid-report-range',400);try{dates(from,to);}catch{throw sendError('select-at-most-93-days',400);}
 const tasks=await loadTasks(deps.search,from,to,now);let followups=null;try{followups=await deps.followups(followupIds(tasks));if(!Array.isArray(followups))followups=null;}catch{}
 return buildReport(tasks,followups,from,to,group,now);}
const response=(obj,status=200,headers={})=>new Response(JSON.stringify(obj),{status,headers:{...headers,'Content-Type':'application/json','Cache-Control':'no-store'}});
const stateKey='ceg-report-settings:v1',deliveryPrefix='ceg-report-delivery:';
export async function reportingStore(request,storage){const u=new URL(request.url),op=u.pathname.split('/').at(-1);
 if(op==='settings'&&request.method==='GET')return response({success:true,settings:await storage.get(stateKey)||defaults});
 if(op==='settings'&&request.method==='POST'){const conf=settings(await request.json());await storage.put(stateKey,conf);return response({success:true,settings:conf});}
 if(op==='history'&&request.method==='GET'){const all=await storage.list({prefix:deliveryPrefix,reverse:true,limit:50});return response({success:true,history:[...all.values()].sort((a,b)=>b.at.localeCompare(a.at)).slice(0,30)});}
 if(op==='claim'&&request.method==='POST'){const body=await request.json();if(!/^[a-z0-9:-]{1,100}$/.test(body.key))return response({success:false},400);const key=deliveryPrefix+body.key;
 const entry=await storage.transaction(async tx=>{if(await tx.get(key))return null;const row={key:body.key,period:body.period,formats:body.formats,recipientCount:body.recipientCount,at:new Date().toISOString(),status:'sending'};await tx.put(key,row);return row;});
 return response({success:true,claimed:!!entry});}
 if(op==='finish'&&request.method==='POST'){const body=await request.json();if(!/^[a-z0-9:-]{1,100}$/.test(body.key)||!['sent','uncertain'].includes(body.status))return response({success:false},400);const key=deliveryPrefix+body.key;await storage.transaction(async tx=>{const old=await tx.get(key);if(old?.status==='sending')await tx.put(key,{...old,status:body.status,finishedAt:new Date().toISOString()});});return response({success:true});}
 return response({success:false,error:'unknown-report-storage-operation'},404);}
export function previousPeriod(frequency,now){const today=central(now).date,prev=addDays(today,-1);
 if(frequency==='daily')return {from:prev,to:prev,group:'daily'};
 if(frequency==='weekly'){if(new Date(today+'T00:00:00Z').getUTCDay()!==1)return null;return {from:addDays(today,-7),to:prev,group:'weekly'};}
 if(frequency==='monthly'){if(!today.endsWith('-01'))return null;return {from:prev.slice(0,7)+'-01',to:prev,group:'monthly'};}return null;}
async function mail(deps,conf,range,test=false){if(!conf.recipients.length)throw sendError('add-at-least-one-recipient',400);
 const key=test?'test:'+crypto.randomUUID():range.group+':'+range.from+':'+range.to;
 // Read the data before taking the send lock. Failed reads remain retryable.
 const report=await reportFor(deps,range.from,range.to,range.group);
 if(!report.callbacksAvailable||report.total.unknownElapsed||report.total.unknownQueue||report.total.unknownHandle||report.total.unknownWait||report.total.active)throw sendError('report-incomplete-email-not-sent');
 const files=conf.formats.map(f=>attachment(report,f));
 const claim=await deps.store('claim',{key,period:range.from+' to '+range.to,formats:conf.formats,recipientCount:conf.recipients.length});if(!claim.claimed)return {success:true,skipped:true,reason:'already-attempted'};
 const subject=(test?'TEST | ':'')+'VisionBank CEG '+range.group+' performance | '+range.from+(range.from===range.to?'':' to '+range.to);
 const text='VisionBank CEG performance (Central time)\nInbound: '+report.total.inbound+'\nQueued: '+report.total.queued+'\nTotal abandoned: '+report.total.totalAbandoned+' ('+display(report.total.abandonPct,'pct')+')\nCalled back and answered: '+report.total.calledBack+'\nAbandons after callbacks: '+report.total.remainingAbandoned+'\nAdditional IVR customer departures: '+report.total.ivrDepartures+'\nDashboard follow-up eligible (Analyzer + IVR): '+report.total.dashboardFollowups+'\nDashboard follow-ups completed: '+report.total.dashboardCompleted+'\nDashboard follow-ups pending: '+report.total.dashboardRemaining+'\nSee attached '+conf.formats.map(f=>f.toUpperCase()).join(' and ')+' report. Callback status is as of '+report.asOf+'.';
 try{const result=await deps.send({to:conf.recipients.join(','),subject,text,html:'<p>'+text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\n','<br>')+'</p>',attachments:files.map(f=>({name:f.name,content:base64(f.bytes)}))});if(result?.success!==true)throw Error('Email provider did not confirm');await deps.store('finish',{key,status:'sent'});return {success:true,status:'sent'};}
 catch{try{await deps.store('finish',{key,status:'uncertain'});}catch{}throw sendError('delivery-uncertain-review-history-before-retry');}}
export async function scheduled(deps,now=Date.now()){const conf=settings((await deps.store('settings')).settings);if(!conf.enabled||central(now).time<conf.time)return;const range=previousPeriod(conf.frequency,now);if(!range)return;const history=(await deps.store('history')).history;const key=range.group+':'+range.from+':'+range.to;if(history.some(x=>x.key===key))return;return mail(deps,conf,range);}
export async function handle(request,deps,cors){const u=new URL(request.url),op=u.pathname.slice(prefix.length),method=request.method;try{
 const admin=op==='/settings'||op==='/history'||op==='/test';const auth=await deps.authorize(request,admin);if(!auth.ok)return response({success:false,error:auth.error},auth.status,cors);
 // Approved dashboard users can read the current delivery configuration.
 // The existing administrator-only settings, history and test routes are unchanged.
 if(op==='/delivery-summary'&&method==='GET'){
  const conf=settings((await deps.store('settings')).settings);
  return response({success:true,delivery:{enabled:conf.enabled,frequency:conf.frequency,time:conf.time,timezone:'America/Chicago',recipients:conf.recipients,formats:conf.formats}},200,cors);
 }
 if(op==='/settings'&&method==='GET')return response(await deps.store('settings'),200,cors);
 if(op==='/settings'&&method==='POST')return response(await deps.store('settings',settings(await request.json())),200,cors);
 if(op==='/history'&&method==='GET')return response(await deps.store('history'),200,cors);
 if(op==='/test'&&method==='POST'){const conf=settings((await deps.store('settings')).settings);const body=await request.json();return response(await mail(deps,conf,{from:body.from,to:body.to,group:body.group||'daily'},true),200,cors);}
 if((op===''||op==='/export')&&method==='GET'){const report=await reportFor(deps,u.searchParams.get('from'),u.searchParams.get('to'),u.searchParams.get('group')||'daily');if(op==='')return response(report,200,cors);
 const f=attachment(report,u.searchParams.get('format'));return new Response(f.bytes,{headers:{...cors,'Cache-Control':'no-store','Content-Type':f.mime,'Content-Disposition':'attachment; filename="'+f.name+'"','Access-Control-Expose-Headers':'Content-Disposition'}});}
 return response({success:false,error:'unknown-report-endpoint'},404,cors);
 }catch(e){return response({success:false,error:e.code||'report-unavailable'},e.status||503,cors);}}
