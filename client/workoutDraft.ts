import type { ActivityType, LiftingSet, WorkoutDetail } from "./workoutsApi";
import type { WorkoutTemplate } from "./templatesApi";
import { formatPaceInput, paceFromSecondsPerKm } from "./pace";

export type ExerciseDraft = {
  id: string;
  exercise_name: string;
  weight: string;
  set_count: string;
  reps: string;
  superset_group?: number | null;
};

export type WorkoutDraft = {
  title: string;
  activity_type: ActivityType;
  performed_on: string;
  notes: string;
  exercises: ExerciseDraft[];
  distance: string;
  pace: string;
  calories: string;
};

export const KG_PER_LB = 0.45359237;
export const KM_PER_MI = 1.609344;
let nextExerciseDraftId = 0;

export function createExerciseDraft(exercise: Omit<ExerciseDraft, "id">): ExerciseDraft {
  nextExerciseDraftId += 1;
  return { ...exercise, id: `${Date.now()}-${nextExerciseDraftId}` };
}

export function exerciseErrorKey(field: "exercise" | "sets" | "reps" | "weight", exerciseId: string) {
  return `${field}-${exerciseId}`;
}

export function todayValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function newDraft(activity: ActivityType = "strength"): WorkoutDraft {
  return {
    title: "",
    activity_type: activity,
    performed_on: todayValue(),
    notes: "",
    exercises: [createExerciseDraft({ exercise_name: "", weight: "", set_count: "3", reps: "" })],
    distance: "",
    pace: "",
    calories: "",
  };
}

export function exerciseDraftsFromSets(sets: LiftingSet[], weightUnit: "kg" | "lb") {
  const multiplier = weightUnit === "lb" ? 1 / KG_PER_LB : 1;
  const exercises: ExerciseDraft[] = [];

  for (const set of sets) {
    const weight = String(Number((set.weight_kg * multiplier).toFixed(5)));
    const reps = String(set.reps);
    const previous = exercises[exercises.length - 1];

    if (
      previous &&
      previous.exercise_name === set.exercise_name &&
      previous.weight === weight &&
      previous.reps === reps &&
      (previous.superset_group ?? null) === (set.superset_group ?? null)
    ) {
      previous.set_count = String(Number(previous.set_count) + 1);
    } else {
      exercises.push(createExerciseDraft({
        exercise_name: set.exercise_name,
        weight,
        set_count: "1",
        reps,
        ...(set.superset_group != null ? {superset_group: set.superset_group} : {}),
      }));
    }
  }

  return exercises;
}

export function draftFromDetail(detail: WorkoutDetail, weightUnit: "kg" | "lb", distanceUnit: "km" | "mi"): WorkoutDraft {
  const distanceMultiplier = distanceUnit === "mi" ? 1 / KM_PER_MI : 1;
  const run = detail.runDetails;
  const exercises = exerciseDraftsFromSets(detail.sets, weightUnit);
  return {
    title: detail.workout.title,
    activity_type: detail.workout.activity_type,
    performed_on: detail.workout.performed_on.slice(0, 10),
    notes: detail.workout.notes ?? "",
    exercises: exercises.length
      ? exercises
      : [createExerciseDraft({ exercise_name: "", weight: "", set_count: "1", reps: "" })],
    distance: run ? String(Number((run.distance_km * distanceMultiplier).toFixed(5))) : "",
    pace: run
      ? formatPaceInput(paceFromSecondsPerKm(run.pace_seconds_per_km, distanceUnit))
      : "",
    calories: run?.calories == null ? "" : String(run.calories),
  };
}

