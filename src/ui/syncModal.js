// One-tap Sync (topbar button / Alt+S) with conflict prompts, plus the Settings panel
// (GitHub connection & token, unsynced changes, local folder import).

import * as db from "../db.js";
import { normalizeRepoConfig, syncWithGitHub, verifyRepo } from "../github.js";
import { openModal, showToast } from "./modals.js";

function promptConflictModal({ path, localContent, remoteContent, localDeleted, remoteDeleted }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (choice) => {
      if (settled) return;
      settled = true;
      resolve(choice);
    };

    openModal({
      title: `Sync Conflict · ${path}`,
      onClose: () => finish("abort"),
      renderBody(body, close, { foot }) {
        const lLbl = document.createElement("div");
        lLbl.className = "field-label";
        lLbl.textContent = "Your Local Version:";
        const locBox = document.createElement("div");
        locBox.className = "diff-box";
        locBox.textContent = localDeleted ? "(Deleted locally)" : localContent || "";

        const rLbl = document.createElement("div");
        rLbl.className = "field-label";
        rLbl.textContent = "Remote GitHub Version:";
        const remBox = document.createElement("div");
        remBox.className = "diff-box";
        remBox.textContent = remoteDeleted ? "(Deleted on GitHub)" : remoteContent || "";

        body.append(lLbl, locBox, rLbl, remBox);

        const keepLocal = document.createElement("button");
        keepLocal.className = "btn btn-sm btn-primary";
        keepLocal.textContent = "Keep Local";
        keepLocal.onclick = () => {
          finish("local");
          close();
        };

        const useRemote = document.createElement("button");
        useRemote.className = "btn btn-sm";
        useRemote.textContent = "Use Remote";
        useRemote.onclick = () => {
          finish("remote");
          close();
        };

        const abort = document.createElement("button");
        abort.className = "btn btn-sm btn-danger";
        abort.textContent = "Abort";
        abort.onclick = () => {
          finish("abort");
          close();
        };

        foot.append(abort, useRemote, keepLocal);
      },
      renderFooter() {},
    });
  });
}

function summarize(res) {
  if (res.aborted) return ["Sync aborted — no changes pushed", "err"];
  if (!res.pulled && !res.pushed && !res.removed) return ["Already up to date", "ok"];
  const parts = [];
  if (res.pulled) parts.push(`↓${res.pulled} pulled`);
  if (res.pushed) parts.push(`↑${res.pushed} pushed`);
  if (res.removed) parts.push(`×${res.removed} removed`);
  return [`Synced · ${parts.join(" · ")}`, "ok"];
}

/**
 * One-tap sync. If GitHub isn't connected yet, opens Settings and syncs automatically
 * right after the connection is saved — the user never has to tap Sync twice.
 */
export async function runDirectSync(app) {
  if (app.state.syncing) return;
  const cfg = normalizeRepoConfig(await db.getConfig());
  if (!cfg.owner || !cfg.repo || !cfg.token) {
    openSettingsModal(app, {
      notice: "Connect your GitHub repository once — sync starts right after.",
      afterConnect: () => runDirectSync(app),
    });
    return;
  }

  app.setSyncing(true);
  try {
    const res = await syncWithGitHub(cfg, db, {
      resolveConflict: promptConflictModal,
      onProgress: (msg) => app.setSyncProgress(msg),
    });
    await app.reloadFiles();
    const [msg, kind] = summarize(res);
    showToast(msg, kind);
  } catch (err) {
    const authProblem = [401, 403, 404].includes(err.status);
    const offline = err instanceof TypeError; // fetch() network failure
    const msg = offline ? "Can't reach GitHub (offline?) — your changes stay saved on this device" : err.message;
    showToast(msg, "err", {
      actionLabel: authProblem ? "Settings" : null,
      onAction: authProblem ? () => openSettingsModal(app) : null,
      duration: authProblem ? 8000 : 2600,
    });
  } finally {
    app.setSyncing(false);
  }
}

function section(title) {
  const el = document.createElement("div");
  el.className = "field-label";
  el.textContent = title;
  return el;
}

/**
 * Settings panel: GitHub connection (stored only on this device), unsynced changes, local import.
 * `afterConnect` runs once the connection has been verified and saved (used by first-time Sync).
 */
