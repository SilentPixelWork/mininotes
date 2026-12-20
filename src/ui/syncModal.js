// Explicit Manual Sync modal: pending local changes, GitHub config, conflict resolution, and local folder import.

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

/**
 * 1-tap direct sync. Opens settings modal only if GitHub credentials aren't configured yet.
 */
export async function runDirectSync(app) {
  if (app.state.syncing) return;
  const cfg = normalizeRepoConfig(await db.getConfig());
  if (!cfg.owner || !cfg.repo || !cfg.token) {
    openSyncModal(app);
    return;
  }

  app.setSyncing(true);
  try {
    const res = await syncWithGitHub(cfg, db, {
      resolveConflict: promptConflictModal,
    });
    await app.reloadFiles();
    if (res.aborted) {
      showToast("Sync aborted — no changes pushed", "err");
    } else if (!res.pulled && !res.pushed && !res.removed) {
      showToast("Already up to date", "ok");
    } else {
      const parts = [];
      if (res.pulled) parts.push(`↓${res.pulled} pulled`);
      if (res.pushed) parts.push(`↑${res.pushed} pushed`);
      if (res.removed) parts.push(`×${res.removed} removed`);
      showToast(`Synced · ${parts.join(" · ")}`, "ok");
    }
  } catch (err) {
    showToast(err.message, "err");
  } finally {
    app.setSyncing(false);
  }
}

