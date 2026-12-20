// Reusable minimalist modal, toast, Quick Capture, New Zettel (<leader>nn), and [[Link]] picker.

import {
  DEFAULT_TAGS,
  allTags,
  filterNotes,
  nextChild,
  nextSibling,
  nextTop,
  noteFilename,
  noteTemplate,
  segments,
  validateCustomId,
} from "../zettel.js";

let modalBackHook = null;

export function setModalBackHook(hook) {
  modalBackHook = hook;
}

export function showToast(message, kind = "", { actionLabel = null, onAction = null, duration = 2600 } = {}) {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  const span = document.createElement("span");
  span.textContent = message;
  el.append(span);

  if (actionLabel && onAction) {
    el.style.pointerEvents = "auto";
    el.style.display = "inline-flex";
    el.style.alignItems = "center";
    el.style.gap = "10px";
    const btn = document.createElement("button");
    btn.className = "btn btn-sm btn-primary";
    btn.textContent = actionLabel;
    btn.onclick = () => {
      el.remove();
      onAction();
    };
    el.append(btn);
  }

  root.appendChild(el);
  if (duration > 0) {
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s";
      setTimeout(() => el.remove(), 260);
    }, duration);
  }
}

export function openModal({ title, renderBody, renderFooter, onClose }) {
  const root = document.getElementById("modal-root");
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";

  const card = document.createElement("div");
  card.className = "modal-card";

  const head = document.createElement("div");
  head.className = "modal-head";
  const h3 = document.createElement("h3");
  h3.textContent = title;
  const closeBtn = document.createElement("button");
  closeBtn.className = "icon-btn";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
  head.append(h3, closeBtn);

  const body = document.createElement("div");
  body.className = "modal-body";

  const foot = document.createElement("div");
  foot.className = "modal-foot";

  card.append(head, body);
  if (renderFooter) card.append(foot);
  backdrop.append(card);
  root.append(backdrop);

  const modalId = `modal:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;
  let closed = false;

  const close = ({ fromPop = false } = {}) => {
    if (closed) return;
    closed = true;
    window.removeEventListener("keydown", onKey);
    if (!fromPop && modalBackHook) modalBackHook.pop(modalId);
    backdrop.remove();
    if (onClose) onClose();
  };

  if (modalBackHook) {
    modalBackHook.push(modalId, () => close({ fromPop: true }));
  }

  const onKey = (e) => {
    if (e.key === "Escape") close();
  };
  window.addEventListener("keydown", onKey);
  closeBtn.addEventListener("click", () => close());
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  if (renderBody) renderBody(body, () => close(), { setTitle: (t) => (h3.textContent = t), foot });
  if (renderFooter) renderFooter(foot, () => close());

  return { close, body, foot };
}

/**
 * 1:1 with zettel.nvim <leader>nc: capture fleeting thought to end of 0-inbox.md.
 */
export function openCaptureModal(onSubmit) {
  let input;
  openModal({
    title: "Quick Capture → Inbox",
    renderBody(body, close) {
      const label = document.createElement("label");
      label.className = "field-label";
      label.textContent = "Appends a timestamped bullet to 0-inbox.md locally";
      input = document.createElement("textarea");
      input.className = "textarea";
      input.rows = 3;
      input.placeholder = "Capture a fleeting thought…";
      input.setAttribute("dir", "auto");
      input.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
          e.preventDefault();
          const val = input.value.trim();
          if (val) {
            onSubmit(val);
            close();
          }
        }
      });
      body.append(label, input);
      setTimeout(() => input.focus(), 20);
    },
    renderFooter(foot, close) {
      const cancel = document.createElement("button");
      cancel.className = "btn";
      cancel.textContent = "Cancel";
      cancel.onclick = close;

      const save = document.createElement("button");
      save.className = "btn btn-primary";
      save.textContent = "Capture";
      save.onclick = () => {
        const val = input.value.trim();
        if (!val) return;
        onSubmit(val);
        close();
      };
      foot.append(cancel, save);
    },
  });
}

/**
 * 1:1 with zettel.nvim <leader>nn:
 * Step 1: Pick next top-level ID, or pick an existing note to continue/branch, or enter custom ID.
 * Step 2: Multi-select existing tags or type comma-separated new tags (fallback: common).
 * Step 3: Enter title -> creates <id>-<title>.md with exact zettel template.
 */
export function openNewZettelModal(notes, onCreate) {
  const ids = notes.filter((n) => n.id).map((n) => n.id);
  const topId = nextTop(ids);
  const existingTags = allTags(notes);

  let step = 1; // 1 = index, 1.5 = relation for picked note, 2 = tags & title
  let pickedNote = null;
  let chosenId = topId;
  const chosenTags = new Set();

  openModal({
    title: `New Zettel (next: ${topId})`,
    renderBody(body, close, { setTitle, foot }) {
      const renderStep = () => {
        body.innerHTML = "";
        foot.innerHTML = "";

        if (step === 1) {
          setTitle(`New Note · Step 1: Index (next: ${topId})`);

          const hint = document.createElement("div");
          hint.className = "field-label";
          hint.textContent = "Pick next top-level note, choose a note to continue/branch off, or type a custom free ID:";

          const qInput = document.createElement("input");
          qInput.className = "input";
          qInput.placeholder = "Type an ID prefix (e.g. 1a) or filter by title…";

          const customRow = document.createElement("div");
          customRow.className = "hidden";
          const customBtn = document.createElement("button");
          customBtn.className = "btn btn-sm btn-primary";
          customRow.append(customBtn);

          const errLine = document.createElement("div");
          errLine.style.fontSize = "12px";
          errLine.style.color = "var(--c-red)";

          const list = document.createElement("div");
          list.className = "picker-list";

          const drawList = () => {
            const q = qInput.value.trim();
            list.innerHTML = "";
            errLine.textContent = "";

            // Pinned top-level row (always visible when empty or matches)
            if (!q || topId.startsWith(q)) {
              const topBtn = document.createElement("button");
              topBtn.className = "picker-opt active";
              topBtn.innerHTML = `<span class="zettel-id">${topId}</span><span>＋ new top-level note</span>`;
              topBtn.onclick = () => {
                chosenId = topId;
                step = 2;
                renderStep();
              };
              list.append(topBtn);
            }

            // Custom ID option when user typed a valid folgezettel ID
            if (q && segments(q)) {
              const check = validateCustomId(q, notes);
              if (check.ok) {
                customRow.classList.remove("hidden");
                customBtn.textContent = `Use custom ID "${q}"`;
                customBtn.onclick = () => {
                  chosenId = q;
                  step = 2;
                  renderStep();
                };
              } else {
                customRow.classList.add("hidden");
              }
            } else {
              customRow.classList.add("hidden");
            }

            const matches = filterNotes(
              notes.filter((n) => n.id),
              q
            );
            for (const n of matches) {
              const btn = document.createElement("button");
              btn.className = "picker-opt";
              btn.innerHTML = `<span class="zettel-id">${n.id}</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span>`;
              btn.lastElementChild.textContent = n.title;
              btn.onclick = () => {
                pickedNote = n;
                step = 1.5;
                renderStep();
              };
              list.append(btn);
            }
          };

          qInput.addEventListener("input", drawList);
          qInput.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const q = qInput.value.trim();
              if (!q) {
                chosenId = topId;
                step = 2;
                renderStep();
                return;
              }
              const first = list.querySelector(".picker-opt");
              if (first) {
                first.click();
              } else {
                const check = validateCustomId(q, notes);
                if (check.ok) {
                  chosenId = q;
                  step = 2;
                  renderStep();
                } else {
                  errLine.textContent = check.error;
                }
              }
            }
          });

          drawList();
          body.append(hint, qInput, customRow, errLine, list);

          const cancel = document.createElement("button");
          cancel.className = "btn";
          cancel.textContent = "Cancel";
          cancel.onclick = close;
          foot.append(cancel);

          setTimeout(() => qInput.focus(), 20);
          return;
        }

        if (step === 1.5 && pickedNote) {
          const sib = nextSibling(pickedNote.id, ids);
          const chi = nextChild(pickedNote.id, ids);
          setTitle(`Place relative to ${pickedNote.id} — ${pickedNote.title}`);

          const list = document.createElement("div");
          list.className = "picker-list";

          const sibBtn = document.createElement("button");
          sibBtn.className = "picker-opt active";
          sibBtn.innerHTML = `<span class="zettel-id">${sib}</span><span>Continue after <strong>${pickedNote.id}</strong> (sibling)</span>`;
          sibBtn.onclick = () => {
            chosenId = sib;
            step = 2;
            renderStep();
          };

          const chiBtn = document.createElement("button");
          chiBtn.className = "picker-opt";
          chiBtn.innerHTML = `<span class="zettel-id">${chi}</span><span>Branch off <strong>${pickedNote.id}</strong> (child)</span>`;
          chiBtn.onclick = () => {
            chosenId = chi;
            step = 2;
            renderStep();
          };

          list.append(sibBtn, chiBtn);
          body.append(list);

          const back = document.createElement("button");
          back.className = "btn";
          back.textContent = "← Back";
          back.onclick = () => {
            step = 1;
            renderStep();
          };
          foot.append(back);
          return;
        }

        // Step 2: Tags + Title (matches finish_new_note in zettel.nvim)
        setTitle(`New Note · ${chosenId}`);

        const tagLabel = document.createElement("label");
        tagLabel.className = "field-label";
        tagLabel.textContent = "Tags (tap existing tags or type new comma-separated tags; empty → common)";

        const tagChips = document.createElement("div");
        tagChips.className = "chip-wrap";
        const renderTagChips = () => {
          tagChips.innerHTML = "";
          for (const t of existingTags) {
            const c = document.createElement("button");
            c.type = "button";
            c.className = `chip ${chosenTags.has(t) ? "active" : ""}`;
            c.textContent = `#${t}`;
            c.onclick = () => {
              if (chosenTags.has(t)) chosenTags.delete(t);
              else chosenTags.add(t);
              renderTagChips();
            };
            tagChips.append(c);
          }
        };
        renderTagChips();

        const extraTags = document.createElement("input");
        extraTags.className = "input";
        extraTags.placeholder = "New tags (optional, comma-separated)…";

        const titleLabel = document.createElement("label");
        titleLabel.className = "field-label";
        titleLabel.textContent = `Title for ${chosenId}`;

        const titleInput = document.createElement("input");
        titleInput.className = "input";
        titleInput.placeholder = "Note title…";
        titleInput.setAttribute("dir", "auto");

        const preview = document.createElement("div");
        preview.style.fontSize = "12px";
        preview.style.fontFamily = "var(--font-mono)";
        preview.style.color = "var(--muted)";
        const updatePreview = () => {
          const t = titleInput.value.trim() || "<title>";
          preview.textContent = `File: ${noteFilename(chosenId, t)}`;
        };
        titleInput.addEventListener("input", updatePreview);
        updatePreview();

        const submit = () => {
          const title = titleInput.value.trim();
          if (!title) {
            titleInput.focus();
            return;
          }
          const finalTags = Array.from(chosenTags);
          for (const raw of extraTags.value.split(",")) {
            const clean = raw.trim().replace(/^#/, "");
            if (clean && !finalTags.includes(clean)) finalTags.push(clean);
          }
          const tags = finalTags.length ? finalTags : [...DEFAULT_TAGS];
          const path = noteFilename(chosenId, title);
          const content = noteTemplate(chosenId, title, tags);
          onCreate({ path, content, id: chosenId, title, tags });
          close();
        };

        titleInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        });

        body.append(tagLabel, tagChips, extraTags, titleLabel, titleInput, preview);

        const back = document.createElement("button");
        back.className = "btn";
        back.textContent = "← Index";
        back.onclick = () => {
          step = 1;
          renderStep();
        };

        const createBtn = document.createElement("button");
        createBtn.className = "btn btn-primary";
        createBtn.textContent = "Create Note";
        createBtn.onclick = submit;
        foot.append(back, createBtn);

        setTimeout(() => titleInput.focus(), 20);
      };

      renderStep();
    },
    renderFooter() {},
  });
}

/**
 * 1:1 with zettel.nvim <leader>nl: pick a note and insert [[name]].
 */
export function openInsertLinkModal(notes, onPick) {
  openModal({
    title: "Insert [[wikilink]]",
    renderBody(body, close) {
      const qInput = document.createElement("input");
      qInput.className = "input";
      qInput.placeholder = "Filter by ID or title…";

      const list = document.createElement("div");
      list.className = "picker-list";

      const draw = () => {
        list.innerHTML = "";
        for (const n of filterNotes(notes, qInput.value)) {
          const btn = document.createElement("button");
          btn.className = "picker-opt";
          btn.innerHTML = `<span class="zettel-id">${n.id || "·"}</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span>`;
          btn.lastElementChild.textContent = n.title;
          btn.onclick = () => {
            onPick(n);
            close();
          };
          list.append(btn);
        }
      };

      qInput.addEventListener("input", draw);
      qInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const first = list.querySelector(".picker-opt");
          if (first) first.click();
        }
      });

      draw();
      body.append(qInput, list);
      setTimeout(() => qInput.focus(), 20);
    },
  });
}
