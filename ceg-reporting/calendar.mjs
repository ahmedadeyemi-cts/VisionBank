// Read-only Webex business calendar. All classification takes place on arrival
// time in America/Chicago. No access-control or live dashboard rules are changed.
import {central,dates,validDate,uniqueTasks,buildReport,ZONE} from './metrics.mjs';
const DAY=['SUN','MON','TUE','WED','THU','FRI','SAT'],MONTH=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const fail=()=>{throw Object.assign(Error('unsupported-webex-business-calendar'),{code:'unsupported-webex-business-calendar',status:503});};
const ensure=x=>{if(!x)fail();};
const minute=t=>{ensure(typeof t==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t));return +t.slice(0,2)*60 + +t.slice(3);};
const fmt=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
const dayOf=d=>DAY[new Date(d+'T00:00:00Z').getUTCDay()];
const ordinal=d=>Math.floor(Date.parse(d+'T00:00Z')/86400000);
const recurrence=(x,start,end)=>{
 const type=x.frequency||'DontRepeat';ensure(['DontRepeat','Daily','Weekly','Monthly','Yearly'].includes(type));
 if(type==='DontRepeat')return {type};
 // Repeating windows can have a fixed date or an nth-weekday rule. Do not
 // silently approximate a repeating multi-day window with unclear semantics.
 ensure(start===end);
 const r=x.recurrence;ensure(r&&Number.isInteger(r.interval)&&r.interval>0);
 if(r.endDate!=null)ensure(validDate(r.endDate)&&r.endDate>=start);
 const days=r.daysOfWeek||[];ensure(Array.isArray(days)&&days.every(d=>DAY.includes(d)));
 const occurrence=r.occurrenceInTheMonth||null;
 if(occurrence)ensure(['FIRST','SECOND','THIRD','FOURTH','LAST'].includes(occurrence)&&days.length>0);
 const day=r.specificDayOfMonth??null,month=r.specificMonth??null;
 if(day!==null)ensure(Number.isInteger(day)&&day>=1&&day<=31);
 if(month!==null)ensure(MONTH.includes(month));
 if(type==='Weekly')ensure(days.length>0);
 if(type==='Monthly'||type==='Yearly')ensure(Boolean(occurrence)!==(day!==null));
 if(type==='Yearly')ensure(month!==null);
 return {type,interval:r.interval,endDate:r.endDate??null,days,occurrence,day,month};
};
function dateTime(s){ensure(typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s));const d=s.slice(0,10);ensure(validDate(d));return [d,minute(s.slice(11))];}
export function normalizeCalendar(raw){
 const {schedule,holidays,overrides}=raw||{};
 ensure(schedule?.name==='BusinessHours'&&schedule.timezone===ZONE&&Array.isArray(schedule.workingHours)&&schedule.workingHours.length>0);
 ensure((!schedule.holidaysId||Array.isArray(holidays?.holidays)&&holidays.id===schedule.holidaysId)&&(!schedule.overridesId||Array.isArray(overrides?.overrides)&&overrides.id===schedule.overridesId&&overrides.timezone===ZONE));
 const shifts=schedule.workingHours.map(x=>{ensure(Array.isArray(x.days)&&x.days.length&&x.days.every(d=>DAY.includes(d)));const start=minute(x.startTime),end=minute(x.endTime);ensure(start<end);return {days:x.days,start,end};});
 const closed=(holidays?.holidays||[]).map(x=>{
   const {startDate:start,endDate:end}=x;ensure(validDate(start)&&validDate(end)&&start<=end);
   const from=x.startTime==null?0:minute(x.startTime),to=x.endTime==null?1440:minute(x.endTime)+1;
   ensure(start!==end||from<to);return {name:String(x.name||'Holiday'),start,end,from,to,rule:recurrence(x,start,end)};
 });
 const exceptions=(overrides?.overrides||[]).map(x=>{
   const [start,from]=dateTime(x.startDateTime),[end,finish]=dateTime(x.endDateTime);
   const to=finish+1;ensure(start<end||(start===end&&from<to));
   // New API's explicit type takes precedence over legacy boolean (which may
   // remain true for a NON_WORKING_HOURS override).
   ensure(x.type===undefined||['WORKING_HOURS','NON_WORKING_HOURS'].includes(x.type));
   ensure(x.type!==undefined||typeof x.workingHours==='boolean');
   return {name:String(x.name||'Override'),start,end,from,to,open:x.type!==undefined?x.type==='WORKING_HOURS':x.workingHours,rule:recurrence(x,start,end)};
 });
 return {name:schedule.name,timezone:ZONE,shifts,closed,exceptions,sourceUpdatedAt:Math.max(schedule.lastUpdatedTime||0,holidays?.lastUpdatedTime||0,overrides?.lastUpdatedTime||0)||null};
}
function recurringOn(x,d){
 const r=x.rule;if(d<x.start)return false;
 if(r.type==='DontRepeat')return d<=x.end;
 if(r.endDate&&d>r.endDate)return false;
 const elapsed=ordinal(d)-ordinal(x.start),y=+d.slice(0,4),m=+d.slice(5,7),day=+d.slice(8),sy=+x.start.slice(0,4),sm=+x.start.slice(5,7);
 if(r.type==='Daily')return elapsed%r.interval===0;
 if(r.type==='Weekly'){const monday=n=>(n+3+7000000)%7;return Math.floor((elapsed+monday(ordinal(x.start)))/7)%r.interval===0&&r.days.includes(dayOf(d));}
 if(r.type==='Monthly'&&((y-sy)*12+m-sm)%r.interval!==0)return false;
 if(r.type==='Yearly'&&((y-sy)%r.interval!==0||MONTH[m-1]!==r.month))return false;
 if(r.day!==null)return day===r.day;
 if(!r.days.includes(dayOf(d)))return false;
 if(r.occurrence==='LAST'){const last=new Date(Date.UTC(y,m,0)).getUTCDate();return day+7>last;}
 return Math.ceil(day/7)===['FIRST','SECOND','THIRD','FOURTH'].indexOf(r.occurrence)+1;
}
function intervalFor(x,d){
 if(!recurringOn(x,d))return null;
 if(x.rule.type!=='DontRepeat')return [x.from,x.to];
 return [d===x.start?x.from:0,d===x.end?x.to:1440];
}
// Shift endpoints are exclusive; Webex exception date-time endpoints are
// inclusive at minute granularity (23:59 includes the final minute of a day).
export function openDay(calendar,d){
 ensure(validDate(d));const open=new Uint8Array(1440),reason=[];
 for(const s of calendar.shifts)if(s.days.includes(dayOf(d)))open.fill(1,s.start,s.end);
 for(const x of calendar.closed){const i=intervalFor(x,d);if(i){open.fill(0,...i);reason.push(x.name);}}
 // Webex override precedence: first/highest priority wins over other overrides,
 // holidays and ordinary working shifts. Apply reverse order.
 for(const x of [...calendar.exceptions].reverse()){const i=intervalFor(x,d);if(i){open.fill(x.open?1:0,...i);reason.push(x.name);}}
 const ranges=[];let start;
 for(let i=0;i<=1440;i++){if(i<1440&&open[i]&&start===undefined)start=i;else if((i===1440||!open[i])&&start!==undefined){ranges.push([start,i]);start=undefined;}}
 return {date:d,ranges,windows:ranges.map(([s,e])=>fmt(s)+'–'+fmt(e)),exceptions:reason};
}
export function buildHoursReport(tasks,followups,from,to,group,now,aligned,calendarSnapshot){
 const calendar=normalizeCalendar(calendarSnapshot),days=dates(from,to).map(d=>openDay(calendar,d)),byDate=new Map(days.map(d=>[d.date,d]));
 const business=[],after=[];
 for(const t of uniqueTasks(tasks)){
   ensure(t.createdTime!==null&&t.createdTime!==undefined&&t.createdTime!==''&&Number.isFinite(Number(t.createdTime)));
   const c=central(Number(t.createdTime)),day=byDate.get(c.date);if(!day)continue;
   const m=minute(c.time);(day.ranges.some(([s,e])=>m>=s&&m<e)?business:after).push(t);
 }
 const b=buildReport(business,followups,from,to,group,now,aligned),a=buildReport(after,followups,from,to,group,now,aligned),all=buildReport([...business,...after],followups,from,to,group,now,aligned);
 // Keep top-level metrics business-only; after-hours is fully independent.
 return {...b,version:5,hourScope:'business',afterHours:{rows:a.rows,daily:a.daily,total:a.total},allHours:{rows:all.rows,daily:all.daily,total:all.total},hoursCalendar:{name:calendar.name,timezone:ZONE,fetchedAt:calendarSnapshot.fetchedAt,sourceUpdatedAt:calendar.sourceUpdatedAt,days:days.map(({date,windows,exceptions})=>({date,windows,exceptions}))}};
}
