import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {buildReport,dayStart,central,abandonedIds,deliveryPeriod,addDays} from '../ceg-reporting/metrics.mjs';
import {attachment,COLS} from '../ceg-reporting/exports.mjs';
import {settings,validateSchedules,reportFor,previousPeriod,handle,reportingStore,scheduled} from '../ceg-reporting/service.mjs';
const day='2026-12-15',now=Date.parse('2026-12-16T15:00Z'),start=dayStart(day);
const base={isActive:false,channelType:'telephony',direction:'inbound',lastEntryPoint:{name:'Production CEG'},queueCount:1,queueDuration:4000,connectedCount:1,isContactHandled:true,connectedDuration:140000,wrapupDuration:18000,terminationType:'normal',lastTeam:{name:'CEG Agents'}};
const make=(id,hour,patch={})=>({...base,id,createdTime:start+hour*3600000,endedTime:start+hour*3600000+158000,...patch});
const tasks=[...Array.from({length:120},(_,i)=>make('ceg'+i,i%10+7)),...Array.from({length:6},(_,i)=>make('backup'+i,15,{lastTeam:{name:'Back-Up CEG Agents'}}))];
for(let i=0;i<5;i++)tasks.push(make('pre'+i,10+i,{queueCount:0,terminationType:'short_call',endedTime:start+(10+i)*3600000+2000}));
for(let i=0;i<3;i++)tasks.push(make('post'+i,14,{terminationType:'abandoned',endedTime:start+14*3600000+(i===2?21000:10000)}));
for(let i=0;i<6;i++)tasks.push(make('other'+i,15,{terminationType:'other'}));
for(let i=0;i<4;i++)tasks.push(make('outside'+i,7,{terminationType:'other',queueCount:0}));
tasks.push(make('outbound',15,{direction:'outbound'}),make('alien',15,{lastEntryPoint:{name:'Alianza'}}),tasks[0]);
const followups=[{contactId:'PRE0',done:true},{contactId:'post2',done:true},{contactId:'post1',done:false}];
const report=buildReport(tasks,followups,day,day,'daily',now);
test('reconciles entry totals, prequeue, short, completed callback, weighted teams and peak hours',()=>{const a=report.total;assert.equal(a.inbound,144);assert.equal(a.queued,135);assert.equal(a.handled,126);assert.equal(a.totalAbandoned,8);assert.equal(a.pre,5);assert.equal(a.post,3);assert.equal(a.short,7);assert.equal(a.adjusted,1);assert.equal(a.calledBack,2);assert.equal(a.remainingAbandoned,6);assert.equal(a.remainingAdjusted,0);assert.equal(a.ceg,120);assert.equal(a.backup,6);assert.equal(a.retail,0);assert.equal(a.retailPct,0);assert.equal(a.cegPct,120/126);assert.deepEqual(a.highAbandonHours,[14]);assert.deepEqual(a.busiestHours,[15]);assert.equal(a.averageHandle,158000);assert.equal(a.averageWait,4000);assert.equal(abandonedIds(tasks).length,8);});
test('missing callbacks distinguished from zero, reopened callbacks not counted and DST correct',()=>{assert.equal(buildReport(tasks,null,day,day,'daily',now).total.calledBack,null);assert.equal(buildReport(tasks,[{contactId:'post2',done:false}],day,day,'daily',now).total.remainingAdjusted,1);assert.equal(dayStart('2026-03-09')-dayStart('2026-03-08'),23*3600000);assert.equal(dayStart('2026-11-02')-dayStart('2026-11-01'),25*3600000);assert.equal(central(dayStart(day)).date,day);});
test('period weighting, equal peaks, Monday week and month',()=>{const r=buildReport([make('a',10),make('b',11)],[],day,day,'weekly',now);assert.deepEqual(r.total.busiestHours,[10,11]);assert.equal(r.rows[0].label,'2026-12-14');assert.equal(buildReport([],[],day,day,'monthly',now).rows[0].label,'2026-12');assert.equal(previousPeriod('weekly',Date.parse('2026-12-14T14:00Z')).from,'2026-12-07');});
test('true PDF and XLSX exports',()=>{const pdf=attachment(report,'pdf'),xlsx=attachment(report,'xlsx');assert.equal(Buffer.from(pdf.bytes).subarray(0,8).toString(),'%PDF-1.4');assert.equal(Buffer.from(xlsx.bytes).readUInt32LE(),0x04034b50);if(process.env.CEG_TEST_OUTPUT){fs.writeFileSync(process.env.CEG_TEST_OUTPUT+'/ceg-test.pdf',pdf.bytes);fs.writeFileSync(process.env.CEG_TEST_OUTPUT+'/ceg-test.xlsx',xlsx.bytes);}});
test('pagination fails closed, authorization required, settings validate, March daily schedule',async()=>{assert.throws(()=>settings({enabled:true,recipients:[]}));assert.throws(()=>settings({formats:['csv']}));assert.equal(settings({formats:['pdf','xlsx']}).formats.length,2);await assert.rejects(reportFor({search:async()=>({taskDetails:{tasks:[],pageInfo:{hasNextPage:true}}})},day,day,'daily',now),/incomplete-webex-pagination/);
 const res=await handle(new Request('https://test/api/webex/ceg-report/settings'),{authorize:async()=>({ok:false,status:401,error:'session-required'})},{});assert.equal(res.status,401);assert.equal(previousPeriod('monthly',Date.parse('2026-03-01T14:00Z')).from,'2026-02-01');});
