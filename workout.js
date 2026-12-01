import { runCountIn, unlockSound } from "./countdown.js";
import { formatDate, todayIso } from "./dates.js";
import {
  button,
  byId,
  confirmAction,
  dateRow,
  detailRow,
  el,
  fieldRow,
  fieldText,
  fillContainer,
  focusField,
  icon,
  insetList,
  scrollToTop,
  setHeader,
  numberField,
  showToast,
} from "./dom.js";
import {
  EXERCISE_TYPES,
  cleanWorkout,
  keepDoneSets,
  describeSet,
  describeTarget,
  repTargetText,
  parseRepRange,
  keepPreviousWeight,
  suggestionText,
  exerciseNames,
  exerciseTypeFor,
  fieldUnit,
  isSetFilled,
  lastPerformance,
  newId,
  nextSetDefaults,
} from "./exercises.js";
import { summarize } from "./history-row.js";
import { howToFor, showHowTo } from "./how-to.js";
import { findWorkoutProblem, restProblem, setProblem, unusualValues } from "./limits.js";
import { animateHeights, pop, prefersLessMotion } from "./motion.js";
import { restoreGuidedState, runGuidedWorkout } from "./player.js";
import { headlineStat, workoutSummary } from "./records.js";
import { computeXp } from "./stats.js";
import { clearDraft, loadGuidedRun, loadUnit, saveDraft, saveGuidedRun, saveUnit } from "./storage.js";

const DEFAULT_WORKOUT_NAME = "Workout";
const DEFAULT_REST_SECONDS = 60;
const MAX_SUGGESTIONS = 4;
const DETAILS_SECTION = "details";

// The workout being edited: { workout, isNew, isDirty, handlers, kind, step, renaming, backStep, isAddingExercise }.
// `kind` is "log" for a workout being logged or edited from history, or "routine" for a
// saved workout (a reusable template with no date). A new logged workout is saved as a
// draft after every change; anything else is edited as a copy and only replaces the
// original when saved. A new saved workout starts on the "name" step (just a name field),
// then moves to the "build" step where exercises are added, with the name as the title.
// After a guided workout, a logged workout opens on the read-only "review" step first;
// "Edit" there switches to "build", and Back from that returns to the review. A saved
// workout being started opens on the read-only "preview" step, which has the same Edit
// button. `backStep` is the read-only step that Back returns to from "build", if any.
let session = null;

// The running guided workout, if any (see player.js).
let guidedRun = null;

export function createWorkout() {
  return { id: newId(), createdAt: Date.now(), name: "", date: todayIso(), exercises: [] };
}

const isRoutine = () => session.kind === "routine";

// A workout being logged now has a tick on each set, and only ticked sets are saved. Saved
// workouts (plans) and past workouts being fixed have none: every set in them counts.
const tracksDone = () => session.isNew && !isRoutine();

// The workout as it will be saved.
function workoutToSave() {
  return tracksDone() ? keepDoneSets(session.workout) : cleanWorkout(session.workout);
}

// With `autoStart` (used when picking a saved workout), the screen first lists the
// exercises, and the guided workout begins when "Begin workout" is tapped. With
// `resumeGuided` (picking an unfinished workout back up), it never opens on the editor: a
// guided workout that was running opens again, paused where it left off; one whose guided
// run is over opens on its review; anything else opens on "Get ready", like a fresh start.
export function openWorkout(workout, isNew, handlers, { kind = "log", autoStart = false, resumeGuided = false } = {}) {
  const savedRun = resumeGuided ? loadGuidedRun() : null;
  const resumeFrom = resumeGuided ? restoreGuidedState(savedRun, workout) : null;
  session = { workout, isNew, isDirty: false, handlers, kind, step: firstStep(), renaming: false, backStep: null, isAddingExercise: false, isDetailsOpen: false, openExerciseId: null };
  guidedRun = null;
  render();
  if (resumeFrom) startGuidedWorkout(resumeFrom);

  function firstStep() {
    if (autoStart) return "preview";
    if (resumeGuided && !resumeFrom) return isFinishedRun(savedRun, workout) ? "review" : "preview";
    return kind === "routine" && isNew ? "name" : "build";
  }
}

// Once a guided run is over its place is replaced by this marker, so picking the workout
// back up returns to its review instead of offering to begin it again.
function finishedRunMarker(workout) {
  return { workoutId: workout.id, finished: true };
}

function isFinishedRun(savedRun, workout) {
  return savedRun?.finished === true && savedRun.workoutId === workout.id;
}

function markChanged() {
  session.isDirty = true;
  if (session.isNew && !isRoutine()) saveDraft(session.workout);
}

