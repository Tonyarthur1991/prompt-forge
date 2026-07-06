# Prompt Forge Attachments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a user attach up to 3 files (images, plain text/code, PDFs) to a Prompt Forge task description, so the generated prompt — rule-based or AI-powered, for any target model including Midjourney/Stable Diffusion — can incorporate what's in those files.

**Architecture:** A new pure module `attachments.js` handles file classification, validation, and reading (File API → plain data objects). `engine.js` gains an `analyzeAttachments` step that runs before the existing rule-based/AI branching: text attachments are inlined directly (no network), image/PDF attachments are described via a vision/document API call (Anthropic or OpenAI, whichever key is configured) and the description is folded into the task text. This step is independent of the Rule/AI mode toggle, which is what lets a reference image attached to a Midjourney prompt (always rule-based) still get used. `app.js` wires a chip-tray UI on top of both modules. Attachments are never persisted to `localStorage`/`sessionStorage` — they're in-memory only and cleared after a successful save.

**Tech Stack:** Same as the base app — plain JavaScript (ES2020+), no external libraries, no transpilation. Tests continue to run via the `engine.test.html` browser harness.

**Spec:** `docs/superpowers/specs/2026-07-06-attachments-design.md` (builds on `docs/superpowers/specs/2026-07-06-prompt-forge-design.md`)

**Working directory:** All paths in this plan are relative to the `prompt-forge/` project root. Run all `git` and shell commands from there.

---

## File map

- `attachments.js` — **new**. Pure file-classification/validation/reading module. TDD.
- `engine.js` — **modified**. Adds `analyzeAttachments`, vision/document API calls, and restructures `generate()` into `generate()` + `continueGenerate()`. TDD.
- `engine.test.html` — **modified**. Test runner upgraded to support async tests; new tests added incrementally across tasks.
- `index.html` — **modified**. Adds the attach button, hidden file input, and chip tray markup.
- `styles.css` — **modified**. Adds chip tray styling.
- `app.js` — **modified**. Adds attachment state, validation wiring, chip rendering, and `gatherOptions()`/`doSave()` integration.
- `sw.js` — **modified**. Adds `attachments.js` to the cached app shell.

Existing baseline before this plan starts: `engine.test.html` reports **28 passed, 0 failed**.

---

## Task 1: Upgrade the test runner to support async tests

**Files:**
- Modify: `engine.test.html:352-362` (the `window.addEventListener("load", ...)` runner)

New attachment behavior involves real `Promise`-returning code (vision/document API calls), so tests need to be able to `await` inside a test function. The current runner calls `t.fn()` without awaiting it, so a test that returns a `Promise` would report as passed immediately, before any of its assertions actually run. This task fixes that, with a regression test proving it works.

- [ ] **Step 1: Add a test proving async test functions work**

Insert this **before** the `// ---- Runner ----` line in `engine.test.html`:

```js
    test("test harness supports async test functions", async () => {
      const value = await Promise.resolve(42);
      assertEqual(value, 42);
    });
```

- [ ] **Step 2: Run the test harness — verify it fails (or falsely appears to pass without exercising the await)**

Open `engine.test.html` in a browser. The new test will show as passing even before the runner is fixed, because `t.fn()` isn't awaited and doesn't throw synchronously. This step is a sanity check, not a real failing-test gate — proceed to Step 3 regardless.

- [ ] **Step 3: Make the runner await each test**

Replace the runner in `engine.test.html`:

```js
    // ---- Runner ----
    window.addEventListener("load", () => {
      const results = document.getElementById("results");
      const summary = document.getElementById("summary");
      let pass = 0, fail = 0;
      for (const t of tests) {
        try { t.fn(); pass++; results.innerHTML += `<div class="pass">✓ ${t.name}</div>`; }
        catch (e) { fail++; results.innerHTML += `<div class="fail">✗ ${t.name}<br>${e.message}</div>`; }
      }
      summary.textContent = `${pass} passed, ${fail} failed`;
      summary.style.color = fail === 0 ? "#080" : "#c00";
    });
```

with:

```js
    // ---- Runner ----
    window.addEventListener("load", async () => {
      const results = document.getElementById("results");
      const summary = document.getElementById("summary");
      let pass = 0, fail = 0;
      for (const t of tests) {
        try { await t.fn(); pass++; results.innerHTML += `<div class="pass">✓ ${t.name}</div>`; }
        catch (e) { fail++; results.innerHTML += `<div class="fail">✗ ${t.name}<br>${e.message}</div>`; }
      }
      summary.textContent = `${pass} passed, ${fail} failed`;
      summary.style.color = fail === 0 ? "#080" : "#c00";
    });
```

`await` on a plain (non-Promise) return value resolves immediately, so all 28 existing synchronous tests are unaffected.

- [ ] **Step 4: Run the test harness — verify it passes**

Open `engine.test.html`. Expected: `29 passed, 0 failed`.

- [ ] **Step 5: Commit**

```bash
git add engine.test.html
git commit -m "test: upgrade harness runner to support async test functions"
```

---

## Task 2: `attachments.js` — file classification and validation (TDD)

**Files:**
- Create: `attachments.js`
- Modify: `engine.test.html` (add `<script src="attachments.js">`, append tests)

- [ ] **Step 1: Load `attachments.js` in the test harness**

In `engine.test.html`, change:

```html
  <script src="engine.js"></script>
  <script src="storage.js"></script>
```

to:

```html
  <script src="engine.js"></script>
  <script src="storage.js"></script>
  <script src="attachments.js"></script>
```

- [ ] **Step 2: Append classification/validation tests**

Insert **before** `// ---- Runner ----`:

```js
    // ---- Attachments tests ----
    test("attachments: classifyFile identifies images by MIME type", () => {
      assertEqual(window.PromptAttachments.classifyFile({ name: "photo.jpg", type: "image/jpeg" }), "image");
      assertEqual(window.PromptAttachments.classifyFile({ name: "photo.png", type: "image/png" }), "image");
    });

    test("attachments: classifyFile identifies PDFs by MIME type or extension", () => {
      assertEqual(window.PromptAttachments.classifyFile({ name: "brief.pdf", type: "application/pdf" }), "pdf");
      assertEqual(window.PromptAttachments.classifyFile({ name: "brief.PDF", type: "" }), "pdf");
    });

    test("attachments: classifyFile identifies text/code files by extension", () => {
      assertEqual(window.PromptAttachments.classifyFile({ name: "notes.md", type: "" }), "text");
      assertEqual(window.PromptAttachments.classifyFile({ name: "script.py", type: "text/x-python" }), "text");
    });

    test("attachments: classifyFile returns null for unsupported types", () => {
      assertEqual(window.PromptAttachments.classifyFile({ name: "app.exe", type: "application/octet-stream" }), null);
    });

    test("attachments: validateNewFile rejects files over 10MB", () => {
      const r = window.PromptAttachments.validateNewFile({ name: "huge.jpg", type: "image/jpeg", size: 11 * 1024 * 1024 }, 0);
      assertEqual(r.ok, false);
      assertIncludes(r.error, "10MB");
    });

    test("attachments: validateNewFile rejects a 4th file", () => {
      const r = window.PromptAttachments.validateNewFile({ name: "photo.jpg", type: "image/jpeg", size: 1000 }, 3);
      assertEqual(r.ok, false);
      assertIncludes(r.error, "3");
    });

    test("attachments: validateNewFile accepts a valid image under the limits", () => {
      const r = window.PromptAttachments.validateNewFile({ name: "photo.jpg", type: "image/jpeg", size: 1000 }, 1);
      assertEqual(r.ok, true);
      assertEqual(r.kind, "image");
    });
```