test('missing metrics not substituted, active calls not abandoned',()=>{const a=buildReport([make('active',5,{isActive:true,terminationType:'abandoned'}),make('missing',6,{terminationType:'abandoned',endedTime:null})],[],day,day,'daily',now).total;assert.equal(a.active,1);assert.equal(a.totalAbandoned,1);assert.equal(a.short,null);});
test('durable claims prevent double sends, scheduler disabled by default',async()=>{const m=new Map();const storage={get:async k=>m.get(k),put:async(k,v)=>m.set(k,v),list:async({prefix})=>new Map([...m].filter(([k])=>k.startsWith(prefix))),transaction:async f=>f(storage)};const store=async(op,input)=>await (await reportingStore(new Request('https://internal/ceg-reporting/'+op,{method:input?'POST':'GET',...(input?{body:JSON.stringify(input)}:{})}),storage)).json();
 let sent=0;const deps={store,search:async()=>({taskDetails:{tasks,pageInfo:{hasNextPage:false}}}),followups:async()=>followups,send:async x=>{sent++;assert.equal(x.attachments.length,2);return {success:true};}};
 await scheduled(deps,now);assert.equal(sent,0);await store('settings',{enabled:true,time:'09:00',recipients:['approved@example.com'],formats:['pdf','xlsx']});await scheduled(deps,now);await scheduled(deps,now);assert.equal(sent,1);assert.equal((await store('history')).history[0].status,'sent');});

test('IVR customer departures are separate from Analyzer abandons and follow-ups are reconciled without double counting',async()=>{
 const extras=[
 make('ivr1',10,{queueCount:0,terminationType:'self_service',terminationReason:'Customer Left',abandonedType:'treatment'}),
 make('ivr2',11,{queueCount:0,terminationType:'self_service',terminationReason:'Customer Left',abandonedType:'treatment'}),
 make('ivr3',12,{queueCount:0,terminationType:'self_service',terminationReason:'Customer Left',abandonedType:'treatment'}),
 make('ivr4',13,{queueCount:0,terminationType:'self_service',terminationReason:'Customer Left',abandonedType:'treatment'}),
 make('completed-selfservice',14,{queueCount:0,terminationType:'self_service',terminationReason:'Completed',abandonedType:null}),
 make('queued-selfservice',15,{queueCount:1,terminationType:'self_service',terminationReason:'Customer Left',abandonedType:'treatment'}),
 make('live-selfservice',16,{isActive:true,queueCount:0,terminationType:'self_service',terminationReason:'Customer Left',abandonedType:'treatment'}),
 make('normal-other-entry',17,{queueCount:0,terminationType:'self_service',terminationReason:'Customer Left',abandonedType:'treatment',lastEntryPoint:{name:'Other'}})
 ];
 const all=[...tasks,...extras,extras[0]];
 // Report service must retrieve follow-ups for both official abandons and the additional IVR group.
 const result=await reportFor({search:async query=>{assert.match(query,/terminationReason abandonedType/);return {taskDetails:{tasks:all,pageInfo:{hasNextPage:false}}};},followups:async ids=>{assert.equal(ids.length,12);assert.ok(ids.includes('ivr1'));assert.ok(!ids.includes('completed-selfservice'));assert.ok(!ids.includes('queued-selfservice'));assert.ok(!ids.includes('live-selfservice'));assert.ok(!ids.includes('normal-other-entry'));return [...followups,{contactId:'IVR1',done:true},{contactId:'ivr2',done:false}];}},day,day,'daily',now);
 const t=result.total;
 assert.equal(t.totalAbandoned,8);
 assert.equal(t.short,7);
 assert.equal(t.adjusted,1);
 assert.equal(t.calledBack,2);
 assert.equal(t.remainingAbandoned,6);
 assert.equal(t.remainingAdjusted,0);
 assert.equal(t.ivrDepartures,4);
 assert.equal(t.ivrCompleted,1);
 assert.equal(t.ivrRemaining,3);
 assert.equal(t.dashboardFollowups,12);
 assert.equal(t.dashboardCompleted,3);
 assert.equal(t.dashboardRemaining,9);
 assert.equal(t.handled+t.totalAbandoned+t.ivrDepartures+t.otherOutcome+t.active,t.inbound);
 const unavailable=buildReport(all,null,day,day,'daily',now).total;
 assert.equal(unavailable.dashboardFollowups,12);
 assert.equal(unavailable.dashboardCompleted,null);
 assert.equal(unavailable.dashboardRemaining,null);
 assert.equal(unavailable.ivrCompleted,null);
 const reopened=buildReport(all,[...followups,{contactId:'ivr1',done:false}],day,day,'monthly',now).total;
 assert.equal(reopened.dashboardCompleted,2);assert.equal(reopened.dashboardRemaining,10);
 if(process.env.CEG_TEST_OUTPUT){fs.writeFileSync(process.env.CEG_TEST_OUTPUT+'/ceg-ivr-test.pdf',attachment(result,'pdf').bytes);fs.writeFileSync(process.env.CEG_TEST_OUTPUT+'/ceg-ivr-test.xlsx',attachment(result,'xlsx').bytes);}
});

