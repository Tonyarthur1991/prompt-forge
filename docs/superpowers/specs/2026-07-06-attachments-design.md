# Prompt Forge — Attachments Design

**Date:** 2026-07-06
**Status:** Approved (brainstorming)

## Purpose

Let a user attach up to 3 files (images, plain text/code, or PDFs) to a task description, so the generated prompt can incorporate what's in those files. This serves two use cases at once: giving the AI-powered rewrite path visual/textual context for a task ("redesign this UI" plus a screenshot), and giving the rule-based Midjourney/Stable Diffusion paths a way to describe a reference image even though those targets never call the AI rewrite path.

This is an addition to the v1 app described in `docs/superpowers/specs/2026-07-06-prompt-forge-design.md`. It does not change that spec's existing behavior except where explicitly noted below (the "rule-based mode is pure, no network" invariant).

## Scope

In scope:
- Attach up to 3 files per prompt: images (jpg/png/webp/gif), plain text/code files, PDFs.
- 10MB size cap per file.
- Attachments are analyzed via AI (vision for images, Claude's native document API for PDFs) into a text description, which is folded into the effective task text before the existing rule-based or AI-powered pipeline runs — regardless of which mode is selected.
- Plain text/code attachments are inlined directly with no AI call needed.
- Graceful degradation: any attachment that can't be analyzed (no key, wrong key, offline, provider error) is skipped with a warning; generation still proceeds using the typed task text.

Out of scope (this revision):
- Persisting attachments in history. History keeps saving the resulting text prompt only, exactly as today.
- PDF support for OpenAI/ChatGPT. PDFs are Claude/Anthropic-only in this version.
- Multi-key support (this depends on the separately-planned v2 backlog item; until then, PDF analysis requires whichever single key is currently configured to be an Anthropic key).
- Editing/annotating attachments, drag-and-drop reordering, or attachment previews beyond a small thumbnail/icon.

## UI

New elements inside the existing Generate panel (`index.html` / `styles.css`), directly below the task textarea's character counter:

- A **"+ Attach"** button that opens the native file picker (`<input type="file" multiple accept="image/*,.pdf,.txt,.md,.js,.ts,.jsx,.tsx,.py,.rb,.go,.rs,.java,.c,.cpp,.h,.json,.yaml,.yml,.sh,.css,.html">`).
- A **chip tray** next to the button, one chip per attachment: a small thumbnail (images, generated via `FileReader.readAsDataURL` + an `<img>`) or a file-type icon (📄) for text/PDF, the filename (truncated with `…` if long), and a **✕** remove button.
- A small counter reading `n / 3` next to the tray.
- Validation at attach-time (before the file is added to state), each failure shown as a toast and the file is not added:
  - File count would exceed 3 → *"You can attach up to 3 files."*
  - File exceeds 10MB → *"`<filename>` is too large (max 10MB)."*
  - File type not in the accepted list → *"`<filename>` isn't a supported file type."*
- Attachments live in a plain in-memory array in `app.js` (`let attachments = []`, each entry `{ file: File, name, kind: 'image'|'text'|'pdf', dataUrl?, textContent? }`). They are never written to `localStorage` or `sessionStorage`. Removing an attachment (✕) splices it out of the array and re-renders the tray. The array is cleared after every successful `Save to history` (attachments aren't part of what's saved, and starting the next prompt with stale attachments would be confusing) — but is *not* cleared after Generate/Regenerate, so the user can generate multiple times against the same attachments.

## Engine changes

### New input shape

`engine.generate(options)` gains an optional `attachments` array on `options`:

```js
attachments: [
  { kind: "image", name: "photo.jpg", dataUrl: "data:image/jpeg;base64,..." },
  { kind: "text", name: "notes.md", textContent: "..." },
  { kind: "pdf", name: "brief.pdf", dataUrl: "data:application/pdf;base64,..." },
]
```

`app.js` is responsible for reading `File` objects into this shape (via `FileReader`) before calling `generate()`. The engine itself never touches the DOM or `File` API — it only receives already-read data, keeping it a pure/testable module as before.

### Attachment analysis step

A new internal function, `analyzeAttachments(options)`, runs **before** the existing rule-based/AI branching, for both `mode: "rule"` and `mode: "ai"`:

1. **Text attachments**: no network call. `textContent` is capped at 50,000 characters; if longer, truncate and add a warning (*"`<filename>` was truncated to the first 50,000 characters."*). The (possibly truncated) content is appended to a running "attachment context" string.
2. **Image attachments**: requires a configured API key (Anthropic or OpenAI — whichever is present; if both are present, prefer Anthropic for consistency with the primary target-model logic). If no key → warning (*"No API key set — could not analyze `<filename>`; continuing without it."*), skip. If offline (`options.isOnline === false`) → warning (*"You appear to be offline — could not analyze `<filename>`; continuing without it."*), skip, no `fetch` issued (mirrors the existing offline short-circuit). Otherwise, call the provider's vision endpoint with a fixed system instruction ("Describe this image in 2-3 sentences, focusing on subject, style, and composition — this description will be used to help write an image-generation prompt.") and append the returned description to the attachment context. On call failure (non-2xx or network error): warning (*"Could not analyze `<filename>` (`<status or error>`) — continuing without it."*), skip.
3. **PDF attachments**: requires an Anthropic key specifically, regardless of the selected `targetModel`. If no Anthropic key is configured (no key at all, or only an OpenAI key) → warning (*"PDF attachments require an Anthropic API key — ignoring `<filename>`."*), skip. Otherwise call Anthropic's Messages API with a `document` content block (base64 PDF) and the same describe-style instruction; append the description. Same offline short-circuit and failure-warning behavior as images.
4. The function returns `{ augmentedTask, warnings }`, where `augmentedTask` is the original `options.task` with an appended section if any attachment context was produced:
   ```
   <original task text>

   [Attached context]
   <text attachment 1 content>
   <image 1 description>
   <pdf 1 description>
   ```
5. `generate()` calls `analyzeAttachments` first (this is the one place `generate()` always returns a `Promise` now, even for `mode: "rule"`, when `attachments` is non-empty — `app.js` already does `await Promise.resolve(engine.generate(...))`, so this requires no caller-side change), then proceeds exactly as today using `augmentedTask` in place of `options.task`, merging the two warnings arrays.
6. When `attachments` is empty or absent, behavior is byte-for-byte identical to today, including the synchronous return for `mode: "rule"`. Rule-based mode is only "impure" (network-touching) when there's an image/PDF to describe — plain-text-only attachments still keep it synchronous and offline.

### Provider/target interaction

This deliberately does not touch the existing `detectProvider` / provider-selection logic used for the *final* prompt generation (Claude AI-rewrite vs ChatGPT AI-rewrite vs rule-based). Attachment analysis is a separate, preliminary concern: it always tries to use whatever key is configured to describe the attachment, independent of `targetModel` and independent of `mode`. This is what allows a reference image attached while targeting Midjourney (which always uses the rule-based path) to still get described and folded into that rule-based Midjourney prompt.

### Character cap interaction

The existing 4,000-character `<textarea>` cap and counter (`index.html`/`app.js`) apply only to what the user types. `augmentedTask` is assembled after that cap is enforced and is not counted against it — a fully-attached prompt (3 files, each contributing a description or truncated text) can therefore exceed 4,000 characters in what's actually sent to the model. The existing "long task" soft-warning (task > 3,500 chars) is evaluated against the original typed task only, not `augmentedTask`, to avoid spurious warnings caused by attachments rather than by what the user typed.

## Error handling summary

| Condition | Behavior |
|---|---|
| >3 files attached | Toast at attach-time, file not added |
| File >10MB | Toast at attach-time, file not added |
| Unsupported file type | Toast at attach-time, file not added |
| Image/PDF attached, no matching key | Warning, skipped, generation proceeds |
| PDF attached, only OpenAI key (or no key) | Warning naming the Anthropic-key requirement, skipped |
| Vision/PDF analysis call fails | Warning with status/error, skipped |
| Offline with image/PDF attached | Warning (offline-specific wording), skipped, no `fetch` issued |
| Text attachment >50,000 chars | Truncated, warning, truncated content still used |

All of the above are non-fatal: `generate()` always returns a prompt built from at least the typed task text, per the existing "degrade gracefully" philosophy already used for AI-mode failures.

## Testing

Extend `engine.test.html` with:
- Text attachment inlining (short and >50,000-char truncation case).
- Image attachment: no key → warning + rule-based/AI result still produced; mocked `fetch` success → description appears in `augmentedTask`; mocked `fetch` failure → warning naming the failure, attachment skipped.
- PDF attachment: OpenAI-key-only → warning naming Anthropic-key requirement, skipped; Anthropic key + mocked success → description appended.
- Offline + image/PDF attached → warning, no `fetch` issued (same pattern as the existing offline test).
- `mode: "rule"` + attachments present still returns a `Promise` (behavior change from today, verified explicitly); `mode: "rule"` + no attachments still returns synchronously (regression guard).
- Midjourney/Stable Diffusion target + image attachment + valid key → mocked vision description appears in the final rule-based prompt output.

Manual checklist additions (`docs/superpowers/specs/2026-07-06-prompt-forge-design.md`'s existing manual checklist, appended to, not duplicated):
- [ ] Attach an image, generate with Claude target + AI mode → description-informed prompt.
- [ ] Attach a reference image, generate with Midjourney target (rule-based only) → description appears in the rule-based Midjourney prompt.
- [ ] Attach 4th file → rejected with toast, tray still shows 3.
- [ ] Attach an 11MB file → rejected with toast.
- [ ] Attach a PDF with only an OpenAI key configured → warning naming the Anthropic-key requirement.
- [ ] Remove a chip → tray updates, file no longer sent on next Generate.
- [ ] Save to history after generating with attachments → history entry has no attachment data, only the resulting text.
- [ ] Go offline, attach an image, click Generate → offline-specific warning, no network tab activity for the vision call.

## Decisions made during this revision

- **Attachments are never persisted in history.** Alternative: persist them by moving history storage to IndexedDB. Rejected for this revision because of the added storage-architecture change; base64 images/PDFs at up to 30MB per entry would also make the existing "quota exceeded" handling in `storage.js` far more likely to trigger. History keeps saving text only, as today.
- **PDF support is Claude/Anthropic-only.** Alternative: add `pdf.js` for client-side text extraction, enabling PDFs uniformly across targets and rule-based mode. Rejected to preserve the "no external libraries" constraint from the base spec; Claude's native PDF document support gets PDF handling for zero added dependencies, at the cost of ChatGPT-target PDF support (deferred).
- **Attachment analysis is decoupled from the Rule/AI mode toggle.** Alternative: attachments only work when Mode = AI-powered. Rejected because Midjourney/Stable Diffusion targets never use AI mode in this app, so that alternative would make "attach a reference photo for my Midjourney prompt" — one of the two purposes this feature exists for — permanently unreachable.
- **Rule-based mode's "pure, no network" invariant is narrowed, not removed.** It now means "no network, unless there's an image/PDF attachment to describe." Text-only attachments and no-attachment generation remain fully offline and synchronous.
