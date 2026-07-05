# Prompt Forge — Design

**Date:** 2026-07-06
**Status:** Approved (brainstorming)

## Purpose

A desktop-style PWA that turns a plain-language description of a task into a polished, ready-to-paste prompt for a chosen AI model. Built for people who use AI tools regularly and want better results without learning prompt engineering from scratch.

## Scope

In scope:
- Generate a structured prompt from a free-form task description.
- Target multiple AI models (Claude, ChatGPT, Midjourney, Stable Diffusion) with model-appropriate framing.
- Two generation strategies: rule-based (offline, always works) and AI-powered (uses user's API key).
- Save and browse history of generated prompts.
- Export via clipboard and file download.
- Installable as a PWA; works offline once installed.

Out of scope:
- Multi-language UI (English only for v1).
- Accounts, sync, or cloud storage.
- Sharing prompts with other users.
- Generating images or running models locally.
- Mobile-specific layout work (responsive enough to not break, not optimized).

## Target users

Anyone who uses AI tools to write, code, brainstorm, or generate images, and wants higher-quality output without manually crafting prompts each time. Assumes basic comfort with the web but not with prompt-engineering jargon.

## Architecture

Four well-bounded modules, each with one clear responsibility:

### 1. UI layer (`index.html`, `styles.css`, `app.js`)
- Renders the form (task input, target model, tone, length, creativity, mode toggle).
- Renders the history list and settings panel.
- Handles DOM events and updates the view.
- Holds no business logic — only state-shape and event wiring.
- Calls into `engine`, `storage`, and `export` modules.

### 2. Prompt engine (`engine.js`)
- Exports a single function: `generate(options) → { prompt, mode, warnings? }`.
- `options`: `{ task, targetModel, tone, length, creativity, mode, apiKey? }`.
- `mode` is `"rule"` or `"ai"`.
- `warnings` is an array of human-readable strings (e.g. `"API key missing — used rule-based mode"`).
- Two strategies inside, selected by `mode`:
  - **Rule-based:** pure function, no network. Composes prompt from role prefixes, task framing, and refinement heuristics defined in a `TEMPLATES` constant.
  - **AI-powered:** calls OpenAI or Anthropic directly via `fetch` with the user's API key. Sends a system prompt that instructs the model to act as a prompt engineer. Falls back to rule-based if the call fails.

### 3. Storage layer (`storage.js`)
- Thin wrapper over `localStorage`.
- Two namespaces: `pf.history` (array of entries) and `pf.settings` (object).
- Exposes: `listHistory()`, `saveEntry(entry)`, `deleteEntry(id)`, `getSettings()`, `saveSettings(settings)`.
- Each entry: `{ id, timestamp, task, target, tone, length, creativity, result, modeUsed }`.
- Handles serialization and graceful handling of malformed/older entries.

### 4. Export module (`export.js`)
- `copyToClipboard(text) → Promise<boolean>`.
- `downloadAsFile(text, filename) → void` (defaults to `.md`).

### Service worker (`sw.js`)
- Caches the app shell on install: `index.html`, `app.js`, `styles.css`, `engine.js`, `storage.js`, `export.js`, `manifest.json`, icon files.
- Cache-first strategy for app shell, network-first for nothing (no external resources needed at runtime once cached).
- Versioned cache name (`prompt-forge-v1`) with cleanup of old caches on activate.

### Manifest (`manifest.json`)
- `name`, `short_name`, `start_url`, `display: "standalone"`, theme color, background color, icons (192px and 512px).

## Data flow

### Generate a prompt
1. User fills the form and clicks **Generate**.
2. UI gathers options, calls `engine.generate(options)`.
3. Engine returns `{ prompt, mode, warnings? }`.
4. UI renders `prompt` in the output panel. If `warnings` is non-empty, renders them as a yellow info strip above the output.
5. User clicks **Copy** (calls `export.copyToClipboard`) or **Download** (calls `export.downloadAsFile`), or **Save to History** (calls `storage.saveEntry`).
6. On save, history list refreshes.

### History view
- On page load, UI calls `storage.listHistory()` and renders entries in reverse-chronological order.
- Click an entry → UI populates the form with that entry's inputs and displays its result in the output panel (read-only mode with a "Restore to form" button).
- Delete button on each entry → `storage.deleteEntry(id)` → list refreshes.

### Settings
- API key, default mode, default tone.
- API key is stored in `localStorage` under `pf.settings.apiKey`. (Caveat documented in the UI: stored in plain text locally; clearing browser data removes it.)
- UI reads via `storage.getSettings()` and saves via `storage.saveSettings()`.

### Offline / install
- On first load, service worker registers and caches the app shell.
- On subsequent loads, the app serves from cache; the browser offers an "Install" prompt based on `manifest.json`.
- Once installed, opens as a standalone window without browser chrome.

## Prompt engine — detailed design

### Rule-based strategy
Three layers, applied in order:

1. **Role prefix** — picked from a `ROLE_PREFIXES` map keyed by `targetModel`:
   - `claude`: *"You are Claude, an AI assistant made by Anthropic. Be direct, nuanced, and helpful."*
   - `chatgpt`: *"You are a helpful assistant. Be clear, accurate, and concise."*
   - `midjourney`: drops role prefix; adds visual-style frame: *"Visual description for image generation. Use vivid, concrete language; specify composition, lighting, and style."*
   - `stable-diffusion`: drops role prefix; adds: *"Prompt for Stable Diffusion. Use comma-separated tags; include subject, style, lighting, camera, and quality tags."*

2. **Task framing** — wraps the user's task:
   ```
   [Task]
   {task}

   [Style]
   Tone: {tone}. Length: {length}. Creativity: {creativity}/10.

   [Output]
   Provide only the deliverable. Do not add preamble or explanation.
   ```

3. **Refinement heuristics** — applied as warnings or augmentations:
   - Task < 5 words → warning: "Task description is very short — consider adding more detail for better results."
   - Task contains "code" or "function" or "script" → prepend: "Think step by step before writing code."
   - Task contains "image" or "picture" or "illustration" → ensure visual-style framing is included.
   - Tone "technical" with target "midjourney" or "stable-diffusion" → override tone to neutral, surface a warning.

`TEMPLATES` and `ROLE_PREFIXES` live as top-of-file constants so they can be edited without touching logic.

### AI strategy
System prompt sent to the LLM:
```
You are a prompt engineer. Rewrite the user's task as a clear, well-structured prompt for {targetModel}.
Apply these style preferences: tone={tone}, length={length}, creativity={creativity}/10.
Output only the rewritten prompt, no commentary or preamble.
```
User message: the raw task.

Provider selection rules (applied in this order):
1. If `targetModel` is `midjourney` or `stable-diffusion` → rule-based only. AI mode is not used for image models in v1. If the user explicitly selected AI mode, surface a warning explaining why and that rule-based was used instead.
2. If `targetModel` is `claude` and `apiKey` starts with the Anthropic key prefix (`sk-ant-`) → use Anthropic API.
3. If `targetModel` is `chatgpt` and `apiKey` starts with the OpenAI key prefix (`sk-` but not `sk-ant-`) → use OpenAI API.
4. Otherwise → rule-based, with a warning that names the mismatch (e.g. "No Anthropic key set — used rule-based mode" or "Selected ChatGPT but only an Anthropic key is configured — used rule-based mode").

Direct browser-origin requests to Anthropic require the `anthropic-dangerous-direct-browser-access: true` header. OpenAI allows browser-origin requests. Both approaches documented in a comment in `engine.js` so the user knows what to expect.

## Error handling

- **AI call fails** (network error, 401, 429, 5xx): engine returns rule-based result with `warnings: ["AI call failed ({status}) — used rule-based mode instead"]`. UI shows warning strip and a "Retry with AI" button.
- **API key missing** with AI mode selected: engine returns rule-based result with `warnings: ["No API key set — used rule-based mode"]`. UI also shows a link to settings.
- **localStorage quota exceeded**: `storage.saveEntry` catches the exception, returns `{ ok: false, error: "quota" }`. UI shows a toast: "Storage full — delete some history entries."
- **Malformed history entry** (e.g. from an older version): `storage.listHistory` filters out entries missing required fields, logs a console warning for each.
- **Service worker fails to register**: app still works in a normal browser tab; install prompt just won't appear. UI shows a small notice: "Offline mode unavailable."
- **Clipboard API unavailable** (older browser): `export.copyToClipboard` returns `false`; UI shows the prompt in a `<textarea>` for manual copy.

## Testing

No heavy test framework — this is plain JS in a small app. Use a self-contained test harness.

### `engine.test.html`
- A standalone HTML page that loads `engine.js` and runs assertions, printing pass/fail to the DOM.
- Tests cover:
  - Rule-based output for each of the four target models.
  - Refinement heuristic: short task produces a warning.
  - Refinement heuristic: code-related task prepends "Think step by step."
  - AI mode with no key returns rule-based result with a warning.
  - Malformed options (missing task) returns a sensible error.
  - Tone override heuristic for image targets.

### Manual test checklist
- [ ] Generate with rule-based mode → output appears, warning strip not shown.
- [ ] Generate with AI mode, no key → rule-based result with warning.
- [ ] Generate with AI mode, valid key → AI-crafted result.
- [ ] Copy to clipboard works in Chrome / Edge / Firefox.
- [ ] Download as `.md` file works; file opens and contains the prompt.
- [ ] Save to history → entry appears in list, persists after reload.
- [ ] Delete from history → entry removed, persists after reload.
- [ ] Click history entry → form populates with its values.
- [ ] Settings: change default tone, reload, default persists.
- [ ] Settings: enter API key, reload, key persists.
- [ ] Install prompt appears in Chrome/Edge; after install, opens standalone.
- [ ] DevTools → Network → Offline → app still loads and works.

## File structure

```
prompt-forge/
├── index.html              # App shell
├── app.js                  # UI logic
├── styles.css              # Styling
├── engine.js               # Prompt generation
├── storage.js              # localStorage wrapper
├── export.js               # Copy and download
├── manifest.json           # PWA manifest
├── sw.js                   # Service worker
├── icons/
│   ├── icon-192.png
│   └── icon-512.png
├── engine.test.html        # Test harness for engine
└── docs/
    └── superpowers/
        └── specs/
            └── 2026-07-06-prompt-forge-design.md
```

## Open questions for implementation phase

- Exact icon design (can use a simple geometric placeholder for v1).
- Whether to add a "regenerate" button that re-runs the same options.
- Whether to add export of full history as a single JSON file (deferred — likely v2).
