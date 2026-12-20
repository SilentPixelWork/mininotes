// mininotes bootstrap: local-first state, tabs, theme, keyboard shortcuts, and PWA registration.

import * as db from "./db.js";
import { findTodoFile, parseTodoNote } from "./td.js";
import { INBOX_PATH, appendInboxCapture } from "./zettel.js";
import { openCaptureModal, showToast } from "./ui/modals.js";
import { createNotesView } from "./ui/notesView.js";
import { createTasksView } from "./ui/tasksView.js";
import { createHabitsView } from "./ui/habitsView.js";
import { openSyncModal, runDirectSync } from "./ui/syncModal.js";

const state = {
  tab: "notes", // "notes" | "tasks" | "habits"
  files: [],
  syncing: false,
  theme: "dark",
  mobileBackFn: null,
};

const app = {
  state,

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

  setMobileBack(show, handler = null) {
    state.mobileBackFn = handler;
    const btn = document.getElementById("btn-mobile-back");
    if (btn) btn.classList.toggle("hidden", !show);
  },

  openSync() {
    openSyncModal(this);
  },

  syncNow() {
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

  setTab(tab) {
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
    if (state.tab === "notes") notesView.render(ws);
    else if (state.tab === "tasks") tasksView.render(ws);
    else if (state.tab === "habits") habitsView.render(ws);
  },
};

const notesView = createNotesView(app);
const tasksView = createTasksView(app);
const habitsView = createHabitsView(app);

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  const meta = document.getElementById("meta-theme-color");
  if (meta) meta.setAttribute("content", theme === "light" ? "#f6f5f2" : "#1c1d1d");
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

  document.getElementById("btn-settings")?.addEventListener("click", () => app.openSync());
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

  // Keep WIP elapsed timers ticking live every 30s when on Tasks tab
  setInterval(() => {
    if (state.tab === "tasks") {
      const todoFile = findTodoFile(state.files);
      if (todoFile && todoFile.content.includes("|| WIP ||")) {
        app.render();
      }
    }
  }, 30000);

  // Register Service Worker for offline PWA + Android installability
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  await app.reloadFiles();
}

init();