function pastWorkouts() {
  return session.handlers.getWorkouts();
}

/* ---------- Actions ---------- */

// Asks before throwing anything away. A running guided workout is not thrown away: it is
// paused and kept where it is, so Resume brings it back. A new logged workout needs no
// question either: it stays saved as a draft. Resolves true if it is fine to leave this screen.
export async function confirmLeaveWorkout() {
  const isOnlyCopy = !session.isNew || isRoutine();
  if (isOnlyCopy && session.isDirty) {
    if (!(await confirmAction("Discard your changes to this workout?", "Discard changes"))) return false;
  }
  if (guidedRun?.isRunning()) guidedRun.suspend();
  else guidedRun?.stop();
  guidedRun = null;
  return true;
}

async function goBack() {
  if (session.step === "preview") {
    session.handlers.onClose();
    return;
  }
  if (session.step === "build" && session.backStep !== null) {
    if (showNumberProblem()) return;
    session.step = session.backStep;
    render();
    scrollToTop("workout");
    return;
  }
  if (await confirmLeaveWorkout()) session.handlers.onClose();
}

// Leaving the preview starts the workout; it only becomes an unfinished workout (the
// Resume card) from here, so backing out of the preview leaves nothing behind.
function beginFromPreview() {
  saveDraft(session.workout);
  session.step = "build";
  // Editing can leave nothing to run; the editor then explains what is missing.
  if (!startGuidedWorkout()) render();
}

// Opens the editable grid from a read-only step; Back returns to that step.
function startEditing() {
  session.backStep = session.step;
  session.step = "build";
  render();
  scrollToTop("workout");
}

function startRename() {
  session.step = "name";
  session.renaming = true;
  render();
}

function addExercise(name, type) {
  const restSeconds = type === "cardio" ? 0 : DEFAULT_REST_SECONDS;
  const exercise = { id: newId(), name, type, restSeconds, sets: [] };
  addSet(exercise);
  session.workout.exercises.push(exercise);
  session.openExerciseId = exercise.id;
  session.isAddingExercise = false;
  markChanged();
  render();
}

// Adds a set that starts from last time's matching set (or the set before it).
function addSet(exercise) {
  const last = lastPerformance(pastWorkouts(), exercise.name, session.workout.id);
  exercise.sets.push(nextSetDefaults(exercise.type, last?.sets, exercise.sets));
}

function removeSet(exercise, index) {
  exercise.sets.splice(index, 1);
  markChanged();
  render();
}

async function removeExercise(exercise) {
  const hasData = exercise.sets.some((set) => isSetFilled(exercise.type, set));
  if (hasData && !(await confirmAction(`Remove ${exercise.name} and its sets?`, "Remove"))) return;
  session.workout.exercises = session.workout.exercises.filter((item) => item !== exercise);
  if (session.openExerciseId === exercise.id) session.openExerciseId = null;
  markChanged();
  render();
}

function parseNumber(rawValue) {
  const value = rawValue === "" ? null : Number(rawValue);
  return Number.isFinite(value) ? value : null;
}

const NOT_A_NUMBER = "Type a number, or leave it empty.";

// What is wrong with a box's text itself ("-" or "1e"), which never reaches the workout.
function inputProblem(input) {
  if (input.classList.contains("is-invalid")) return "Reps must be a number (8) or a range (6-8).";
  return input.validity.badInput ? NOT_A_NUMBER : null;
}

// If any number is impossible, says which one, shows it, and returns true. Wrong numbers stay
// on screen to be fixed, but can't be saved, ticked or used in a guided workout.
function showNumberProblem() {
  const badInput = [...byId("workoutContent").querySelectorAll(".number-input")].find(inputProblem);
  if (badInput) {
    showToast(inputProblem(badInput));
    badInput.focus();
    return true;
  }
  const problem = findWorkoutProblem(session.workout, loadUnit());
  if (problem === null) return false;
  if (session.step !== "build") session.backStep = session.step;
  session.step = "build";
  session.openExerciseId = problem.exercise.id;
  render();
  exerciseSection(problem.exercise)?.querySelector(".set-error:not([hidden])")?.scrollIntoView({ block: "center" });
  showToast(problem.message);
  return true;
}

// Asks about numbers that are possible but look like typos. Resolves true if they are right.
async function confirmUnusualNumbers(workout) {
  const unusual = unusualValues(workout, loadUnit());
  if (unusual.length === 0) return true;
  return confirmAction(unusual.length === 1 ? "Is this number right?" : "Are these numbers right?", "Yes, save it", {
    detail: unusual.join(", "),
    isDestructive: false,
  });
}

