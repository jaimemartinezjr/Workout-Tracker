import assert from "node:assert/strict";
import {test} from "node:test";
import {exerciseKey,previousSets,strengthAnalytics,calendarDays,csvCell,suggestWeek,workoutCsv} from "./trainingTools";
const points=[{workout_id:"a",performed_on:"2026-11-20",exercise_name:"Bench press",weight_kg:80,reps:5,set_number:1},{workout_id:"b",performed_on:"2026-11-27",exercise_name:"Barbell bench press",weight_kg:85,reps:5,set_number:1}];
test("aliases and previous session exclude current workout",()=>{assert.equal(exerciseKey(" BARBELL BENCH PRESS "),"bench press");assert.equal(previousSets(points,"Bench press","2026-11-27","b")[0].workout_id,"a");});
test("weekly volume and all-time records",()=>{const a=strengthAnalytics(points,"2026-11-23","2026-11-29");assert.equal(a.volume,425);assert.equal(a.prs.length,1);assert.equal(a.prs[0].weight,85);});
test("calendar crosses month and year boundaries",()=>assert.equal(calendarDays("2026-12-28")[6],"2027-01-03"));
test("CSV prevents spreadsheet formula injection and quotes values",()=>{assert.equal(csvCell("=1+1"),"\"'=1+1\"");assert.equal(csvCell('a"b'),'"a""b"');assert.match(workoutCsv([]),/weight_kg/);});
test("planner returns seven days without inventing historical loads",()=>{const p=suggestWeek([],[],"2026-11-30","balanced","low");assert.equal(p.length,7);assert.match(p[0],/comfortable loads/);assert.equal(p[2],"Rest / recovery");});