- [ ] **Step 3: Run the test harness — verify the new tests fail**

Open `engine.test.html`. Expected: 29 pass, 7 fail — `window.PromptAttachments` doesn't exist yet.

- [ ] **Step 4: Create `attachments.js`**

```js
(function (global) {
  "use strict";

  const MAX_FILES = 3;
  const MAX_SIZE_BYTES = 10 * 1024 * 1024;

  const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
  const TEXT_EXTENSIONS = [".txt", ".md", ".js", ".ts", ".jsx", ".tsx", ".py", ".rb", ".go", ".rs", ".java", ".c", ".cpp", ".h", ".json", ".yaml", ".yml", ".sh", ".css", ".html"];
  const PDF_TYPE = "application/pdf";

  function extensionOf(filename) {
    const idx = filename.lastIndexOf(".");
    return idx === -1 ? "" : filename.slice(idx).toLowerCase();
  }

  function classifyFile(file) {
    if (IMAGE_TYPES.includes(file.type)) return "image";
    if (file.type === PDF_TYPE || extensionOf(file.name) === ".pdf") return "pdf";
    if (TEXT_EXTENSIONS.includes(extensionOf(file.name))) return "text";
    return null;
  }

  function validateNewFile(file, currentCount) {
    if (currentCount >= MAX_FILES) return { ok: false, error: `You can attach up to ${MAX_FILES} files.` };
    if (file.size > MAX_SIZE_BYTES) return { ok: false, error: `"${file.name}" is too large (max 10MB).` };
    const kind = classifyFile(file);
    if (!kind) return { ok: false, error: `"${file.name}" isn't a supported file type.` };
    return { ok: true, kind: kind };
  }

  global.PromptAttachments = {
    MAX_FILES: MAX_FILES,
    MAX_SIZE_BYTES: MAX_SIZE_BYTES,
    classifyFile: classifyFile,
    validateNewFile: validateNewFile,
  };
})(window);
```

- [ ] **Step 5: Run the test harness — verify all tests pass**

Open `engine.test.html`. Expected: `36 passed, 0 failed`.

- [ ] **Step 6: Commit**

```bash
git add attachments.js engine.test.html
git commit -m "feat(attachments): file classification and validation"
```

---

## Task 3: `attachments.js` — file reading via FileReader (TDD)

**Files:**
- Modify: `attachments.js`
- Modify: `engine.test.html`

- [ ] **Step 1: Append reading tests**

Insert **before** `// ---- Runner ----`:

```js
    test("attachments: readFile reads a text file as textContent", async () => {
      const file = new File(["hello world"], "notes.txt", { type: "text/plain" });
      const result = await window.PromptAttachments.readFile(file, "text");
      assertEqual(result.kind, "text");
      assertEqual(result.name, "notes.txt");
      assertEqual(result.textContent, "hello world");
    });

    test("attachments: readFile reads an image file as a data URL", async () => {
      const file = new File([new Uint8Array([137, 80, 78, 71])], "photo.png", { type: "image/png" });
      const result = await window.PromptAttachments.readFile(file, "image");
      assertEqual(result.kind, "image");
      assert(result.dataUrl.startsWith("data:image/png;base64,"), "expected a base64 data URL");
    });
```

- [ ] **Step 2: Run the test harness — verify the new tests fail**

Open `engine.test.html`. Expected: 36 pass, 2 fail — `readFile` doesn't exist yet.

- [ ] **Step 3: Add `readFile` to `attachments.js`**

Add this function inside the IIFE in `attachments.js`, above the `global.PromptAttachments = {` line:

```js
  function readFile(file, kind) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error || new Error("Failed to read file"));
      if (kind === "text") {
        reader.onload = () => resolve({ kind: "text", name: file.name, textContent: reader.result });
        reader.readAsText(file);
      } else {
        reader.onload = () => resolve({ kind: kind, name: file.name, dataUrl: reader.result });
        reader.readAsDataURL(file);
      }
    });
  }
```

Then update the export object to:

```js
  global.PromptAttachments = {
    MAX_FILES: MAX_FILES,
    MAX_SIZE_BYTES: MAX_SIZE_BYTES,
    classifyFile: classifyFile,
    validateNewFile: validateNewFile,
    readFile: readFile,
  };
```

- [ ] **Step 4: Run the test harness — verify all tests pass**

Open `engine.test.html`. Expected: `38 passed, 0 failed`.

- [ ] **Step 5: Commit**

```bash
git add attachments.js engine.test.html
git commit -m "feat(attachments): read files into text/data-URL via FileReader"
```

---

## Task 4: `engine.js` — text attachment inlining and truncation (TDD)

**Files:**
- Modify: `engine.js`
- Modify: `engine.test.html`

- [ ] **Step 1: Append tests**

Insert **before** `// ---- Runner ----`:

```js
    test("text attachment content is inlined into the task", () => {
      const r = window.PromptEngine.generate({
        task: "Summarize this document for me",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        attachments: [{ kind: "text", name: "notes.md", textContent: "Key point: the sky is blue." }],
      });
      assertIncludes(r.prompt, "Key point: the sky is blue.");
      assertIncludes(r.prompt, "[Attached context]");
    });

    test("text attachment over 50,000 chars is truncated with a warning", () => {
      const longText = "a".repeat(50010);
      const r = window.PromptEngine.generate({
        task: "Summarize this document for me",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        attachments: [{ kind: "text", name: "big.txt", textContent: longText }],
      });
      assert(r.warnings.some(w => w.includes("big.txt") && w.includes("truncated")), "expected truncation warning naming the file");
      assertIncludes(r.prompt, "a".repeat(50000));
      assert(!r.prompt.includes("a".repeat(50001)), "should not include untruncated length");
    });

    test("mode 'rule' with only a text attachment still returns synchronously (no Promise)", () => {
      const r = window.PromptEngine.generate({
        task: "Summarize this document for me",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        attachments: [{ kind: "text", name: "notes.md", textContent: "hello" }],
      });
      assert(!(r && typeof r.then === "function"), "expected a plain object, not a Promise, when only text attachments are present");
      assertIncludes(r.prompt, "hello");
    });
```

- [ ] **Step 2: Run the test harness — verify the new tests fail**

Open `engine.test.html`. Expected: 38 pass, 3 fail.

