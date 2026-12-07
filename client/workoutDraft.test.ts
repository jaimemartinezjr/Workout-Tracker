import assert from "node:assert/strict";
import {test} from "node:test";
import {newDraft,createExerciseDraft,draftSignature,expandIndividualSets,exerciseDraftsFromSets,KG_PER_LB} from "./workoutDraft";
test("individual set expansion preserves each set's initial values",()=>{
 const d=newDraft(); d.exercises=[createExerciseDraft({exercise_name:"Squat",weight:"275",reps:"5",set_count:"3"})];
 const expanded=expandIndividualSets(d);
 assert.equal(expanded.exercises.length,3);
 assert.ok(expanded.exercises.every(e=>e.weight==="275"&&e.reps==="5"&&e.set_count==="1"));
 assert.equal(new Set(expanded.exercises.map(e=>e.id)).size,3);
 assert.equal(expandIndividualSets({...d,exercises:[{...d.exercises[0],set_count:"1.5"}]}).exercises[0].set_count,"1.5");
});
test("draft signatures ignore row ids but detect changes",()=>{
 const d=newDraft();
 assert.equal(draftSignature(d),draftSignature({...d,exercises:d.exercises.map(e=>({...e,id:"other"}))}));
 assert.notEqual(draftSignature(d),draftSignature({...d,notes:"changed"}));
});
test("editing converted loads keeps stored precision",()=>{
 const load=124.738;
 const [row]=exerciseDraftsFromSets([{exercise_name:"Bench",set_number:1,weight_kg:load,reps:5}],"lb");
 assert.equal(Number((Number(row.weight)*KG_PER_LB).toFixed(3)),load);
});
