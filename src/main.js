// mininotes bootstrap: local-first state, tabs, theme, keyboard shortcuts, and PWA registration.

import * as db from "./db.js";
import { findTodoFile, parseTodoNote } from "./td.js";
import { INBOX_PATH, appendInboxCapture } from "./zettel.js";
import { openCaptureModal, setModalBackHook, showToast } from "./ui/modals.js";
import { createNotesView } from "./ui/notesView.js";
import { createTasksView } from "./ui/tasksView.js";
import { createHabitsView } from "./ui/habitsView.js";
import { openSettingsModal, runDirectSync } from "./ui/syncModal.js";

const state = {
  tab: "notes", // "notes" | "tasks" | "habits"
  files: [],
  syncing: false,
  theme: "dark",
  mobileBackFn: null,
};

// Lightweight history stack so Android hardware Back closes modals & returns from a note to the list.
const backStack = [];
let suppressPopCount = 0;

function pushBackHandler(key, onBack) {
  backStack.push({ key, onBack });
  try {
    history.pushState({ mnKey: key }, "");
  } catch {
    // ignore in restricted contexts
  }
}

function popBackHandler(key) {
  const idx = backStack.map((x) => x.key).lastIndexOf(key); // findLastIndex needs iOS 15.4
  if (idx === -1) return;
  backStack.splice(idx, 1);
  suppressPopCount++;
  try {
    history.back();
  } catch {
    suppressPopCount = Math.max(0, suppressPopCount - 1);
  }
}

window.addEventListener("popstate", () => {
  if (suppressPopCount > 0) {
    suppressPopCount--;
    return;
  }
  const top = backStack.pop();
  if (top && top.onBack) top.onBack();
});

setModalBackHook({ push: pushBackHandler, pop: popBackHandler });

const app = {
  state,
  pushBackHandler,
  popBackHandler,

  async reloadFiles() {
    state.files = await db.getAllFiles();
    this.updateTopbar();
    this.render();
  },

  async saveFile(path, content, { silentRender = false } = {}) {
    await db.saveLocalFile(path, content);
    state.files = await db.getAllFiles();
    this.updateTopbar();
    if (!silentRender) this.render();
  },

  async deleteFile(path) {
    await db.deleteLocalFile(path);
    state.files = await db.getAllFiles();
    this.updateTopbar();
  },

  setSyncing(on) {
    state.syncing = on;
    this.updateTopbar();
  },

  /** Short live progress on the Sync button itself (e.g. "Pulled 3/12…"). */
  setSyncProgress(msg) {
    const label = document.getElementById("sync-label");
    if (label && state.syncing) label.textContent = msg.replace(/…$/, "") + "…";
  },

  setMobileBack(show, handler = null) {
    state.mobileBackFn = handler;
    const btn = document.getElementById("btn-mobile-back");
    if (btn) btn.classList.toggle("hidden", !show);
  },

  async openSettings() {
    await notesView.flushPendingSave();
    openSettingsModal(this);
  },

  async syncNow() {
    await notesView.flushPendingSave();
    runDirectSync(this);
  },

  updateTopbar() {
    const dirtyCount = state.files.filter((f) => f.dirty).length;
    const syncBtn = document.getElementById("btn-sync");
    const syncDot = document.getElementById("sync-dot");
    const syncLabel = document.getElementById("sync-label");
    const badge = document.getElementById("dirty-count");

    if (syncBtn) {
      syncBtn.classList.toggle("has-dirty", dirtyCount > 0);
      syncBtn.disabled = state.syncing;
    }
    if (syncDot) {
      syncDot.className = "sync-dot " + (state.syncing ? "syncing" : dirtyCount > 0 ? "dirty" : "synced");
    }
    if (syncLabel) {
      syncLabel.textContent = state.syncing ? "Syncing…" : "Sync";
    }
    if (badge) {
      badge.textContent = String(dirtyCount);
      badge.classList.toggle("hidden", dirtyCount === 0 || state.syncing);
    }

    // Active WIP count pill on Tasks tab
    const wipPill = document.getElementById("wip-pill");
    const todoFile = findTodoFile(state.files);
    if (wipPill && todoFile) {
      const { tasks } = parseTodoNote(todoFile.content);
      const running = tasks.filter((t) => t.state === "WIP").length;
      wipPill.textContent = `▶ ${running}`;
      wipPill.classList.toggle("hidden", running === 0);
    } else if (wipPill) {
      wipPill.classList.add("hidden");
    }
  },

  async setTab(tab) {
    await notesView.flushPendingSave();
    state.tab = tab;
    document.querySelectorAll("[data-tab]").forEach((btn) => {
      const on = btn.dataset.tab === tab;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", String(on));
    });
    this.render();
  },

  render() {
    const ws = document.getElementById("workspace");
    if (!ws) return;

    // Preserve scroll positions across re-renders (only restore note-scroll when same note stays open).
    const prevListScroll = ws.querySelector(".notes-list")?.scrollTop ?? null;
    const prevNoteEl = ws.querySelector(".note-scroll");
    const prevNoteScroll = prevNoteEl ? { key: prevNoteEl.dataset.scrollKey, top: prevNoteEl.scrollTop } : null;
    const prevTasksScroll = ws.querySelector(".tasks-layout")?.scrollTop ?? null;
    const prevHabitsScroll = ws.querySelector(".habits-layout")?.scrollTop ?? null;

    if (state.tab === "notes") notesView.render(ws);
    else if (state.tab === "tasks") tasksView.render(ws);
    else if (state.tab === "habits") habitsView.render(ws);

    const nextList = ws.querySelector(".notes-list");
    if (nextList && prevListScroll !== null) nextList.scrollTop = prevListScroll;
    const nextNote = ws.querySelector(".note-scroll");
    if (nextNote && prevNoteScroll && nextNote.dataset.scrollKey === prevNoteScroll.key) {
      nextNote.scrollTop = prevNoteScroll.top;
    }
    const nextTasks = ws.querySelector(".tasks-layout");
    if (nextTasks && prevTasksScroll !== null) nextTasks.scrollTop = prevTasksScroll;
    const nextHabits = ws.querySelector(".habits-layout");
    if (nextHabits && prevHabitsScroll !== null) nextHabits.scrollTop = prevHabitsScroll;
  },
};