- [ ] **Step 3: Restructure `engine.js`**

Replace the entire contents of `engine.js` with:

```js
(function (global) {
  "use strict";

  const MODEL_PROFILES = {
    claude: { systemFrame: "Think carefully and respond with substantive content. Prefer structured output when the user asks for lists, plans, or analysis.", format: "xml", tagWrap: "xml" },
    chatgpt: { systemFrame: "You are an expert assistant. You are precise, well-organized, and avoid filler. When the user asks for structured output, use markdown headings, lists, or code blocks as appropriate.", format: "markdown", tagWrap: "markdown" },
    midjourney: { systemFrame: null, format: "tag", tagWrap: "none" },
    stable_diffusion: { systemFrame: null, format: "tag", tagWrap: "label" },
  };

  const META_PROMPTS = {
    claude: `You are an expert prompt engineer specializing in prompts for Claude (Anthropic's AI assistant). Your job is to rewrite a user's rough task description as a clear, well-structured prompt that will produce excellent results from Claude.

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
- Creativity: {creativity}/10 (low = constrained and literal; high = willing to take interpretive risks and consider unusual angles)

Rewrite the user's task as a single prompt following these guidelines. Output only the rewritten prompt — no preamble, no explanation, no "Here's your prompt:".`,
    chatgpt: `You are an expert prompt engineer specializing in prompts for ChatGPT (OpenAI's chat model). Your job is to rewrite a user's rough task description as a clear, well-structured prompt that will produce excellent results from ChatGPT.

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
- Creativity: {creativity}/10 (interpreted as OpenAI's temperature parameter; low = focused and deterministic, high = more varied and exploratory)

Rewrite the user's task as a single prompt following these guidelines. Output only the rewritten prompt — no preamble, no explanation, no "Here's your prompt:".`,
  };

  const TEMPERATURE_MAP = {
    anthropic: { slope: 0.08, intercept: 0.2, min: 0, max: 1 },
    openai: { slope: 0.18, intercept: 0.2, min: 0, max: 2 },
  };

  function temperatureForProvider(provider, creativity) {
    const m = TEMPERATURE_MAP[provider];
    const t = Math.round((m.intercept + creativity * m.slope) * 100) / 100;
    return Math.max(m.min, Math.min(m.max, t));
  }

  const CODE_KEYWORDS = /\b(code|function|script|regex|algorithm)\b/i;
  const VISUAL_KEYWORDS = /\b(image|picture|illustration|painting|photo)\b/i;
  const CONVERSATIONAL_PREFIX = /^\s*(please|can you|could you|i want|i'd like|i would like|please make|please create)[,.\s]*/i;

  const CREATIVITY_TIERS_TEXT = {
    low: "Be literal and deterministic. Prefer the most common interpretation. Avoid hedging.",
    high: "Consider multiple interpretations. If a non-obvious approach serves the user better, prefer it. Briefly note the alternative you rejected.",
    veryHigh: "Be willing to take interpretive risks. Propose approaches the user might not have considered. If the task is ambiguous, pick the most interesting interpretation and proceed.",
  };

  function creativityDirective(creativity) {
    if (creativity <= 2) return CREATIVITY_TIERS_TEXT.low;
    if (creativity >= 9) return CREATIVITY_TIERS_TEXT.veryHigh;
    if (creativity >= 7) return CREATIVITY_TIERS_TEXT.high;
    return null;
  }

  function buildClaudeRulePrompt(task, options) {
    const parts = [MODEL_PROFILES.claude.systemFrame, ""];
    let body = "";
    if (CODE_KEYWORDS.test(task)) body += "Think step by step before writing code. Consider edge cases.\n\n";
    body += `<task>\n${task}\n</task>\n`;
    const styleLines = [`Tone: ${options.tone}. Length: ${options.length}.`];
    if (options.length === "long") styleLines.push("Be thorough. If the answer would exceed 500 words, organize it with headers and consider a brief summary at the top.");
    const cd = creativityDirective(options.creativity);
    if (cd) styleLines.push(cd);
    body += `\n<style>\n${styleLines.join(" ")}\n</style>\n`;
    body += `\n<output_format>\nAfter your response, stop. Do not continue with follow-up suggestions or questions unless explicitly asked.\n</output_format>`;
    parts.push(body);
    return parts.join("\n");
  }

  function buildChatGPTRulePrompt(task, options) {
    const parts = [MODEL_PROFILES.chatgpt.systemFrame, ""];
    let body = "## Task\n";
    if (CODE_KEYWORDS.test(task)) body += "Think step by step before writing code. Consider edge cases.\n\n";
    body += `${task}\n`;
    const styleLines = [`Tone: ${options.tone}. Length: ${options.length}.`];
    if (options.length === "long") styleLines.push("Be thorough. If the answer would exceed 500 words, organize it with headers and consider a brief summary at the top.");
    const cd = creativityDirective(options.creativity);
    if (cd) styleLines.push(cd);
    body += `\n## Style\n${styleLines.join(" ")}\n`;
    body += `\n## Output\nRespond only with the deliverable. End your turn there.`;
    parts.push(body);
    return parts.join("\n");
  }

  function stripConversational(task) {
    let result = task.trim();
    let previous;
    do {
      previous = result;
      result = result.replace(CONVERSATIONAL_PREFIX, "").trim();
    } while (result !== previous);
    return result;
  }

  function buildMidjourneyRulePrompt(task, options) {
    const subject = stripConversational(task);
    const parts = [subject];
    if (options.creativity >= 3) parts.push("cinematic lighting");
    if (options.creativity >= 7) { parts.push("rule of thirds composition", "wide-angle lens", "atmospheric mood"); }
    if (options.creativity >= 9) parts.push("dramatic atmosphere", "--chaos 30");
    parts.push("high detail", "sharp focus", "--ar 16:9", "--v 6", "--q 2");
    return parts.join(", ");
  }

  function buildStableDiffusionRulePrompt(task, options) {
    const subject = stripConversational(task);
    const parts = [`subject: ${subject}`];
    if (options.creativity >= 3) parts.push("style: cinematic, photorealistic");
    if (options.creativity >= 7) { parts.push("lighting: golden hour", "composition: rule of thirds", "camera: 35mm"); }
    if (options.creativity >= 9) parts.push("mood: dramatic, ethereal", "lighting: dramatic chiaroscuro", "weighting: (creative:1.3)");
    parts.push("quality: masterpiece, high detail");
    parts.push("# negative: blurry, low quality, watermark, deformed");
    return parts.join(", ");
  }

  function buildRuleBased(options, task, warnings) {
    const isImage = options.targetModel === "midjourney" || options.targetModel === "stable_diffusion";
    const isText = options.targetModel === "claude" || options.targetModel === "chatgpt";
    if (isText && VISUAL_KEYWORDS.test(task)) warnings.push("Heads up: this task sounds visual but you targeted a text model. Switch target to Midjourney or Stable Diffusion if you want image generation.");
    if (isImage && options.tone === "technical") {
      warnings.push("Tone 'technical' has no effect on image-generation prompts — used neutral tone instead.");
      options = Object.assign({}, options, { tone: "neutral" });
    }
    switch (options.targetModel) {
      case "claude": return buildClaudeRulePrompt(task, options);
      case "chatgpt": return buildChatGPTRulePrompt(task, options);
      case "midjourney": return buildMidjourneyRulePrompt(task, options);
      case "stable_diffusion": return buildStableDiffusionRulePrompt(task, options);
      default: return null;
    }
  }

  function detectProvider(targetModel, apiKey) {
    if (!apiKey) return null;
    if (targetModel === "claude" && apiKey.startsWith("sk-ant-")) return "anthropic";
    if (targetModel === "chatgpt" && apiKey.startsWith("sk-") && !apiKey.startsWith("sk-ant-")) return "openai";
    return "mismatch";
  }

  // Anthropic requires the anthropic-dangerous-direct-browser-access header for
  // direct browser-origin requests; OpenAI allows browser-origin requests without it.
  function callAnthropic(apiKey, systemPrompt, userMessage, temperature) {
    return fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-5",
        max_tokens: 1024,
        system: systemPrompt,
        messages: [{ role: "user", content: userMessage }],
        temperature: temperature,
      }),
    }).then(r => r.json().then(body => {
      if (!r.ok) throw new Error("AI call failed (" + r.status + ")");
      return body.content && body.content[0] && body.content[0].text ? body.content[0].text : "";
    }));
  }

  function callOpenAI(apiKey, systemPrompt, userMessage, temperature) {
    return fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + apiKey,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMessage },
        ],
        temperature: temperature,
      }),
    }).then(r => r.json().then(body => {
      if (!r.ok) throw new Error("AI call failed (" + r.status + ")");
      return body.choices && body.choices[0] && body.choices[0].message ? body.choices[0].message.content : "";
    }));
  }

  const ATTACHMENT_MAX_TEXT_CHARS = 50000;

  function analyzeAttachments(task, options) {
    const attachments = options.attachments || [];
    const warnings = [];
    const textParts = [];
    for (const a of attachments) {
      if (a.kind === "text") {
        let content = a.textContent || "";
        if (content.length > ATTACHMENT_MAX_TEXT_CHARS) {
          warnings.push(`"${a.name}" was truncated to the first ${ATTACHMENT_MAX_TEXT_CHARS} characters.`);
          content = content.slice(0, ATTACHMENT_MAX_TEXT_CHARS);
        }
        textParts.push(content);
      }
    }
    const augmentedTask = textParts.length === 0 ? task : task + "\n\n[Attached context]\n" + textParts.join("\n");
    return { augmentedTask: augmentedTask, warnings: warnings };
  }

  function continueGenerate(options, task, warnings) {
    const isImage = options.targetModel === "midjourney" || options.targetModel === "stable_diffusion";

    if (options.mode !== "ai") {
      const prompt = buildRuleBased(options, task, warnings);
      if (prompt === null) warnings.push("Unsupported target model: " + options.targetModel);
      return { prompt: prompt, mode: "rule", warnings };
    }

    if (isImage) {
      warnings.push("AI mode is not used for image models in v1 — used rule-based mode instead.");
      const prompt = buildRuleBased(options, task, warnings);
      return { prompt: prompt, mode: "rule", warnings };
    }

    const provider = detectProvider(options.targetModel, options.apiKey);
    if (provider === null) {
      warnings.push("No API key set — used rule-based mode.");
      const prompt = buildRuleBased(options, task, warnings);
      return { prompt: prompt, mode: "rule", warnings };
    }
    if (provider === "mismatch") {
      const have = (options.apiKey || "").startsWith("sk-ant-") ? "Anthropic" : "OpenAI";
      const want = options.targetModel === "claude" ? "Anthropic" : "OpenAI";
      warnings.push("Selected " + want + " but only a " + have + " key is configured — used rule-based mode.");
      const prompt = buildRuleBased(options, task, warnings);
      return { prompt: prompt, mode: "rule", warnings };
    }

    if (options.isOnline === false) {
      warnings.push("You appear to be offline — used rule-based mode. AI mode requires a network connection.");
      const prompt = buildRuleBased(options, task, warnings);
      return { prompt: prompt, mode: "rule", warnings };
    }

    const systemPrompt = META_PROMPTS[options.targetModel]
      .replace("{tone}", options.tone)
      .replace("{length}", options.length)
      .replace("{creativity}", String(options.creativity));
    const temperature = temperatureForProvider(provider, options.creativity);

    const call = provider === "anthropic"
      ? callAnthropic(options.apiKey, systemPrompt, task, temperature)
      : callOpenAI(options.apiKey, systemPrompt, task, temperature);

    return call.then(text => ({ prompt: text.trim(), mode: "ai", warnings }))
      .catch(err => {
        warnings.push((err && err.message ? err.message : "AI call failed") + " — used rule-based mode instead.");
        const prompt = buildRuleBased(options, task, warnings);
        return { prompt: prompt, mode: "rule", warnings };
      });
  }

  function generate(options) {
    options = options || {};
    const warnings = [];
    const task = (options.task || "").trim();
    if (!task) return { prompt: null, mode: "rule", warnings: ["Task description is required."] };
    if (task.split(/\s+/).length < 5) warnings.push("Task description is very short — consider adding more detail for better results.");
    if (task.length > 3500) warnings.push("This is a long task description. AI mode may truncate it near provider token limits; rule-based mode will produce a long prompt.");

    const attachmentResult = analyzeAttachments(task, options);
    if (attachmentResult && typeof attachmentResult.then === "function") {
      return attachmentResult.then(({ augmentedTask, warnings: attachmentWarnings }) => {
        return continueGenerate(options, augmentedTask, warnings.concat(attachmentWarnings));
      });
    }
    return continueGenerate(options, attachmentResult.augmentedTask, warnings.concat(attachmentResult.warnings));
  }

  global.PromptEngine = { generate, temperatureForProvider, MODEL_PROFILES, META_PROMPTS, TEMPERATURE_MAP };
})(window);
```

Note what changed structurally: the old `generate()` body (from the `isImage` check onward) is now `continueGenerate(options, task, warnings)`, and `generate()` itself now calls `analyzeAttachments` first, then hands off to `continueGenerate` with the augmented task text. When there are no attachments, `analyzeAttachments` returns a plain object (not a `Promise`), so `generate()`'s behavior is unchanged byte-for-byte from before this task for every existing test.

- [ ] **Step 4: Run the test harness — verify all tests pass**

Open `engine.test.html`. Expected: `41 passed, 0 failed`.

- [ ] **Step 5: Commit**

```bash
git add engine.js engine.test.html
git commit -m "feat(engine): inline text attachments into the task, with truncation"
```

---

## Task 5: `engine.js` — image attachment analysis (TDD)

**Files:**
- Modify: `engine.js`
- Modify: `engine.test.html`

- [ ] **Step 1: Append tests**

Insert **before** `// ---- Runner ----`:

