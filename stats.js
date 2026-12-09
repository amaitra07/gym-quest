import { daysAgoIso } from "./dates.js";
import { compareWithPast } from "./records.js";

// Levels count from 0 (Anish's choice, 2026-12-08), so a new user starts at Level 0.
const LEVEL_TITLES = [
  [0, "Fresh Start"],
  [3, "Iron Regular"],
  [7, "Gym Veteran"],
  [11, "Discipline Forged"],
  [15, "Peak Chaser"],
  [19, "Living Legend"],
];

const XP_PER_STRENGTH_SET = 8;
const XP_PER_TIMED_SET = 6;
// Three a minute, so a 30-minute run earns about what 30 minutes of lifting does.
const XP_PER_CARDIO_MINUTE = 3;
const XP_PER_RECORD = 25;
const XP_PER_BEAT_LAST_TIME = 5;

// XP for the work itself: strength and timed sets earn a fixed amount each, and cardio
// and logged activities earn per minute. No bonuses (see xpBreakdown).
export function computeXp(workout) {
  if (workout.kind === "activity") return Math.round(workout.minutes) * XP_PER_CARDIO_MINUTE;
  let xp = 0;
  for (const exercise of workout.exercises) {
    for (const set of exercise.sets) {
      if (exercise.type === "strength") xp += XP_PER_STRENGTH_SET;
      else if (exercise.type === "timed") xp += XP_PER_TIMED_SET;
      else xp += Math.round(set.minutes) * XP_PER_CARDIO_MINUTE;
    }
  }
  return xp;
}

// Whether `first` was done before `second`: by date, then by when it was entered.
function isBefore(first, second) {
  if (first.date !== second.date) return first.date < second.date;
  return (first.createdAt ?? 0) < (second.createdAt ?? 0);
}

// The XP `workout` earns among all `workouts` (which may or may not include it): the work
// itself, plus a bonus for each new personal record and each exercise that beat its last
// session without setting a record. Only workouts done before it count as the past, so
// editing an old workout moves the bonuses of the ones after it too.
export function xpBreakdown(workouts, workout) {
  const past = workouts.filter((other) => other.id !== workout.id && isBefore(other, workout));
  const { records, beatLastTime } = compareWithPast(past, workout);
  const base = computeXp(workout);
  const recordBonus = records.length * XP_PER_RECORD;
  const beatBonus = beatLastTime.length * XP_PER_BEAT_LAST_TIME;
  return {
    base,
    newRecords: records,
    records: records.length,
    recordBonus,
    beatLastTime: beatLastTime.length,
    beatBonus,
    total: base + recordBonus + beatBonus,
  };
}

// The workouts with each one's XP worked out again from the history, so a change to the
// rules, or to an old workout, reaches every workout after it. Unchanged workouts are
// returned as they are.
export function withCurrentXp(workouts) {
  return workouts.map((workout) => {
    const xp = xpBreakdown(workouts, workout).total;
    return workout.xp === xp ? workout : { ...workout, xp };
  });
}

export function totalXp(workouts) {
  return workouts.reduce((sum, workout) => sum + (workout.xp || 0), 0);
}

// "Includes +25 for a new PR and +5 for beating last time.", or null with no bonus.
export function bonusText(breakdown) {
  const parts = [];
  if (breakdown.records > 0) {
    parts.push(`+${breakdown.recordBonus} for ${breakdown.records === 1 ? "a new PR" : `${breakdown.records} new PRs`}`);
  }
  if (breakdown.beatLastTime > 0) {
    const exercises = breakdown.beatLastTime === 1 ? "" : ` on ${breakdown.beatLastTime} exercises`;
    parts.push(`+${breakdown.beatBonus} for beating last time${exercises}`);
  }
  return parts.length === 0 ? null : `Includes ${parts.join(" and ")}.`;
}

function xpForLevelStep(level) {
  return 100 + level * 20;
}

export function levelInfo(xp) {
  let level = 0;
  let remaining = xp;
  while (remaining >= xpForLevelStep(level)) {
    remaining -= xpForLevelStep(level);
    level += 1;
  }
  return { level, into: remaining, needed: xpForLevelStep(level) };
}

export function titleForLevel(level) {
  return LEVEL_TITLES.filter(([minLevel]) => level >= minLevel).at(-1)[1];
}

// A streak counts consecutive days with a workout, ending today or yesterday,
// so it is not lost until a full day has been missed.
export function currentStreak(workouts) {
  const days = new Set(workouts.map((workout) => workout.date));
  let offset = days.has(daysAgoIso(0)) ? 0 : 1;
  let streak = 0;
  while (days.has(daysAgoIso(offset))) {
    streak += 1;
    offset += 1;
  }
  return streak;
}
