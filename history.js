import { clearSelectedDate, getSelectedDate, longDate, renderCalendar } from "./calendar.js";
import { todayIso } from "./dates.js";
import { byId } from "./dom.js";
import { describeSet, isSetFilled } from "./exercises.js";
import { workoutRow } from "./history-row.js";

// What is typed in the search box. It survives re-renders, so opening a workout from the
// filtered list and saving it comes back to the same search.
let searchText = "";

// Newest first; with a day selected, only that day's workouts.
export function visibleWorkouts(workouts, selectedDate) {
  return workouts
    .filter((workout) => selectedDate === null || workout.date === selectedDate)
    .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1));
}

function normalizeQuery(query) {
  return query.trim().toLowerCase();
}

// The exercises in a workout whose name contains the search, ignoring case.
export function matchingExercises(workout, query) {
  const wanted = normalizeQuery(query);
  return workout.exercises.filter((exercise) => exercise.name.toLowerCase().includes(wanted));
}

// A workout matches when one of its exercises does, or, for an activity such as a run,
// when its own name does. An empty search matches everything.
export function searchWorkouts(workouts, query) {
  const wanted = normalizeQuery(query);
  if (wanted === "") return workouts;
  return workouts.filter((workout) =>
    (workout.name ?? "").toLowerCase().includes(wanted) || matchingExercises(workout, wanted).length > 0);
}

// "Squat: 225 lb × 5, 235 lb × 3" for each matching exercise, so the row shows what was
// searched for. Null when only the workout's own name matched.
export function matchDetail(workout, query, unit) {
  const lines = matchingExercises(workout, query).map((exercise) => {
    const sets = exercise.sets
      .filter((set) => isSetFilled(exercise.type, set))
      .map((set) => describeSet(exercise.type, set, unit));
    return `${exercise.name}: ${sets.length > 0 ? sets.join(", ") : "no sets logged"}`;
  });
  return lines.length > 0 ? lines.join(" / ") : null;
}

function emptyMessage(selectedDate, query) {
  if (normalizeQuery(query) !== "") {
    return selectedDate !== null
      ? `No workout with “${query.trim()}” this day.`
      : `No workouts with “${query.trim()}”. Check the spelling, or clear the search.`;
  }
  return selectedDate !== null
    ? "No workout logged this day."
    : "No workouts yet. Start one from Home, or tap a day above to log one you already did.";
}

function listHeading(selectedDate, query, count) {
  if (selectedDate !== null) return longDate(selectedDate);
  if (normalizeQuery(query) === "") return "All workouts";
  return `${count} ${count === 1 ? "workout" : "workouts"} with “${query.trim()}”`;
}

// A workout can be logged for today or any earlier day, never one still to come.
export function canLogForDay(selectedDate, today = todayIso()) {
  return selectedDate !== null && selectedDate <= today;
}

// "Feb 3": short enough for a button.
function shortDay(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function wireSearchBox(rerender) {
  const input = byId("historySearch");
  const clearButton = byId("historySearchClear");
  input.value = searchText;
  clearButton.hidden = searchText === "";
  input.oninput = () => {
    searchText = input.value;
    rerender();
  };
  // Return hides the keyboard so the results are easy to see.
  input.onkeydown = (event) => {
    if (event.key === "Enter") input.blur();
  };
  clearButton.onclick = () => {
    searchText = "";
    rerender();
    input.focus();
  };
}

export function renderHistory(workouts, unit, onOpenWorkout, onDeleteWorkout, onLogDay) {
  const rerender = () => renderHistory(workouts, unit, onOpenWorkout, onDeleteWorkout, onLogDay);
  const found = searchWorkouts(workouts, searchText);
  const selectedDate = getSelectedDate();
  const shown = visibleWorkouts(found, selectedDate);
  const isSearching = normalizeQuery(searchText) !== "";

  wireSearchBox(rerender);
  renderCalendar(found, rerender);
  byId("historyHeading").textContent = listHeading(selectedDate, searchText, shown.length);
  byId("showAllButton").hidden = selectedDate === null;
  byId("showAllButton").onclick = () => {
    clearSelectedDate();
    rerender();
  };

  const list = byId("historyList");
  list.replaceChildren(...shown.map((workout) =>
    workoutRow(workout, onOpenWorkout, onDeleteWorkout, isSearching ? matchDetail(workout, searchText, unit) : null)));
  byId("historyHint").hidden = shown.length === 0;
  byId("historyEmpty").hidden = shown.length > 0;
  byId("historyEmpty").textContent = emptyMessage(selectedDate, searchText);

  const logDayButton = byId("logDayButton");
  logDayButton.hidden = !canLogForDay(selectedDate);
  if (canLogForDay(selectedDate)) {
    byId("logDayText").textContent = `Log a workout for ${shortDay(selectedDate)}`;
    logDayButton.onclick = () => onLogDay(selectedDate);
  }
}