```js
    test("image attachment with no API key is skipped with a warning", async () => {
      const r = await window.PromptEngine.generate({
        task: "Describe this scene",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        apiKey: "",
        attachments: [{ kind: "image", name: "photo.jpg", dataUrl: "data:image/jpeg;base64,abc" }],
      });
      assert(r.warnings.some(w => w.includes("No API key set") && w.includes("photo.jpg")), "expected no-key warning naming the file");
      assertIncludes(r.prompt, "Describe this scene");
    });

    test("image attachment is skipped with a warning when offline", async () => {
      let fetchCalled = false;
      const realFetch = window.fetch;
      window.fetch = () => { fetchCalled = true; return Promise.reject(new Error("should not be called")); };
      const r = await window.PromptEngine.generate({
        task: "Describe this scene",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        apiKey: "sk-ant-fake-key",
        isOnline: false,
        attachments: [{ kind: "image", name: "photo.jpg", dataUrl: "data:image/jpeg;base64,abc" }],
      });
      window.fetch = realFetch;
      assertEqual(fetchCalled, false, "fetch should not be called when offline");
      assert(r.warnings.some(w => w.toLowerCase().includes("offline") && w.includes("photo.jpg")), "expected offline warning naming the file");
    });

    test("image attachment analysis success is folded into the prompt", async () => {
      const realFetch = window.fetch;
      window.fetch = () => Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ content: [{ text: "A red bicycle leaning against a brick wall." }] }),
      });
      const r = await window.PromptEngine.generate({
        task: "Write a prompt inspired by this photo",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        apiKey: "sk-ant-fake-key",
        attachments: [{ kind: "image", name: "photo.jpg", dataUrl: "data:image/jpeg;base64,abc" }],
      });
      window.fetch = realFetch;
      assertIncludes(r.prompt, "A red bicycle leaning against a brick wall.");
    });

    test("image attachment analysis failure is skipped with a warning naming the status", async () => {
      const realFetch = window.fetch;
      window.fetch = () => Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({}) });
      const r = await window.PromptEngine.generate({
        task: "Write a prompt inspired by this photo",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        apiKey: "sk-ant-fake-key",
        attachments: [{ kind: "image", name: "photo.jpg", dataUrl: "data:image/jpeg;base64,abc" }],
      });
      window.fetch = realFetch;
      assert(r.warnings.some(w => w.includes("photo.jpg") && w.includes("401")), "expected failure warning naming file and status");
    });
```

