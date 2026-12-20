// Apple Notes split view + Zettelkasten parity (<leader>nn, <leader>nl, backlinks, RTL, checklists).

import {
  allTags,
  buildNoteContent,
  filterNotes,
  findBacklinks,
  lookupWikilink,
  parseNoteFile,
  sortNotesFolgezettel,
  sortNotesRecent,
  touchModifiedField,
} from "../zettel.js";
import { renderMarkdown, toggleCheckboxInBody } from "../markdown.js";
import { openInsertLinkModal, openModal, openNewZettelModal, showToast } from "./modals.js";

export function createNotesView(app) {
  let selectedPath = null;
  let searchQuery = "";
  let selectedTag = null;
  let sortMode = "zettel"; // "zettel" | "recent"
  let editMode = false;
  let rawMode = false;
  let mobileReading = false;
  let saveTimer = null;
  let pendingSave = null;

  async function flushPendingSave() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (pendingSave) {
      const { path, content } = pendingSave;
      pendingSave = null;
      await app.saveFile(path, content, { silentRender: true });
    }
  }

  function getNotes() {
    const raw = app.state.files.filter((f) => !f.deleted && f.path.endsWith(".md")).map(parseNoteFile);
    return sortMode === "zettel" ? sortNotesFolgezettel(raw) : sortNotesRecent(raw);
  }

  async function selectNote(path, { enterEdit = false } = {}) {
    await flushPendingSave();
    selectedPath = path;
    editMode = enterEdit;
    rawMode = false;
    mobileReading = true;
    app.render();
  }

  async function backToList() {
    await flushPendingSave();
    mobileReading = false;
    app.render();
  }

  function openNewNoteFlow() {
    const notes = getNotes();
    openNewZettelModal(notes, async ({ path, content }) => {
      if (app.state.files.some((f) => !f.deleted && f.path === path)) {
        showToast(`Note already exists: ${path}`, "err");
        return;
      }
      await app.saveFile(path, content);
      selectedPath = path;
      editMode = true;
      rawMode = false;
      mobileReading = true;
      app.render();
      showToast(`Created ${path} (saved locally)`, "ok");
    });
  }

  function render(container) {
    const allNotes = getNotes();
    const tags = allTags(allNotes);

    if (selectedPath && !allNotes.some((n) => n.path === selectedPath)) {
      selectedPath = null;
      mobileReading = false;
    }
    if (!selectedPath && allNotes.length > 0 && window.innerWidth > 820) {
      selectedPath = allNotes[0].path;
    }

    // Update topbar mobile back button visibility
    app.setMobileBack(mobileReading && Boolean(selectedPath), backToList);

    const layout = document.createElement("div");
    layout.className = `notes-layout ${mobileReading ? "mobile-reading" : ""}`;

    // ---- LEFT SIDEBAR ----
    const sidebar = document.createElement("aside");
    sidebar.className = "notes-sidebar";

    const head = document.createElement("div");
    head.className = "sidebar-head";

    const searchRow = document.createElement("div");
    searchRow.className = "search-row";

    const searchBox = document.createElement("div");
    searchBox.className = "search-box";
    searchBox.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`;
    const searchInput = document.createElement("input");
    searchInput.placeholder = "Search ID, title, or text…";
    searchInput.value = searchQuery;
    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value;
      drawList();
    });
    searchBox.append(searchInput);

    const newBtn = document.createElement("button");
    newBtn.className = "icon-btn accent";
    newBtn.title = "New Zettel note (Alt+N)";
    newBtn.setAttribute("aria-label", "New Note");
    newBtn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
    newBtn.onclick = openNewNoteFlow;

    searchRow.append(searchBox, newBtn);

    const tagStrip = document.createElement("div");
    tagStrip.className = "tag-strip";

    const allChip = document.createElement("button");
    allChip.className = `chip ${selectedTag === null ? "active" : ""}`;
    allChip.textContent = "All";
    allChip.onclick = () => {
      selectedTag = null;
      app.render();
    };
    tagStrip.append(allChip);

    for (const t of tags) {
      const chip = document.createElement("button");
      chip.className = `chip ${selectedTag === t ? "active" : ""}`;
      chip.textContent = `#${t}`;
      chip.onclick = () => {
        selectedTag = selectedTag === t ? null : t;
        app.render();
      };
      tagStrip.append(chip);
    }

    const metaRow = document.createElement("div");
    metaRow.className = "sidebar-meta";
    const countSpan = document.createElement("span");
    const sortBtn = document.createElement("button");
    sortBtn.className = "sort-toggle";
    sortBtn.textContent = sortMode === "zettel" ? "Order: Folgezettel" : "Order: Recent";
    sortBtn.onclick = () => {
      sortMode = sortMode === "zettel" ? "recent" : "zettel";
      app.render();
    };
    metaRow.append(countSpan, sortBtn);

    head.append(searchRow, tagStrip, metaRow);

    const listEl = document.createElement("div");
    listEl.className = "notes-list";

    const drawList = () => {
      listEl.innerHTML = "";
      let visible = allNotes;
      if (selectedTag) visible = visible.filter((n) => n.tags.includes(selectedTag));
      visible = filterNotes(visible, searchQuery);

      countSpan.textContent = `${visible.length} note${visible.length === 1 ? "" : "s"}`;

      if (!visible.length) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.innerHTML = `<span>${allNotes.length ? "No matching notes" : "No notes loaded yet"}</span>`;
        if (!allNotes.length) {
          const btn = document.createElement("button");
          btn.className = "btn btn-primary btn-sm";
          btn.textContent = "Connect GitHub / Import Folder";
          btn.onclick = () => app.openSync();
          empty.append(btn);
        }
        listEl.append(empty);
        return;
      }

      for (const n of visible) {
        const item = document.createElement("button");
        item.className = `note-item ${n.path === selectedPath ? "selected" : ""}`;
        if (sortMode === "zettel" && !searchQuery && !selectedTag && n.depth > 1) {
          item.style.paddingLeft = `${12 + Math.min(n.depth - 1, 4) * 14}px`;
        }

        const top = document.createElement("div");
        top.className = "note-item-top";
        if (n.id) {
          const badge = document.createElement("span");
          badge.className = "zettel-id";
          badge.textContent = n.id;
          top.append(badge);
        }
        const titleEl = document.createElement("span");
        titleEl.className = "note-item-title";
        titleEl.setAttribute("dir", "auto");
        titleEl.textContent = n.title;
        top.append(titleEl);
        if (n.dirty) {
          const dot = document.createElement("span");
          dot.className = "unsynced-dot";
          dot.title = "Modified locally (unsynced)";
          top.append(dot);
        }

        item.append(top);

        if (n.snippet) {
          const snip = document.createElement("div");
          snip.className = "note-item-snippet";
          snip.setAttribute("dir", "auto");
          snip.textContent = n.snippet;
          item.append(snip);
        }

        const foot = document.createElement("div");
        foot.className = "note-item-foot";
        if (n.modified) {
          const d = document.createElement("span");
          d.textContent = n.modified.split(" ")[0];
          foot.append(d);
        }
        for (const t of n.tags.slice(0, 3)) {
          const mt = document.createElement("span");
          mt.className = "mini-tag";
          mt.textContent = `#${t}`;
          foot.append(mt);
        }
        if (foot.childElementCount) item.append(foot);

        item.onclick = () => selectNote(n.path);
        listEl.append(item);
      }
    };

    drawList();
    sidebar.append(head, listEl);

    // ---- RIGHT NOTE PANE ----
    const pane = document.createElement("section");
    pane.className = "note-pane";

    const active = allNotes.find((n) => n.path === selectedPath);
    if (!active) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.innerHTML = `<h3>Your Zettelkasten, Apple Notes calm</h3><p style="max-width:360px;margin:0;">Select a note on the left, create a new folgezettel note, or open Sync to pull your <code>notes_hub</code> repository.</p>`;
      const row = document.createElement("div");
      row.style.display = "flex";
      row.style.gap = "8px";
      const b1 = document.createElement("button");
      b1.className = "btn btn-primary";
      b1.textContent = "＋ New Note";
      b1.onclick = openNewNoteFlow;
      const b2 = document.createElement("button");
      b2.className = "btn";
      b2.textContent = "Sync / Connect Repo";
      b2.onclick = () => app.openSync();
      row.append(b1, b2);
      empty.append(row);
      pane.append(empty);
    } else {
      renderActiveNote(pane, active, allNotes);
    }

    layout.append(sidebar, pane);
    container.innerHTML = "";
    container.append(layout);
  }

  function renderActiveNote(pane, note, allNotes) {
    const toolbar = document.createElement("div");
    toolbar.className = "note-toolbar";

    const left = document.createElement("div");
    left.className = "note-toolbar-left";
    if (note.id) {
      const idPill = document.createElement("span");
      idPill.className = "zettel-id";
      idPill.textContent = note.id;
      left.append(idPill);
    }
    const fileLabel = document.createElement("span");
    fileLabel.style.fontSize = "12px";
    fileLabel.style.color = "var(--muted)";
    fileLabel.style.fontFamily = "var(--font-mono)";
    fileLabel.textContent = note.dirty ? "Edited locally · unsynced" : "Synced";
    left.append(fileLabel);

    const right = document.createElement("div");
    right.className = "note-toolbar-right";

    const toggleEditBtn = document.createElement("button");
    toggleEditBtn.className = `btn btn-sm ${editMode ? "btn-primary" : ""}`;
    toggleEditBtn.textContent = editMode ? "Done" : "Edit";
    toggleEditBtn.onclick = async () => {
      await flushPendingSave();
      editMode = !editMode;
      if (!editMode) rawMode = false;
      app.render();
    };

    const rawBtn = document.createElement("button");
    rawBtn.className = `btn btn-sm ${rawMode ? "btn-primary" : ""}`;
    rawBtn.textContent = "Raw";
    rawBtn.title = "Toggle raw Markdown + YAML source";
    rawBtn.onclick = async () => {
      await flushPendingSave();
      rawMode = !rawMode;
      editMode = rawMode;
      app.render();
    };

    const delBtn = document.createElement("button");
    delBtn.className = "icon-btn danger";
    delBtn.title = "Delete note locally";
    delBtn.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;
    delBtn.onclick = () => {
      openModal({
        title: "Delete Note Locally?",
        renderBody(b) {
          const p = document.createElement("p");
          p.style.margin = "0";
          p.textContent = `"${note.path}" will be removed locally and deleted on GitHub the next time you Sync.`;
          b.append(p);
        },
        renderFooter(f, close) {
          const c = document.createElement("button");
          c.className = "btn";
          c.textContent = "Cancel";
          c.onclick = close;
          const d = document.createElement("button");
          d.className = "btn btn-danger";
          d.textContent = "Delete";
          d.onclick = async () => {
            await app.deleteFile(note.path);
            selectedPath = null;
            mobileReading = false;
            close();
            app.render();
            showToast(`Deleted ${note.path} locally`, "ok");
          };
          f.append(c, d);
        },
      });
    };

    right.append(toggleEditBtn, rawBtn, delBtn);
    toolbar.append(left, right);

    const scroll = document.createElement("div");
    scroll.className = "note-scroll";

    const sheet = document.createElement("article");
    sheet.className = "note-sheet";

    // Subtle Apple Notes top timestamp bar
    const metaBar = document.createElement("div");
    metaBar.className = "note-meta-bar";
    const metaParts = [];
    if (note.created) metaParts.push(`Created ${note.created}`);
    if (note.modified) metaParts.push(`Modified ${note.modified}`);
    metaBar.textContent = metaParts.join("  ·  ") || note.path;
    sheet.append(metaBar);

    const scheduleSave = (newContent) => {
      pendingSave = { path: note.path, content: newContent };
      clearTimeout(saveTimer);
      saveTimer = setTimeout(async () => {
        await flushPendingSave();
        fileLabel.textContent = "Edited locally · unsynced";
      }, 220);
    };

    if (rawMode) {
      const area = document.createElement("textarea");
      area.className = "note-editor-area mono";
      area.value = note.content;
      const autoGrow = () => {
        area.style.height = "auto";
        area.style.height = Math.max(420, area.scrollHeight + 40) + "px";
      };
      area.addEventListener("input", () => {
        autoGrow();
        scheduleSave(touchModifiedField(area.value));
      });
      sheet.append(area);
      setTimeout(autoGrow, 0);
    } else {
      // Editable Title (Apple Notes style)
      const titleInput = document.createElement("input");
      titleInput.className = "note-title-input";
      titleInput.value = note.title;
      titleInput.placeholder = "Title";
      titleInput.setAttribute("dir", "auto");
      titleInput.addEventListener("change", async () => {
        const nextTitle = titleInput.value.trim();
        if (!nextTitle || nextTitle === note.title) return;
        const nextFm = { ...note.fm, title: nextTitle };
        let nextBody = note.body;
        if (/^# .*/m.test(nextBody)) {
          nextBody = nextBody.replace(/^# .*$/m, `# ${nextTitle}`);
        }
        const nextContent = buildNoteContent(nextFm, nextBody);
        await app.saveFile(note.path, nextContent);
        app.render();
      });
      sheet.append(titleInput);

      // Interactive Tag Chips
      const tagsRow = document.createElement("div");
      tagsRow.className = "note-tags-row";
      for (const tag of note.tags) {
        const pill = document.createElement("span");
        pill.className = "tag-pill";
        const label = document.createElement("span");
        label.textContent = `#${tag}`;
        const rm = document.createElement("button");
        rm.textContent = "×";
        rm.title = `Remove #${tag}`;
        rm.onclick = async () => {
          const nextFm = { ...note.fm, tags: note.tags.filter((t) => t !== tag) };
          await app.saveFile(note.path, buildNoteContent(nextFm, note.body));
          app.render();
        };
        pill.append(label, rm);
        tagsRow.append(pill);
      }
      const addTagBtn = document.createElement("button");
      addTagBtn.className = "add-tag-btn";
      addTagBtn.textContent = "+ tag";
      addTagBtn.onclick = () => {
        const vaultTags = allTags(allNotes).filter((t) => !note.tags.includes(t));
        openModal({
          title: "Add Tag",
          renderBody(b, close) {
            const inp = document.createElement("input");
            inp.className = "input";
            inp.placeholder = "Type a tag name…";
            const addAndClose = async (raw) => {
              const clean = raw.trim().replace(/^#/, "");
              if (!clean || note.tags.includes(clean)) return close();
              const nextFm = { ...note.fm, tags: [...note.tags, clean] };
              await app.saveFile(note.path, buildNoteContent(nextFm, note.body));
              close();
              app.render();
            };
            inp.addEventListener("keydown", (e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addAndClose(inp.value);
              }
            });
            b.append(inp);
            if (vaultTags.length) {
              const chips = document.createElement("div");
              chips.className = "chip-wrap";
              for (const vt of vaultTags) {
                const ch = document.createElement("button");
                ch.className = "chip";
                ch.textContent = `#${vt}`;
                ch.onclick = () => addAndClose(vt);
                chips.append(ch);
              }
              b.append(chips);
            }
            setTimeout(() => inp.focus(), 20);
          },
        });
      };
      tagsRow.append(addTagBtn);
      sheet.append(tagsRow);

      if (editMode) {
        renderBodyEditor(sheet, note, allNotes, scheduleSave);
      } else {
        renderFormattedBody(sheet, note, allNotes);
      }
    }

    // Backlinks section
    const bls = findBacklinks(allNotes, note);
    if (bls.length) {
      const box = document.createElement("div");
      box.className = "backlinks-box";
      box.innerHTML = `<div class="backlinks-title">Backlinks (${bls.length})</div>`;
      const grid = document.createElement("div");
      grid.className = "backlinks-grid";
      for (const b of bls) {
        const card = document.createElement("button");
        card.className = "backlink-card";
        card.innerHTML = `${b.id ? `<span class="zettel-id">${b.id}</span>` : ""}<span></span>`;
        card.lastElementChild.textContent = b.title;
        card.onclick = () => selectNote(b.path);
        grid.append(card);
      }
      box.append(grid);
      sheet.append(box);
    }

    scroll.append(sheet);
    pane.append(toolbar, scroll);
  }

  function renderFormattedBody(sheet, note, allNotes) {
    const div = document.createElement("div");
    div.className = "note-rendered";
    const html = renderMarkdown(note.body, allNotes, { skipFirstH1: true });
    div.innerHTML = html || `<p style="color:var(--muted);">Empty note — tap Edit or double-tap here to start writing…</p>`;

    // Interactive checkboxes toggle directly in source!
    div.addEventListener("change", async (e) => {
      const cb = e.target.closest("input.md-check");
      if (!cb) return;
      const lineIdx = Number(cb.dataset.line);
      const nextBody = toggleCheckboxInBody(note.body, lineIdx);
      const nextContent = buildNoteContent(note.fm, nextBody);
      await app.saveFile(note.path, nextContent);
      app.render();
    });

    // Clickable [[wikilinks]]
    div.addEventListener("click", (e) => {
      const link = e.target.closest("a.wikilink");
      if (!link) return;
      e.preventDefault();
      const target = link.dataset.wikilink;
      const hit = lookupWikilink(allNotes, target);
      if (hit) {
        selectNote(hit.path);
      } else {
        showToast(`No note found for [[${target}]]`, "err");
      }
    });

    // Double-click anywhere in body to start editing smoothly
    div.addEventListener("dblclick", (e) => {
      if (e.target.closest("a, input")) return;
      editMode = true;
      app.render();
    });

    sheet.append(div);
  }

  function renderBodyEditor(sheet, note, allNotes, scheduleSave) {
    const wrap = document.createElement("div");
    wrap.className = "editor-wrap";

    const bar = document.createElement("div");
    bar.className = "format-bar";

    const area = document.createElement("textarea");
    area.className = "note-editor-area";
    area.value = note.body;
    area.placeholder = "Write your note…";

    const autoGrow = () => {
      area.style.height = "auto";
      area.style.height = Math.max(380, area.scrollHeight + 48) + "px";
    };

    const emitSave = () => {
      autoGrow();
      const nextContent = buildNoteContent(note.fm, area.value);
      scheduleSave(nextContent);
    };

    const insertWrap = (before, after = "") => {
      const start = area.selectionStart;
      const end = area.selectionEnd;
      const sel = area.value.slice(start, end);
      const next = area.value.slice(0, start) + before + sel + after + area.value.slice(end);
      area.value = next;
      area.focus();
      area.setSelectionRange(start + before.length, start + before.length + sel.length);
      emitSave();
    };

    const insertLinePrefix = (prefix) => {
      const start = area.selectionStart;
      const lineStart = area.value.lastIndexOf("\n", start - 1) + 1;
      area.value = area.value.slice(0, lineStart) + prefix + area.value.slice(lineStart);
      area.focus();
      area.setSelectionRange(start + prefix.length, start + prefix.length);
      emitSave();
    };

    const buttons = [
      { label: "H2", fn: () => insertLinePrefix("## ") },
      { label: "H3", fn: () => insertLinePrefix("### ") },
      { label: "B", fn: () => insertWrap("**", "**") },
      { label: "I", fn: () => insertWrap("*", "*") },
      { label: "☑", fn: () => insertLinePrefix("- [ ] ") },
      { label: "• List", fn: () => insertLinePrefix("- ") },
      {
        label: "[[Link]]",
        fn: () =>
          openInsertLinkModal(allNotes, (picked) => {
            insertWrap(`[[${picked.name}]]`);
          }),
      },
      { label: "Quote", fn: () => insertLinePrefix("> ") },
      { label: "Code", fn: () => insertWrap("`", "`") },
    ];

    for (const b of buttons) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "fmt-btn";
      el.textContent = b.label;
      el.onmousedown = (e) => e.preventDefault(); // preserve textarea selection
      el.onclick = b.fn;
      bar.append(el);
    }

    // Smart Enter continuation for checklists & bullets (feels great on mobile!)
    area.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        const pos = area.selectionStart;
        const lineStart = area.value.lastIndexOf("\n", pos - 1) + 1;
        const curLine = area.value.slice(lineStart, pos);
        const m = curLine.match(/^(\s*(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+))(.*)$/);
        if (m) {
          e.preventDefault();
          const prefix = m[1].replace(/\[[xX]\]/, "[ ]");
          if (!m[2].trim()) {
            // Empty bullet -> exit list cleanly
            area.value = area.value.slice(0, lineStart) + area.value.slice(pos);
            area.setSelectionRange(lineStart, lineStart);
          } else {
            area.value = area.value.slice(0, pos) + "\n" + prefix + area.value.slice(area.selectionEnd);
            const nextPos = pos + 1 + prefix.length;
            area.setSelectionRange(nextPos, nextPos);
          }
          emitSave();
        }
      }
    });

    area.addEventListener("input", emitSave);
    wrap.append(bar, area);
    sheet.append(wrap);
    setTimeout(() => {
      autoGrow();
      area.focus();
    }, 10);
  }

  return {
    render,
    openNewNoteFlow,
    selectNote,
  };
}
