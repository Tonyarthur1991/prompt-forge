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
- Wrapper over `localStorage` for **history** and **settings** (non-sensitive).
- Wrapper over `sessionStorage` for the **API key only** — see security note below.
- Two `localStorage` namespaces: `pf.history` (array of entries) and `pf.settings` (object).
- Exposes: `listHistory()`, `saveEntry(entry)`, `deleteEntry(id)`, `getSettings()`, `saveSettings(settings)`, `getApiKey()`, `setApiKey(key)`, `clearApiKey()`, and `migrate(entry)`. Also exports a constant `CURRENT_SCHEMA_VERSION = 1`.
- Each entry: `{ id, schema_version: 1, timestamp, task, target, tone, length, creativity, result, modeUsed }`.
- **Schema versioning:** every entry carries an explicit `schema_version` integer, starting at `1`. The storage layer exports a `migrate(entry)` function that returns an entry at the current `CURRENT_SCHEMA_VERSION` (constant defined in `storage.js`, starting at `1`).

  **`migrate()` semantics (specified):**
  - `migrate(entry)` is **pure and in-memory**. It does not read from or write to storage. It takes an entry and returns an entry (possibly a new object, possibly the same one).
  - Called by `listHistory()` for each entry before returning. The stored array on disk is **not** rewritten on load.
  - An entry is rewritten on disk only when the user does something that triggers `saveEntry` (e.g. adds a new entry, edits-and-resaves an old one). At that point the entry is saved at `CURRENT_SCHEMA_VERSION`.
  - **Hypothetical v1→v2 example** (for the implementer, not for v1 code): if v2 renames `target` → `targetModel` and makes `creativity` optional, the chain looks like:
    ```js
    function migrate(entry) {
      let e = entry;
      if (e.schema_version === 1) e = v1toV2(e);
      if (e.schema_version === 2) e = v2toV3(e); // and so on
      if (e.schema_version > CURRENT_SCHEMA_VERSION) return null; // filter out
      return e;
    }
    function v1toV2(e) {
      const { target, ...rest } = e;
      return { ...rest, targetModel: target, schema_version: 2 };
    }
    ```
    The chain is linear (`v1 → v2 → v3 …`), not a lookup table, so each step can contain arbitrary logic.
  - `listHistory` calls `migrate` for each entry and **filters out** any entry for which `migrate` returns `null` (with a console warning naming the entry's `id` and `schema_version`).
  - Filtering is only correct for entries with a `schema_version` *newer* than the app knows about. Older-than-known entries are upgraded; newer-than-known entries are filtered. Missing `schema_version` is treated as `1` (back-compat for any pre-versioning entries that slipped through from an earlier prototype).
- Handles serialization and graceful handling of malformed/older entries.

**Security note — API key storage (deliberate trade-off):**
The API key is stored in `sessionStorage`, not `localStorage`. Rationale: `localStorage` is readable by any JavaScript executing on the page, so a single XSS vector — even a minor one in a future dependency — would exfiltrate a key that persists indefinitely. `sessionStorage` is scoped to the tab and is cleared when the tab closes, so the blast radius of a same-origin XSS is limited to the active session. The user re-enters the key each session; this is a deliberate UX cost in exchange for a meaningful security improvement.

This trade-off is documented in the UI on the settings panel: *"Your API key is stored in this browser tab only and is cleared when you close the tab. It is not synced or sent anywhere except to the AI provider you select."* A short "Why?" link expands to the paragraph above.

Other defensive measures:
- The key is never logged, never rendered into the DOM, and never included in error messages.
- The output of the engine and any exported files contain only the generated prompt, never the key.
- The settings panel renders the key as `<input type="password">` with a show/hide toggle that defaults to hidden.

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
2. **Button state:** on click, the Generate button is immediately disabled and shows `"Generating..."` with a small inline spinner. The button stays disabled until the engine returns (rule-based is fast, AI takes a few seconds). All other form controls are also disabled during the call. This prevents double-clicks from racing the history list and prevents mid-call edits from being silently dropped.
3. UI gathers options, calls `engine.generate(options)`.
4. Engine returns `{ prompt, mode, warnings? }`.
5. UI re-enables the form, renders `prompt` in the output panel, and renders `warnings` as a yellow info strip if non-empty.
6. User clicks **Copy** (calls `export.copyToClipboard`) or **Download** (calls `export.downloadAsFile`), or **Save to History** (calls `storage.saveEntry`).
7. On save, history list refreshes.

### Input length cap
- The task description `<textarea>` has a hard cap of **4,000 characters** (enforced by `maxlength` on the input).
- A live character counter is rendered below the textarea, in muted text: `"1234 / 4000"`. At >3,500 chars, the counter turns amber; at 4,000 it stops accepting input and the counter turns red.
- The engine also enforces a soft cap: any task over **3,500 characters** is accepted but emits a warning: `"This is a long task description. AI mode may truncate it near provider token limits; rule-based mode will produce a long prompt."`
- The cap is documented in the UI tooltip: `"Up to 4,000 characters (~700 words)."`

### History view
- On page load, UI calls `storage.listHistory()` and renders entries in reverse-chronological order.
- Click an entry → UI populates the form with that entry's inputs and displays its result in the output panel (read-only mode with a "Restore to form" button).
- Delete button on each entry → `storage.deleteEntry(id)` → list refreshes.

### Regenerate
The output panel includes a **Regenerate** button next to **Copy** and **Download**. It re-runs the engine with the current form values, replacing the displayed output. If the user has edited the output `<textarea>` after generation, the engine warns before overwriting: `"Your edits to the output will be lost. Regenerate anyway?"` (Yes / Cancel). Regenerate reuses the same loading-state and disabled-form behavior as the initial Generate. Regenerate is **in scope for v1** — it is the most common repeat action in the workflow and rebuilding it from "click Generate again" is a poor UX.

### Settings
- Settings panel exposes: API key, default mode, default tone, default creativity, plus a "Clear API key" button.
- API key is stored in **`sessionStorage` under `pf.apiKey`**, *not* in `localStorage`. The Settings section here must agree with the "Security note" in the Storage section above; if they ever diverge, the Storage section's security note is authoritative. (Caveat displayed in the UI: stored for the current tab only; closing the tab clears it; not synced anywhere.)
- Non-sensitive settings (default mode, default tone, default creativity) are stored in `localStorage` under `pf.settings`.
- UI reads via `storage.getSettings()` / `storage.saveSettings()` for non-sensitive settings and `storage.getApiKey()` / `storage.setApiKey()` / `storage.clearApiKey()` for the key.
- The "Clear API key" button calls `storage.clearApiKey()` and shows a toast: "API key cleared." It is rendered in the settings panel, immediately under the key input, and is disabled when no key is set.

### Offline / install
- On first load, service worker registers and caches the app shell.
- On subsequent loads, the app serves from cache; the browser offers an "Install" prompt based on `manifest.json`.
- Once installed, opens as a standalone window without browser chrome.

## Prompt engine — detailed design

### Rule-based strategy
The rule-based engine assembles a prompt from four sections, each model-specific. `TEMPLATES` and `MODEL_PROFILES` are top-of-file constants — they are the engine's actual design content, not placeholders. They are written deliberately, then refined, and treated as the source of truth for what "model-appropriate" means in v1.

The four sections, in order:

1. **System / role frame** — a short block that sets context the model can use throughout the response. This is *not* a name-introduction; it is the model's working contract.
2. **Task envelope** — `<task>...</task>` or equivalent structure.
3. **Style envelope** — tone, length, creativity directives, with formatting the model knows how to follow.
4. **Output envelope** — explicit format and stopping conditions.

#### Model profiles

**Claude (`MODEL_PROFILES.claude`):**
- System frame is the model's *working contract*, not a self-introduction. Claude already knows what it is, and in the AI-path case (where Claude is acting as a prompt engineer) a self-introduction is actively confusing. Use: `"Think carefully and respond with substantive content. Prefer structured output when the user asks for lists, plans, or analysis."`
- Uses XML tags to delimit sections: `<task>`, `<context>`, `<constraints>`, `<output_format>`, `<example>` (optional).
- Output envelope includes an explicit stop condition: `"After your response, stop. Do not continue with follow-up suggestions or questions unless explicitly asked."`
- Long-task heuristic: if `length === "long"`, append `"Be thorough. If the answer would exceed 500 words, organize it with headers and consider a brief summary at the top."`

**ChatGPT (`MODEL_PROFILES.chatgpt`):**
- System frame uses a "persona + role + format" pattern: `"You are an expert assistant. You are precise, well-organized, and avoid filler. When the user asks for structured output, use markdown headings, lists, or code blocks as appropriate."`
- Uses markdown sections (`## Task`, `## Style`, `## Output`) rather than XML tags, since ChatGPT responds more reliably to markdown in user messages.
- Includes a `## Examples` block if the user supplies a tone example.
- Output envelope: `"Respond only with the deliverable. End your turn there."`

**Midjourney (`MODEL_PROFILES.midjourney`):**
- Drops the role/system frame entirely; the prompt itself is the entire input.
- Structure: `[subject], [style], [lighting], [composition], [camera/lens], [mood], [quality tags]`.
- Forbids conversational phrases: the engine strips any leading "please", "can you", "I want" from the user's task.
- Appends standard Midjourney flags: `--ar 16:9 --v 6 --q 2` (aspect ratio and version can be made user-configurable in v2; in v1 they are hardcoded defaults that the user can edit before copying).

**Stable Diffusion (`MODEL_PROFILES.stable_diffusion`):**
- Like Midjourney, drops the role frame.
- Output is a single line of comma-separated tags.
- Each section (subject, style, lighting, composition, quality) becomes a label prefix: `"subject: ..., style: ..., lighting: ..., quality: masterpiece, high detail"`.
- Appends negative-prompt hint in a comment line: `# negative: blurry, low quality, watermark`.
- If the user supplied a "creativity" value, it is mapped to a `(creative:{creativity})` weighting tag in the style section.

#### Refinement heuristics
- Task < 5 words → warning: `"Task description is very short — consider adding more detail for better results."`
- Task contains `code`, `function`, `script`, `regex`, `algorithm` → prepend (in Claude's case) or insert (in ChatGPT's case) `"Think step by step before writing code. Consider edge cases."` For image targets, no-op.
- Task contains `image`, `picture`, `illustration`, `painting`, `photo` but `target` is a text model → soft warning: `"Heads up: this task sounds visual but you targeted a text model. Switch target to Midjourney or Stable Diffusion if you want image generation."` (Do not change the output; just surface the hint.)
- Tone `technical` with image target → override tone to neutral, surface a warning: `"Tone 'technical' has no effect on image-generation prompts — used neutral tone instead."`

### AI strategy
The AI strategy is the engine's most important path and the most failure-prone. A weak meta-prompt produces generic-looking output regardless of how good the rest of the app is. The meta-prompts below encode actual knowledge about how Claude and ChatGPT respond to prompt structure, and are stored in a `META_PROMPTS` constant so they can be edited and refined without changing logic.

**Meta-prompt for Claude (sent as the `system` parameter):**
```
You are an expert prompt engineer specializing in prompts for Claude (Anthropic's
AI assistant). Your job is to rewrite a user's rough task description as a clear,
well-structured prompt that will produce excellent results from Claude.

Claude responds well to:
- Explicit <task>, <context>, <constraints>, and <output_format> XML tags
- A short system-style framing line before the user's task
- Explicit stop conditions ("After your response, stop.")
- Step-by-step thinking when the task is complex or requires reasoning

Claude responds poorly to:
- Vague role-playing ("act as a wizard")
- Over-long system instructions that bury the actual task
- Asking it to "be creative" without specifying what kind of creativity

User's style preferences:
- Tone: {tone}
- Target length: {length}
- Creativity: {creativity}/10 (low = constrained and literal; high = willing to take
  interpretive risks and consider unusual angles)

Rewrite the user's task as a single prompt following these guidelines. Output only
the rewritten prompt — no preamble, no explanation, no "Here's your prompt:".
```

**Meta-prompt for ChatGPT (sent as the `system` parameter):**
```
You are an expert prompt engineer specializing in prompts for ChatGPT (OpenAI's
chat model). Your job is to rewrite a user's rough task description as a clear,
well-structured prompt that will produce excellent results from ChatGPT.

ChatGPT responds well to:
- A clear persona/role at the top ("You are an expert ...")
- Markdown sections (## Task, ## Style, ## Output) rather than XML tags
- Concrete examples when the format is unusual
- An explicit stop condition at the end

ChatGPT responds poorly to:
- XML tags in user messages (it often echoes them back literally)
- Over-broad personas ("You are an expert in everything")
- Asking for "professional" tone without specifying the audience

User's style preferences:
- Tone: {tone}
- Target length: {length}
- Creativity: {creativity}/10 (interpreted as OpenAI's `temperature` parameter;
  low = focused and deterministic, high = more varied and exploratory)

Rewrite the user's task as a single prompt following these guidelines. Output only
the rewritten prompt — no preamble, no explanation, no "Here's your prompt:".
```

User message (same for both): the raw task string, unmodified.

**Provider selection rules** (applied in this order):
1. If `targetModel` is `midjourney` or `stable-diffusion` → rule-based only. AI mode is not used for image models in v1. If the user explicitly selected AI mode, surface a warning explaining why and that rule-based was used instead.
2. If `targetModel` is `claude` and `apiKey` starts with the Anthropic key prefix (`sk-ant-`) → use Anthropic API.
3. If `targetModel` is `chatgpt` and `apiKey` starts with the OpenAI key prefix (`sk-` but not `sk-ant-`) → use OpenAI API.
4. Otherwise → rule-based, with a warning that names the mismatch (e.g. "No Anthropic key set — used rule-based mode" or "Selected ChatGPT but only an Anthropic key is configured — used rule-based mode").

Direct browser-origin requests to Anthropic require the `anthropic-dangerous-direct-browser-access: true` header. OpenAI allows browser-origin requests. Both approaches documented in a comment in `engine.js` so the user knows what to expect.

## Creativity control — concrete semantics

`creativity` is an integer 0–10 from the UI. It maps to specific, observable changes in both engine paths. The mapping is defined once here and referenced from both paths so the meaning is consistent.

**Rule-based path (text models):**
- 0–2 (low): append to style envelope — `"Be literal and deterministic. Prefer the most common interpretation. Avoid hedging."`
- 3–6 (medium): no extra directive; default behavior.
- 7–8 (high): append — `"Consider multiple interpretations. If a non-obvious approach serves the user better, prefer it. Briefly note the alternative you rejected."`
- 9–10 (very high): append — `"Be willing to take interpretive risks. Propose approaches the user might not have considered. If the task is ambiguous, pick the most interesting interpretation and proceed."`

**Rule-based path (image models):**
- 0–2: omit style/composition/lighting tags; stick to subject + minimum viable framing.
- 3–6: include style + lighting tags.
- 7–8: include style + lighting + composition + camera tags.
- 9–10: include all of the above plus mood/atmosphere tags and `--chaos` flag (for Midjourney) or `(creative:1.3)` weighting (for Stable Diffusion).

**AI path:**
- Anthropic: passed as the `temperature` parameter in the request body. Mapping: `temperature = 0.2 + (creativity * 0.08)`, clamped to `[0, 1]` (Anthropic's documented max for Claude 4.x). So 0→0.2, 5→0.6, 10→1.0.
- OpenAI: passed as the `temperature` parameter, with a **separate** mapping that uses OpenAI's wider [0, 2] range: `temperature = 0.2 + (creativity * 0.18)`, clamped to `[0, 2]`. So 0→0.2, 5→1.1, 10→2.0. The provider-specific mappings are defined in a `TEMPERATURE_MAP` constant keyed by provider so they can be tuned without changing logic.
- The mapping is also reflected as guidance in the meta-prompt, but the temperature setting is the deterministic lever.
- Creativity is never silently ignored in the AI path — even when the meta-prompt does the bulk of the work, the temperature setting changes the output distribution.

## Error handling

- **AI call fails** (network error, 401, 429, 5xx): engine returns rule-based result with `warnings: ["AI call failed ({status}) — used rule-based mode instead"]`. UI shows warning strip and a "Retry with AI" button.
- **"Retry with AI" behaviour (specified):** on click, the engine is re-invoked with the **current form state**, not the state at the time of the original failure. This is consistent with how Generate works and is the principle-of-least-surprise option, since the form fields are re-enabled after a failure and the user may have edited them in the interim. If the user has not edited anything, Retry is equivalent to re-clicking Generate. Retry uses the same disabled-button and disabled-form behaviour as the initial Generate.
- **API key missing** with AI mode selected: engine returns rule-based result with `warnings: ["No API key set — used rule-based mode"]`. UI also shows a link to settings.
- **AI mode + offline:** if `navigator.onLine` is `false` at the moment the user clicks Generate with AI mode selected, the engine short-circuits the AI call (no `fetch` issued) and returns the rule-based result with `warnings: ["You appear to be offline — used rule-based mode. AI mode requires a network connection."]`. The UI also shows a persistent offline banner at the top of the app while `navigator.onLine` is false, so the user is not surprised. The "Retry with AI" button is hidden while offline; it reappears when the browser fires the `online` event.
- **localStorage quota exceeded**: `storage.saveEntry` catches the exception, returns `{ ok: false, error: "quota" }`. UI shows a toast: "Storage full — delete some history entries."
- **Malformed history entry** (e.g. from an older version): `storage.listHistory` filters out entries missing required fields, logs a console warning for each.
- **Service worker fails to register**: app still works in a normal browser tab; install prompt just won't appear. UI shows a small notice: "Offline mode unavailable."
- **Clipboard API unavailable** (older browser): `export.copyToClipboard` returns `false`; UI shows the prompt in a `<textarea>` for manual copy.

## Testing

No heavy test framework — this is plain JS in a small app. Use a self-contained test harness.

### `engine.test.html`
- A standalone HTML page that loads `engine.js`, `storage.js`, and runs assertions, printing pass/fail to the DOM.
- Tests cover:
  - Rule-based output for each of the four target models.
  - Refinement heuristic: short task produces a warning.
  - Refinement heuristic: code-related task prepends "Think step by step."
  - AI mode with no key returns rule-based result with a warning.
  - Malformed options (missing task) returns a sensible error.
  - Tone override heuristic for image targets.
  - **Storage `migrate()`:** v1 entry passes through unchanged (returns a structurally-identical object with `schema_version: 1`). Entry with `schema_version` higher than `CURRENT_SCHEMA_VERSION` causes `listHistory()` to filter that entry out and log a console warning naming the entry's `id` and `schema_version`. Entry missing `schema_version` is treated as v1 (back-compat).

### Manual test checklist

**Rule-based path:**
- [ ] Generate with rule-based mode → output appears, warning strip not shown.
- [ ] Target = Claude → output uses `<task>...</task>` XML tags.
- [ ] Target = ChatGPT → output uses `## Task` markdown sections.
- [ ] Target = Midjourney → output is a single descriptive line with `--ar 16:9 --v 6 --q 2` flags; no role frame.
- [ ] Target = Stable Diffusion → output is comma-separated tags with `subject:`, `style:`, `lighting:`, `quality:` labels.
- [ ] Code-related task + Claude → "Think step by step" is included.
- [ ] Creativity = 0 with text target → "Be literal and deterministic" appears.
- [ ] Creativity = 10 with text target → "Be willing to take interpretive risks" appears.
- [ ] Task > 3,500 chars → warning strip mentions length.
- [ ] Task < 5 words → warning strip mentions short description.

**AI path — unit-style (no live API call):**
- [ ] AI mode + no key → rule-based result with "No API key set" warning.
- [ ] AI mode + Anthropic key + target = ChatGPT → rule-based result with mismatch warning naming both.
- [ ] AI mode + OpenAI key + target = Claude → rule-based result with mismatch warning naming both.
- [ ] AI mode + matching key but `navigator.onLine === false` → rule-based result with offline warning, no `fetch` issued.
- [ ] Temperature mapping: `creativity: 0` produces `temperature: 0.2`; `creativity: 10` produces `temperature: 1.0` (assert on the request body, not the response).

**AI path — manual (requires live API; this is what unit tests cannot cover):**
- [ ] AI mode + valid Anthropic key + target = Claude + simple task → returns a Claude-shaped prompt with XML tags.
- [ ] AI mode + valid OpenAI key + target = ChatGPT + simple task → returns a ChatGPT-shaped prompt with markdown sections.
- [ ] AI mode + invalid Anthropic key → returns rule-based result with "AI call failed (401)" warning; "Retry with AI" button appears.
- [ ] AI mode + valid key but provider returns 429 → rule-based result with rate-limit warning.
- [ ] Click "Retry with AI" after a failure → re-issues the same request, shows the new result.
- [ ] During a live AI call, click Generate again → button is disabled, click is a no-op.
- [ ] During a live AI call, edit a form field → field is disabled, edit is a no-op.
- [ ] Live AI call takes >2s → spinner is visible the whole time.

**Storage / history:**
- [ ] Save to history → entry appears in list, persists after reload.
- [ ] Delete from history → entry removed, persists after reload.
- [ ] Click history entry → form populates with its values.
- [ ] Inspect a saved entry in DevTools → `schema_version: 1` is present.

**Export:**
- [ ] Copy to clipboard works in Chrome / Edge / Firefox.
- [ ] Download as `.md` file works; file opens and contains the prompt only (no API key).
- [ ] Regenerate with unsaved edits to the output → confirmation dialog appears.

**Settings:**
- [ ] Change default tone, reload, default persists.
- [ ] Enter API key, reload tab, key persists in `sessionStorage` (verify in DevTools → Application → Session Storage).
- [ ] Close tab, reopen → API key is gone (verify it's in `sessionStorage`, not `localStorage`).
- [ ] Open in a second tab → API key is **not** shared (each tab has its own `sessionStorage`); this is expected and documented in the UI.

**Offline / PWA:**
- [ ] Install prompt appears in Chrome/Edge; after install, opens standalone.
- [ ] DevTools → Network → Offline → app still loads and works.
- [ ] DevTools → Network → Offline → AI mode shows offline banner, "Retry with AI" hidden.

## File structure

```
prompt-forge/
├── index.html              # App shell
├── app.js                  # UI logic
├── styles.css              # Styling
├── engine.js               # Prompt generation (TEMPLATES, MODEL_PROFILES, META_PROMPTS)
├── storage.js              # localStorage + sessionStorage wrappers
├── export.js               # Copy and download
├── manifest.json           # PWA manifest
├── sw.js                   # Service worker
├── icons/
│   ├── icon-192.png        # Placeholder geometric icon for v1
│   └── icon-512.png
├── engine.test.html        # Test harness for engine
└── docs/
    └── superpowers/
        └── specs/
            └── 2026-07-06-prompt-forge-design.md
```

## Decisions made during this revision

Each decision is paired with the alternative that was rejected and the reason. This section is the rationale log for v1.

- **API key storage in `sessionStorage`, not `localStorage`.** Alternative: store in `localStorage` for convenience (persists across sessions, no re-entry). Rejected because `localStorage` is readable by any JS on the page, so a single same-origin XSS vector exfiltrates a key that persists indefinitely. `sessionStorage` limits the blast radius to the active tab; the user pays a small UX cost (re-enter the key each session) for a meaningful security improvement.

- **Regenerate button is in v1.** Alternative: defer to v2 and have users re-click Generate. Rejected because Regenerate is the most common repeat action in the workflow, and "click Generate again" is ambiguous after the user has edited the output (does it overwrite the edits? — and the warning-before-overwrite dialog is the natural Regenerate behavior). Implementing it now is cheap; deferring it means rewriting the data flow later.

- **Meta-prompts encode model-specific structure (XML tags for Claude, markdown sections for ChatGPT) rather than generic rewrite instructions.** Alternative: a single generic system prompt that mentions the model by name. Rejected because the meta-prompts are the engine's most important path and generic framing produced visibly undifferentiated output (the user's first review called this out specifically — a generic meta-prompt is the failure mode we're designing against).

- **Creativity maps to a temperature parameter in the AI path, with a provider-specific formula.** Alternative: ignore creativity in the AI path and let the meta-prompt handle it. Rejected because the meta-prompt only influences the prompt being generated, not the meta-call that generates it. A user setting creativity=10 should see a measurably different output distribution than creativity=2, and the temperature parameter is the lever that does that.

- **Schema versioning is in v1 from the start, with `migrate()` as a pure in-memory chain.** Alternative: add versioning when v2 is needed. Rejected because every existing entry becomes legacy on the day versioning is introduced, and the v2 implementation is then forced to write a one-shot migration. Starting with `schema_version: 1` and an identity `migrate()` costs almost nothing now and avoids that cliff.

- **Offline + AI mode: short-circuit the `fetch` and surface a banner, rather than letting the request hang and fail with a generic network error.** Alternative: let the request fail naturally and rely on the existing AI-failure path. Rejected because offline is a known, expected state (the app installs as a PWA, the whole point is offline use) and a generic "AI call failed" warning is confusing in that case. A specific offline warning is more honest.

## Deferred to v2 (intentionally)

- Icon design beyond a simple geometric placeholder.
- Export of full history as a single JSON file.
- Aspect-ratio / model-version controls for image targets.
- Multi-key support (separate Anthropic and OpenAI keys both held in the same session).
