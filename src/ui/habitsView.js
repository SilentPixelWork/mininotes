// Habits View: 1:1 parity with scripts/habits backed by *habit*.md (8a-habits tracker.md).

import {
  addHabit,
  bestRun,
  currentRun,
  dayIndex,
  findHabitsFile,
  formatDay,
  isDoneAt,
  last14Strip,
  parseHabitsNote,
  setHabitStopped,
  todayDate,
  toggleHabitToday,
} from "../habits.js";
import { noteTemplate } from "../zettel.js";
import { openModal, showToast } from "./modals.js";

export function createHabitsView(app) {
  let showAll = false;

  async function mutateHabits(fn) {
    const file = findHabitsFile(app.state.files);
    if (!file) return;
    try {
      const next = fn(file.content);
      await app.saveFile(file.path, next);
      app.render();
    } catch (err) {
      showToast(err.message || "Failed to update habits", "err");
    }
  }

  function openAddHabitModal() {
    let input;
    openModal({
      title: "New Habit",
      renderBody(body, close) {
        const lbl = document.createElement("label");
        lbl.className = "field-label";
        lbl.textContent = "Starts today with an empty track";
        input = document.createElement("input");
        input.className = "input";
        input.placeholder = "e.g. Reading, Exercise, Journaling…";
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && input.value.trim()) {
            e.preventDefault();
            mutateHabits((c) => addHabit(c, input.value.trim()));
            close();
          }
        });
        body.append(lbl, input);
        setTimeout(() => input.focus(), 20);
      },
      renderFooter(foot, close) {
        const c = document.createElement("button");
        c.className = "btn";
        c.textContent = "Cancel";
        c.onclick = close;
        const ok = document.createElement("button");
        ok.className = "btn btn-primary";
        ok.textContent = "Add Habit";
        ok.onclick = () => {
          if (!input.value.trim()) return;
          mutateHabits((content) => addHabit(content, input.value.trim()));
          close();
        };
        foot.append(c, ok);
      },
    });
  }

  function render(container) {
    app.setMobileBack(false);
    const file = findHabitsFile(app.state.files);

    if (!file) {
      container.innerHTML = "";
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.innerHTML = `<h3>No habits note found</h3><p style="max-width:360px;margin:0;">Pull your <code>notes_hub</code> repo via Sync (looks for <code>*habit*.md</code>), or create <code>8a-habits tracker.md</code>.</p>`;
      const row = document.createElement("div");
      row.style.display = "flex";
      row.style.gap = "8px";
      const sBtn = document.createElement("button");
      sBtn.className = "btn btn-primary";
      sBtn.textContent = "Sync GitHub Repo";
      sBtn.onclick = () => app.openSync();
      const cBtn = document.createElement("button");
      cBtn.className = "btn";
      cBtn.textContent = "Create Habits Note";
      cBtn.onclick = async () => {
        await app.saveFile("8a-habits tracker.md", noteTemplate("8a", "habits tracker", ["productivity"]));
        app.render();
      };
      row.append(sBtn, cBtn);
      empty.append(row);
      container.append(empty);
      return;
    }

    const { habits } = parseHabitsNote(file.content);
    const today = todayDate();
    const active = habits.filter((h) => !h.stopped);
    const doneToday = active.filter((h) => isDoneAt(h, dayIndex(h, today))).length;
    const shown = showAll ? habits : active;

    const layout = document.createElement("div");
    layout.className = "habits-layout";
    const wrap = document.createElement("div");
    wrap.className = "habits-container";

    // Header summary
    const head = document.createElement("div");
    head.className = "today-strip";
    head.innerHTML = `<div class="today-summary"><span style="color:var(--muted);">Today</span><span class="today-clock">${doneToday}/${active.length}</span><span style="color:var(--muted);">habits completed</span></div>`;

    const headRight = document.createElement("div");
    headRight.style.display = "flex";
    headRight.style.gap = "6px";
    const toggleStopped = document.createElement("button");
    toggleStopped.className = `chip ${showAll ? "active" : ""}`;
    toggleStopped.textContent = showAll ? "Showing All" : "Active Only";
    toggleStopped.onclick = () => {
      showAll = !showAll;
      app.render();
    };
    const addBtn = document.createElement("button");
    addBtn.className = "btn btn-primary btn-sm";
    addBtn.textContent = "＋ Habit";
    addBtn.onclick = openAddHabitModal;
    headRight.append(toggleStopped, addBtn);
    head.append(headRight);
    wrap.append(head);

    if (!shown.length) {
      const empty = document.createElement("div");
      empty.className = "panel";
      empty.style.color = "var(--muted)";
      empty.textContent = "No habits yet — tap ＋ Habit to start tracking.";
      wrap.append(empty);
    }

    for (const h of shown) {
      const idx = dayIndex(h, today);
      const checked = !h.stopped && isDoneAt(h, idx);
      const run = currentRun(h, today);
      const best = bestRun(h, today);
      const stripCells = last14Strip(h, today);

      const card = document.createElement("div");
      card.className = "habit-card";
      if (h.stopped) card.style.opacity = "0.6";

      const left = document.createElement("div");
      left.className = "habit-left";

      const checkBtn = document.createElement("button");
      checkBtn.className = `habit-check ${checked ? "checked" : ""}`;
      checkBtn.disabled = Boolean(h.stopped);
      checkBtn.setAttribute("aria-label", `Toggle ${h.name}`);
      checkBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
      checkBtn.onclick = () => mutateHabits((c) => toggleHabitToday(c, h.id));

      const info = document.createElement("div");
      const nameEl = document.createElement("div");
      nameEl.className = "habit-name";
      nameEl.textContent = h.name;

      const sub = document.createElement("div");
      sub.className = "habit-sub";
      sub.innerHTML = `<span style="color:${run ? "var(--c-green)" : "var(--muted)"};font-weight:600;">run ${run}d</span><span>best ${best}d</span><span>since ${formatDay(h.start)}${h.stopped ? ` → ${formatDay(h.stopped)}` : ""}</span>`;
      info.append(nameEl, sub);
      left.append(checkBtn, info);

      const right = document.createElement("div");
      right.style.display = "flex";
      right.style.alignItems = "center";
      right.style.gap = "12px";

      const strip = document.createElement("div");
      strip.className = "habit-strip";
      strip.title = "Last 14 days";
      for (const state of stripCells) {
        const sq = document.createElement("span");
        sq.className = `habit-sq ${state}`;
        strip.append(sq);
      }

      const stopBtn = document.createElement("button");
      stopBtn.className = "btn btn-sm";
      stopBtn.textContent = h.stopped ? "Resume" : "Stop";
      stopBtn.onclick = () => mutateHabits((c) => setHabitStopped(c, h.id, !h.stopped));

      right.append(strip, stopBtn);
      card.append(left, right);
      wrap.append(card);
    }

    layout.append(wrap);
    container.innerHTML = "";
    container.append(layout);
  }

  return { render };
}