// Runs the workout as it is on screen (unsaved numbers included); when it ends
// the log screen comes back so the user can review and save. A new start counts in with
// 3, 2, 1, Go first; picking up where you left off does not. Returns false if there is
// nothing to run.
function startGuidedWorkout(resumeFrom = null) {
  if (showNumberProblem()) return false;
  const hasLoggedSet = session.workout.exercises.some((exercise) =>
    exercise.sets.some((set) => isSetFilled(exercise.type, set)));
  if (!hasLoggedSet) {
    showToast("Add an exercise and fill in at least one set first.");
    return false;
  }
  if (resumeFrom === null) {
    unlockSound();
    runCountIn(() => runGuided(null));
  } else {
    runGuided(resumeFrom);
  }
  return true;
}

function runGuided(resumeFrom) {
  scrollToTop("workout");
  guidedRun = runGuidedWorkout(byId("workoutContent"), session.workout, loadUnit(), () => {
    guidedRun = null;
    session.step = "review";
    render();
    scrollToTop("workout");
  }, {
    resumeFrom,
    onProgress: (state) => saveGuidedRun(state ?? finishedRunMarker(session.workout)),
    onEdit: markChanged,
  });
}

async function saveRoutine() {
  const cleaned = cleanWorkout(session.workout);
  const name = cleaned.name.trim();
  if (!name) {
    showToast("Give this plan a name first.");
    return;
  }
  if (cleaned.exercises.length === 0) {
    showToast("Add at least one exercise with a number in it first.");
    return;
  }
  if (!(await confirmUnusualNumbers(cleaned))) return;
  session.handlers.onSave({ ...cleaned, name }, session.isNew);
}

// A second tap while the first is still asking about a number does nothing.
async function finishWorkout() {
  if (session.isFinishing || showNumberProblem()) return;
  const finishing = session;
  finishing.isFinishing = true;
  try {
    await (isRoutine() ? saveRoutine() : saveLoggedWorkout());
  } finally {
    finishing.isFinishing = false;
  }
}

async function saveLoggedWorkout() {
  const cleaned = workoutToSave();
  if (cleaned.exercises.length === 0) {
    showToast(tracksDone()
      ? "Tick ✓ each set you did before finishing."
      : "Log at least one set with a number in it before finishing.");
    return;
  }
  if (!(await confirmUnusualNumbers(cleaned))) return;
  cleaned.name = cleaned.name.trim() || DEFAULT_WORKOUT_NAME;
  cleaned.date = cleaned.date > todayIso() ? todayIso() : cleaned.date;
  cleaned.xp = computeXp(cleaned);
  session.handlers.onSave(cleaned, session.isNew);
}

async function discardOrDeleteWorkout() {
  const { workout, isNew, handlers } = session;
  if (isNew) {
    const message = "Discard this workout? Nothing you entered will be saved.";
    if (!(await confirmAction(message, "Discard workout"))) return;
    if (!isRoutine()) clearDraft();
    handlers.onClose();
  } else {
    const message = isRoutine()
      ? `Delete the plan "${workout.name}"? Workouts you already logged are not affected.`
      : `Delete "${workout.name}"? Its XP will be removed too.`;
    if (!(await confirmAction(message, "Delete workout"))) return;
    handlers.onDelete(workout.id);
  }
}

function toggleUnit() {
  saveUnit(loadUnit() === "lb" ? "kg" : "lb");
  render();
}

/* ---------- Rendering ---------- */

function backHeader(title, end = [], onBack = goBack) {
  setHeader("workout", { title, onBack, end });
}

// A saved workout's title is its name, with a pencil to rename it. The unit button
// switches every weight on the screen between lb and kg.
function renderBuildHeader(unit) {
  const title = isRoutine() ? session.workout.name : session.isNew ? "Log workout" : "Edit workout";
  backHeader(title, [
    isRoutine()
      ? el("ion-button", { "aria-label": "Rename this plan", onclick: startRename }, icon("edit"))
      : null,
    el("ion-button", {
      class: "unit-toggle",
      text: unit,
      "aria-label": `Weight unit is ${unit}. Tap to switch.`,
      onclick: toggleUnit,
    }),
  ]);
}

