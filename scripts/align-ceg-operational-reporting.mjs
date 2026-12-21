import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
function replaceOnce(s,anchor,value){
 if(s.split(anchor).length!==2)throw Error('Unexpected production anchor: '+anchor.slice(0,100));
 return s.replace(anchor,value);
}
export function align(source){
 if(source.includes('VB_CEG_OPERATIONAL_V1'))throw Error('Already aligned');
 // Reuse the exact same classification functions in the daily dashboard and
 // historical reporting path. Do not alter its raw tables, cache or access policy.
 source=replaceOnce(source,'function webexReportHasAnswerSignal(task, taskLegs = [], carActivities = []) {','function webexReportHasAnswerSignalLegacy(task, taskLegs = [], carActivities = []) {');
 source=replaceOnce(source,'function webexReportHasAbandonSignal(task, taskLegs = []) {','function webexReportHasAbandonSignalLegacy(task, taskLegs = []) {');
 source=replaceOnce(source,'const abandoned = !answered && webexReportHasAbandonSignal(task, legs);','const abandoned = !answered && task.isActive !== true && webexReportHasAbandonSignal(task, legs);');
 source=replaceOnce(source,'search:query=>vbRepSearch(env,query,deadline),\n  followups:', 'operational:true,\n  search:query=>vbRepSearch(env,query,deadline),\n  followups:');
 return source+'\n/* VB_CEG_OPERATIONAL_V1 */\nimport {hasAnswer as webexReportHasAnswerSignal,hasAbandon as webexReportHasAbandonSignal} from "./ceg-reporting/evidence.mjs";\n';
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [, , input, output]=process.argv;if(!input||!output)throw Error('Input and output paths required');
 fs.writeFileSync(output,align(fs.readFileSync(input,'utf8')),{mode:0o600,flag:'wx'});
}