test('approved dashboard users can edit delivery but cross-origin writes and legacy admin routes are protected',async()=>{
 const m=new Map(),storage={get:async k=>m.get(k),put:async(k,v)=>m.set(k,v),list:async({prefix})=>new Map([...m].filter(([k])=>k.startsWith(prefix))),transaction:async f=>f(storage)};
 let reads=0,writes=0,sends=0;
 const store=async(op,input)=>{if(input)writes++;else reads++;return (await (await reportingStore(new Request('https://internal/ceg-reporting/'+op,{method:input?'POST':'GET',...(input?{body:JSON.stringify(input)}:{})}),storage)).json());};
 const conf={enabled:false,frequency:'weekly',time:'07:15',sendDay:3,recipients:['supervisor@example.com','lead@example.com'],cc:['cc@example.com'],formats:['pdf','xlsx']};
 const schedules=[{enabled:false,frequency:'daily',time:'07:00',recipients:[],cc:[],formats:['pdf']},conf,{enabled:false,frequency:'monthly',time:'07:00',sendDay:1,recipients:[],cc:[],formats:['pdf']}].map(c=>({...c,periodMode:'current'}));
 const deps={authorize:async(req,admin)=>req.headers.get('x-approved')!=='yes'?{ok:false,status:403,error:'access-denied'}:admin?{ok:false,status:401,error:'session-required'}:{ok:true},store,search:async()=>({taskDetails:{tasks:[],pageInfo:{hasNextPage:false}}}),followups:async()=>[],send:async x=>{sends++;assert.equal(x.to,'supervisor@example.com,lead@example.com');assert.equal(x.cc,'cc@example.com');assert.equal(x.attachments.length,2);return {success:true};}};
 const req=(op,method='GET',approved=true,origin='https://visionbank-dashboard.onrender.com',body={schedules})=>new Request('https://test/api/webex/ceg-report/'+op,{method,headers:{...(approved?{'x-approved':'yes'}:{}),...(origin?{Origin:origin}:{}),'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});
 let res=await handle(req('schedules','POST',false),deps,{});assert.equal(res.status,403);assert.equal(writes,0);
 for(const origin of ['https://unapproved.example.com',''])for(const op of ['schedules','test']){res=await handle(req(op,'POST',true,origin),deps,{});assert.equal(res.status,403);}
 assert.equal(writes,0);assert.equal(sends,0);
 for(const method of ['GET','POST']){res=await handle(req('settings',method),deps,{});assert.equal(res.status,401);}
 res=await handle(req('schedules','POST'),deps,{});assert.equal(res.status,200);assert.deepEqual((await res.json()).schedules,schedules);
 res=await handle(req('delivery-summary'),deps,{});assert.equal(res.status,200);assert.equal(res.headers.get('Cache-Control'),'no-store');assert.deepEqual((await res.json()).schedules,schedules.map(c=>({...c,timezone:'America/Chicago'})));
 res=await handle(req('schedules'),deps,{});assert.equal(res.status,200);assert.deepEqual((await res.json()).schedules,schedules);
 res=await handle(req('delivery-summary','GET',false),deps,{});assert.equal(res.status,403);
 const body={from:day,to:day,group:'daily',schedule:'weekly'};
 res=await handle(req('test','POST',true,'https://visionbank-dashboard.onrender.com',body),deps,{});assert.equal(res.status,200);assert.equal((await res.json()).status,'sent');
 res=await handle(req('test','POST',true,'https://visionbank-dashboard.onrender.com',body),deps,{});assert.equal(res.status,200);assert.equal((await res.json()).reason,'test-recently-attempted');assert.equal(sends,1);
 res=await handle(req('history'),deps,{});assert.equal(res.status,200);const history=(await res.json()).history;assert.equal(history.length,1);assert.equal(history[0].recipientCount,2);assert.equal(history[0].ccCount,1);
});
test('primary and CC validation, normalization and backward compatibility',()=>{
 assert.deepEqual(settings({recipients:[' Jane@example.com ','jane@example.com'],cc:['JANE@example.com','cc@example.com','cc@example.com']}).recipients,['jane@example.com']);
 assert.deepEqual(settings({recipients:[' Jane@example.com '],cc:['JANE@example.com','cc@example.com']}).cc,['cc@example.com']);
 assert.deepEqual(settings({recipients:['legacy@example.com']}).cc,[]);assert.equal(settings({}).periodMode,'current');assert.throws(()=>settings({periodMode:'bad'}));
 assert.throws(()=>settings({enabled:true,recipients:[],cc:['cc@example.com']}));
 for(const bad of ['invalid','a@b@c.com','a@example.com;evil@example.com','a@example.com\nother@example.com'])assert.throws(()=>settings({cc:[bad]}));
 assert.throws(()=>settings({cc:'cc@example.com'}));
 assert.throws(()=>settings({cc:Array.from({length:21},(_,i)=>'cc'+i+'@example.com')}));
});
test('three independent schedules migrate old settings, respect days/times, formats and unique delivery claims',async()=>{
 const m=new Map(),storage={get:async k=>m.get(k),put:async(k,v)=>m.set(k,v),list:async({prefix})=>new Map([...m].filter(([k])=>k.startsWith(prefix))),transaction:async f=>f(storage)};
 const store=async(op,input)=>await (await reportingStore(new Request('https://internal/ceg-reporting/'+op,{method:input?'POST':'GET',...(input?{body:JSON.stringify(input)}:{})}),storage)).json();
 await store('settings',{enabled:true,frequency:'weekly',time:'08:15',recipients:['legacy@example.com'],formats:['xlsx']});
 const migrated=(await store('schedules')).schedules;assert.equal(migrated.length,3);assert.equal(migrated.filter(x=>x.enabled).length,1);assert.equal(migrated.find(x=>x.enabled).frequency,'weekly');assert.equal(migrated.find(x=>x.enabled).sendDay,1);
 const configs=[
 {enabled:true,frequency:'daily',time:'07:00',recipients:['daily@example.com'],cc:['daily-cc@example.com'],periodMode:'current',formats:['pdf']},
 {enabled:true,frequency:'weekly',time:'07:00',sendDay:2,recipients:['weekly@example.com'],cc:[],periodMode:'current',formats:['xlsx']},
 {enabled:true,frequency:'monthly',time:'07:00',sendDay:1,recipients:['monthly@example.com'],cc:['monthly-cc@example.com','manager@example.com'],periodMode:'previous',formats:['pdf','xlsx']}
 ];
 assert.throws(()=>validateSchedules(configs.map(x=>x.frequency==='monthly'?{...x,sendDay:29}:x)));
 assert.throws(()=>validateSchedules(configs.slice(0,2)));
 await store('schedules',{schedules:configs});assert.deepEqual((await store('schedules')).schedules,configs);
 assert.equal((await store('settings',{enabled:false})).success,false);
 const calls=[];const deps={store,search:async()=>({taskDetails:{tasks:[],pageInfo:{hasNextPage:false}}}),followups:async()=>[],send:async x=>{calls.push(x);return {success:true};}};
 await scheduled(deps,Date.parse('2026-12-01T12:55Z'));assert.equal(calls.length,0);
 await scheduled(deps,Date.parse('2026-12-01T13:20Z'));assert.equal(calls.length,0);
 await scheduled(deps,Date.parse('2026-12-01T13:00Z'));assert.equal(calls.length,3);
 assert.deepEqual(calls.map(c=>[c.to,c.cc,c.attachments.map(a=>a.name.split('.').at(-1))]),[['daily@example.com','daily-cc@example.com',['pdf']],['weekly@example.com','',['xlsx']],['monthly@example.com','monthly-cc@example.com,manager@example.com',['pdf','xlsx']]]);
 assert.match(calls[0].subject,/Daily Performance \| 2026-12-01 \| Today/);assert.match(calls[1].subject,/Weekly Performance \| 2026-11-30 to 2026-12-01 \| Current week/);assert.match(calls[2].subject,/Monthly Performance \| 2026-11-01 to 2026-11-30 \| Previous calendar month/);
 await scheduled(deps,Date.parse('2026-12-01T13:05Z'));assert.equal(calls.length,3);
 assert.equal(previousPeriod('weekly',Date.parse('2026-12-04T14:00Z'),5).from,'2026-11-23');
 assert.equal(previousPeriod('monthly',Date.parse('2026-12-20T14:00Z'),20).to,'2026-11-30');
 const h=await store('history');assert.equal(h.history.length,3);assert.ok(h.history.every(x=>x.status==='sent'));
});

test('Central delivery periods span current day, week and month, with full prior periods optional',()=>{
 const snapshot=Date.parse('2026-12-16T01:50:00Z'); // Dec 15 19:50 Central, UTC date is already Dec 16
 assert.deepEqual(deliveryPeriod('daily','current',snapshot),{from:'2026-12-15',to:'2026-12-15',group:'daily'});
 assert.deepEqual(deliveryPeriod('weekly','current',snapshot),{from:'2026-12-14',to:'2026-12-15',group:'weekly'});
 assert.deepEqual(deliveryPeriod('monthly','current',snapshot),{from:'2026-12-01',to:'2026-12-15',group:'monthly'});
 assert.deepEqual(deliveryPeriod('monthly','previous',Date.parse('2027-01-01T13:00:00Z')),{from:'2026-12-01',to:'2026-12-31',group:'monthly'});
 assert.deepEqual(deliveryPeriod('weekly','current',Date.parse('2027-01-03T23:00:00Z')),{from:'2026-12-28',to:'2027-01-03',group:'weekly'});
 assert.deepEqual(deliveryPeriod('weekly','previous',Date.parse('2027-01-04T15:00:00Z')),{from:'2026-12-28',to:'2027-01-03',group:'weekly'});
 assert.deepEqual(deliveryPeriod('monthly','current',Date.parse('2027-01-01T13:00:00Z')),{from:'2027-01-01',to:'2027-01-01',group:'monthly'});
});
test('all test emails ignore page filters, query their own range, name attachments and explain the Central snapshot',async()=>{
 const when=Date.parse('2026-12-16T01:50:00Z'),m=new Map(),storage={get:async k=>m.get(k),put:async(k,v)=>m.set(k,v),list:async({prefix})=>new Map([...m].filter(([k])=>k.startsWith(prefix))),transaction:async f=>f(storage)};
 const store=async(op,input)=>(await (await reportingStore(new Request('https://internal/ceg-reporting/'+op,{method:input?'POST':'GET',...(input?{body:JSON.stringify(input)}:{})}),storage)).json());
 const configs=['daily','weekly','monthly'].map(f=>({enabled:false,frequency:f,time:'07:00',recipients:['test@example.com'],cc:[],formats:['pdf','xlsx'],periodMode:'current',...(f==='daily'?{}:{sendDay:1})}));await store('schedules',{schedules:configs});
 const data=['2026-12-01','2026-12-14','2026-12-15'].map((d,i)=>({...base,id:'period'+i,createdTime:dayStart(d)+14*3600000,endedTime:dayStart(d)+14*3600000+158000}));
 data[2].lastTeam={name:'Retail CEG Agents'};data.push({...data[2],id:'active',isActive:true});const calls=[],queries=[];
 const deps={authorize:async()=>({ok:true}),store,search:async q=>{const [,from,to]=q.match(/taskDetails\(from: (\d+) to: (\d+)/).map(Number);queries.push([from,to]);return {taskDetails:{tasks:data.filter(t=>t.createdTime>=from&&t.createdTime<=to),pageInfo:{hasNextPage:false}}};},followups:async()=>[],send:async x=>{calls.push(x);return {success:true};}};
 for(const f of ['daily','weekly','monthly']){
  const res=await handle(new Request('https://test/api/webex/ceg-report/test',{method:'POST',headers:{Origin:'https://visionbank-dashboard.onrender.com'},body:JSON.stringify({schedule:f,from:'2026-11-14',to:'2026-11-14',group:'daily'})}),deps,{},when);
  assert.equal(res.status,200);assert.equal((await res.json()).frequency,f);
 }
 assert.deepEqual(queries,[[dayStart('2026-12-15'),when],[dayStart('2026-12-14'),dayStart('2026-12-15')-1],[dayStart('2026-12-01'),dayStart('2026-12-14')-1]]);
 for(const [i,f] of ['daily','weekly','monthly'].entries()){
  const x=calls[i],range=deliveryPeriod(f,'current',when),period=range.from===range.to?range.from:range.from+' to '+range.to;
  assert.ok(x.subject.includes(period));assert.ok(x.subject.includes(f[0].toUpperCase()+f.slice(1)+' Performance'));
  assert.ok(x.text.includes('Reporting period: '+period+' (Central time)'));assert.ok(x.text.includes('Data as of: 2026-12-15 19:50 CT'));assert.ok(x.text.includes('In progress'));assert.ok(x.text.includes('Inbound: '+(i+2)));assert.ok(x.text.includes('Active calls at snapshot (outcomes not finalized): 1'));assert.ok(x.text.includes('Retail CEG answered: 1 ('+(100/(i+1)).toFixed(2)+'%)'));
  assert.deepEqual(x.attachments.map(a=>a.name),['pdf','xlsx'].map(e=>'VisionBank_CEG_'+f+'_'+range.from+'_'+range.to+'.'+e));
 }
});

function cacheFixture(){
 const map=new Map(),storage={get:async k=>map.get(k),put:async(k,v)=>map.set(k,v),delete:async k=>map.delete(k),list:async({prefix})=>new Map([...map].filter(([k])=>k.startsWith(prefix))),transaction:async f=>f(storage)};
 const store=async(op,input)=>(await (await reportingStore(new Request('https://internal/ceg-reporting/'+op,{method:input?'POST':'GET',...(input?{body:JSON.stringify(input)}:{})}),storage)).json());return {store,map};
}
test('shared cache reuses dates across intervals, refreshes callback status, and respects Retry-After',async()=>{
 const {store,map}=cacheFixture(),when=Date.now(),today=central(when).date,d=addDays(today,-5),d0=addDays(d,-1);
 const task={...base,id:'abandon-cache',createdTime:dayStart(d)+14*3600000,endedTime:dayStart(d)+14*3600000+21_000,terminationType:'abandoned'};
 const earlier={...base,id:'earlier',lastTeam:{name:'Retail CEG Agents'},createdTime:dayStart(d0)+14*3600000,endedTime:dayStart(d0)+14*3600000+158000};
 const raw=[task,earlier,{...task,id:'outside',lastEntryPoint:{name:'other'}}];let done=[],queries=0,limited=false;
 const deps={store,authorize:async()=>({ok:true}),search:async query=>{queries++;if(limited)throw Object.assign(Error('rate'),{code:'upstream-rate-limited',retryAfter:60,http:429});const [,from,to]=query.match(/taskDetails\(from: (\d+) to: (\d+)/).map(Number);return {taskDetails:{tasks:raw.filter(t=>t.createdTime>=from&&t.createdTime<=to),pageInfo:{hasNextPage:false}}};},followups:async()=>done};
 const first=await reportFor(deps,d,d,'daily',when);assert.equal(first.total.inbound,1);assert.equal(first.total.calledBack,0);assert.equal(queries,1);assert.equal(first.webexCache.cachedDays,0);
 done=[{contactId:'abandon-cache',done:true}];const second=await reportFor(deps,d,d,'daily',when+1000);assert.equal(second.total.calledBack,1);assert.equal(second.total.remainingAdjusted,0);assert.equal(queries,1);assert.equal(second.webexCache.cachedDays,1);
 const weekly=await reportFor(deps,d0,d,'weekly',when+2000);assert.equal(weekly.total.inbound,2);assert.equal(weekly.total.handled,1);assert.equal(weekly.total.retail,1);assert.equal(weekly.total.retailPct,1);assert.equal(weekly.total.totalAbandoned,1);assert.equal(weekly.webexCache.cachedDays,1);assert.equal(queries,2);
 const stored=map.get('ceg-call-day:v1:'+d);assert.ok(Array.isArray(stored.packed));assert.ok(!JSON.stringify(stored).includes('outside'));assert.ok(!JSON.stringify(stored).includes('firstQueueName'));
 limited=true;const stale=await reportFor(deps,d,d,'daily',when+3_600_001);assert.equal(stale.webexCache.stale,true);assert.equal(stale.total.inbound,1);assert.equal(stale.total.calledBack,1);assert.equal(queries,3);
 await assert.rejects(reportFor(deps,d,d,'daily',when+3_600_001,false),e=>e.code==='upstream-rate-limited'&&e.retryAfter>0);assert.equal(queries,3);
 const result=await handle(new Request('https://test/api/webex/ceg-report?from='+today+'&to='+today+'&group=daily'),deps,{},when+1000);assert.equal(result.status,429);assert.ok(Number(result.headers.get('Retry-After'))>0);assert.equal((await result.json()).error,'upstream-rate-limited');assert.equal(queries,3);
});
test('current-day cache retains exact cutoff, expired current-day data cannot be sent as stale',async()=>{
 const {store}=cacheFixture(),when=Date.now(),today=central(when).date;let queries=0,limited=false;
 const deps={store,search:async()=>{queries++;if(limited)throw Object.assign(Error('rate'),{code:'upstream-rate-limited',retryAfter:20});return {taskDetails:{tasks:[],pageInfo:{hasNextPage:false}}};},followups:async()=>[]};
 const first=await reportFor(deps,today,today,'daily',when);const second=await reportFor(deps,today,today,'daily',when+500);
 assert.equal(first.partial,true);assert.equal(second.webexCache.currentDayThrough,new Date(when).toISOString());assert.equal(second.webexCache.cachedDays,1);assert.equal(queries,1);
 limited=true;await assert.rejects(reportFor(deps,today,today,'daily',when+46_000),e=>e.code==='upstream-rate-limited');assert.equal(queries,2);
});
test('the shared lease blocks overlapping calls and never stores incomplete pagination',async()=>{
 const {store,map}=cacheFixture(),when=Date.now(),d=addDays(central(when).date,-4),token=crypto.randomUUID();assert.equal((await store('cache-lease',{token})).acquired,true);
 let queries=0;const deps={store,search:async()=>{queries++;return {taskDetails:{tasks:[],pageInfo:{hasNextPage:true,endCursor:'same'}}};},followups:async()=>[]};
 await assert.rejects(reportFor(deps,d,d,'daily',when),e=>e.code==='report-busy');assert.equal(queries,0);
 await store('cache-release',{token,cooldown:0});await assert.rejects(reportFor(deps,d,d,'daily',when),/incomplete-webex-pagination/);assert.equal(queries,2);assert.equal(map.has('ceg-call-day:v1:'+d),false);
});

test('Retail share reconciles with CEG, backup and unmapped across all periods and exports',()=>{
 const names=['CEG Agents','Back-Up CEG Agents','Retail CEG','Retail CEG Agents','Retail Group','Retail Team','Other Retail Support'];
 const sample=names.map((name,i)=>make('team-'+i,10,{lastTeam:{name}}));
 sample.push(make('unmapped',11,{lastTeam:null}),make('outbound-retail',11,{direction:'outbound',lastTeam:{name:'Retail CEG'}}),make('retail-abandoned',11,{terminationType:'abandoned',lastTeam:{name:'Retail CEG'}}),sample[2]);
 for(const g of ['daily','weekly','monthly']){
  const r=buildReport(sample,[],day,day,g,now),a=r.total;
  assert.equal(a.handled,8);assert.equal(a.ceg,1);assert.equal(a.backup,1);assert.equal(a.retail,4);assert.equal(a.other,2);
  assert.equal(a.ceg+a.backup+a.retail+a.other,a.handled);assert.equal(a.retailPct,0.5);
  assert.equal(a.handledByTeam.reduce((n,t)=>n+t.handled,0),a.handled);assert.equal(a.handledByTeam.find(t=>t.team==='Retail CEG').handled,1);
  const pdf=Buffer.from(attachment(r,'pdf').bytes).toString(),xlsx=Buffer.from(attachment(r,'xlsx').bytes).toString();
  assert.ok(pdf.includes('Retail CEG'));assert.ok(pdf.includes('Dashboard follow-up reconciliation'));assert.ok(xlsx.includes('Retail CEG handled'));assert.ok(xlsx.includes('Retail CEG %'));assert.equal(COLS.find(c=>c[1]==='retailPct')[2],'pct');
 }
 assert.equal(buildReport([],[],day,day,'daily',now).total.retailPct,null);
});

test('dashboard-aligned evidence and Analyzer outcomes reconcile independently, including active answered and IVR',async()=>{
 const {hasAnswer,hasAbandon,classify}=await import('../ceg-reporting/evidence.mjs');
 const noAnswer={connectedCount:0,isContactHandled:false,connectedDuration:0};
 const sample=[
  make('normal',8),
  make('non-normal',9,{terminationType:'other',...noAnswer,lastTeam:{name:'Retail CEG Agents'}}),
  make('ivr',10,{...noAnswer,terminationType:'self_service',terminationReason:'Customer Left',abandonedType:'treatment',queueCount:0,endedTime:start+10*3600000+8000}),
  make('abandon',11,{...noAnswer,terminationType:'abandoned',abandonedType:'queue',endedTime:start+11*3600000+20000}),
  make('active-answer',12,{isActive:true,terminationType:null,lastTeam:{name:'Back-Up CEG Agents'}}),
  make('active-unresolved',13,{isActive:true,...noAnswer,terminationType:null,abandonedType:'queue'}),
  make('queue-no-answer',14,{...noAnswer,terminationType:'other',lastTeam:null}),
  make('unresolved',15,{...noAnswer,terminationType:'other'}),
 ];
 const deps={operational:true,search:async q=>{
  if(q.includes('taskLegDetails'))return {taskLegDetails:{taskLegs:[{taskId:'queue-no-answer',handleType:'abandoned'}],pageInfo:{hasNextPage:false}}};
  if(q.includes('agentSession'))return {agentSession:{agentSessions:[{teamName:'Retail CEG Agents',channelInfo:[{channelType:'telephony',activities:{nodes:[{taskId:'non-normal',state:'connected',startTime:start+9*3600000}]}}]}],pageInfo:{hasNextPage:false}}};
  return {taskDetails:{tasks:q.includes('activities(first')?[]:sample,pageInfo:{hasNextPage:false}}};
 },followups:async ids=>{assert.ok(ids.includes('ivr'));assert.ok(ids.includes('queue-no-answer'));return [{contactId:'ivr',done:true}]}};
 assert.equal(hasAnswer({},[],[{eventName:'connect'}]),false);assert.equal(hasAbandon({abandonedType:'treatment'}),true);
 assert.equal(classify({isActive:true,abandonedType:'treatment'}),'unresolved');assert.equal(classify({connectedCount:1,abandonedType:'treatment'}),'answered');
 for(const group of ['daily','weekly','monthly']){
  const r=await reportFor(deps,day,day,group,now),t=r.total;
  assert.equal(r.classification,'dashboard-operational-v1');assert.equal(t.inbound,8);assert.equal(t.handled,3);assert.equal(t.totalAbandoned,3);
  assert.equal(t.analyzerHandled,1);assert.equal(t.analyzerAbandoned,1);assert.equal(t.ivrDepartures,1);assert.equal(t.short,1);
  assert.equal(t.calledBack,1);assert.equal(t.remainingAbandoned,2);assert.equal(t.dashboardFollowups,3);
  assert.equal(t.ceg,1);assert.equal(t.backup,1);assert.equal(t.retail,1);
  assert.equal(t.activeContacts,2);assert.equal(t.activeAnswered,1);assert.equal(t.unresolved,2);
  assert.equal(t.handled+t.totalAbandoned+t.unresolved,t.inbound);
  assert.ok(Buffer.from(attachment(r,'xlsx').bytes).includes(Buffer.from('Analyzer abandoned')));
  assert.ok(Buffer.from(attachment(r,'pdf').bytes).includes(Buffer.from('Analyzer reconciliation')));
 }
});
test('operational cache must refresh old Analyzer-only slices and reuse enriched evidence',async()=>{
 const {store,map}=cacheFixture(),when=Date.now(),d=addDays(central(when).date,-5),task={...base,id:'enriched',createdTime:dayStart(d)+3600000,endedTime:dayStart(d)+3700000};
 let queries=0;const dep={store,search:async()=>{queries++;return {taskDetails:{tasks:[task],pageInfo:{hasNextPage:false}}}},followups:async()=>[]};
 await reportFor(dep,d,d,'daily',when);assert.equal(queries,1);
 const r=await reportFor({...dep,operational:true},d,d,'daily',when+1000);assert.equal(queries,2);assert.equal(r.total.handled,1);assert.equal(r.total.analyzerHandled,1);
 const r2=await reportFor({...dep,operational:true},d,d,'weekly',when+2000);assert.equal(queries,2);assert.equal(r2.total.handled,1);assert.equal(map.get('ceg-call-day:v1:'+d).evidenceVersion,1);
});

const hoursFixture={fetchedAt:'2026-12-29T16:00:00Z',schedule:{name:'BusinessHours',timezone:'America/Chicago',holidaysId:'h',overridesId:'o',workingHours:[{days:['MON','TUE','WED','THU','FRI'],startTime:'08:00',endTime:'17:00'},{days:['SAT'],startTime:'08:30',endTime:'12:00'}]},holidays:{id:'h',holidays:[{name:'Christmas Eve',startDate:'2026-12-24',endDate:'2026-12-24',startTime:'12:00',endTime:'23:59',frequency:'DontRepeat'},{name:'Christmas',startDate:'2026-12-25',endDate:'2026-12-25',frequency:'Yearly',recurrence:{interval:1,daysOfWeek:[],specificDayOfMonth:25,specificMonth:'DEC'}},{name:'Saturday after Christmas',startDate:'2026-12-26',endDate:'2026-12-26',frequency:'DontRepeat'}]},overrides:{id:'o',timezone:'America/Chicago',overrides:[{name:'Early closure',startDateTime:'2026-12-23T16:00',endDateTime:'2026-12-23T17:59',workingHours:true,type:'NON_WORKING_HOURS',frequency:'DontRepeat'}]}};
test('Webex calendar uses weekday/Saturday windows, holidays, explicit closure override and annual recurrence',async()=>{
 const {normalizeCalendar,openDay}=await import('../ceg-reporting/calendar.mjs'),c=normalizeCalendar(hoursFixture);
 assert.deepEqual(openDay(c,'2026-12-22').windows,['08:00–17:00']);
 assert.deepEqual(openDay(c,'2026-12-23').windows,['08:00–16:00']);
 assert.deepEqual(openDay(c,'2026-12-24').windows,['08:00–12:00']);
 for(const d of ['2026-12-25','2026-12-26','2026-12-27','2027-12-25'])assert.deepEqual(openDay(c,d).windows,[]);
 assert.deepEqual(openDay(c,'2027-01-09').windows,['08:30–12:00']);
 assert.deepEqual(openDay(c,'2027-07-05').windows,['08:00–17:00']);
 assert.throws(()=>normalizeCalendar({...hoursFixture,overrides:null}),/unsupported-webex-business-calendar/);
 // Explicit working override supersedes a holiday; higher listed priority wins.
 const copy=structuredClone(hoursFixture);copy.overrides.overrides.unshift({name:'Open window',startDateTime:'2026-12-25T09:00',endDateTime:'2026-12-25T10:29',type:'WORKING_HOURS',frequency:'DontRepeat'});
 assert.deepEqual(openDay(normalizeCalendar(copy),'2026-12-25').windows,['09:00–10:30']);
});
test('business and after-hours split by arrival, not end or callback time; all outcomes and rollups reconcile',async()=>{
 const {buildHoursReport}=await import('../ceg-reporting/calendar.mjs');
 const {hoursReconciliation}=await import('../ceg-reporting/exports.mjs');
 const mk=(id,d,h,m,outcome,patch={})=>{const ts=dayStart(d)+(h*60+m)*60000;return {...base,id,createdTime:ts,endedTime:ts+20000,operationalOutcome:outcome,terminationType:outcome==='answered'?'normal':'abandoned',queueCount:1,connectedCount:outcome==='answered'?1:0,isContactHandled:outcome==='answered',...patch};};
 const rows=[
  mk('door','2026-12-24',7,59,'abandoned'),mk('opening','2026-12-24',8,0,'answered'),
  mk('b-abandon','2026-12-24',9,30,'abandoned'),mk('preclose','2026-12-24',11,59,'answered',{endedTime:dayStart('2026-12-24')+12*3600000+60000}),
  mk('atclose','2026-12-24',12,0,'abandoned'),mk('holiday','2026-12-25',10,0,'abandoned'),
  mk('closed-sat','2026-12-26',9,0,'answered',{lastTeam:{name:'Retail CEG Agents'}}),
  mk('sunday','2026-12-27',10,0,'abandoned'),mk('early-override','2026-12-23',16,0,'abandoned')
 ];
 const follow=[{contactId:'door',done:true},{contactId:'b-abandon',done:true}];
 for(const g of ['daily','weekly','monthly']){
  const r=buildHoursReport(rows,follow,'2026-12-23','2026-12-27',g,Date.parse('2026-12-29T17:00Z'),true,hoursFixture);
  const b=r.total,a=r.afterHours.total,t=r.allHours.total;
  assert.equal(b.inbound,3);assert.equal(b.handled,2);assert.equal(b.totalAbandoned,1);assert.equal(b.abandonPct,1/3);assert.equal(b.calledBack,1);
  assert.equal(a.inbound,6);assert.equal(a.handled,1);assert.equal(a.totalAbandoned,5);assert.equal(a.abandonPct,5/6);assert.equal(a.calledBack,1);assert.equal(a.retail,1);assert.equal(b.retail,0);
  assert.equal(b.inbound+a.inbound,t.inbound);assert.equal(b.totalAbandoned+a.totalAbandoned,t.totalAbandoned);
  assert.equal(r.daily.find(x=>x.label==='2026-12-25').abandonPct,null);
  assert.equal(r.daily.find(x=>x.label==='2026-12-24').remainingAbandoned,0);
  assert.deepEqual(hoursReconciliation(r).at(-1).slice(3),[3,2,1,6,1,5,9,3,6]);
  const pdf=Buffer.from(attachment(r,'pdf').bytes).toString(),xlsx=Buffer.from(attachment(r,'xlsx').bytes).toString();
  assert.ok(pdf.includes('BUSINESS HOURS'));assert.ok(pdf.includes('AFTER HOURS'));assert.ok(pdf.includes('Hours and call-count reconciliation'));assert.ok(xlsx.includes('After-Hours Summary'));assert.ok(xlsx.includes('Hours Reconciliation'));
  if(process.env.CEG_TEST_OUTPUT&&g==='monthly'){fs.writeFileSync(process.env.CEG_TEST_OUTPUT+'/hours-test.pdf',attachment(r,'pdf').bytes);fs.writeFileSync(process.env.CEG_TEST_OUTPUT+'/hours-test.xlsx',attachment(r,'xlsx').bytes);}
 }
});
test('calendar is loaded separately, cached, and errors never substitute all-hours metrics',async()=>{
 const {store}=cacheFixture(),when=Date.parse('2026-12-29T16:00:00Z');let calendarReads=0,searches=0;
 const deps={calendar:async()=>{calendarReads++;return hoursFixture;},store,search:async()=>{searches++;return {taskDetails:{tasks:[],pageInfo:{hasNextPage:false}}};},followups:async()=>[]};
 const r=await reportFor(deps,'2026-12-24','2026-12-24','daily',when);assert.equal(r.hourScope,'business');assert.equal(calendarReads,1);assert.deepEqual(r.hoursCalendar.days[0].windows,['08:00–12:00']);
 await reportFor(deps,'2026-12-24','2026-12-24','daily',when+500);assert.equal(calendarReads,1);
 const before=searches;await assert.rejects(reportFor({...deps,calendar:async()=>({fetchedAt:new Date(when+61000).toISOString(),schedule:{}})},'2026-12-24','2026-12-24','daily',when+61000),/unsupported-webex-business-calendar/);assert.equal(searches,before);
});
test('scheduled and test emails explicitly separate business-hours and after-hours without changing recipients',async()=>{
 const {store}=cacheFixture(),when=Date.parse('2026-12-29T16:00:00Z');
 const schedules=['daily','weekly','monthly'].map(f=>({enabled:false,frequency:f,time:'10:00',recipients:['supervisor@example.invalid'],cc:[],formats:['pdf','xlsx'],periodMode:'current',...(f==='daily'?{}:{sendDay:1})}));await store('schedules',{schedules});
 let sent=0;const deps={store,calendar:async()=>hoursFixture,authorize:async()=>({ok:true}),search:async()=>({taskDetails:{tasks:[],pageInfo:{hasNextPage:false}}}),followups:async()=>[],send:async x=>{sent++;assert.match(x.text,/Business-hours performance/);assert.match(x.text,/After-hours activity/);assert.match(x.text,/All-hours reconciliation/);assert.equal(x.attachments.length,2);assert.equal(x.to,'supervisor@example.invalid');return {success:true};}};
 for(const f of ['daily','weekly','monthly']){const res=await handle(new Request('https://test/api/webex/ceg-report/test',{method:'POST',headers:{Origin:'https://visionbank-dashboard.onrender.com'},body:JSON.stringify({schedule:f})}),deps,{},when);assert.equal(res.status,200);}
 assert.equal(sent,3);
});