export async function openSyncModal(app) {
  const cfg = await db.getConfig();
  const dirty = await db.getDirtyFiles();

  openModal({
    title: "Sync & Repository",
    renderBody(body, close) {
      // ---- 1. Pending Local Changes & Sync Trigger ----
      const statusCard = document.createElement("div");
      statusCard.style.display = "flex";
      statusCard.style.flexDirection = "column";
      statusCard.style.gap = "8px";
      statusCard.style.padding = "12px";
      statusCard.style.borderRadius = "11px";
      statusCard.style.background = "var(--bg)";
      statusCard.style.border = "1px solid var(--border-subtle)";

      const topLine = document.createElement("div");
      topLine.style.display = "flex";
      topLine.style.alignItems = "center";
      topLine.style.justifyContent = "space-between";
      topLine.style.gap = "8px";

      const metaTxt = document.createElement("div");
      metaTxt.style.fontSize = "13px";
      const lastStr = cfg.lastSyncedAt ? new Date(cfg.lastSyncedAt).toLocaleString() : "Never synced";
      metaTxt.innerHTML = `<strong>${dirty.length} unsynced local change${dirty.length === 1 ? "" : "s"}</strong><div style="font-size:12px;color:var(--muted);">Last sync: ${lastStr}</div>`;

      const syncNowBtn = document.createElement("button");
      syncNowBtn.className = "btn btn-primary";
      syncNowBtn.textContent = "Sync Now";

      topLine.append(metaTxt, syncNowBtn);
      statusCard.append(topLine);

      const progressEl = document.createElement("div");
      progressEl.style.fontSize = "12px";
      progressEl.style.color = "var(--c-blue)";
      progressEl.className = "hidden";
      statusCard.append(progressEl);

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
        statusCard.append(list);
      }

      const conflictSlot = document.createElement("div");
      conflictSlot.className = "hidden";
      statusCard.append(conflictSlot);

      body.append(statusCard);

      // ---- 2. GitHub Repo Settings ----
      const formTitle = document.createElement("div");
      formTitle.className = "field-label";
      formTitle.textContent = "GitHub Notes Repository (stored only on this device)";

      const ownerIn = document.createElement("input");
      ownerIn.className = "input";
      ownerIn.placeholder = "GitHub username (owner)";
      ownerIn.value = cfg.owner;

      const repoIn = document.createElement("input");
      repoIn.className = "input";
      repoIn.placeholder = "Repository name (e.g. notes_hub)";
      repoIn.value = cfg.repo || "notes_hub";

      const branchIn = document.createElement("input");
      branchIn.className = "input";
      branchIn.placeholder = "Branch (default: main)";
      branchIn.value = cfg.branch || "main";

      const tokenIn = document.createElement("input");
      tokenIn.className = "input";
      tokenIn.type = "password";
      tokenIn.placeholder = "Fine-grained GitHub PAT (Contents: Read & Write)";
      tokenIn.value = cfg.token;

      const btnRow = document.createElement("div");
      btnRow.style.display = "flex";
      btnRow.style.gap = "8px";
      btnRow.style.flexWrap = "wrap";

      const saveCfgBtn = document.createElement("button");
      saveCfgBtn.className = "btn btn-sm";
      saveCfgBtn.textContent = "Save & Test Connection";

      const currentFormCfg = () => {
        const clean = normalizeRepoConfig({
          owner: ownerIn.value,
          repo: repoIn.value,
          branch: branchIn.value,
          token: tokenIn.value,
        });
        ownerIn.value = clean.owner;
        repoIn.value = clean.repo;
        branchIn.value = clean.branch;
        tokenIn.value = clean.token;
        return clean;
      };

      saveCfgBtn.onclick = async () => {
        saveCfgBtn.disabled = true;
        try {
          const next = currentFormCfg();
          const info = await verifyRepo(next);
          await db.saveConfig({ ...next, branch: info.branch });
          branchIn.value = info.branch;
          showToast(`Connected to ${info.fullName} (${info.branch})`, "ok");
        } catch (err) {
          showToast(err.message, "err");
        } finally {
          saveCfgBtn.disabled = false;
        }
      };

      const runSync = async () => {
        const next = currentFormCfg();
        if (!next.owner || !next.repo || !next.token) {
          showToast("Fill in owner, repo, and token first.", "err");
          return;
        }
        await db.saveConfig(next);
        syncNowBtn.disabled = true;
        app.setSyncing(true);
        progressEl.classList.remove("hidden");
        conflictSlot.classList.add("hidden");

        try {
          const res = await syncWithGitHub(next, db, {
            onProgress(msg) {
              progressEl.textContent = msg;
            },
            resolveConflict({ path, localContent, remoteContent, localDeleted, remoteDeleted }) {
              return new Promise((resolve) => {
                conflictSlot.classList.remove("hidden");
                conflictSlot.innerHTML = "";
                const h = document.createElement("div");
                h.style.fontWeight = "650";
                h.style.color = "var(--c-red)";
                h.style.marginBottom = "6px";
                h.textContent = `Conflict on ${path}`;

                const locBox = document.createElement("div");
                locBox.className = "diff-box";
                locBox.textContent = localDeleted ? "(Deleted locally)" : localContent || "";
                const remBox = document.createElement("div");
                remBox.className = "diff-box";
                remBox.textContent = remoteDeleted ? "(Deleted on GitHub)" : remoteContent || "";

                const lLbl = document.createElement("div");
                lLbl.className = "field-label";
                lLbl.textContent = "Your Local Version:";
                const rLbl = document.createElement("div");
                rLbl.className = "field-label";
                rLbl.style.marginTop = "8px";
                rLbl.textContent = "Remote GitHub Version:";

                const actions = document.createElement("div");
                actions.style.display = "flex";
                actions.style.gap = "6px";
                actions.style.marginTop = "8px";

                const keepLocal = document.createElement("button");
                keepLocal.className = "btn btn-sm btn-primary";
                keepLocal.textContent = "Keep Local";
                keepLocal.onclick = () => {
                  conflictSlot.classList.add("hidden");
                  resolve("local");
                };

                const useRemote = document.createElement("button");
                useRemote.className = "btn btn-sm";
                useRemote.textContent = "Use Remote";
                useRemote.onclick = () => {
                  conflictSlot.classList.add("hidden");
                  resolve("remote");
                };

                const abort = document.createElement("button");
                abort.className = "btn btn-sm btn-danger";
                abort.textContent = "Abort";
                abort.onclick = () => {
                  conflictSlot.classList.add("hidden");
                  resolve("abort");
                };

                actions.append(keepLocal, useRemote, abort);
                conflictSlot.append(h, lLbl, locBox, rLbl, remBox, actions);
              });
            },
          });

          await app.reloadFiles();
          if (res.aborted) {
            showToast("Sync aborted — no changes pushed", "err");
          } else {
            showToast(`Synced · ↓${res.pulled} pulled · ↑${res.pushed} pushed`, "ok");
            close();
          }
        } catch (err) {
          showToast(err.message, "err");
        } finally {
          syncNowBtn.disabled = false;
          app.setSyncing(false);
          progressEl.classList.add("hidden");
        }
      };

      syncNowBtn.onclick = runSync;
      btnRow.append(saveCfgBtn);
      body.append(formTitle, ownerIn, repoIn, branchIn, tokenIn, btnRow);

      // ---- 3. Local Folder Import (for testing locally without a token) ----
      const divider = document.createElement("hr");
      divider.style.border = "none";
      divider.style.borderTop = "1px solid var(--border-subtle)";
      divider.style.width = "100%";

      const impLabel = document.createElement("div");
      impLabel.className = "field-label";
      impLabel.textContent = "Local Preview Import (optional — load a local notes_hub copy into browser storage)";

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

      body.append(divider, impLabel, impBtn, fileInput);
    },
  });
}