// The first step of a new saved workout, and the rename screen: just a name field.
function renderNameStep() {
  const { workout } = session;
  const nameInput = el("ion-input", {
    label: "What's this workout called?",
    "label-placement": "stacked",
    type: "text",
    maxlength: "40",
    placeholder: "Push day, Leg day, Morning run…",
    value: workout.name,
  });
  const confirmName = () => {
    const name = fieldText(nameInput).trim();
    if (name === "") {
      showToast("Give this plan a name first.");
      focusField(nameInput);
      return;
    }
    if (name !== workout.name) {
      workout.name = name;
      markChanged();
    }
    session.step = "build";
    session.renaming = false;
    render();
  };
  // Backing out of a rename returns to the exercises; backing out of a new workout leaves.
  const goBackFromName = () => {
    if (!session.renaming) {
      goBack();
      return;
    }
    session.step = "build";
    session.renaming = false;
    render();
  };
  backHeader(session.renaming ? "Rename plan" : "New plan", [], goBackFromName);
  byId("workoutContent").replaceChildren(
    el("form", {
      onsubmit: (event) => {
        event.preventDefault();
        confirmName();
      },
    },
    insetList(fieldRow(nameInput)),
    button("primary", { type: "submit", text: "Continue" })));
  focusField(nameInput);
}

// The name and date of a logged workout, folded away so the sets stay near the top. The
// summary line shows what is currently set; tapping it opens the fields. A saved workout
// shows its name as the title instead.
function renderDetails() {
  if (isRoutine()) return null;
  const { workout } = session;
  const summaryText = () => `${workout.name.trim() || DEFAULT_WORKOUT_NAME} · ${formatDate(workout.date)}`;
  const summaryLabel = el("ion-label", { text: summaryText() });
  const nameInput = el("ion-input", {
    label: "Workout name",
    class: "value-end",
    type: "text",
    maxlength: "40",
    placeholder: "Push day, Leg day…",
    value: workout.name,
    onIonInput: (event) => {
      workout.name = fieldText(event.target);
      summaryLabel.textContent = summaryText();
      markChanged();
    },
  });
  const dateField = dateRow("Date", workout.date, {
    max: todayIso(),
    onChange: (date) => {
      workout.date = date;
      summaryLabel.textContent = summaryText();
      markChanged();
    },
  });
  const group = el("ion-accordion-group", {
    class: "details",
    value: session.isDetailsOpen ? DETAILS_SECTION : undefined,
    onIonChange: (event) => {
      // The fields inside send the same event when they change; only the fold itself counts.
      if (event.target === group) session.isDetailsOpen = event.detail.value === DETAILS_SECTION;
    },
  },
  el("ion-accordion", { value: DETAILS_SECTION },
    el("ion-item", { slot: "header", lines: "none" },
      summaryLabel,
      el("ion-note", { slot: "end", text: "Name and date" })),
    el("ion-list", { slot: "content", lines: "none" }, fieldRow(nameInput), dateField)));
  return group;
}

function setFieldLabel(field, unit) {
  return field.usesWeightUnit ? `${field.label} (${unit})` : field.label;
}

// Only one exercise shows its sets at a time; the others fold into a single line. They all
// start folded, so the whole workout is visible and you tap the one to change.
function openExercise() {
  const { openExerciseId, workout } = session;
  return workout.exercises.find((exercise) => exercise.id === openExerciseId) ?? null;
}

// Opening one exercise closes the other; both slide rather than snap, and their arrows turn.
function toggleExercise(exercise) {
  const wasOpen = openExercise();
  session.openExerciseId = wasOpen === exercise ? null : exercise.id;
  animateHeights(byId("workoutContent"), ".exercise", render);
  turnArrow(wasOpen, "rotate(90deg)", "rotate(0deg)");
  turnArrow(openExercise(), "rotate(0deg)", "rotate(90deg)");
}

function exerciseSection(exercise) {
  return exercise ? byId("workoutContent").querySelector(`.exercise[data-motion-key="${exercise.id}"]`) : null;
}