export async function openSettingsModal(app, { notice = "", afterConnect = null } = {}) {
  const cfg = await db.getConfig();
  const dirty = await db.getDirtyFiles();

  openModal({
    title: "Settings",
    renderBody(body, close) {
      if (notice) {
        const n = document.createElement("div");
        n.style.fontSize = "13px";
        n.style.padding = "10px 12px";
        n.style.borderRadius = "10px";
        n.style.background = "var(--bg)";
        n.style.border = "1px solid var(--border-subtle)";
        n.textContent = notice;
        body.append(n);
      }

      // ---- 1. GitHub connection ----
      const status = document.createElement("div");
      status.style.fontSize = "12px";
      status.style.color = "var(--muted)";
      const connected = cfg.owner && cfg.repo && cfg.token;
      const lastStr = cfg.lastSyncedAt ? new Date(cfg.lastSyncedAt).toLocaleString() : "never";
      status.textContent = connected
        ? `Connected to ${cfg.owner}/${cfg.repo} (${cfg.branch}) · last sync ${lastStr}`
        : "Not connected yet";

      const mkInput = (placeholder, value, type = "text") => {
        const el = document.createElement("input");
        el.className = "input";
        el.type = type;
        el.placeholder = placeholder;
        el.value = value || "";
        return el;
      };
      const ownerIn = mkInput("GitHub username (owner)", cfg.owner);
      const repoIn = mkInput("Repository name (e.g. notes_hub)", cfg.repo || "notes_hub");
      const branchIn = mkInput("Branch (default: main)", cfg.branch || "main");
      const tokenIn = mkInput("Fine-grained GitHub PAT (Contents: Read & Write)", cfg.token, "password");

      const btnRow = document.createElement("div");
      btnRow.style.display = "flex";
      btnRow.style.gap = "8px";
      btnRow.style.flexWrap = "wrap";

      const saveBtn = document.createElement("button");
      saveBtn.className = "btn btn-primary btn-sm";
      saveBtn.textContent = afterConnect ? "Save & Sync" : "Save & Test Connection";
      saveBtn.onclick = async () => {
        saveBtn.disabled = true;
        try {
          const next = normalizeRepoConfig({
            owner: ownerIn.value,
            repo: repoIn.value,
            branch: branchIn.value,
            token: tokenIn.value,
          });
          ownerIn.value = next.owner;
          repoIn.value = next.repo;
          tokenIn.value = next.token;
          const info = await verifyRepo(next);
          await db.saveConfig({ ...next, branch: info.branch });
          branchIn.value = info.branch;
          if (afterConnect) {
            close();
            afterConnect();
          } else {
            status.textContent = `Connected to ${info.fullName} (${info.branch}) · last sync ${lastStr}`;
            showToast(`Connected to ${info.fullName} (${info.branch})`, "ok");
          }
        } catch (err) {
          showToast(err.message, "err");
        } finally {
          saveBtn.disabled = false;
        }
      };
      btnRow.append(saveBtn);

      if (connected) {
        const forgetBtn = document.createElement("button");
        forgetBtn.className = "btn btn-sm btn-danger";
        forgetBtn.textContent = "Forget Token";
        forgetBtn.title = "Remove the GitHub token from this device (local notes are kept)";
        forgetBtn.onclick = async () => {
          await db.saveConfig({ token: "" });
          tokenIn.value = "";
          status.textContent = "Not connected — token removed from this device";
          forgetBtn.remove();
          showToast("Token removed from this device", "ok");
        };
        btnRow.append(forgetBtn);
      }

      body.append(
        section("GitHub notes repository (stored only on this device)"),
        status,
        ownerIn,
        repoIn,
        branchIn,
        tokenIn,
        btnRow
      );

      // ---- 2. Unsynced changes (read-only; tap Sync in the top bar to push them) ----
      if (dirty.length) {
        const list = document.createElement("div");
        list.style.display = "flex";
        list.style.flexDirection = "column";
        list.style.gap = "4px";
        list.style.maxHeight = "130px";
        list.style.overflowY = "auto";
        for (const f of dirty) {
          const row = document.createElement("div");
          row.style.fontSize = "12px";
          row.style.fontFamily = "var(--font-mono)";
          row.style.display = "flex";
          row.style.justifyContent = "space-between";
          const kind = f.deleted ? "deleted" : !f.baseSha ? "new" : "modified";
          const col = f.deleted ? "var(--c-red)" : !f.baseSha ? "var(--c-green)" : "var(--accent)";
          row.innerHTML = `<span></span><span style="color:${col};">${kind}</span>`;
          row.firstElementChild.textContent = f.path;
          list.append(row);
        }
        body.append(section(`${dirty.length} unsynced local change${dirty.length === 1 ? "" : "s"}`), list);
      }

      // ---- 3. Local folder import (for testing without a token) ----
      const divider = document.createElement("hr");
      divider.style.border = "none";
      divider.style.borderTop = "1px solid var(--border-subtle)";
      divider.style.width = "100%";

      const fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.multiple = true;
      fileInput.setAttribute("webkitdirectory", "");
      fileInput.className = "hidden";
      fileInput.onchange = async () => {
        const picked = Array.from(fileInput.files || []).filter(
          (f) => f.name.endsWith(".md") && !f.webkitRelativePath.includes("/.git/")
        );
        if (!picked.length) {
          showToast("No .md files found in that folder", "err");
          return;
        }
        const entries = [];
        for (const f of picked) {
          // Strip top folder prefix (e.g. "notes_hub/1a-ideas hub.md" -> "1a-ideas hub.md")
          const rel = f.webkitRelativePath ? f.webkitRelativePath.split("/").slice(1).join("/") : f.name;
          entries.push({ path: rel || f.name, content: await f.text() });
        }
        await db.importMarkdownFiles(entries);
        await app.reloadFiles();
        showToast(`Imported ${entries.length} notes locally`, "ok");
        close();
      };

      const impBtn = document.createElement("button");
      impBtn.className = "btn btn-sm";
      impBtn.textContent = "Import Local Folder (.md)";
      impBtn.onclick = () => fileInput.click();

      body.append(
        divider,
        section("Local preview import (optional — load a local notes_hub copy into browser storage)"),
        impBtn,
        fileInput
      );
    },
  });
}