- [ ] **Step 2: Run the test harness — verify the new tests fail**

Open `engine.test.html`. Expected: 41 pass, 4 fail.

- [ ] **Step 3: Add image analysis to `engine.js`**

Add these constants and functions, placed directly above `const ATTACHMENT_MAX_TEXT_CHARS = 50000;`:

```js
  const ATTACHMENT_DESCRIBE_INSTRUCTION = "Describe this image in 2-3 sentences, focusing on subject, style, and composition — this description will be used to help write an image-generation prompt.";

  function splitDataUrl(dataUrl) {
    const match = /^data:([^;]+);base64,(.*)$/.exec(dataUrl || "");
    if (!match) return { mediaType: "application/octet-stream", base64: "" };
    return { mediaType: match[1], base64: match[2] };
  }

  function keyProviderFor(apiKey) {
    if (!apiKey) return null;
    if (apiKey.startsWith("sk-ant-")) return "anthropic";
    if (apiKey.startsWith("sk-")) return "openai";
    return null;
  }

  function callAnthropicVision(apiKey, dataUrl) {
    const { mediaType, base64 } = splitDataUrl(dataUrl);
    return fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-5",
        max_tokens: 300,
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
            { type: "text", text: ATTACHMENT_DESCRIBE_INSTRUCTION },
          ],
        }],
      }),
    }).then(r => r.json().then(body => {
      if (!r.ok) throw new Error(String(r.status));
      return body.content && body.content[0] && body.content[0].text ? body.content[0].text.trim() : "";
    }));
  }

  function callOpenAIVision(apiKey, dataUrl) {
    return fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + apiKey },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{
          role: "user",
          content: [
            { type: "text", text: ATTACHMENT_DESCRIBE_INSTRUCTION },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        }],
        max_tokens: 300,
      }),
    }).then(r => r.json().then(body => {
      if (!r.ok) throw new Error(String(r.status));
      return body.choices && body.choices[0] && body.choices[0].message ? body.choices[0].message.content.trim() : "";
    }));
  }
```

Then replace the `analyzeAttachments` function with:

```js
  function analyzeAttachments(task, options) {
    const attachments = options.attachments || [];
    const warnings = [];
    const textParts = [];
    for (const a of attachments) {
      if (a.kind === "text") {
        let content = a.textContent || "";
        if (content.length > ATTACHMENT_MAX_TEXT_CHARS) {
          warnings.push(`"${a.name}" was truncated to the first ${ATTACHMENT_MAX_TEXT_CHARS} characters.`);
          content = content.slice(0, ATTACHMENT_MAX_TEXT_CHARS);
        }
        textParts.push(content);
      }
    }

    function buildAugmented(imageDescriptions) {
      const contextParts = textParts.concat(imageDescriptions).filter(Boolean);
      if (contextParts.length === 0) return task;
      return task + "\n\n[Attached context]\n" + contextParts.join("\n");
    }

    const imageAttachments = attachments.filter(a => a.kind === "image");
    if (imageAttachments.length === 0) {
      return { augmentedTask: buildAugmented([]), warnings: warnings };
    }

    const keyProvider = keyProviderFor(options.apiKey);
    const imagePromises = imageAttachments.map(a => {
      if (!keyProvider) {
        warnings.push(`No API key set — could not analyze "${a.name}"; continuing without it.`);
        return Promise.resolve(null);
      }
      if (options.isOnline === false) {
        warnings.push(`You appear to be offline — could not analyze "${a.name}"; continuing without it.`);
        return Promise.resolve(null);
      }
      const call = keyProvider === "anthropic" ? callAnthropicVision(options.apiKey, a.dataUrl) : callOpenAIVision(options.apiKey, a.dataUrl);
      return call.catch(err => {
        warnings.push(`Could not analyze "${a.name}" (${err && err.message ? err.message : "error"}) — continuing without it.`);
        return null;
      });
    });

    return Promise.all(imagePromises).then(imageDescriptions => ({
      augmentedTask: buildAugmented(imageDescriptions.filter(Boolean)),
      warnings: warnings,
    }));
  }
```

`ATTACHMENT_MAX_TEXT_CHARS` (defined just below this new code) is unchanged.

- [ ] **Step 4: Run the test harness — verify all tests pass**

Open `engine.test.html`. Expected: `45 passed, 0 failed`.

- [ ] **Step 5: Commit**

```bash
git add engine.js engine.test.html
git commit -m "feat(engine): analyze image attachments via vision API, fold description into task"
```

---

