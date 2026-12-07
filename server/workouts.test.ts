import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { test } from "node:test";
import {
  createWorkoutsRouter,
  validateWorkout,
  type WorkoutDatabase,
} from "./workouts.js";

const workoutA = {
  id: "workout-owned-by-a",
  title: "Morning strength",
  activity_type: "strength",
  performed_on: "2026-10-20",
  notes: null,
  created_at: "2026-10-20T08:00:00.000Z",
  user_id: "user-a",
};

class IsolatedTestDatabase implements WorkoutDatabase {
  async query(text: string, values: unknown[] = []): ReturnType<WorkoutDatabase["query"]> {
    const sql = text.replace(/\s+/g, " ");
    const hasOwnerGuard =
      sql.includes("user_id = $1") || sql.includes("user_id = $2");

    if (sql.includes("FROM workouts w") && sql.includes("ARRAY_AGG")) {
      let rows = [workoutA];
      if (sql.includes("WHERE w.user_id = $1")) {
        rows = rows.filter((workout) => workout.user_id === values[0]);
      }
      return {
        rows: rows.map((workout) => ({
          id: workout.id,
          title: workout.title,
          activity_type: workout.activity_type,
          performed_on: workout.performed_on,
          notes: workout.notes,
          created_at: workout.created_at,
          exercise_names: ["Bench press", "Row"],
          max_weight_kg: "100.5",
          min_weight_kg: "40",
          distance_km: null,
        })),
        rowCount: rows.length,
      };
    }

    if (sql.includes("FROM lifting_sets") || sql.includes("FROM run_details")) {
      return { rows: [], rowCount: 0 };
    }

    if (sql.includes("FROM workouts")) {
      let rows = [workoutA];
      if (sql.includes("WHERE user_id = $1")) {
        rows = rows.filter((workout) => workout.user_id === values[0]);
      } else if (sql.includes("WHERE id = $1")) {
        rows = rows.filter((workout) => workout.id === values[0]);
        if (hasOwnerGuard && sql.includes("user_id = $2")) {
          rows = rows.filter((workout) => workout.user_id === values[1]);
        }
      }
      return { rows, rowCount: rows.length };
    }

    throw new Error(`Unexpected test query: ${sql}`);
  }

  async connect(): ReturnType<WorkoutDatabase["connect"]> {
    throw new Error("This read-only isolation test must not open a transaction.");
  }
}

async function withTestApp(
  run: (baseUrl: string) => Promise<void>,
  database: WorkoutDatabase = new IsolatedTestDatabase(),
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/workouts",
    createWorkoutsRouter(database, (request) => {
      const userId = request.header("x-test-user-id");
      return userId || null;
    }),
  );

  const server = app.listen(0);
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("workout details request stored set order instead of alphabetical exercise order", async () => {
  class OrderedTestDatabase extends IsolatedTestDatabase {
    async query(text: string, values: unknown[] = []) {
      if (text.includes("FROM lifting_sets ls")) {
        assert.match(text, /ORDER BY ls\.set_number, ls\.exercise_name, ls\.id/);
        return {
          rows: [
            { id: "squat", exercise_name: "Squat", set_number: 1, weight_kg: 100, reps: 5 },
            { id: "bench", exercise_name: "Bench press", set_number: 2, weight_kg: 60, reps: 8 },
            { id: "row", exercise_name: "Row", set_number: 3, weight_kg: 40, reps: 10 },
          ],
          rowCount: 3,
        };
      }
      return super.query(text, values);
    }
  }
  await withTestApp(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/workouts/${workoutA.id}`, {
      headers: { "x-test-user-id": "user-a" },
    });
    assert.equal(response.status, 200);
    const detail = await response.json();
    assert.deepEqual(detail.sets.map((set: { exercise_name: string }) => set.exercise_name),
      ["Squat", "Bench press", "Row"]);
  }, new OrderedTestDatabase());
});

test("User B cannot see or access User A's workout", async () => {
  await withTestApp(async (baseUrl) => {
    const [listResponse, detailResponse] = await Promise.all([
      fetch(`${baseUrl}/api/workouts`, {
        headers: { "x-test-user-id": "user-b" },
      }),
      fetch(`${baseUrl}/api/workouts/${workoutA.id}`, {
        headers: { "x-test-user-id": "user-b" },
      }),
    ]);
    const [list, detail] = await Promise.all([
      listResponse.json(),
      detailResponse.json(),
    ]);

    assert.deepEqual(
      {
        listStatus: listResponse.status,
        workouts: list.workouts,
        detailStatus: detailResponse.status,
        detail,
      },
      {
        listStatus: 200,
        workouts: [],
        detailStatus: 404,
        detail: { error: "Workout not found." },
      },
    );
  });
});

test("an owner's workout list includes search and sort summaries", async () => {
  await withTestApp(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/workouts`, {
      headers: { "x-test-user-id": "user-a" },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      workouts: [{
        id: "workout-owned-by-a",
        title: "Morning strength",
        activity_type: "strength",
        performed_on: "2026-10-20",
        notes: null,
        created_at: "2026-10-20T08:00:00.000Z",
        exercise_names: ["Bench press", "Row"],
        max_weight_kg: 100.5,
        min_weight_kg: 40,
        distance_km: null,
      }],
    });
  });
});

