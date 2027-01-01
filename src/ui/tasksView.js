// Tasks View: 1:1 parity with scripts/td (multi-WIP clocks, project-scoped tags, estimates, reviews)
// and scripts/tdm (micro tasks linked to the active task) backed by *todo*.md.

import {
  addTask,
  deleteTask,
  doneTask,
  dur,
  findTodoFile,
  formatHM,
  formatTime,
  normTags,
  parseDur,
  parseTodoNote,
  periodBounds,
  queueTask,
  ranked,
  serializeTodoNote,
  sortTasks,
  startTask,
  stopTask,
  tagColorMap,
  taskTags,
  wallMinutes,
  workedMinutes,
} from "../td.js";
import {
  addMicroTask,
  clearDoneMicroTasks,
  linkMicroTask,
  parseMicroTasks,
  removeMicroTask,
  runningTask,
  toggleMicroTask,
} from "../tdm.js";
import { noteTemplate } from "../zettel.js";
import { escapeHtml } from "../markdown.js";
import { openModal, showToast } from "./modals.js";
import {
  countTags,
  createTagFilter,
  matchesTagFilter,
  openTagFilterModal,
  pruneTagFilter,
  renderActiveTags,
  tagFilterLabel,
} from "./tagFilter.js";

export function createTasksView(app) {
  let stateFilter = "pending"; // "pending" | "done" | "deleted" | "all" | "review"
  let reviewPeriod = "week"; // "day" | "week" | "month" | "all"
  let microFilter = "todo"; // "todo" | "all"
  let microNoLink = false;
  let expandedId = null;
  const tagFilter = createTagFilter();

  const inState = (t) => {
    if (stateFilter === "pending") return t.state === "QUEUED" || t.state === "WIP";
    if (stateFilter === "all" || stateFilter === "review") return t.state !== "DELETED";
    return t.state === stateFilter.toUpperCase();
  };

  async function mutateTodo(mutator) {
    const file = findTodoFile(app.state.files);
    if (!file) return;
    const parsed = parseTodoNote(file.content);
    mutator(parsed);
    const next = serializeTodoNote(parsed.lines, parsed.tasks, parsed.span);
    await app.saveFile(file.path, next);
    app.render();
  }

  async function mutateMicro(fn) {
    const file = findTodoFile(app.state.files);
    if (!file) return;
    const next = fn(file.content);
    await app.saveFile(file.path, next);
    app.render();
  }

  function openTaskModal(tasks, existing = null) {
    const projects = ranked(tasks, "project");
    let chosenProject = existing ? existing.project : projects[0] || "";
    const chosenTags = new Set(existing ? taskTags(existing) : []);
    // Adding while filtered: start from that tag, so the new task shows up in the filtered list.
    if (!existing && (tagFilter.tags.size === 1 || tagFilter.mode === "all")) {
      for (const t of tagFilter.tags) chosenTags.add(t);
    }
    let chosenPrio = existing ? existing.priority : "M";

    openModal({
      title: existing ? `Edit Task #${existing.id}` : "New Task (td add)",
      renderBody(body, close, { foot }) {
        // 1. Project (exact td add order: project -> tags in that project -> priority -> description)
        const projLabel = document.createElement("label");
        projLabel.className = "field-label";
        projLabel.textContent = "1. Project";

        const projChips = document.createElement("div");
        projChips.className = "chip-wrap";

        const projInput = document.createElement("input");
        projInput.className = "input";
        projInput.placeholder = "project_name";
        projInput.value = chosenProject;

        // 2. Tags scoped to chosen project
        const tagLabel = document.createElement("label");
        tagLabel.className = "field-label";
        tagLabel.textContent = "2. Tags (used in this project, or type new comma-separated)";

        const tagChips = document.createElement("div");
        tagChips.className = "chip-wrap";

        const tagInput = document.createElement("input");
        tagInput.className = "input";
        tagInput.placeholder = "e.g. game_dev, gameplay";
        tagInput.value = existing ? existing.tag : Array.from(chosenTags).join(",");

        const syncTagInputFromSet = () => {
          tagInput.value = Array.from(chosenTags).join(",");
        };

        const drawProjAndTags = () => {
          projChips.innerHTML = "";
          for (const p of projects) {
            const c = document.createElement("button");
            c.type = "button";
            c.className = `chip ${projInput.value.trim().toLowerCase() === p ? "active" : ""}`;
            c.textContent = p;
            c.onclick = () => {
              projInput.value = p;
              drawProjAndTags();
            };
            projChips.append(c);
          }

          const curProj = projInput.value.trim().toLowerCase();
          const projTags = curProj ? ranked(tasks, "tag", curProj) : ranked(tasks, "tag");
          tagChips.innerHTML = "";
          if (!projTags.length) {
            const note = document.createElement("span");
            note.style.color = "var(--muted)";
            note.textContent = "No tags in this project yet — type new ones below";
            tagChips.append(note);
          }
          for (const t of projTags) {
            const c = document.createElement("button");
            c.type = "button";
            c.className = `chip ${chosenTags.has(t) ? "active" : ""}`;
            c.textContent = t;
            c.onclick = () => {
              if (chosenTags.has(t)) chosenTags.delete(t);
              else chosenTags.add(t);
              syncTagInputFromSet();
              drawProjAndTags();
            };
            tagChips.append(c);
          }
        };

        projInput.addEventListener("input", drawProjAndTags);
        tagInput.addEventListener("input", () => {
          chosenTags.clear();
          for (const x of normTags(tagInput.value).split(",").filter(Boolean)) chosenTags.add(x);
        });

        // 3. Priority
        const prioLabel = document.createElement("label");
        prioLabel.className = "field-label";
        prioLabel.textContent = "3. Priority";
        const prioRow = document.createElement("div");
        prioRow.className = "chip-wrap";
        const drawPrio = () => {
          prioRow.innerHTML = "";
          for (const p of ["H", "M", "L"]) {
            const b = document.createElement("button");
            b.type = "button";
            b.className = `btn btn-sm ${chosenPrio === p ? "btn-primary" : ""}`;
            b.textContent = p === "H" ? "H · High" : p === "M" ? "M · Medium" : "L · Low";
            b.onclick = () => {
              chosenPrio = p;
              drawPrio();
            };
            prioRow.append(b);
          }
        };
        drawPrio();

        // 4. Description + optional ~2h estimate
        const descLabel = document.createElement("label");
        descLabel.className = "field-label";
        descLabel.textContent = "4. Description (add ~2h or ~45m anywhere for an estimate)";
        const descInput = document.createElement("input");
        descInput.className = "input";
        descInput.placeholder = "What needs to be done…";
        descInput.value = existing ? existing.desc : "";

        const estLabel = document.createElement("label");
        estLabel.className = "field-label";
        estLabel.textContent = "Estimate (optional, e.g. 2h, 1h30, 45m)";
        const estInput = document.createElement("input");
        estInput.className = "input";
        estInput.placeholder = "2h";
        estInput.value = existing && existing.estimate ? dur(existing.estimate).replace(/\s+/g, "") : "";

        const submit = async () => {
          const project = projInput.value.trim().toLowerCase();
          const tag = normTags(tagInput.value);
          const desc = descInput.value.trim();
          if (!project || !tag || !desc) {
            showToast("Project, at least one tag, and description are required.", "err");
            return;
          }
          const explicitEst = estInput.value.trim() ? parseDur(estInput.value.trim()) : null;
          await mutateTodo(({ tasks: list }) => {
            if (existing) {
              const target = list.find((x) => x.id === existing.id);
              if (target) {
                target.project = project;
                target.tag = tag;
                target.priority = chosenPrio;
                target.desc = desc;
                target.estimate = explicitEst;
              }
            } else {
              const created = addTask(list, { tag, project, priority: chosenPrio, desc });
              if (explicitEst !== null) created.estimate = explicitEst;
            }
          });
          showToast(existing ? `Updated task #${existing.id}` : "Task added locally", "ok");
          close();
        };

        descInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        });

        drawProjAndTags();
        body.append(projLabel, projChips, projInput, tagLabel, tagChips, tagInput, prioLabel, prioRow, descLabel, descInput);
        if (existing) body.append(estLabel, estInput);

        const cancel = document.createElement("button");
        cancel.className = "btn";
        cancel.textContent = "Cancel";
        cancel.onclick = close;
        const saveBtn = document.createElement("button");
        saveBtn.className = "btn btn-primary";
        saveBtn.textContent = existing ? "Save Changes" : "Add Task";
        saveBtn.onclick = submit;
        foot.append(cancel, saveBtn);

        setTimeout(() => descInput.focus(), 20);
      },
      renderFooter() {},
    });
  }

  function render(container) {
    app.setMobileBack(false);
    const todoFile = findTodoFile(app.state.files);

    if (!todoFile) {
      container.innerHTML = "";
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.innerHTML = `<h3>No todo note found</h3><p style="max-width:360px;margin:0;">Pull your <code>notes_hub</code> repo via Sync (looks for <code>*todo*.md</code>), or create a fresh <code>8b-todo system.md</code> note.</p>`;
      const row = document.createElement("div");
      row.style.display = "flex";
      row.style.gap = "8px";
      const syncBtn = document.createElement("button");
      syncBtn.className = "btn btn-primary";
      syncBtn.textContent = "Sync GitHub Repo";
      syncBtn.onclick = () => app.syncNow();
      const createBtn = document.createElement("button");
      createBtn.className = "btn";
      createBtn.textContent = "Create Todo Note";
      createBtn.onclick = async () => {
        await app.saveFile("8b-todo system.md", noteTemplate("8b", "todo system", ["productivity"]));
        app.render();
      };
      row.append(syncBtn, createBtn);
      empty.append(row);
      container.append(empty);
      return;
    }

    const { tasks, micros } = parseMicroTasks(todoFile.content);
    const colors = tagColorMap(tasks);
    pruneTagFilter(tagFilter, tasks.flatMap(taskTags));
    const tagged = tasks.filter((t) => matchesTagFilter(taskTags(t), tagFilter));
    const wipTasks = tasks.filter((t) => t.state === "WIP");
    const activeWip = runningTask(tasks);

    const layout = document.createElement("div");
    layout.className = "tasks-layout";
    const grid = document.createElement("div");
    grid.className = "tasks-container";

    // ---- TODAY SUMMARY STRIP ----
    const { start: dayStart, end: dayEnd } = periodBounds("day");
    const todayWall = wallMinutes(tasks, dayStart, dayEnd);
    const doneToday = tasks.filter((t) => t.state === "DONE" && t.done && t.done >= dayStart).length;
    const byTagToday = {};
    for (const t of tasks) {
      const m = workedMinutes(t, dayStart, dayEnd);
      if (m > 0) {
        for (const tg of taskTags(t).length ? taskTags(t) : ["–"]) {
          byTagToday[tg] = (byTagToday[tg] || 0) + m;
        }
      }
    }

    const strip = document.createElement("div");
    strip.className = "today-strip";
    const summary = document.createElement("div");
    summary.className = "today-summary";
    summary.innerHTML = `<span style="color:var(--muted);">Today</span><span class="today-clock" data-today-wall="1">${dur(todayWall)}</span><span style="color:var(--muted);">· ${doneToday} done</span>`;
    for (const [tg, mins] of Object.entries(byTagToday).sort((a, b) => b[1] - a[1])) {
      const span = document.createElement("span");
      span.style.textTransform = "none"; // tags keep their case
      span.innerHTML = `<span style="color:var(--c-${colors[tg] || "blue"});font-weight:600;">${escapeHtml(tg)}</span> <span style="color:var(--muted);">${dur(mins)}</span>`;
      summary.append(span);
    }

    const stripActions = document.createElement("div");
    stripActions.style.display = "flex";
    stripActions.style.gap = "6px";
    const addBtn = document.createElement("button");
    addBtn.className = "btn btn-primary btn-sm";
    addBtn.textContent = "+ Task";
    addBtn.onclick = () => openTaskModal(tasks);
    const tagBtn = document.createElement("button");
    tagBtn.className = `chip ${tagFilter.tags.size ? "active" : ""}`;
    tagBtn.title = "Only show tasks with some tags";
    tagBtn.textContent = tagFilterLabel(tagFilter);
    tagBtn.onclick = () => {
      const counts = countTags(tasks.filter(inState).map(taskTags));
      for (const t of tagFilter.tags) if (!counts.has(t)) counts.set(t, 0);
      openTagFilterModal({ counts, filter: tagFilter, allLabel: "Show All Tasks", onApply: () => app.render() });
    };
    stripActions.append(tagBtn, addBtn);

    strip.append(summary, stripActions);
    grid.append(strip);

    const activeTags = renderActiveTags(tagFilter, () => app.render());
    if (activeTags) {
      activeTags.classList.add("task-filter-row");
      grid.append(activeTags);
    }

    // ---- LEFT PANEL: TD TASKS ----
    const tdPanel = document.createElement("section");
    tdPanel.className = "panel";

    const tdHead = document.createElement("div");
    tdHead.className = "panel-head";
    tdHead.innerHTML = `<h2 class="panel-title">Tasks <span style="color:var(--muted);font-weight:500;">td</span></h2>`;

    const filters = document.createElement("div");
    filters.className = "chip-wrap";
    for (const [key, label] of [
      ["pending", "Pending"],
      ["done", "Done"],
      ["deleted", "Deleted"],
      ["all", "All"],
      ["review", "Review"],
    ]) {
      const c = document.createElement("button");
      c.className = `chip ${stateFilter === key ? "active" : ""}`;
      c.textContent = label;
      c.onclick = () => {
        stateFilter = key;
        app.render();
      };
      filters.append(c);
    }
    tdHead.append(filters);
    tdPanel.append(tdHead);

    // Running WIP Banner (supports multiple tasks running simultaneously, exact td rule!)
    if (wipTasks.length && stateFilter !== "review") {
      const banner = document.createElement("div");
      banner.className = "wip-banner";
      for (const wt of wipTasks) {
        const stretchStart = wt.clock.length ? wt.clock[wt.clock.length - 1][0] : null;
        const stretchMins = stretchStart ? (Date.now() - stretchStart.getTime()) / 60000 : 0;
        const row = document.createElement("div");
        row.className = "wip-row";
        row.innerHTML = `<div class="wip-title"><span>▶ #${wt.id}</span><span></span><span data-wip-start="${stretchStart ? stretchStart.getTime() : ""}" data-wip-since="${stretchStart ? formatHM(stretchStart) : ""}" style="">${dur(stretchMins)} (since ${stretchStart ? formatHM(stretchStart) : ""})</span></div>`;
        row.querySelector(".wip-title span:nth-child(2)").textContent = wt.desc;

        const btns = document.createElement("div");
        btns.style.display = "flex";
        btns.style.gap = "5px";
        const pauseB = document.createElement("button");
        pauseB.className = "btn btn-sm";
        pauseB.textContent = "Pause";
        pauseB.onclick = () =>
          mutateTodo(({ tasks: list }) => {
            const x = list.find((t) => t.id === wt.id);
            if (x) stopTask(x);
          });
        const doneB = document.createElement("button");
        doneB.className = "btn btn-sm btn-primary";
        doneB.textContent = "Done";
        doneB.onclick = () =>
          mutateTodo(({ tasks: list }) => {
            const x = list.find((t) => t.id === wt.id);
            if (x) doneTask(x);
          });
        btns.append(pauseB, doneB);
        row.append(btns);
        banner.append(row);
      }
      if (wipTasks.length > 1) {
        const stopAll = document.createElement("button");
        stopAll.className = "btn btn-sm";
        stopAll.style.alignSelf = "flex-end";
        stopAll.textContent = `Stop all (${wipTasks.length})`;
        stopAll.onclick = () =>
          mutateTodo(({ tasks: list }) => {
            for (const x of list) if (x.state === "WIP") stopTask(x);
          });
        banner.append(stopAll);
      }
      tdPanel.append(banner);
    }

    if (stateFilter === "review") {
      renderReviewSection(tdPanel, tagged, colors);
    } else {
      const visible = sortTasks(tagged.filter(inState));

      if (!visible.length) {
        const msg = document.createElement("div");
        msg.style.color = "var(--muted)";
        msg.style.padding = "14px 4px";
        msg.textContent = tagFilter.tags.size
          ? `no ${stateFilter === "all" ? "" : stateFilter + " "}tasks with this tag.`
          : stateFilter === "pending" ? "no pending tasks: tap + task to add one." : `no ${stateFilter} tasks.`;
        tdPanel.append(msg);
      }

      for (const t of visible) {
        const row = document.createElement("div");
        const isWip = t.state === "WIP";
        row.className = `task-row ${isWip ? "wip" : ""} ${t.state === "DONE" ? "done" : ""} ${t.state === "DELETED" ? "deleted" : ""}`;

        const main = document.createElement("div");
        main.className = "task-row-main";

        const prio = document.createElement("span");
        prio.className = `prio-badge ${t.priority}`;
        prio.textContent = t.priority;

        const body = document.createElement("div");
        body.className = "task-body";
        body.onclick = () => {
          expandedId = expandedId === t.id ? null : t.id;
          app.render();
        };

        const desc = document.createElement("div");
        desc.className = "task-desc";
        desc.innerHTML = `<span style="color:var(--muted);margin-right:6px;">#${t.id}</span><span></span>`;
        desc.lastElementChild.textContent = t.desc;

        const meta = document.createElement("div");
        meta.className = "task-meta";
        for (const tg of taskTags(t)) {
          const ts = document.createElement("button");
          ts.title = `Only show #${tg}`;
          ts.onclick = (e) => {
            e.stopPropagation(); // the row itself opens the details
            tagFilter.tags = new Set([tg]);
            app.render();
          };
          ts.style.color = `var(--c-${colors[tg] || "blue"})`;
          ts.style.fontWeight = "600";
          ts.textContent = `#${tg}`;
          meta.append(ts);
        }
        if (t.project) {
          const pj = document.createElement("span");
          pj.textContent = t.project;
          meta.append(pj);
        }
        const spent = workedMinutes(t);
        if (spent > 0 || isWip || t.estimate) {
          const tm = document.createElement("span");
          tm.style.color = isWip ? "var(--c-green)" : t.estimate && spent > t.estimate ? "var(--c-red)" : "var(--muted)";
          tm.textContent = `${dur(spent)}${t.estimate ? ` / ${dur(t.estimate)}` : ""}`;
          if (isWip) tm.dataset.taskTimerId = String(t.id);
          meta.append(tm);
        }
        body.append(desc, meta);

        const actions = document.createElement("div");
        actions.className = "task-actions";
        if (t.state === "QUEUED") {
          const sBtn = document.createElement("button");
          sBtn.className = "icon-btn";
          sBtn.title = "Start clock";
          sBtn.style.color = "var(--c-green)";
          sBtn.textContent = "start";
          sBtn.onclick = () =>
            mutateTodo(({ tasks: list }) => {
              const x = list.find((item) => item.id === t.id);
              if (x) startTask(x);
            });
          actions.append(sBtn);
        } else if (t.state === "WIP") {
          const pBtn = document.createElement("button");
          pBtn.className = "icon-btn";
          pBtn.title = "Pause clock";
          pBtn.style.color = "var(--accent)";
          pBtn.textContent = "pause";
          pBtn.onclick = () =>
            mutateTodo(({ tasks: list }) => {
              const x = list.find((item) => item.id === t.id);
              if (x) stopTask(x);
            });
          actions.append(pBtn);
        }

        if (t.state === "QUEUED" || t.state === "WIP") {
          const dBtn = document.createElement("button");
          dBtn.className = "icon-btn";
          dBtn.title = "Mark done";
          dBtn.textContent = "done";
          dBtn.onclick = () =>
            mutateTodo(({ tasks: list }) => {
              const x = list.find((item) => item.id === t.id);
              if (x) doneTask(x);
            });
          actions.append(dBtn);
        } else {
          const rBtn = document.createElement("button");
          rBtn.className = "btn btn-sm";
          rBtn.textContent = "Reopen";
          rBtn.onclick = () =>
            mutateTodo(({ tasks: list }) => {
              const x = list.find((item) => item.id === t.id);
              if (x) queueTask(x);
            });
          actions.append(rBtn);
        }

        main.append(prio, body, actions);
        row.append(main);

        // Expanded task detail drawer
        if (expandedId === t.id) {
          const detail = document.createElement("div");
          detail.className = "task-detail";

          const dates = [];
          if (t.created) dates.push(`Created ${formatTime(t.created)}`);
          if (t.done) dates.push(`Done ${formatTime(t.done)}`);
          if (t.deleted) dates.push(`Deleted ${formatTime(t.deleted)}`);
          if (dates.length) {
            const dEl = document.createElement("div");
            dEl.textContent = dates.join("  ·  ");
            detail.append(dEl);
          }

          if (t.clock.length) {
            const cList = document.createElement("div");
            cList.className = "clock-list";
            for (const [s, e] of t.clock) {
              const mins = ((e || new Date()).getTime() - s.getTime()) / 60000;
              const line = document.createElement("div");
              line.textContent = `${formatTime(s)} → ${e ? formatHM(e) : "now"} (${dur(mins)})`;
              cList.append(line);
            }
            detail.append(cList);
          }

          const ctrl = document.createElement("div");
          ctrl.style.display = "flex";
          ctrl.style.gap = "6px";
          ctrl.style.marginTop = "4px";
          const editB = document.createElement("button");
          editB.className = "btn btn-sm";
          editB.textContent = "Edit";
          editB.onclick = () => openTaskModal(tasks, t);
          ctrl.append(editB);

          if (t.state !== "DELETED") {
            const delB = document.createElement("button");
            delB.className = "btn btn-sm btn-danger";
            delB.textContent = "Delete";
            delB.onclick = () =>
              mutateTodo(({ tasks: list }) => {
                const x = list.find((item) => item.id === t.id);
                if (x) deleteTask(x);
              });
            ctrl.append(delB);
          }
          detail.append(ctrl);
          row.append(detail);
        }

        tdPanel.append(row);
      }
    }

    // ---- RIGHT PANEL: TDM MICRO TASKS ----
    const tdmPanel = document.createElement("section");
    tdmPanel.className = "panel";

    const tdmHead = document.createElement("div");
    tdmHead.className = "panel-head";
    const openMicroCount = micros.filter((m) => !m.done).length;
    tdmHead.innerHTML = `<h2 class="panel-title">Micro Tasks <span style="color:var(--muted);font-weight:500;">tdm · ${openMicroCount}</span></h2>`;

    const tdmTabs = document.createElement("div");
    tdmTabs.style.display = "flex";
    tdmTabs.style.gap = "5px";
    for (const [k, lbl] of [
      ["todo", "To do"],
      ["all", "All"],
    ]) {
      const ch = document.createElement("button");
      ch.className = `chip ${microFilter === k ? "active" : ""}`;
      ch.textContent = lbl;
      ch.onclick = () => {
        microFilter = k;
        app.render();
      };
      tdmTabs.append(ch);
    }
    if (micros.some((m) => m.done)) {
      const clr = document.createElement("button");
      clr.className = "chip";
      clr.textContent = "Clear done";
      clr.onclick = () => mutateMicro(clearDoneMicroTasks);
      tdmTabs.append(clr);
    }
    tdmHead.append(tdmTabs);
    tdmPanel.append(tdmHead);

    // Quick inline add matching `tdm add [-n] <text>`
    const addRow = document.createElement("div");
    addRow.className = "micro-add-row";
    const mInput = document.createElement("input");
    mInput.className = "input";
    mInput.placeholder =
      !microNoLink && activeWip ? `Quick step for #${activeWip.id}…` : "Quick micro task (unlinked)…";
    const mSubmit = () => {
      const txt = mInput.value.trim();
      if (!txt) return;
      mInput.value = "";
      mutateMicro((c) => addMicroTask(c, txt, { noLink: microNoLink }));
    };
    mInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        mSubmit();
      }
    });
    const mBtn = document.createElement("button");
    mBtn.className = "btn btn-primary btn-sm";
    mBtn.textContent = "Add";
    mBtn.onclick = mSubmit;
    addRow.append(mInput, mBtn);
    tdmPanel.append(addRow);

    if (activeWip) {
      const linkToggle = document.createElement("button");
      linkToggle.className = `chip ${!microNoLink ? "active" : ""}`;
      linkToggle.style.alignSelf = "flex-start";
      linkToggle.textContent = microNoLink ? "Unlinked (-n)" : `Auto-link → #${activeWip.id}`;
      linkToggle.onclick = () => {
        microNoLink = !microNoLink;
        app.render();
      };
      tdmPanel.append(linkToggle);
    }

    // With a tag filter on, only steps of the matching tasks.
    const taggedIds = new Set(tagged.map((t) => t.id));
    const inMicroFilter = micros.filter((m) => microFilter === "all" || !m.done);
    const shownMicros = tagFilter.tags.size ? inMicroFilter.filter((m) => taggedIds.has(m.task)) : inMicroFilter;
    const hiddenMicros = inMicroFilter.length - shownMicros.length;
    const taskDescById = new Map(tasks.map((t) => [t.id, t.desc]));

    if (hiddenMicros) {
      const note = document.createElement("div");
      note.style.color = "var(--muted)";
      note.textContent = `${hiddenMicros} hidden by the tag filter`;
      tdmPanel.append(note);
    } else if (!shownMicros.length) {
      const emptyM = document.createElement("div");
      emptyM.style.color = "var(--muted)";
      emptyM.style.padding = "8px 2px";
      emptyM.textContent = micros.length ? "all micro tasks done." : "no micro tasks yet.";
      tdmPanel.append(emptyM);
    }

    for (const m of shownMicros) {
      const mRow = document.createElement("div");
      mRow.className = `micro-row ${m.done ? "done" : ""}`;

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "md-check";
      cb.style.marginTop = "2px";
      cb.checked = m.done;
      cb.onchange = () => mutateMicro((c) => toggleMicroTask(c, m.id));

      const txt = document.createElement("div");
      txt.className = "micro-text";
      txt.setAttribute("dir", "auto");
      txt.textContent = m.text;

      const rightBox = document.createElement("div");
      rightBox.className = "micro-side";

      const linkBtn = document.createElement("button");
      linkBtn.className = "micro-link-badge";
      linkBtn.textContent = m.task ? `#${m.task}` : "link";
      linkBtn.title = m.task ? taskDescById.get(m.task) || `Task #${m.task}` : "Link to a task";
      linkBtn.onclick = () => {
        if (m.task) {
          mutateMicro((c) => linkMicroTask(c, m.id, null));
        } else {
          const targetId = activeWip ? activeWip.id : tasks.find((x) => x.state === "QUEUED")?.id;
          if (targetId) mutateMicro((c) => linkMicroTask(c, m.id, targetId));
        }
      };

      const rmBtn = document.createElement("button");
      rmBtn.className = "icon-btn danger";
      rmBtn.setAttribute("aria-label", "Remove micro task");
      rmBtn.textContent = "×";
      rmBtn.onclick = () => mutateMicro((c) => removeMicroTask(c, m.id));

      rightBox.append(linkBtn, rmBtn);
      mRow.append(cb, txt, rightBox);
      tdmPanel.append(mRow);
    }

    grid.append(tdPanel, tdmPanel);
    layout.append(grid);
    container.innerHTML = "";
    container.append(layout);
  }

  function renderReviewSection(panel, tasks, colors) {
    const pBar = document.createElement("div");
    pBar.className = "chip-wrap";
    for (const [k, l] of [
      ["day", "Today"],
      ["yesterday", "Yesterday"],
      ["week", "This Week"],
      ["month", "This Month"],
      ["all", "All Time"],
    ]) {
      const c = document.createElement("button");
      c.className = `chip ${reviewPeriod === k ? "active" : ""}`;
      c.textContent = l;
      c.onclick = () => {
        reviewPeriod = k;
        app.render();
      };
      pBar.append(c);
    }
    panel.append(pBar);

    const { start, end, label } = periodBounds(reviewPeriod);
    const totalWall = wallMinutes(tasks, start, end);
    const doneCount = tasks.filter(
      (t) => t.state === "DONE" && t.done && (!start || t.done >= start) && t.done <= end
    ).length;

    const summary = document.createElement("div");
    summary.style.margin = "8px 0";
    summary.style.textTransform = "lowercase";
    summary.innerHTML = `<strong>${label}</strong> · <span style="color:var(--c-green);font-weight:700;">${dur(totalWall)}</span> clocked · <span style="color:var(--muted);">${doneCount} done</span>`;
    panel.append(summary);

    // Breakdown by tag
    const byTag = {};
    for (const t of tasks) {
      const m = workedMinutes(t, start, end);
      if (m <= 0) continue;
      for (const tg of taskTags(t).length ? taskTags(t) : ["–"]) {
        byTag[tg] = (byTag[tg] || 0) + m;
      }
    }
    const rows = Object.entries(byTag).sort((a, b) => b[1] - a[1]);
    const top = rows[0]?.[1] || 1;

    if (!rows.length) {
      const none = document.createElement("div");
      none.style.color = "var(--muted)";
      none.textContent = "nothing clocked in this period.";
      panel.append(none);
      return;
    }

    for (const [name, mins] of rows) {
      const r = document.createElement("div");
      r.className = "bar-row";
      const pct = Math.max(4, Math.round((mins / top) * 100));
      r.innerHTML = `<span style="color:var(--c-${colors[name] || "blue"});font-weight:600;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(name)}</span><span style="text-align:right;color:var(--muted);">${dur(mins)}</span><div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:var(--c-${colors[name] || "accent"});"></div></div>`;
      panel.append(r);
    }
  }

  function tickTimers() {
    const todoFile = findTodoFile(app.state.files);
    if (!todoFile || !todoFile.content.includes("|| WIP ||")) return;
    const { tasks } = parseMicroTasks(todoFile.content);
    const { start: dayStart, end: dayEnd } = periodBounds("day");

    const wallEl = document.querySelector("[data-today-wall]");
    if (wallEl) wallEl.textContent = dur(wallMinutes(tasks, dayStart, dayEnd));

    document.querySelectorAll("[data-wip-start]").forEach((el) => {
      const startMs = Number(el.dataset.wipStart);
      if (!startMs) return;
      const mins = (Date.now() - startMs) / 60000;
      el.textContent = `${dur(mins)} (since ${el.dataset.wipSince || ""})`;
    });

    document.querySelectorAll("[data-task-timer-id]").forEach((el) => {
      const id = Number(el.dataset.taskTimerId);
      const t = tasks.find((x) => x.id === id);
      if (!t) return;
      const spent = workedMinutes(t);
      el.textContent = `${dur(spent)}${t.estimate ? ` / ${dur(t.estimate)}` : ""}`;
    });
  }

  return { render, tickTimers };
}
