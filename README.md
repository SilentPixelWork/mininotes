# mininotes

Minimalist, zero-dependency, local-first PWA companion for your `notes_hub` repository (`zettel.nvim` + `td` + `tdm` + `habits`), in the look of the desktop's modern bar: rounded cards and pills, soft fills, warm light and dark palettes, and one font (Inter, SIL OFL, bundled in `fonts/`).

## Features
- **100% Local-First (IndexedDB):** Every new note, edit, inbox capture, task clock, micro task, and habit tick stays strictly on your device until you explicitly click **Sync**.
- **Direct GitHub Sync:** Pulls changes made in Neovim (`save_notes`), detects conflicts safely, and pushes all local changes in a single commit (`DD/MM/YYYY HH:MM (pwa)`).
- **Exact `zettel.nvim` Parity:** Luhmann folgezettel IDs (`1`, `1a`, `1a1`, `1a1a`…), guided New Note wizard (next top-level, sibling, child, or validated custom ID → existing/new tags → title), exact frontmatter + `## References` template, Quick Capture (`0-inbox.md`), clickable `[[wikilinks]]`, backlinks, interactive checklists, and `dir="auto"` RTL/Arabic support.
- **Exact `td` + `tdm` Parity:** Reads and writes `8b-todo system.md` in your exact `||` format — multi-WIP live timers, project-scoped tag suggestions, estimates (`~2h`), reviews, and `## micro tasks` auto-linked to your running task.
- **Exact `habits` Parity:** Reads and writes `8a-habits tracker.md` — daily checkoffs, 14-day strip, current/best streaks, add/stop/resume.
- **Tag filter:** `tags` in Notes and Tasks shows only the tags you pick (match any / all); tapping a `#tag` on a task does the same. Running tasks always stay visible.

## Local Preview (Zero Build Step)
Run from inside `mininotes/`:

```bash
python3 -m http.server 8080
```

Open `http://localhost:8080` in your browser. You can either connect your GitHub `notes_hub` repo right away or click **Sync → Import Local Folder (.md)** to test against a local folder.

## Deploy Free on GitHub Pages
1. Create a repo named **`mininotes`** on GitHub and push this folder to `main`.
2. Go to **Settings → Pages → Build and deployment → Source: Deploy from a branch (`main` / `/ (root)`)**.
3. Your PWA is live at `https://<your-username>.github.io/mininotes/`.

## Install on Nothing Phone 3 (No Cables)
1. Open `https://<your-username>.github.io/mininotes/` in Chrome (or Brave) on your Nothing Phone 3.
2. Tap **⋮ → Add to Home screen → Install**.
3. Open **mininotes** from your home screen and tap **Sync**. The first time, it asks once for (later taps sync instantly; change these under settings):
   - Your GitHub username
   - Repo: `notes_hub`
   - Branch: `main`
   - A **Fine-grained Personal Access Token** (GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens) scoped **only** to `notes_hub` with **Contents: Read and write**.

## Shortcuts (Dell Work PC / ThinkPad)
- `Alt + N` — New Zettel note
- `Alt + C` — Quick capture to `0-inbox.md`
- `Alt + S` — Sync now (`settings` in the top bar: GitHub connection & token, local import)

## Tests
The parsers and the sync engine are covered by `node:test` (no dependencies). Sync is tested end to end against an in-memory GitHub:

```bash
node --test        # or: npm test
```
