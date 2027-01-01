// Apple Notes split view + Zettelkasten parity (<leader>nn, <leader>nl, backlinks, RTL, checklists).

import {
  allTags,
  filterNotes,
  findBacklinks,
  lookupWikilink,
  parseNoteFile,
  replaceBodyPreservingFrontmatter,
  sortNotesFolgezettel,
  sortNotesRecent,
  touchModifiedField,
  updateFrontmatterFields,
} from "../zettel.js";
import { renderMarkdown, toggleCheckboxInBody } from "../markdown.js";
import { icon, setIcon } from "./icons.js";
import { openInsertLinkModal, openModal, openNewZettelModal, showToast } from "./modals.js";
import {
  countTags,
  createTagFilter,
  matchesTagFilter,
  openTagFilterModal,
  pruneTagFilter,
  renderActiveTags,
  tagFilterLabel,
} from "./tagFilter.js";

export function createNotesView(app) {
  let selectedPath = null;
  let searchQuery = "";
  const tagFilter = createTagFilter();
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
    const wasReading = mobileReading;
    selectedPath = path;
    editMode = enterEdit;
    rawMode = false;
    mobileReading = true;
    if (!wasReading && window.innerWidth <= 820 && app.pushBackHandler) {
      app.pushBackHandler("note", () => backToList({ fromPop: true }));
    }
    app.render();
  }

  async function backToList({ fromPop = false } = {}) {
    await flushPendingSave();
    if (!fromPop && mobileReading && app.popBackHandler) {
      app.popBackHandler("note");
    }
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
      await selectNote(path, { enterEdit: true });
      showToast(`Created ${path} (saved locally)`, "ok");
    });
  }

  function render(container) {
    const allNotes = getNotes();
    pruneTagFilter(tagFilter, allTags(allNotes));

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
    searchBox.innerHTML = icon("search");
    const searchInput = document.createElement("input");
    searchInput.placeholder = "Search";
    searchInput.value = searchQuery;
    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value;
      drawList();
    });
    searchBox.append(searchInput);

    const tagFilterBtn = document.createElement("button");
    tagFilterBtn.className = `tag-filter-trigger ${tagFilter.tags.size ? "active" : ""}`;
    tagFilterBtn.title = "Filter notes by one or multiple tags";
    tagFilterBtn.textContent = tagFilterLabel(tagFilter);
    tagFilterBtn.onclick = () =>
      openTagFilterModal({
        counts: countTags(allNotes.map((n) => n.tags)),
        filter: tagFilter,
        allLabel: "Show All Notes",
        onApply: () => app.render(),
      });

    searchRow.append(searchBox, tagFilterBtn);
    head.append(searchRow);

    const activeTags = renderActiveTags(tagFilter, () => app.render());
    if (activeTags) head.append(activeTags);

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

    head.append(metaRow);

    const listEl = document.createElement("div");
    listEl.className = "notes-list";

    const drawList = () => {
      listEl.innerHTML = "";
      const visible = filterNotes(
        allNotes.filter((n) => matchesTagFilter(n.tags, tagFilter)),
        searchQuery
      );

      countSpan.textContent = `${visible.length} note${visible.length === 1 ? "" : "s"}`;

      if (!visible.length) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.innerHTML = `<span>${allNotes.length ? "No matching notes" : "No notes loaded yet"}</span>`;
        if (!allNotes.length) {
          const btn = document.createElement("button");
          btn.className = "btn btn-primary btn-sm";
          btn.textContent = "Sync from GitHub";
          btn.onclick = () => app.syncNow();
          empty.append(btn);
        }
        listEl.append(empty);
        return;
      }

      for (const n of visible) {
        const item = document.createElement("button");
        item.className = `note-item ${n.path === selectedPath ? "selected" : ""}`;
        if (sortMode === "zettel" && !searchQuery && !tagFilter.tags.size && n.depth > 1) {
          item.style.paddingLeft = `${12 + Math.min(n.depth - 1, 4) * 16}px`;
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
      empty.innerHTML = `<h3>No note open</h3><p style="max-width:360px;margin:0;">Select a note on the left, create a new folgezettel note, or open Sync to pull your <code>notes_hub</code> repository.</p>`;
      const row = document.createElement("div");
      row.style.display = "flex";
      row.style.gap = "8px";
      const b1 = document.createElement("button");
      b1.className = "btn btn-primary";
      b1.textContent = "+ New Note";
      b1.onclick = openNewNoteFlow;
      const b2 = document.createElement("button");
      b2.className = "btn";
      b2.textContent = "Sync from GitHub";
      b2.onclick = () => app.syncNow();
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
    fileLabel.style.color = "var(--muted)";
    fileLabel.textContent = note.dirty ? "Unsynced" : "Synced";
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
    setIcon(delBtn, "trash", "Delete note");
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
    scroll.dataset.scrollKey = note.path;

    const sheet = document.createElement("article");
    sheet.className = "note-sheet";

    // Timestamps
    const metaBar = document.createElement("div");
    metaBar.className = "note-meta-bar";
    const metaParts = [];
    if (note.created) metaParts.push(`Created ${note.created}`);
    if (note.modified) metaParts.push(`Modified ${note.modified}`);
    metaBar.textContent = metaParts.join("\n") || note.path;
    sheet.append(metaBar);

    const scheduleSave = (newContent) => {
      pendingSave = { path: note.path, content: newContent };
      clearTimeout(saveTimer);
      saveTimer = setTimeout(async () => {
        await flushPendingSave();
        const latest = app.state.files.find((f) => f.path === note.path);
        fileLabel.textContent = latest && latest.dirty ? "Unsynced" : "Synced";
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
      const getLatestNote = () => {
        const rec = app.state.files.find((f) => f.path === note.path);
        return rec ? parseNoteFile(rec) : note;
      };

      // Editable title
      const titleInput = document.createElement("input");
      titleInput.className = "note-title-input";
      titleInput.value = note.title;
      titleInput.placeholder = "Title";
      titleInput.setAttribute("dir", "auto");
      titleInput.addEventListener("change", async () => {
        await flushPendingSave();
        const cur = getLatestNote();
        const nextTitle = titleInput.value.trim();
        if (!nextTitle || nextTitle === cur.title) return;
        let nextContent = cur.content;
        if (/^# .*/m.test(cur.body)) {
          nextContent = replaceBodyPreservingFrontmatter(cur.content, cur.body.replace(/^# .*$/m, `# ${nextTitle}`));
        }
        nextContent = updateFrontmatterFields(nextContent, { title: nextTitle });
        await app.saveFile(cur.path, nextContent);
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
          await flushPendingSave();
          const cur = getLatestNote();
          const tags = cur.tags.filter((t) => t !== tag);
          await app.saveFile(cur.path, updateFrontmatterFields(cur.content, { tags }));
          app.render();
        };
        pill.append(label, rm);
        tagsRow.append(pill);
      }
      const addTagBtn = document.createElement("button");
      addTagBtn.className = "add-tag-btn";
      addTagBtn.textContent = "+ Tag";
      addTagBtn.onclick = () => {
        const vaultTags = allTags(allNotes).filter((t) => !note.tags.includes(t));
        openModal({
          title: "Add Tag",
          renderBody(b, close) {
            const inp = document.createElement("input");
            inp.className = "input";
            inp.placeholder = "Type a tag name…";
            const addAndClose = async (raw) => {
              await flushPendingSave();
              const cur = getLatestNote();
              const clean = raw.trim().replace(/^#/, "");
              if (!clean || cur.tags.includes(clean)) return close();
              const tags = [...cur.tags, clean];
              await app.saveFile(cur.path, updateFrontmatterFields(cur.content, { tags }));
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
    div.innerHTML = html || `<p style="color:var(--muted);">Empty note. Tap Edit or double-tap here to start writing.</p>`;

    // Interactive checkboxes toggle directly in source!
    div.addEventListener("change", async (e) => {
      const cb = e.target.closest("input.md-check");
      if (!cb) return;
      const lineIdx = Number(cb.dataset.line);
      const nextBody = toggleCheckboxInBody(note.body, lineIdx);
      const nextContent = replaceBodyPreservingFrontmatter(note.content, nextBody);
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
      const nextContent = replaceBodyPreservingFrontmatter(note.content, area.value);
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
      { label: "☐", fn: () => insertLinePrefix("- [ ] ") },
      { label: "List", fn: () => insertLinePrefix("- ") },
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
    flushPendingSave,
    getSelectedPath: () => selectedPath,
  };
}
