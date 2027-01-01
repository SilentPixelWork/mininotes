// "Only show these tags" filter, shared by the notes list and the tasks view.

import { openModal } from "./modals.js";

export function createTagFilter() {
  return { tags: new Set(), mode: "any" }; // mode: "any" (OR) | "all" (AND)
}

export function matchesTagFilter(itemTags, filter) {
  if (!filter.tags.size) return true;
  const wanted = [...filter.tags];
  return filter.mode === "all" ? wanted.every((t) => itemTags.includes(t)) : wanted.some((t) => itemTags.includes(t));
}

/** Forget selected tags that no longer exist, so a filter can't get stuck on nothing. */
export function pruneTagFilter(filter, existingTags) {
  const valid = new Set(existingTags);
  for (const t of [...filter.tags]) if (!valid.has(t)) filter.tags.delete(t);
}

export function countTags(tagLists) {
  const counts = new Map();
  for (const tags of tagLists) for (const t of tags) counts.set(t, (counts.get(t) || 0) + 1);
  return counts;
}

export function tagFilterLabel(filter) {
  return filter.tags.size ? `Tags (${filter.tags.size})` : "Tags";
}

/** Row of the selected tags; a tap removes one. null when nothing is filtered. */
export function renderActiveTags(filter, onChange) {
  if (!filter.tags.size) return null;
  const row = document.createElement("div");
  row.className = "chip-wrap";
  const add = (text, title, cls, onclick) => {
    const b = document.createElement("button");
    b.className = cls;
    b.textContent = text;
    b.title = title;
    b.onclick = () => {
      onclick();
      onChange();
    };
    row.append(b);
  };
  for (const t of filter.tags) add(`#${t} ×`, `Remove #${t} filter`, "chip active", () => filter.tags.delete(t));
  if (filter.tags.size > 1) add("Clear", "Remove the tag filter", "chip", () => filter.tags.clear());
  return row;
}

/** `counts`: Map of tag -> how many items carry it. `onApply` runs after `filter` was updated. */
export function openTagFilterModal({ counts, filter, allLabel, onApply }) {
  const tags = [...counts.keys()].sort((a, b) => a.localeCompare(b));
  const draft = new Set(filter.tags);
  let draftMode = filter.mode;

  openModal({
    title: "Filter by Tags",
    renderBody(body, close, { foot }) {
      if (!tags.length) {
        const empty = document.createElement("div");
        empty.style.color = "var(--muted)";
        empty.textContent = "No tags here yet.";
        body.append(empty);
        return;
      }

      const modeRow = document.createElement("div");
      modeRow.style.display = "flex";
      modeRow.style.alignItems = "center";
      modeRow.style.justifyContent = "space-between";
      modeRow.style.gap = "8px";

      const hint = document.createElement("span");
      hint.className = "field-label";
      hint.style.margin = "0";
      hint.textContent = "Select one or multiple tags:";

      const modeToggle = document.createElement("div");
      modeToggle.className = "chip-wrap";
      modeToggle.style.flexWrap = "nowrap";
      const drawMode = () => {
        modeToggle.innerHTML = "";
        for (const [m, lbl] of [
          ["any", "Match any"],
          ["all", "Match all"],
        ]) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = `chip ${draftMode === m ? "active" : ""}`;
          b.textContent = lbl;
          b.onclick = () => {
            draftMode = m;
            drawMode();
          };
          modeToggle.append(b);
        }
      };
      drawMode();
      modeRow.append(hint, modeToggle);

      const list = document.createElement("div");
      list.className = "tag-filter-grid";

      const drawTags = () => {
        list.innerHTML = "";
        for (const t of tags) {
          const active = draft.has(t);
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = `tag-filter-item ${active ? "active" : ""}`;
          btn.innerHTML = `<span class="tag-check-box">${active ? "✓" : ""}</span><span class="tag-filter-name"></span><span class="tag-filter-count">${counts.get(t) || 0}</span>`;
          btn.querySelector(".tag-filter-name").textContent = `#${t}`;
          btn.onclick = () => {
            if (draft.has(t)) draft.delete(t);
            else draft.add(t);
            drawTags();
            updateApplyLabel();
          };
          list.append(btn);
        }
      };

      const clearBtn = document.createElement("button");
      clearBtn.className = "btn";
      clearBtn.textContent = "Clear";
      clearBtn.onclick = () => {
        draft.clear();
        drawTags();
        updateApplyLabel();
      };

      const applyBtn = document.createElement("button");
      applyBtn.className = "btn btn-primary";
      const updateApplyLabel = () => {
        applyBtn.textContent = draft.size ? `Apply (${draft.size})` : allLabel;
      };
      applyBtn.onclick = () => {
        filter.tags = new Set(draft);
        filter.mode = draftMode;
        close();
        onApply();
      };

      drawTags();
      updateApplyLabel();
      body.append(modeRow, list);
      foot.append(clearBtn, applyBtn);
    },
    renderFooter() {},
  });
}