## Task 6: `engine.js` — PDF attachment analysis and sync/async boundary (TDD)

**Files:**
- Modify: `engine.js`
- Modify: `engine.test.html`

- [ ] **Step 1: Append tests**

Insert **before** `// ---- Runner ----`:

```js
    test("PDF attachment with only an OpenAI key is skipped with a warning", async () => {
      const r = await window.PromptEngine.generate({
        task: "Summarize this brief",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        apiKey: "sk-openai-fake-key",
        attachments: [{ kind: "pdf", name: "brief.pdf", dataUrl: "data:application/pdf;base64,abc" }],
      });
      assert(r.warnings.some(w => w.includes("Anthropic API key") && w.includes("brief.pdf")), "expected Anthropic-key-required warning naming the file");
    });

    test("PDF attachment analysis success is folded into the prompt", async () => {
      const realFetch = window.fetch;
      window.fetch = () => Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ content: [{ text: "A 3-page brief proposing a Q3 marketing budget." }] }),
      });
      const r = await window.PromptEngine.generate({
        task: "Summarize this brief",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        apiKey: "sk-ant-fake-key",
        attachments: [{ kind: "pdf", name: "brief.pdf", dataUrl: "data:application/pdf;base64,abc" }],
      });
      window.fetch = realFetch;
      assertIncludes(r.prompt, "A 3-page brief proposing a Q3 marketing budget.");
    });

    test("PDF attachment analysis failure is skipped with a warning naming the status", async () => {
      const realFetch = window.fetch;
      window.fetch = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
      const r = await window.PromptEngine.generate({
        task: "Summarize this brief",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        apiKey: "sk-ant-fake-key",
        attachments: [{ kind: "pdf", name: "brief.pdf", dataUrl: "data:application/pdf;base64,abc" }],
      });
      window.fetch = realFetch;
      assert(r.warnings.some(w => w.includes("brief.pdf") && w.includes("500")), "expected failure warning naming file and status");
    });

    test("mode 'rule' with an image or PDF attachment returns a Promise", () => {
      const r = window.PromptEngine.generate({
        task: "Summarize this brief",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        apiKey: "",
        attachments: [{ kind: "pdf", name: "brief.pdf", dataUrl: "data:application/pdf;base64,abc" }],
      });
      assert(r && typeof r.then === "function", "expected a Promise when an image/PDF attachment is present, even in rule mode");
    });
```

- [ ] **Step 2: Run the test harness — verify the new tests fail**

Open `engine.test.html`. Expected: 45 pass, 4 fail.

- [ ] **Step 3: Add PDF analysis to `engine.js`**

Add this function directly below `callOpenAIVision`:

```js
  function callAnthropicDocument(apiKey, dataUrl) {
    const { base64 } = splitDataUrl(dataUrl);
    return fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-5",
        max_tokens: 300,
        messages: [{
          role: "user",
          content: [
            { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } },
            { type: "text", text: ATTACHMENT_DESCRIBE_INSTRUCTION },
          ],
        }],
      }),
    }).then(r => r.json().then(body => {
      if (!r.ok) throw new Error(String(r.status));
      return body.content && body.content[0] && body.content[0].text ? body.content[0].text.trim() : "";
    }));
  }
```

Then replace `analyzeAttachments` with the version that also handles PDFs:

```js
  function analyzeAttachments(task, options) {
    const attachments = options.attachments || [];
    const warnings = [];
    const textParts = [];
    for (const a of attachments) {
      if (a.kind === "text") {
        let content = a.textContent || "";
        if (content.length > ATTACHMENT_MAX_TEXT_CHARS) {
          warnings.push(`"${a.name}" was truncated to the first ${ATTACHMENT_MAX_TEXT_CHARS} characters.`);
          content = content.slice(0, ATTACHMENT_MAX_TEXT_CHARS);
        }
        textParts.push(content);
      }
    }

    function buildAugmented(imageDescriptions, pdfDescriptions) {
      const contextParts = textParts.concat(imageDescriptions, pdfDescriptions).filter(Boolean);
      if (contextParts.length === 0) return task;
      return task + "\n\n[Attached context]\n" + contextParts.join("\n");
    }

    const imageAttachments = attachments.filter(a => a.kind === "image");
    const pdfAttachments = attachments.filter(a => a.kind === "pdf");

    if (imageAttachments.length === 0 && pdfAttachments.length === 0) {
      return { augmentedTask: buildAugmented([], []), warnings: warnings };
    }

    const keyProvider = keyProviderFor(options.apiKey);

    const imagePromises = imageAttachments.map(a => {
      if (!keyProvider) {
        warnings.push(`No API key set — could not analyze "${a.name}"; continuing without it.`);
        return Promise.resolve(null);
      }
      if (options.isOnline === false) {
        warnings.push(`You appear to be offline — could not analyze "${a.name}"; continuing without it.`);
        return Promise.resolve(null);
      }
      const call = keyProvider === "anthropic" ? callAnthropicVision(options.apiKey, a.dataUrl) : callOpenAIVision(options.apiKey, a.dataUrl);
      return call.catch(err => {
        warnings.push(`Could not analyze "${a.name}" (${err && err.message ? err.message : "error"}) — continuing without it.`);
        return null;
      });
    });

    const pdfPromises = pdfAttachments.map(a => {
      if (keyProvider !== "anthropic") {
        warnings.push(`PDF attachments require an Anthropic API key — ignoring "${a.name}".`);
        return Promise.resolve(null);
      }
      if (options.isOnline === false) {
        warnings.push(`You appear to be offline — could not analyze "${a.name}"; continuing without it.`);
        return Promise.resolve(null);
      }
      return callAnthropicDocument(options.apiKey, a.dataUrl).catch(err => {
        warnings.push(`Could not analyze "${a.name}" (${err && err.message ? err.message : "error"}) — continuing without it.`);
        return null;
      });
    });

    return Promise.all([Promise.all(imagePromises), Promise.all(pdfPromises)]).then(([imageDescriptions, pdfDescriptions]) => ({
      augmentedTask: buildAugmented(imageDescriptions.filter(Boolean), pdfDescriptions.filter(Boolean)),
      warnings: warnings,
    }));
  }
```

- [ ] **Step 4: Run the test harness — verify all tests pass**

Open `engine.test.html`. Expected: `49 passed, 0 failed`.

- [ ] **Step 5: Commit**

```bash
git add engine.js engine.test.html
git commit -m "feat(engine): analyze PDF attachments via Claude's document API (Anthropic key required)"
```

---

## Task 7: Midjourney/Stable Diffusion + image attachment integration (TDD)

**Files:**
- Modify: `engine.test.html`

No `engine.js` changes — this task verifies that everything built in Tasks 4–6 correctly reaches the rule-based Midjourney/Stable Diffusion builders, which is the whole point of decoupling attachment analysis from the mode toggle.

- [ ] **Step 1: Append tests**

Insert **before** `// ---- Runner ----`:

```js
    test("Midjourney target + image attachment folds the description into the rule-based prompt", async () => {
      const realFetch = window.fetch;
      window.fetch = () => Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ content: [{ text: "A misty pine forest at sunrise with golden light." }] }),
      });
      const r = await window.PromptEngine.generate({
        task: "make something inspired by this",
        targetModel: "midjourney",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        apiKey: "sk-ant-fake-key",
        attachments: [{ kind: "image", name: "forest.jpg", dataUrl: "data:image/jpeg;base64,abc" }],
      });
      window.fetch = realFetch;
      assertEqual(r.mode, "rule");
      assertIncludes(r.prompt, "A misty pine forest at sunrise with golden light.");
      assertIncludes(r.prompt, "--ar 16:9");
    });

    test("Stable Diffusion target + image attachment folds the description into the rule-based prompt", async () => {
      const realFetch = window.fetch;
      window.fetch = () => Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ content: [{ text: "A misty pine forest at sunrise with golden light." }] }),
      });
      const r = await window.PromptEngine.generate({
        task: "make something inspired by this",
        targetModel: "stable_diffusion",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
        apiKey: "sk-ant-fake-key",
        attachments: [{ kind: "image", name: "forest.jpg", dataUrl: "data:image/jpeg;base64,abc" }],
      });
      window.fetch = realFetch;
      assertEqual(r.mode, "rule");
      assertIncludes(r.prompt, "A misty pine forest at sunrise with golden light.");
      assertIncludes(r.prompt, "quality: masterpiece");
    });
```

- [ ] **Step 2: Run the test harness — verify it passes without further code changes**