function turnArrow(exercise, from, to) {
  const arrow = exerciseSection(exercise)?.querySelector(".exercise-toggle .icon");
  if (!arrow || prefersLessMotion()) return;
  arrow.animate([{ transform: from }, { transform: to }], { duration: 280, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
}

function setCountText(exercise) {
  const count = exercise.sets.length;
  const range = !isRoutine() && exercise.sets.find((set) => set.repsTop);
  const label = range ? `${EXERCISE_TYPES[exercise.type].label} · aim ${repTargetText(range)}` : EXERCISE_TYPES[exercise.type].label;
  if (tracksDone() && count > 0) {
    const done = exercise.sets.filter((set) => set.done === true).length;
    return `${label} · ${done} of ${count} ${count === 1 ? "set" : "sets"} done`;
  }
  return `${label} · ${count} ${count === 1 ? "set" : "sets"}`;
}

function renderExerciseHead(exercise, isOpen) {
  return el("div", { class: "exercise-head" },
    el("button", {
      class: "exercise-toggle",
      type: "button",
      "aria-expanded": String(isOpen),
      "aria-label": `${exercise.name}, ${setCountText(exercise)}. ${isOpen ? "Tap to fold." : "Tap to open."}`,
      onclick: () => toggleExercise(exercise),
    },
    el("span", { class: "exercise-title" },
      el("h3", { text: exercise.name }),
      el("p", { class: "muted", text: setCountText(exercise) })),
    icon("forward")),
    tracksDone() && exercise.sets.length > 0 ? renderExerciseTick(exercise) : null,
    isOpen
      ? el("button", {
        class: "icon-button",
        type: "button",
        "aria-label": `Remove ${exercise.name}`,
        onclick: () => removeExercise(exercise),
      }, icon("close"))
      : null);
}

// A plan's reps box takes a number ("8") or a range ("6-8"). It turns red while what is
// typed isn't either, and keeps the last good value.
function repRangeInput(set, index, onChanged) {
  const input = el("input", {
    class: "number-input rep-range-input",
    type: "text",
    inputmode: "text",
    autocomplete: "off",
    placeholder: "8 or 6-8",
    value: repTargetText(set),
    "aria-label": `Reps or a range like 6-8, set ${index + 1}`,
    onInput: (event) => {
      const parsed = parseRepRange(event.target.value);
      input.classList.toggle("is-invalid", parsed === null && event.target.value.trim() !== "");
      if (parsed === null) {
        onChanged(input);
        return;
      }
      set.reps = parsed.reps;
      if (parsed.repsTop) set.repsTop = parsed.repsTop;
      else delete set.repsTop;
      markChanged();
      onChanged(input);
    },
  });
  return numberField(input, "reps");
}

// The line under a row of boxes that says what is wrong with them; hidden when nothing is.
function errorLine(problem) {
  return el("p", { class: "form-error set-error", role: "alert", text: problem ?? "", hidden: problem === null });
}

function showError(line, problem) {
  line.textContent = problem ?? "";
  line.hidden = problem === null;
}

// Each open exercise is a grid: set number, what you did last time in that set, then one
// box per number. A box turns lime when it beats the same box last time.
function renderSetRow(exercise, set, index, lastSet, unit) {
  const fields = EXERCISE_TYPES[exercise.type].fields;
  const error = errorLine(setProblem(exercise.type, set, unit));
  const checkSet = (input) => showError(error, inputProblem(input) ?? setProblem(exercise.type, set, unit));
  const inputs = fields.map((field) => {
    if (field.key === "reps" && isRoutine()) return repRangeInput(set, index, checkSet);
    const lastValue = lastSet?.[field.key];
    const isBetter = (value) => Number.isFinite(lastValue) && Number.isFinite(value) && value > lastValue;
    const input = el("input", {
      class: `number-input${isBetter(set[field.key]) ? " is-better" : ""}`,
      type: "number",
      inputmode: field.step === "1" || field.step === "5" ? "numeric" : "decimal",
      min: "0",
      step: field.step,
      value: set[field.key] ?? "",
      "aria-label": `${setFieldLabel(field, unit)}, set ${index + 1}`,
      onInput: (event) => {
        set[field.key] = parseNumber(event.target.value);
        input.classList.toggle("is-better", isBetter(set[field.key]));
        markChanged();
        checkSet(input);
      },
    });
    return numberField(input, fieldUnit(field, unit));
  });
  return el("div", { class: `set-grid set-row${tracksDone() ? " has-tick" : ""}${set.done ? " is-done" : ""}`, style: `--fields: ${fields.length}` },
    el("span", { class: "set-number", text: String(index + 1) }),
    el("span", { class: "set-last", text: lastSet && isSetFilled(exercise.type, lastSet) ? describeSet(exercise.type, lastSet, unit) : "—" }),
    ...inputs,
    tracksDone() ? renderTick(exercise, set, index) : null,
    el("button", {
      class: "icon-button",
      type: "button",
      "aria-label": `Remove set ${index + 1} of ${exercise.name}`,
      onclick: () => removeSet(exercise, index),
    }, icon("close")),
    error);
}

// A ✓ on the exercise itself, for when every set went as planned: one tap ticks all of its
// sets (the ones with a number in them), and tapping again clears them.
function renderExerciseTick(exercise) {
  const filledSets = exercise.sets.filter((set) => isSetFilled(exercise.type, set));
  const allDone = filledSets.length > 0 && filledSets.every((set) => set.done === true);
  return el("button", {
    class: `tick-button exercise-tick${allDone ? " is-done" : ""}`,
    type: "button",
    "aria-pressed": String(allDone),
    "aria-label": `All sets of ${exercise.name} done`,
    onclick: () => {
      if (filledSets.length === 0) {
        showToast(`Fill in the ${EXERCISE_TYPES[exercise.type].requiredField} first, then tick the sets.`);
        return;
      }
      const problem = filledSets.map((set) => setProblem(exercise.type, set, loadUnit())).find(Boolean);
      if (!allDone && problem) {
        showToast(problem);
        return;
      }
      for (const set of filledSets) set.done = !allDone;
      markChanged();
      render();
      if (allDone) return;
      // Ticking a whole exercise pops its tick, then ripples down its sets if they are showing.
      const section = exerciseSection(exercise);
      pop(section?.querySelector(".exercise-tick"));
      section?.querySelectorAll(".set-row .tick-button").forEach((tick, position) => pop(tick, 80 + position * 70));
    },
  }, icon("check"));
}

// The ✓ at the end of a set row. Ticking a set says you did it; only ticked sets are saved.
function renderTick(exercise, set, index) {
  return el("button", {
    class: "tick-button",
    type: "button",
    "aria-pressed": String(set.done === true),
    "aria-label": `Set ${index + 1} of ${exercise.name} done`,
    onclick: () => {
      if (set.done !== true && !isSetFilled(exercise.type, set)) {
        showToast(`Fill in the ${EXERCISE_TYPES[exercise.type].requiredField} first, then tick the set.`);
        return;
      }
      const problem = setProblem(exercise.type, set, loadUnit());
      if (set.done !== true && problem) {
        showToast(problem);
        return;
      }
      set.done = set.done !== true;
      markChanged();
      render();
      if (set.done) pop(byId("workoutContent").querySelector(`[aria-label="Set ${index + 1} of ${CSS.escape(exercise.name)} done"]`));
    },
  }, icon("check"));
}

function renderSetHeader(exercise, unit) {
  const fields = EXERCISE_TYPES[exercise.type].fields;
  return el("div", { class: `set-grid set-header${tracksDone() ? " has-tick" : ""}`, "aria-hidden": "true", style: `--fields: ${fields.length}` },
    el("span", { text: "Set" }),
    el("span", { text: "Last" }),
    ...fields.map((field) => el("span", { text: field.label })),
    tracksDone() ? el("span", { text: "Done" }) : null,
    el("span"));
}

// The suggested weight for an exercise with a rep range ("↑ 140 lb: you hit 8 reps on every
// set last time"), with Keep to put last time's weight back.
function suggestionNote(exercise, unit) {
  const { suggestion } = exercise;
  if (!suggestion) return null;
  const range = exercise.sets.find((set) => set.repsTop) ?? exercise.sets[0];
  const keep = suggestion.from === null
    ? null
    : el("ion-button", {
      class: "suggestion-keep",
      fill: "clear",
      size: "small",
      onclick: () => {
        keepPreviousWeight(exercise);
        // On Get ready nothing has started yet, so nothing is saved.
        if (session.step !== "preview") markChanged();
        render();
      },
    }, `Keep ${suggestion.from}`);
  return el("div", { class: `suggestion-note is-${suggestion.change}` },
    el("span", { text: `${exercise.name}: ${suggestionText(suggestion, range, unit)}` }), keep);
}

function renderExercise(exercise, unit) {
  if (openExercise() !== exercise) {
    return el("section", { class: "card exercise is-folded", "data-motion-key": exercise.id },
      renderExerciseHead(exercise, false), suggestionNote(exercise, unit));
  }
  const last = lastPerformance(pastWorkouts(), exercise.name, session.workout.id);
  const restError = errorLine(restProblem(exercise.restSeconds));
  return el("section", { class: "card exercise is-open", "data-motion-key": exercise.id },
    renderExerciseHead(exercise, true),
    suggestionNote(exercise, unit),
    exercise.sets.length > 0 ? renderSetHeader(exercise, unit) : null,
    ...exercise.sets.map((set, index) => renderSetRow(exercise, set, index, last?.sets[index], unit)),
    el("ion-button", {
      class: "add-set",
      fill: "clear",
      size: "small",
      onclick: () => {
        addSet(exercise);
        markChanged();
        render();
        const rows = byId("workoutContent").querySelectorAll(".exercise.is-open .set-row");
        rows[rows.length - 1]?.querySelector("input")?.focus();
      },
    }, icon("plus", "start"), "Set"),
    el("div", { class: "rest-row" },
      el("span", { text: "Rest between sets" }),
      numberField(el("input", {
        class: "number-input",
        type: "number",
        inputmode: "numeric",
        min: "0",
        step: "5",
        value: exercise.restSeconds ?? "",
        "aria-label": `Rest between sets of ${exercise.name}, in seconds`,
        onInput: (event) => {
          exercise.restSeconds = parseNumber(event.target.value);
          markChanged();
          showError(restError, inputProblem(event.target) ?? restProblem(exercise.restSeconds));
        },
      }), "sec")),
    restError);
}

function openAddExercise() {
  session.isAddingExercise = true;
  session.openExerciseId = null;
  render();
  focusField(byId("workoutContent").querySelector(".add-exercise ion-input"));
}

// Exercises you have done or that the app knows whose name contains what was typed, with
// names that start with it first.
function suggestNames(typed, knownNames) {
  const query = typed.trim().toLowerCase();
  if (query === "") return [];
  const matches = knownNames.filter((name) => name.toLowerCase().includes(query) && name.toLowerCase() !== query);
  const startsWithQuery = (name) => name.toLowerCase().startsWith(query);
  return [...matches.filter(startsWithQuery), ...matches.filter((name) => !startsWithQuery(name))]
    .slice(0, MAX_SUGGESTIONS);
}

// A small "+ Exercise" link below the exercises. It opens the form, which closes again once
// an exercise is added. With no exercises yet the form is open from the start.
function renderAddExercise() {
  const hasExercises = session.workout.exercises.length > 0;
  if (hasExercises && !session.isAddingExercise) {
    return el("ion-button", {
      class: "add-set add-exercise-button",
      fill: "clear",
      size: "small",
      "aria-label": "Add exercise",
      onclick: openAddExercise,
    }, icon("plus", "start"), "Exercise");
  }
  const knownNames = exerciseNames(pastWorkouts());
  const typeChoice = el("ion-segment", { "aria-label": "Exercise type", value: "strength" },
    ...Object.entries(EXERCISE_TYPES).map(([key, type]) =>
      el("ion-segment-button", { value: key }, el("ion-label", { text: type.label }))));
  const suggestions = el("ion-list", { class: "suggestions", lines: "none", "aria-label": "Matching exercises" });

  // Typing shows matching exercises to tap, and picks the type of one the app already knows.
  const onNameTyped = () => {
    const typed = fieldText(nameInput);
    const knownType = exerciseTypeFor(typed, pastWorkouts());
    if (knownType) typeChoice.value = knownType;
    suggestions.replaceChildren(...suggestNames(typed, knownNames).map((name) =>
      el("ion-item", {
        button: "true",
        detail: "false",
        onclick: () => addExercise(name, exerciseTypeFor(name, pastWorkouts()) ?? typeChoice.value),
      }, el("ion-label", { text: name }))));
  };
  const nameInput = el("ion-input", {
    type: "text",
    maxlength: "40",
    autocomplete: "off",
    placeholder: "Exercise name (e.g. Squat)",
    "aria-label": "Exercise name",
    onIonInput: onNameTyped,
  });

  return el("form", {
    class: "card add-exercise",
    onsubmit: (event) => {
      event.preventDefault();
      const name = fieldText(nameInput).trim();
      if (!name) {
        showToast("Type an exercise name first.");
        focusField(nameInput);
        return;
      }
      const knownName = knownNames.find((candidate) => candidate.toLowerCase() === name.toLowerCase());
      addExercise(knownName ?? name, typeChoice.value);
    },
  },
    el("div", { class: "exercise-head" },
      el("h3", { text: "Add an exercise" }),
      hasExercises
        ? el("button", {
          class: "icon-button",
          type: "button",
          "aria-label": "Cancel adding an exercise",
          onclick: () => {
            session.isAddingExercise = false;
            render();
          },
        }, icon("close"))
        : null),
    el("div", { class: "filled-field" }, nameInput),
    suggestions,
    typeChoice,
    button("primary", { type: "submit" }, icon("plus", "start"), "Add exercise"));
}

// One short line saying what to do next on the screen, which changes as the workout fills in.
function guidanceText() {
  const hasExercises = session.workout.exercises.length > 0;
  if (isRoutine()) {
    return hasExercises
      ? "Set reps for each set, as a number (8) or a range (6-8). Tap Save plan when you're done."
      : "Add your first exercise below.";
  }
  if (!session.isNew) return "Fix anything that's wrong, then tap Save changes.";
  if (session.backStep === "preview" && hasExercises) {
    return "Change anything for today, then tap Back. Your plan stays the same.";
  }
  return hasExercises
    ? "Tick ✓ each set you did; only ticked sets are saved. Then tap Finish workout."
    : "Add your first exercise below, for example Squat.";
}

function renderActionBar() {
  const { isNew } = session;
  // A guided run is only offered for today; a past day is logged from memory.
  const startsGuided = isNew && !isRoutine() && session.workout.date >= todayIso();
  const primaryText = isRoutine() ? "Save plan" : isNew ? "Finish workout" : "Save changes";
  const secondaryText = isNew ? (isRoutine() ? "Discard" : "Discard workout") : (isRoutine() ? "Delete plan" : "Delete workout");
  return el("div", { class: "button-stack action-bar" },
    startsGuided
      ? button("secondary", { onclick: () => startGuidedWorkout() }, icon("play", "start"), "Start guided workout")
      : null,
    startsGuided
      ? el("p", { class: "muted button-note", text: "One set at a time, with rest timers" })
      : null,
    button("primary", { text: primaryText, onclick: finishWorkout }),
    button("text", { color: "danger", text: secondaryText, onclick: discardOrDeleteWorkout }));
}

// The big name of the workout with one line under it, at the top of the review and preview.
function renderHero(detail) {
  return el("div", { class: "hero" },
    el("h1", { class: "hero-title", text: session.workout.name.trim() || DEFAULT_WORKOUT_NAME }),
    el("p", { class: "muted", text: detail }));
}

// A read-only look at the finished workout, as it will be saved, with an Edit button for
// fixing anything that is wrong.
function renderReview() {
  const unit = loadUnit();
  const cleaned = workoutToSave();
  const summary = workoutSummary({ ...cleaned, xp: computeXp(cleaned) }, []);
  const [headlineValue, headlineLabel] = headlineStat(summary, unit);
  const stat = (label, value) => el("div", { class: "record-column" },
    el("span", { class: "kicker", text: label }),
    el("b", { class: "num", text: value }));

  const exerciseLists = cleaned.exercises.flatMap((exercise) => [
    el("h2", { class: "section-title", text: exercise.name }),
    insetList(...exercise.sets.map((set, position) =>
      detailRow(`Set ${position + 1}`, describeSet(exercise.type, set, unit)))),
  ]);

  backHeader("Review workout", [el("ion-button", { onclick: startEditing }, icon("edit", "start"), "Edit")]);
  fillContainer(
    byId("workoutContent"),
    renderHero(formatDate(session.workout.date)),
    cleaned.exercises.length > 0
      ? el("div", { class: "record-columns" },
        stat("Exercises", String(summary.exerciseCount)),
        stat("Sets", String(summary.setCount)),
        stat(headlineLabel, headlineValue))
      : el("section", { class: "card" },
        el("p", { class: "empty", text: "Nothing is logged yet. Tap Edit to add your sets." })),
    ...exerciseLists,
    el("div", { class: "button-stack action-bar" },
      button("primary", { text: "Finish workout", onclick: finishWorkout }),
      button("text", { color: "danger", text: "Discard workout", onclick: discardOrDeleteWorkout })));
}

// The exercises of a saved workout, shown before its first set begins.
function renderPreview() {
  const unit = loadUnit();
  const cleaned = cleanWorkout(session.workout);
  const rows = cleaned.exercises.map((exercise) => {
    const count = exercise.sets.length;
    const detail = `${count} ${count === 1 ? "set" : "sets"} · ${describeTarget(exercise.type, exercise.sets[0], unit)}`;
    return detailRow(exercise.name, detail, null, howToFor(exercise.name) ? () => showHowTo(exercise.name) : null);
  });
  const hasHowTo = cleaned.exercises.some((exercise) => howToFor(exercise.name));
  backHeader("Get ready", [el("ion-button", { onclick: startEditing }, icon("edit", "start"), "Edit")]);
  fillContainer(
    byId("workoutContent"),
    renderHero(summarize(cleaned)),
    el("p", {
      class: "guide",
      text: hasHowTo
        ? "Tap an exercise to see how to do it. Edit changes today's workout only."
        : "Look over today's exercises. Edit changes today's workout only.",
    }),
    insetList(...rows),
    ...session.workout.exercises.map((exercise) => suggestionNote(exercise, unit)),
    el("div", { class: "button-stack action-bar" },
      button("primary", { text: "Begin workout", onclick: beginFromPreview })));
}

function render() {
  if (session.step === "preview") {
    renderPreview();
    return;
  }
  if (session.step === "review") {
    renderReview();
    return;
  }
  if (isRoutine() && session.step === "name") {
    renderNameStep();
    return;
  }
  const unit = loadUnit();
  const exercises = session.workout.exercises.map((exercise) => renderExercise(exercise, unit));
  renderBuildHeader(unit);
  fillContainer(
    byId("workoutContent"),
    el("p", { class: "guide", text: guidanceText() }),
    renderDetails(),
    ...exercises,
    renderAddExercise(),
    renderActionBar());
}
