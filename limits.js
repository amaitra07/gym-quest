import { EXERCISE_TYPES, fieldUnit } from "./exercises.js";

// The numbers a set can hold. Below 0 or above `max` is impossible and can't be saved; above
// `unusual` is possible but more likely a typo, so saving asks first.
const LIMITS = {
  weight: { lb: { unusual: 800, max: 1500 }, kg: { unusual: 360, max: 700 } },
  reps: { unusual: 100, max: 999 },
  minutes: { unusual: 300, max: 1440 },
  distance: { unusual: 100, max: 500 },
  seconds: { unusual: 1200, max: 7200 },
};

export const MAX_DISTANCE = LIMITS.distance.max;
const MAX_REST_SECONDS = 3600;

function limitsFor(fieldKey, unit) {
  return fieldKey === "weight" ? LIMITS.weight[unit] ?? LIMITS.weight.lb : LIMITS[fieldKey];
}

function rangeProblem(label, value, max, unitText) {
  if (value === null || value === undefined) return null;
  if (!Number.isFinite(value)) return `${label} must be a number.`;
  if (value < 0) return `${label} can't be below 0.`;
  if (value > max) return `${label} can be at most ${max}${unitText ? ` ${unitText}` : ""}.`;
  return null;
}

// A sentence saying what is wrong with one number, or null. Empty is fine.
export function valueProblem(field, value, unit) {
  const unitText = field.usesWeightUnit ? fieldUnit(field, unit) : "";
  return rangeProblem(field.label, value, limitsFor(field.key, unit).max, unitText);
}

export function restProblem(seconds) {
  return rangeProblem("Rest", seconds, MAX_REST_SECONDS, "seconds");
}

// The first thing wrong with a set (the top of a rep range included), or null.
export function setProblem(type, set, unit) {
  for (const field of EXERCISE_TYPES[type].fields) {
    const problem = valueProblem(field, set[field.key], unit)
      ?? (field.key === "reps" ? valueProblem(field, set.repsTop, unit) : null);
    if (problem) return problem;
  }
  return null;
}

// The first impossible number in a workout as { exercise, message }, or null.
export function findWorkoutProblem(workout, unit) {
  for (const exercise of workout.exercises) {
    for (const [index, set] of exercise.sets.entries()) {
      const problem = setProblem(exercise.type, set, unit);
      if (problem) return { exercise, message: `${exercise.name}, set ${index + 1}: ${problem}` };
    }
    const problem = restProblem(exercise.restSeconds);
    if (problem) return { exercise, message: `${exercise.name}: ${problem}` };
  }
  return null;
}

// The unusually big numbers in a workout, each once ("Squat: 900 lb"), to ask about.
export function unusualValues(workout, unit) {
  const found = new Set();
  for (const exercise of workout.exercises) {
    for (const set of exercise.sets) {
      for (const field of EXERCISE_TYPES[exercise.type].fields) {
        const value = field.key === "reps" ? Math.max(set.reps ?? 0, set.repsTop ?? 0) : set[field.key];
        if (value > limitsFor(field.key, unit).unusual) {
          found.add(`${exercise.name}: ${value} ${fieldUnit(field, unit) || field.label.toLowerCase()}`);
        }
      }
    }
  }
  return [...found];
}