const notesView = createNotesView(app);
const tasksView = createTasksView(app);
const habitsView = createHabitsView(app);

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  const meta = document.getElementById("meta-theme-color");
  if (meta) meta.setAttribute("content", theme === "light" ? "#ececec" : "#1c1d1d");
}

function triggerQuickCapture() {
  openCaptureModal(async (text) => {
    const existing = state.files.find((f) => !f.deleted && f.path === INBOX_PATH);
    const next = appendInboxCapture(existing ? existing.content : "", text);
    await app.saveFile(INBOX_PATH, next);
    showToast("Captured to 0-inbox.md (local)", "ok");
  });
}

async function init() {
  // Theme
  const savedTheme = await db.getMeta("theme", null);
  const initialTheme =
    savedTheme || (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  applyTheme(initialTheme);

  // Wire topbar & mobile nav
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => app.setTab(btn.dataset.tab));
  });

  document.getElementById("btn-mobile-back")?.addEventListener("click", () => {
    if (state.mobileBackFn) state.mobileBackFn();
  });

  document.getElementById("btn-capture")?.addEventListener("click", triggerQuickCapture);

  document.getElementById("btn-new-note")?.addEventListener("click", () => {
    if (state.tab !== "notes") app.setTab("notes");
    notesView.openNewNoteFlow();
  });

  document.getElementById("btn-theme")?.addEventListener("click", async () => {
    const next = state.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    await db.setMeta("theme", next);
  });

  document.getElementById("btn-settings")?.addEventListener("click", () => app.openSettings());
  document.getElementById("btn-sync")?.addEventListener("click", () => app.syncNow());

  // Global keyboard shortcuts (Dell work PC / ThinkPad)
  window.addEventListener("keydown", (e) => {
    if (e.altKey && e.key.toLowerCase() === "c") {
      e.preventDefault();
      triggerQuickCapture();
    } else if (e.altKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      app.setTab("notes");
      notesView.openNewNoteFlow();
    } else if (e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      app.syncNow();
    }
  });

  // Flush any debounced note edits when backgrounding or leaving the app.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") notesView.flushPendingSave();
  });
  window.addEventListener("pagehide", () => {
    notesView.flushPendingSave();
  });

  // Update WIP elapsed timers in place every 30s without wiping inputs or closing mobile keyboards.
  setInterval(() => {
    if (state.tab === "tasks") tasksView.tickTimers();
  }, 30000);

  // Register Service Worker & offer a 1-tap reload toast whenever a new version activates.
  if ("serviceWorker" in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController) return;
      showToast("New version installed", "ok", {
        actionLabel: "Reload",
        onAction: () => window.location.reload(),
        duration: 0,
      });
    });
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  await app.reloadFiles();
}

init();