export function draftFromTemplate(
  template: WorkoutTemplate,
  weightUnit: "kg" | "lb",
  distanceUnit: "km" | "mi",
): WorkoutDraft {
  const draft = newDraft(template.activity_type);
  if (template.activity_type === "strength") {
    const weightMultiplier = weightUnit === "lb" ? 1 / KG_PER_LB : 1;
    const exercises = template.items.map((item) => createExerciseDraft({
      exercise_name: item.exercise_name ?? "",
      weight: item.planned_weight_kg == null
        ? ""
        : String(Number((item.planned_weight_kg * weightMultiplier).toFixed(5))),
      set_count: String(item.planned_sets ?? 3),
      reps: item.planned_reps == null ? "" : String(item.planned_reps),
    }));
    return {
      ...draft,
      title: template.name,
      exercises: exercises.length ? exercises : draft.exercises,
    };
  }

  const item = template.items[0];
  const distanceMultiplier = distanceUnit === "mi" ? 1 / KM_PER_MI : 1;
  return {
    ...draft,
    title: template.name,
    distance: item?.planned_distance_km == null
      ? ""
      : String(Number((item.planned_distance_km * distanceMultiplier).toFixed(5))),
    pace: item?.planned_pace_seconds_per_km == null
      ? ""
      : formatPaceInput(paceFromSecondsPerKm(item.planned_pace_seconds_per_km, distanceUnit)),
  };
}

export function formatPace(secondsPerKm: number, distanceUnit: "km" | "mi") {
  const totalSeconds = Math.round(secondsPerKm * (distanceUnit === "mi" ? KM_PER_MI : 1));
  const whole = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${whole}:${String(seconds).padStart(2, "0")} / ${distanceUnit}`;
}


// Ignore editor-only row IDs when comparing an editable draft with its original values.
export function draftSignature(draft: WorkoutDraft) {
  return JSON.stringify({...draft, exercises:draft.exercises.map(({id: _id,...e})=>e)});
}
export function expandIndividualSets(draft: WorkoutDraft): WorkoutDraft {
  if(draft.exercises.some(e=>!Number.isInteger(Number(e.set_count))||Number(e.set_count)<1||Number(e.set_count)>100)) return draft;
  if(draft.exercises.reduce((n,e)=>n+Number(e.set_count),0)>1000) return draft;
  return {...draft,exercises:draft.exercises.flatMap(e=>Array.from({length:Number(e.set_count)},()=>createExerciseDraft({exercise_name:e.exercise_name,weight:e.weight,reps:e.reps,set_count:"1",...(e.superset_group != null ? {superset_group:e.superset_group} : {})})))};
}

export function supersetError(exercises: ExerciseDraft[]): string | null {
  const groups = new Map<number, Set<string>>();
  for (const row of exercises) {
    if (row.superset_group == null) continue;
    const names = groups.get(row.superset_group) ?? new Set<string>();
    names.add(row.exercise_name.trim().toLowerCase());
    groups.set(row.superset_group, names);
  }
  for (const names of groups.values()) {
    if (names.has("") || names.size < 2 || names.size > 3) return "Each superset must contain two or three distinct exercises. Ungroup or correct the exercise names.";
  }
  return null;
}

export function groupSuperset(exercises: ExerciseDraft[], ids: string[]): ExerciseDraft[] {
  const selected = exercises.filter(e => ids.includes(e.id) && e.superset_group == null);
  const names = new Set(selected.map(e => e.exercise_name.trim().toLowerCase()));
  if (selected.length !== ids.length || selected.length < 2 || selected.length > 3 || names.has("") || names.size !== selected.length) return exercises;
  const used = new Set(exercises.map(e => e.superset_group));
  let group = 1;
  while (used.has(group)) group += 1;
  return exercises.map(e => ids.includes(e.id) ? {...e, superset_group:group} : e);
}

export function ungroupSuperset(exercises: ExerciseDraft[], group: number): ExerciseDraft[] {
  return exercises.map(e => {
    if (e.superset_group !== group) return e;
    const {superset_group: _group, ...rest} = e;
    return rest;
  });
}

export function removeExerciseRow(exercises: ExerciseDraft[], id: string): ExerciseDraft[] {
  const group = exercises.find(e => e.id === id)?.superset_group;
  const remaining = exercises.filter(e => e.id !== id);
  if (group == null) return remaining;
  const names = new Set(remaining.filter(e => e.superset_group === group).map(e => e.exercise_name.trim().toLowerCase()));
  return names.size < 2 ? ungroupSuperset(remaining, group) : remaining;
}