test("a blank session name gets an activity-specific default", () => {
  const strength = validateWorkout({
    title: " ",
    activity_type: "strength",
    performed_on: "2026-10-20",
    sets: [{
      exercise_name: "Squat",
      set_number: 1,
      weight_kg: 100,
      reps: 5,
    }],
  });
  const run = validateWorkout({
    title: "",
    activity_type: "run",
    performed_on: "2026-10-20",
    runDetails: {
      distance_km: 5,
      pace_seconds_per_km: 330,
    },
  });

  assert.equal(strength.ok, true);
  assert.equal(strength.ok && strength.value.title, "Strength session");
  assert.equal(run.ok, true);
  assert.equal(run.ok && run.value.title, "Run session");
});

test("run calories are optional while zero remains a valid value", () => {
  const withoutCalories = validateWorkout({
    title: "",
    activity_type: "run",
    performed_on: "2026-10-20",
    runDetails: {
      distance_km: 5,
      pace_seconds_per_km: 330,
    },
  });
  const withZeroCalories = validateWorkout({
    title: "Easy run",
    activity_type: "run",
    performed_on: "2026-10-20",
    runDetails: {
      distance_km: 5,
      pace_seconds_per_km: 330,
      calories: 0,
    },
  });

  assert.equal(withoutCalories.ok, true);
  assert.equal(
    withoutCalories.ok && withoutCalories.value.runDetails?.calories,
    null,
  );
  assert.equal(withZeroCalories.ok, true);
  assert.equal(
    withZeroCalories.ok && withZeroCalories.value.runDetails?.calories,
    0,
  );
});

test("anonymous and foreign users cannot edit or delete workouts", async () => {
  class WriteGuardDatabase extends IsolatedTestDatabase {
    async connect(): Promise<any> {
      return { release() {}, query: async (sql: string, values: unknown[] = []) => {
        if (["BEGIN","ROLLBACK","COMMIT"].includes(sql)) return {rows:[],rowCount:0};
        if (sql.includes("FOR UPDATE") || sql.includes("DELETE FROM workouts")) {
          assert.match(sql,/user_id = \$2/);
          assert.equal(values[1],"user-b");
          return {rows:[],rowCount:0};
        }
        throw Error("Unauthorized write: " + sql);
      }};
    }
  }
  const body = JSON.stringify({title:"test",activity_type:"strength",performed_on:"2026-10-20",sets:[{exercise_name:"Bench",set_number:1,weight_kg:60,reps:5}]});
  await withTestApp(async base => {
    for (const method of ["PUT","DELETE"]) {
      const opts = {method,headers:{"Content-Type":"application/json"},...(method==="PUT"?{body}:{})};
      assert.equal((await fetch(base+"/api/workouts/"+workoutA.id,opts)).status,401);
      assert.equal((await fetch(base+"/api/workouts/"+workoutA.id,{...opts,headers:{...opts.headers,"x-test-user-id":"user-b"}})).status,404);
    }
  },new WriteGuardDatabase());
});
test("duplicate sets and database overflow are rejected", () => {
  const set = {exercise_name:"Bench",set_number:1,weight_kg:60,reps:5};
  const body = {activity_type:"strength",performed_on:"2026-10-20"};
  assert.equal(validateWorkout({...body,sets:[set,set]}).ok,false);
  assert.equal(validateWorkout({...body,sets:[{...set,weight_kg:100000}]}).ok,false);
  assert.equal(validateWorkout({...body,sets:[{...set,reps:2147483648}]}).ok,false);
});

