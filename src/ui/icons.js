// Line icons: the shapes live once, as <symbol>s in index.html.

export const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;

/** Turn a button into an icon button; `label` is what screen readers and the tooltip say. */
export function setIcon(btn, name, label) {
  btn.innerHTML = icon(name);
  btn.setAttribute("aria-label", label);
  if (!btn.title) btn.title = label;
}