Open `engine.test.html`. Expected: `51 passed, 0 failed`. If either test fails, the bug is in how `continueGenerate` passes the augmented task into `buildMidjourneyRulePrompt`/`buildStableDiffusionRulePrompt` (Task 4's restructuring) — re-check that `continueGenerate(options, task, warnings)` in `engine.js` uses its `task` parameter (the augmented one), not `options.task`, when calling `buildRuleBased`.

- [ ] **Step 3: Commit**

```bash
git add engine.test.html
git commit -m "test(engine): verify image attachments reach Midjourney/Stable Diffusion rule-based prompts"
```

---

## Task 8: UI — attach button, chip tray, and styling

**Files:**
- Modify: `index.html:27-31`
- Modify: `styles.css`

No automated tests — verified manually in Task 10, same approach the base app used for its HTML shell.

- [ ] **Step 1: Add attachment markup to `index.html`**

Replace:

```html
      <label for="task">Task description <span style="font-weight:normal;color:#6a7180;">(up to 4,000 characters, ~700 words)</span></label>
      <textarea id="task" rows="5" maxlength="4000" placeholder="Describe what you want the AI to do…" title="Up to 4,000 characters (~700 words)."></textarea>
      <div id="counter" class="counter">0 / 4000</div>
```

with:

```html
      <label for="task">Task description <span style="font-weight:normal;color:#6a7180;">(up to 4,000 characters, ~700 words)</span></label>
      <textarea id="task" rows="5" maxlength="4000" placeholder="Describe what you want the AI to do…" title="Up to 4,000 characters (~700 words)."></textarea>
      <div id="counter" class="counter">0 / 4000</div>

      <div class="attachments-row">
        <button id="attach-button" class="secondary" type="button">+ Attach</button>
        <div id="attachment-chips" class="attachment-chips"></div>
        <span id="attachment-counter" class="attachment-counter">0 / 3</span>
      </div>
      <input type="file" id="attach-input" class="hidden" multiple accept="image/jpeg,image/png,image/webp,image/gif,.pdf,.txt,.md,.js,.ts,.jsx,.tsx,.py,.rb,.go,.rs,.java,.c,.cpp,.h,.json,.yaml,.yml,.sh,.css,.html">
```

- [ ] **Step 2: Add attachment styles to `styles.css`**

Append to the end of `styles.css`:

```css
.attachments-row { display: flex; align-items: center; gap: 0.5em; margin-top: 0.5em; flex-wrap: wrap; }
.attachment-chips { display: flex; gap: 0.5em; flex-wrap: wrap; }
.attachment-chip {
  display: flex;
  align-items: center;
  gap: 0.4em;
  background: #f6f7f9;
  border: 1px solid #d8dde5;
  border-radius: 4px;
  padding: 0.25em 0.5em;
  font-size: 12px;
  max-width: 160px;
}
.attachment-chip img { width: 18px; height: 18px; object-fit: cover; border-radius: 2px; }
.attachment-chip .chip-icon { font-size: 14px; }
.attachment-chip .chip-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.attachment-chip .chip-remove { background: transparent; border: none; color: #c0392b; cursor: pointer; font-size: 13px; padding: 0; }
.attachment-counter { font-size: 11px; color: #6a7180; }
```

- [ ] **Step 3: Commit**

```bash
git add index.html styles.css
git commit -m "feat(ui): attach button, chip tray, and styling"
```

---

## Task 9: `app.js` — wire attachment state, validation, and chip rendering

**Files:**
- Modify: `app.js`
- Modify: `sw.js`

- [ ] **Step 1: Add new elements to the `els` object**

In `app.js`, replace:

```js
    saveSettings: $("save-settings"),
    toast: $("toast"),
  };
```

with:

```js
    saveSettings: $("save-settings"),
    toast: $("toast"),
    attachButton: $("attach-button"),
    attachInput: $("attach-input"),
    attachmentChips: $("attachment-chips"),
    attachmentCounter: $("attachment-counter"),
  };
```

- [ ] **Step 2: Add attachment state and helper functions**

Replace:

```js
  let lastResult = null;
  let outputDirty = false;
```

with:

```js
  let lastResult = null;
  let outputDirty = false;
  let attachments = [];

  function renderAttachmentChips() {
    els.attachmentCounter.textContent = `${attachments.length} / ${window.PromptAttachments.MAX_FILES}`;
    els.attachmentChips.innerHTML = attachments.map((a, i) => {
      const icon = a.kind === "image"
        ? `<img src="${a.dataUrl}" alt="">`
        : `<span class="chip-icon">${a.kind === "pdf" ? "📄" : "📝"}</span>`;
      const safeName = a.name.replace(/[<>&]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]));
      return `<div class="attachment-chip" data-index="${i}">${icon}<span class="chip-name">${safeName}</span><button class="chip-remove" data-remove="${i}" title="Remove">✕</button></div>`;
    }).join("");
  }

  async function handleFilesSelected(fileList) {
    for (const file of Array.from(fileList)) {
      const validation = window.PromptAttachments.validateNewFile(file, attachments.length);
      if (!validation.ok) {
        showToast(validation.error);
        continue;
      }
      try {
        const attachment = await window.PromptAttachments.readFile(file, validation.kind);
        attachments.push(attachment);
        renderAttachmentChips();
      } catch (e) {
        showToast(`Could not read "${file.name}".`);
      }
    }
  }

  function removeAttachment(index) {
    attachments.splice(index, 1);
    renderAttachmentChips();
  }

  function clearAttachments() {
    attachments = [];
    renderAttachmentChips();
  }
```

- [ ] **Step 3: Include attachments in disabled-controls and in `gatherOptions()`**

Replace:

```js
  function setFormDisabled(disabled) {
    [els.task, els.target, els.mode, els.tone, els.length, els.creativity, els.regenerate, els.copy, els.download, els.save].forEach(el => { el.disabled = disabled; });
  }
```

with:

```js
  function setFormDisabled(disabled) {
    [els.task, els.target, els.mode, els.tone, els.length, els.creativity, els.regenerate, els.copy, els.download, els.save, els.attachButton].forEach(el => { el.disabled = disabled; });
  }
```

Replace:

```js
  function gatherOptions() {
    return {
      task: els.task.value,
      targetModel: els.target.value,
      tone: els.tone.value,
      length: els.length.value,
      creativity: parseInt(els.creativity.value, 10),
      mode: els.mode.value,
      apiKey: window.PromptStorage.getApiKey(),
      isOnline: navigator.onLine,
    };
  }
```

with:

```js
  function gatherOptions() {
    return {
      task: els.task.value,
      targetModel: els.target.value,
      tone: els.tone.value,
      length: els.length.value,
      creativity: parseInt(els.creativity.value, 10),
      mode: els.mode.value,
      apiKey: window.PromptStorage.getApiKey(),
      isOnline: navigator.onLine,
      attachments: attachments,
    };
  }
```

- [ ] **Step 4: Show an "Analyzing attachments…" label while image/PDF attachments are present**

Replace:

```js
    setFormDisabled(true);
    els.generate.disabled = true;
    els.generate.innerHTML = '<span class="spinner"></span>Generating…';
```

with:

```js
    setFormDisabled(true);
    els.generate.disabled = true;
    const analyzing = attachments.some(a => a.kind === "image" || a.kind === "pdf");
    els.generate.innerHTML = `<span class="spinner"></span>${analyzing ? "Analyzing attachments…" : "Generating…"}`;
```

- [ ] **Step 5: Clear attachments after a successful save**

Replace:

```js
    const r = window.PromptStorage.saveEntry(entry);
    if (r.ok) showToast("Saved to history.");
    else if (r.error === "quota") showToast("Storage full — delete some history entries.");
    else showToast("Failed to save.");
```

with:

```js
    const r = window.PromptStorage.saveEntry(entry);
    if (r.ok) { showToast("Saved to history."); clearAttachments(); }
    else if (r.error === "quota") showToast("Storage full — delete some history entries.");
    else showToast("Failed to save.");
```

- [ ] **Step 6: Wire the attach button, file input, and chip removal**

In `wireEvents()`, replace:

```js
    window.addEventListener("online", () => { setOfflineUI(); showToast("Back online."); });
    window.addEventListener("offline", () => { setOfflineUI(); showToast("You are offline."); });
  }
```

with:

```js
    els.attachButton.addEventListener("click", () => els.attachInput.click());
    els.attachInput.addEventListener("change", () => {
      handleFilesSelected(els.attachInput.files);
      els.attachInput.value = "";
    });
    els.attachmentChips.addEventListener("click", (e) => {
      const idx = e.target.getAttribute("data-remove");
      if (idx !== null) removeAttachment(parseInt(idx, 10));
    });

    window.addEventListener("online", () => { setOfflineUI(); showToast("Back online."); });
    window.addEventListener("offline", () => { setOfflineUI(); showToast("You are offline."); });
  }
```

- [ ] **Step 7: Load `attachments.js` in `index.html`**

In `index.html`, replace:

```html
  <script src="engine.js"></script>
  <script src="storage.js"></script>
  <script src="export.js"></script>
  <script src="app.js"></script>
```

with:

```html
  <script src="engine.js"></script>
  <script src="storage.js"></script>
  <script src="export.js"></script>
  <script src="attachments.js"></script>
  <script src="app.js"></script>
```

- [ ] **Step 8: Cache `attachments.js` in the service worker**

In `sw.js`, replace:

```js
const SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./engine.js",
  "./storage.js",
  "./export.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];
```

with:

```js
const SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./engine.js",
  "./storage.js",
  "./export.js",
  "./attachments.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];
```

Bump the cache name so existing installs pick up the new shell file on next activation:

```js
const CACHE_NAME = "prompt-forge-v2";
```

- [ ] **Step 9: Run `engine.test.html` — confirm no regressions**

Open `engine.test.html`. Expected: `51 passed, 0 failed` (this task touches `app.js`/`sw.js`, which the engine test harness doesn't load, so the count should be unchanged from Task 7).

- [ ] **Step 10: Commit**

```bash
git add app.js sw.js index.html
git commit -m "feat(ui): wire attachment state, validation, chip rendering, and cache attachments.js"
```

---

## Task 10: Manual verification

**Files:** none (verification only)

- [ ] **Step 1: Final automated check**

Open `engine.test.html`. Expected: `51 passed, 0 failed`.

- [ ] **Step 2: Walk the manual checklist**

Using a real browser against `index.html` (a live API key needed for the AI-backed checks; the rest work with a fake key + mocked expectations replaced by manual inspection):

- [ ] Attach an image, generate with Claude target + AI mode → description-informed prompt.
- [ ] Attach a reference image, generate with Midjourney target (rule-based only) → description appears in the rule-based Midjourney prompt.
- [ ] Attach a 4th file → rejected with toast, tray still shows 3.
- [ ] Attach an 11MB file → rejected with toast.
- [ ] Attach a PDF with only an OpenAI key configured → warning naming the Anthropic-key requirement.
- [ ] Remove a chip → tray updates, file no longer sent on next Generate.
- [ ] Save to history after generating with attachments → history entry has no attachment data, only the resulting text; the chip tray empties out after the save.
- [ ] Go offline, attach an image, click Generate → offline-specific warning, no network tab activity for the vision call.
- [ ] Attach an image while the form is mid-generation (button disabled) → Attach button is disabled too, matching the rest of the form.

- [ ] **Step 3: Fix any issues found, then commit**

If the manual walk surfaces issues, fix them and commit. If everything passes, no commit is needed.

---

## Spec coverage check

| Spec section | Covered by |
|---|---|
| Scope (file types, limits, live-only history) | Tasks 2, 8, 9 |
| UI (chip tray, validation toasts, thumbnails) | Tasks 8, 9 |
| New input shape (`attachments` on options) | Task 4 |
| Attachment analysis step — text | Task 4 |
| Attachment analysis step — image | Task 5 |
| Attachment analysis step — PDF | Task 6 |
| Provider/target interaction (decoupled from mode) | Tasks 4–7 |
| Character cap interaction (short/long-task warnings on original task only) | Task 4 (warnings computed before `analyzeAttachments` call) |
| Error handling table | Tasks 4, 5, 6 (one test per row) |
| Testing — engine.test.html additions | Tasks 1–7 |
| Testing — manual checklist | Task 10 |