test("superset validation permits two or three distinct exercises and rejects malformed groups",()=>{
  const body={title:"Supersets",activity_type:"strength",performed_on:"2026-10-20"};
  const sets=["Bench","Row","Curl","Squat"].map((exercise_name,i)=>({exercise_name,set_number:i+1,weight_kg:40,reps:8,superset_group:1}));
  for(const n of [2,3]) {
    const result=validateWorkout({...body,sets:sets.slice(0,n)});
    assert.ok(result.ok);
    assert.equal(result.value.sets?.[0].superset_group,1);
  }
  for(const bad of [sets.slice(0,1),sets,[sets[0],{...sets[1],exercise_name:"bench"}],[sets[0],{...sets[1],superset_group:-1}],[sets[0],{...sets[1],superset_group:"1"}]]) assert.equal(validateWorkout({...body,sets:bad}).ok,false);
  assert.equal(validateWorkout({...body,sets:[{...sets[0],superset_group:null}]}).ok,true);
});

test("superset groups round-trip through the real workout API without changing ordinary sets", {
  skip: process.env.DATABASE_URL !== "postgresql://workout_test:workout_test@localhost:5432/workout_test" || process.env.NODE_ENV === "production"
}, async () => {
  const {Pool}=await import("pg");
  const {randomUUID}=await import("node:crypto");
  const db=new Pool({connectionString:process.env.DATABASE_URL});
  const user="superset-test-"+randomUUID();
  try {
    await db.query("INSERT INTO public.users (id,email) VALUES ($1,$2)",[user,user+"@example.invalid"]);
    await withTestApp(async base=>{
      const headers={"Content-Type":"application/json","x-test-user-id":user};
      const sets=["Bench","Row","Squat"].map((exercise_name,i)=>({exercise_name,set_number:i+1,weight_kg:40,reps:8,superset_group:i<2?1:null}));
      const body={title:"Supersets",activity_type:"strength",performed_on:"2026-10-20",sets};
      const created=await fetch(base+"/api/workouts",{method:"POST",headers,body:JSON.stringify(body)});
      assert.equal(created.status,201);
      const detail=await created.json();
      assert.deepEqual(detail.sets.map((s:{superset_group:number|null})=>s.superset_group),[1,1,null]);
      const url=base+"/api/workouts/"+detail.workout.id;
      const read=await fetch(url,{headers});
      assert.deepEqual((await read.json()).sets.map((s:{superset_group:number|null})=>s.superset_group),[1,1,null]);
      const foreign=await fetch(url,{headers:{...headers,"x-test-user-id":"other-account"}});
      assert.equal(foreign.status,404);
      const updated=await fetch(url,{method:"PUT",headers,body:JSON.stringify({...body,sets:sets.map(s=>({...s,superset_group:null}))})});
      assert.equal(updated.status,200);
      assert.deepEqual((await updated.json()).sets.map((s:{superset_group:number|null})=>s.superset_group),[null,null,null]);
    },db);
  } finally {
    try {await db.query("DELETE FROM public.users WHERE id=$1",[user]);} finally {await db.end();}
  }
});
