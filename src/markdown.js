// Clean, safe, Apple-Notes-style Markdown renderer with:
// - Interactive checkboxes bound to exact body line numbers
// - Clickable [[wikilinks]] resolved against the vault (no double-escaping)
// - Tables, code blocks, quotes, nested lists, smart bare URL linking
// - Per-block dir="auto" so Arabic & English/French coexist naturally

import { lookupWikilink } from "./zettel.js";

export function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInline(rawText, notes) {
  const tokens = [];
  const stash = (html) => {
    const idx = tokens.push(html) - 1;
    return `\u0000TOK${idx}\u0000`;
  };

  let s = String(rawText || "");

  // 1. Inline code spans (raw text escaped once)
  s = s.replace(/`([^`]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));

  // 2. [[wikilinks]] and [[target|alias]] resolved on raw text (avoids double-escaping & or ")
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_, raw) => {
    const pipe = raw.indexOf("|");
    const target = (pipe === -1 ? raw : raw.slice(0, pipe)).trim();
    const alias = pipe === -1 ? "" : raw.slice(pipe + 1).trim();
    const hit = lookupWikilink(notes || [], target);
    const label = alias || (hit ? hit.title : target);
    const cls = hit ? "wikilink" : "wikilink broken";
    const dest = hit ? escapeHtml(hit.path) : "";
    return stash(
      `<a href="#" class="${cls}" data-wikilink="${escapeHtml(target)}" data-path="${dest}">${escapeHtml(label)}</a>`
    );
  });

  // 3. Markdown links [label](https://...)
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) =>
    stash(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`)
  );

  // 4. Bare URLs — trim trailing sentence punctuation like .,;:!?
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<>]+)/g, (_, lead, rawUrl) => {
    let url = rawUrl;
    let trail = "";
    while (/[.,;:!?)\]]$/.test(url)) {
      if (url.endsWith(")") && (url.match(/\(/g) || []).length >= (url.match(/\)/g) || []).length) break;
      trail = url.slice(-1) + trail;
      url = url.slice(0, -1);
    }
    return `${lead}${stash(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`)}${trail}`;
  });

  // Escape remaining plain text once
  s = escapeHtml(s);

  // Bold, italic, strikethrough
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");

  // Restore protected HTML tokens
  s = s.replace(/\u0000TOK(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
  return s;
}

function isTableHeader(lines, i) {
  if (i + 1 >= lines.length) return false;
  if (!lines[i].includes("|")) return false;
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1]);
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/**
 * Render Markdown body to clean HTML while tagging each checklist line with data-line="<idx>".
 * Skips the very first `# Title` if `skipFirstH1` is true (since Apple Notes shows the title in the header).
 */
export function renderMarkdown(body, notes = [], { skipFirstH1 = true } = {}) {
  const lines = (body || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let skippedH1 = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (/^```/.test(line.trim())) {
      const lang = line.trim().slice(3).trim();
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        buf.push(escapeHtml(lines[i]));
        i++;
      }
      i++; // consume closing ```
      out.push(`<pre><code class="lang-${escapeHtml(lang)}">${buf.join("\n")}</code></pre>`);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    // Headings
    const hm = line.match(/^(#{1,6})\s+(.*)$/);
    if (hm) {
      const lvl = hm[1].length;
      if (lvl === 1 && skipFirstH1 && !skippedH1) {
        skippedH1 = true;
        i++;
        continue;
      }
      out.push(`<h${lvl} dir="auto">${renderInline(hm[2], notes)}</h${lvl}>`);
      i++;
      continue;
    }

    // Markdown Table
    if (isTableHeader(lines, i)) {
      const headers = splitTableRow(lines[i]);
      i += 2; // skip header + separator
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th dir="auto">${renderInline(h, notes)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map((r) => `<tr>${headers.map((_, c) => `<td dir="auto">${renderInline(r[c] || "", notes)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      out.push(`<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const qLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(`<blockquote dir="auto">${qLines.map((l) => renderInline(l, notes)).join("<br>")}</blockquote>`);
      continue;
    }

    // Unordered / Checklist / Ordered Lists (supports nested indentation cleanly)
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
      const listHtml = parseListBlock(lines, i, notes);
      out.push(listHtml.html);
      i = listHtml.nextIndex;
      continue;
    }

    // Paragraph (collect consecutive plain lines)
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i].trim()) &&
      !/^\s*(?:---|\*\*\*|___)\s*$/.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !isTableHeader(lines, i) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i])
    ) {
      pLines.push(renderInline(lines[i], notes));
      i++;
    }
    out.push(`<p dir="auto">${pLines.join("<br>")}</p>`);
  }

  return out.join("\n");
}

function parseListBlock(lines, startIdx, notes) {
  const items = [];
  let i = startIdx;
  while (i < lines.length) {
    const m = lines[i].match(/^(\s*)(?:([-*+])|(\d+)\.)\s+(.*)$/);
    if (!m) break;
    const indent = m[1].replace(/\t/g, "    ").length;
    const ordered = Boolean(m[3]);
    const rest = m[4];
    const check = rest.match(/^\[([ xX])\]\s*(.*)$/);
    items.push({
      line: i,
      indent,
      ordered,
      isCheck: Boolean(check),
      checked: check ? check[1] !== " " : false,
      text: check ? check[2] : rest,
    });
    i++;
  }

  const stack = [];
  const html = [];

  const openList = (ordered, indent) => {
    const tag = ordered ? "ol" : "ul";
    html.push(`<${tag}>`);
    stack.push({ tag, indent });
  };
  const closeList = () => {
    const top = stack.pop();
    if (top) html.push(`</${top.tag}>`);
  };

  for (const item of items) {
    if (!stack.length) {
      openList(item.ordered, item.indent);
    } else if (item.indent > stack[stack.length - 1].indent) {
      openList(item.ordered, item.indent);
    } else {
      while (stack.length > 1 && item.indent < stack[stack.length - 1].indent) {
        closeList();
      }
    }

    if (item.isCheck) {
      const checkedAttr = item.checked ? "checked" : "";
      const doneCls = item.checked ? "task-text done" : "task-text";
      html.push(
        `<li class="task-li" dir="auto"><input type="checkbox" class="md-check" data-line="${item.line}" ${checkedAttr}><span class="${doneCls}">${renderInline(item.text, notes)}</span></li>`
      );
    } else {
      html.push(`<li dir="auto">${renderInline(item.text, notes)}</li>`);
    }
  }

  while (stack.length) closeList();
  return { html: html.join("\n"), nextIndex: i };
}

/**
 * Toggle the checkbox on a specific line index inside the note body.
 */
export function toggleCheckboxInBody(body, lineIndex) {
  const lines = (body || "").replace(/\r\n/g, "\n").split("\n");
  if (lineIndex < 0 || lineIndex >= lines.length) return body;
  const line = lines[lineIndex];
  const toggled = line.replace(/^(\s*[-*+]\s+\[)([ xX])(\])/, (_, a, mark, c) => {
    return `${a}${mark === " " ? "x" : " "}${c}`;
  });
  lines[lineIndex] = toggled;
  return lines.join("\n");
}
