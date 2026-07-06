# Prompt Forge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a PWA that converts a plain-language task description into a polished, model-appropriate prompt for Claude, ChatGPT, Midjourney, or Stable Diffusion, with a rule-based engine and an optional AI-powered engine that uses the user's API key.

**Architecture:** Plain HTML/CSS/JS (no framework) running as a Progressive Web App. Four JS modules: `engine.js` (pure prompt-generation logic, TDD), `storage.js` (localStorage + sessionStorage wrappers with schema versioning, TDD), `export.js` (clipboard + download), and `app.js` (DOM wiring). Service worker caches the app shell for offline use and installability.

**Tech Stack:** Plain JavaScript (ES2020+, no transpilation), HTML5, CSS3, PWA (`manifest.json` + service worker), no external libraries. Tests run in the browser via a custom `engine.test.html` harness — no Jest/Mocha.

**Spec:** `docs/superpowers/specs/2026-07-06-prompt-forge-design.md`

**Working directory:** All paths in this plan are relative to the `prompt-forge/` project root. Run all `git` and shell commands from there.

---

## File map

Created in this plan, in dependency order:

- `engine.js` — pure prompt-generation module. TDD. Exports `generate(options)`, model profiles, meta-prompts, temperature map.
- `storage.js` — localStorage + sessionStorage wrapper. TDD. Exports `listHistory`, `saveEntry`, `deleteEntry`, `getSettings`, `saveSettings`, `getApiKey`, `setApiKey`, `clearApiKey`, `migrate`, plus constant `CURRENT_SCHEMA_VERSION = 1`.
- `export.js` — clipboard and file download utilities. Tests are minimal (browser API), verified via the manual checklist.
- `index.html` — app shell. Holds the form, output panel, history list, settings panel, and loads the other modules.
- `styles.css` — minimal styling. Two-pane layout: form/controls on the left, output + history on the right.
- `app.js` — UI logic. Imports `engine`, `storage`, `export`. Wires DOM events, manages form state, renders output, history, settings.
- `manifest.json` — PWA manifest.
- `sw.js` — service worker. Caches the app shell.
- `icons/icon-192.png`, `icons/icon-512.png` — placeholder geometric icons.
- `engine.test.html` — browser-based test harness for `engine.js` and `storage.js`.

---

## Task ordering and rationale

Tasks 1–4 build and TDD the engine (the most logic-dense module). Tasks 5–6 build and TDD storage. Task 7 builds export. Task 8 is the HTML/CSS shell. Task 9 wires the UI. Task 10 adds the PWA bits. Task 11 creates the test harness. Task 12 creates the icons. Each task ends with a commit.

**Test runner:** `engine.test.html` is the single test harness. Tasks 1–6 grow it incrementally — after each task, a new test is added to the harness and verified. This means the harness is built progressively *while* the modules are being built, rather than all at once at the end. The harness file in Task 11 finalizes it (full list of tests, polish).

---

## Task 1: Engine skeleton with rule-based Claude path (TDD)

**Files:**
- Create: `engine.js`
- Create: `engine.test.html` (skeleton — will grow in later tasks)

- [ ] **Step 1: Create the test harness skeleton**

Create `engine.test.html` with this exact content:

```html
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Engine Tests</title>
  <style>
    body { font-family: monospace; padding: 1em; }
    .pass { color: #080; }
    .fail { color: #c00; }
    .summary { margin-top: 1em; font-weight: bold; }
  </style>
</head>
<body>
  <h1>Engine Tests</h1>
  <div id="results"></div>
  <div id="summary" class="summary"></div>
  <script src="engine.js"></script>
  <script>
    const tests = [];
    function test(name, fn) { tests.push({ name, fn }); }
    function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
    function assertEqual(a, b, msg) { assert(a === b, (msg || "assertEqual") + ` — expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
    function assertIncludes(haystack, needle, msg) { assert(haystack.includes(needle), (msg || "assertIncludes") + ` — expected to find ${JSON.stringify(needle)} in ${JSON.stringify(haystack)}`); }

    // ---- Tests for this task ----
    test("claude rule-based output uses XML tags", () => {
      const r = window.PromptEngine.generate({
        task: "Explain how DNS works",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
      });
      assertEqual(r.mode, "rule");
      assertIncludes(r.prompt, "<task>");
      assertIncludes(r.prompt, "</task>");
      assertIncludes(r.prompt, "Explain how DNS works");
    });

    test("missing task returns error", () => {
      const r = window.PromptEngine.generate({
        task: "",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
      });
      assert(r.prompt === null || (r.warnings && r.warnings.length > 0), "expected null prompt or warnings");
    });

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
  </script>
</body>
</html>
```

- [ ] **Step 2: Run the test harness to verify it fails**

Open `engine.test.html` in a browser. Expected: both tests fail with "PromptEngine is not defined" or similar.

- [ ] **Step 3: Create `engine.js` with the Claude rule-based path**

Create `engine.js` with this exact content:

```js
(function (global) {
  "use strict";

  const MODEL_PROFILES = {
    claude: {
      systemFrame: "Think carefully and respond with substantive content. Prefer structured output when the user asks for lists, plans, or analysis.",
      format: "xml",
    },
  };

  function buildClaudeRulePrompt(task, options) {
    const parts = [];
    parts.push(MODEL_PROFILES.claude.systemFrame);
    parts.push("");
    parts.push(`<task>\n${task}\n</task>`);
    parts.push("");
    parts.push(`<style>\nTone: ${options.tone}. Length: ${options.length}.\n</style>`);
    parts.push("");
    parts.push(`<output_format>\nAfter your response, stop. Do not continue with follow-up suggestions or questions unless explicitly asked.\n</output_format>`);
    return parts.join("\n");
  }

  function generate(options) {
    options = options || {};
    const warnings = [];
    const task = (options.task || "").trim();
    if (!task) {
      return { prompt: null, mode: "rule", warnings: ["Task description is required."] };
    }
    if (task.length < 5) {
      warnings.push("Task description is very short — consider adding more detail for better results.");
    }
    if (options.targetModel === "claude") {
      return { prompt: buildClaudeRulePrompt(task, options), mode: "rule", warnings };
    }
    return { prompt: null, mode: "rule", warnings: ["Unsupported target model in this build: " + options.targetModel] };
  }

  global.PromptEngine = { generate, MODEL_PROFILES };
})(window);
```

- [ ] **Step 4: Run the test harness to verify it passes**

Open `engine.test.html` in a browser. Expected: `2 passed, 0 failed` in green. The Claude test should show the output uses `<task>` and `</task>` and contains the task string. The missing-task test should pass because the engine returns null/warnings.

- [ ] **Step 5: Commit**

```bash
git add engine.js engine.test.html
git commit -m "feat(engine): Claude rule-based path with TDD scaffold"
```

---

## Task 2: Engine — refine Claude path (length, tone override, code heuristic, creativity tiers)

**Files:**
- Modify: `engine.js`
- Modify: `engine.test.html` (append new tests inside the harness)

- [ ] **Step 1: Append new tests to `engine.test.html`**

Insert these new tests **before the `// ---- Runner ----` line** in the `<script>` block:

```js
    test("claude long length adds thoroughness directive", () => {
      const r = window.PromptEngine.generate({
        task: "Write a guide to remote work",
        targetModel: "claude",
        tone: "neutral",
        length: "long",
        creativity: 5,
        mode: "rule",
      });
      assertIncludes(r.prompt, "Be thorough");
    });

    test("claude code-related task prepends 'Think step by step'", () => {
      const r = window.PromptEngine.generate({
        task: "Write a function that reverses a linked list",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
      });
      assertIncludes(r.prompt, "Think step by step");
      assertIncludes(r.prompt, "function that reverses a linked list");
    });

    test("claude creativity 0 includes literal directive", () => {
      const r = window.PromptEngine.generate({
        task: "List three fruits",
        targetModel: "claude",
        tone: "neutral",
        length: "short",
        creativity: 0,
        mode: "rule",
      });
      assertIncludes(r.prompt, "literal and deterministic");
    });

    test("claude creativity 10 includes interpretive-risks directive", () => {
      const r = window.PromptEngine.generate({
        task: "List three fruits",
        targetModel: "claude",
        tone: "neutral",
        length: "short",
        creativity: 10,
        mode: "rule",
      });
      assertIncludes(r.prompt, "interpretive risks");
    });
```

- [ ] **Step 2: Run the test harness — new tests should fail**

Open `engine.test.html`. Expected: 2 pass, 4 fail. The four new tests fail because the engine currently doesn't handle length/long, code-prepend, or creativity tiers.

- [ ] **Step 3: Replace `engine.js` with the expanded Claude path**

Replace the entire contents of `engine.js` with:

```js
(function (global) {
  "use strict";

  const MODEL_PROFILES = {
    claude: {
      systemFrame: "Think carefully and respond with substantive content. Prefer structured output when the user asks for lists, plans, or analysis.",
      format: "xml",
    },
  };

  const CODE_KEYWORDS = /\b(code|function|script|regex|algorithm)\b/i;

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
    const parts = [];
    parts.push(MODEL_PROFILES.claude.systemFrame);
    parts.push("");

    let body = "";
    if (CODE_KEYWORDS.test(task)) {
      body += "Think step by step before writing code. Consider edge cases.\n\n";
    }
    body += `<task>\n${task}\n</task>\n`;

    const styleLines = [`Tone: ${options.tone}. Length: ${options.length}.`];
    if (options.length === "long") {
      styleLines.push("Be thorough. If the answer would exceed 500 words, organize it with headers and consider a brief summary at the top.");
    }
    const cd = creativityDirective(options.creativity);
    if (cd) styleLines.push(cd);
    body += `\n<style>\n${styleLines.join(" ")}\n</style>\n`;

    body += `\n<output_format>\nAfter your response, stop. Do not continue with follow-up suggestions or questions unless explicitly asked.\n</output_format>`;

    parts.push(body);
    return parts.join("\n");
  }

  function generate(options) {
    options = options || {};
    const warnings = [];
    const task = (options.task || "").trim();
    if (!task) {
      return { prompt: null, mode: "rule", warnings: ["Task description is required."] };
    }
    if (task.split(/\s+/).length < 5) {
      warnings.push("Task description is very short — consider adding more detail for better results.");
    }
    if (options.targetModel === "claude") {
      return { prompt: buildClaudeRulePrompt(task, options), mode: "rule", warnings };
    }
    return { prompt: null, mode: "rule", warnings: ["Unsupported target model in this build: " + options.targetModel] };
  }

  global.PromptEngine = { generate, MODEL_PROFILES };
})(window);
```

- [ ] **Step 4: Run the test harness — all tests should pass**

Open `engine.test.html`. Expected: `6 passed, 0 failed` in green.

- [ ] **Step 5: Commit**

```bash
git add engine.js engine.test.html
git commit -m "feat(engine): Claude path refinements (length, code, creativity tiers)"
```

---

## Task 3: Engine — ChatGPT, Midjourney, Stable Diffusion rule paths

**Files:**
- Modify: `engine.js`
- Modify: `engine.test.html`

- [ ] **Step 1: Append new tests for ChatGPT and image targets**

Insert these tests in `engine.test.html` **before the `// ---- Runner ----` line**:

```js
    test("chatgpt rule-based output uses markdown sections", () => {
      const r = window.PromptEngine.generate({
        task: "Explain how DNS works",
        targetModel: "chatgpt",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
      });
      assertEqual(r.mode, "rule");
      assertIncludes(r.prompt, "## Task");
      assertIncludes(r.prompt, "## Style");
      assertIncludes(r.prompt, "## Output");
      assertIncludes(r.prompt, "expert assistant");
      assertIncludes(r.prompt, "Explain how DNS works");
    });

    test("midjourney rule-based strips conversational phrases and appends flags", () => {
      const r = window.PromptEngine.generate({
        task: "Please, can you make an image of a serene mountain landscape at dawn?",
        targetModel: "midjourney",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
      });
      assertEqual(r.mode, "rule");
      assert(!r.prompt.toLowerCase().startsWith("please"), "should strip 'please'");
      assert(!r.prompt.toLowerCase().includes("can you"), "should strip 'can you'");
      assertIncludes(r.prompt, "serene mountain landscape at dawn");
      assertIncludes(r.prompt, "--ar 16:9");
      assertIncludes(r.prompt, "--v 6");
    });

    test("stable diffusion rule-based uses comma-separated label tags", () => {
      const r = window.PromptEngine.generate({
        task: "a fox in a snowy forest",
        targetModel: "stable_diffusion",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
      });
      assertEqual(r.mode, "rule");
      assertIncludes(r.prompt, "subject: a fox in a snowy forest");
      assertIncludes(r.prompt, "style:");
      assertIncludes(r.prompt, "quality: masterpiece");
      assertIncludes(r.prompt, "# negative:");
    });

    test("technical tone with image target is overridden to neutral with warning", () => {
      const r = window.PromptEngine.generate({
        task: "a futuristic cityscape",
        targetModel: "midjourney",
        tone: "technical",
        length: "medium",
        creativity: 5,
        mode: "rule",
      });
      assert(r.warnings && r.warnings.some(w => w.toLowerCase().includes("technical")), "expected tone-override warning");
    });

    test("visual task on text target produces soft warning", () => {
      const r = window.PromptEngine.generate({
        task: "draw a picture of a cat",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "rule",
      });
      assert(r.warnings && r.warnings.some(w => w.toLowerCase().includes("image") || w.toLowerCase().includes("midjourney")), "expected visual-on-text warning");
    });
```

- [ ] **Step 2: Run the test harness — new tests should fail**

Open `engine.test.html`. Expected: 6 pass, 5 fail. All five new tests fail.

- [ ] **Step 3: Replace `engine.js` with all four model paths**

Replace the entire contents of `engine.js` with:

```js
(function (global) {
  "use strict";

  const MODEL_PROFILES = {
    claude: {
      systemFrame: "Think carefully and respond with substantive content. Prefer structured output when the user asks for lists, plans, or analysis.",
      format: "xml",
      tagWrap: "xml",
    },
    chatgpt: {
      systemFrame: "You are an expert assistant. You are precise, well-organized, and avoid filler. When the user asks for structured output, use markdown headings, lists, or code blocks as appropriate.",
      format: "markdown",
      tagWrap: "markdown",
    },
    midjourney: {
      systemFrame: null,
      format: "tag",
      tagWrap: "none",
    },
    stable_diffusion: {
      systemFrame: null,
      format: "tag",
      tagWrap: "label",
    },
  };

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
    const parts = [];
    parts.push(MODEL_PROFILES.claude.systemFrame);
    parts.push("");

    let body = "";
    if (CODE_KEYWORDS.test(task)) {
      body += "Think step by step before writing code. Consider edge cases.\n\n";
    }
    body += `<task>\n${task}\n</task>\n`;

    const styleLines = [`Tone: ${options.tone}. Length: ${options.length}.`];
    if (options.length === "long") {
      styleLines.push("Be thorough. If the answer would exceed 500 words, organize it with headers and consider a brief summary at the top.");
    }
    const cd = creativityDirective(options.creativity);
    if (cd) styleLines.push(cd);
    body += `\n<style>\n${styleLines.join(" ")}\n</style>\n`;

    body += `\n<output_format>\nAfter your response, stop. Do not continue with follow-up suggestions or questions unless explicitly asked.\n</output_format>`;

    parts.push(body);
    return parts.join("\n");
  }

  function buildChatGPTRulePrompt(task, options) {
    const parts = [];
    parts.push(MODEL_PROFILES.chatgpt.systemFrame);
    parts.push("");

    let body = "## Task\n";
    if (CODE_KEYWORDS.test(task)) {
      body += "Think step by step before writing code. Consider edge cases.\n\n";
    }
    body += `${task}\n`;

    const styleLines = [`Tone: ${options.tone}. Length: ${options.length}.`];
    if (options.length === "long") {
      styleLines.push("Be thorough. If the answer would exceed 500 words, organize it with headers and consider a brief summary at the top.");
    }
    const cd = creativityDirective(options.creativity);
    if (cd) styleLines.push(cd);
    body += `\n## Style\n${styleLines.join(" ")}\n`;

    body += `\n## Output\nRespond only with the deliverable. End your turn there.`;

    parts.push(body);
    return parts.join("\n");
  }

  function stripConversational(task) {
    return task.replace(CONVERSATIONAL_PREFIX, "").trim();
  }

  function buildMidjourneyRulePrompt(task, options) {
    const subject = stripConversational(task);
    const parts = [subject];
    if (options.creativity >= 3) parts.push("cinematic lighting");
    if (options.creativity >= 7) {
      parts.push("rule of thirds composition", "wide-angle lens", "atmospheric mood");
    }
    if (options.creativity >= 9) parts.push("dramatic atmosphere", "--chaos 30");
    parts.push("high detail", "sharp focus", "--ar 16:9", "--v 6", "--q 2");
    return parts.join(", ");
  }

  function buildStableDiffusionRulePrompt(task, options) {
    const subject = stripConversational(task);
    const parts = [`subject: ${subject}`];
    if (options.creativity >= 3) parts.push("style: cinematic, photorealistic");
    if (options.creativity >= 7) {
      parts.push("lighting: golden hour", "composition: rule of thirds", "camera: 35mm");
    }
    if (options.creativity >= 9) parts.push("mood: dramatic, ethereal", "lighting: dramatic chiaroscuro", "weighting: (creative:1.3)");
    parts.push("quality: masterpiece, high detail");
    parts.push("# negative: blurry, low quality, watermark, deformed");
    return parts.join(", ");
  }

  function generate(options) {
    options = options || {};
    const warnings = [];
    const task = (options.task || "").trim();
    if (!task) {
      return { prompt: null, mode: "rule", warnings: ["Task description is required."] };
    }
    if (task.split(/\s+/).length < 5) {
      warnings.push("Task description is very short — consider adding more detail for better results.");
    }
    if (task.length > 3500) {
      warnings.push("This is a long task description. AI mode may truncate it near provider token limits; rule-based mode will produce a long prompt.");
    }

    const isImage = options.targetModel === "midjourney" || options.targetModel === "stable_diffusion";
    const isText = options.targetModel === "claude" || options.targetModel === "chatgpt";

    if (isText && VISUAL_KEYWORDS.test(task)) {
      warnings.push("Heads up: this task sounds visual but you targeted a text model. Switch target to Midjourney or Stable Diffusion if you want image generation.");
    }

    if (isImage && options.tone === "technical") {
      warnings.push("Tone 'technical' has no effect on image-generation prompts — used neutral tone instead.");
      options = Object.assign({}, options, { tone: "neutral" });
    }

    switch (options.targetModel) {
      case "claude": return { prompt: buildClaudeRulePrompt(task, options), mode: "rule", warnings };
      case "chatgpt": return { prompt: buildChatGPTRulePrompt(task, options), mode: "rule", warnings };
      case "midjourney": return { prompt: buildMidjourneyRulePrompt(task, options), mode: "rule", warnings };
      case "stable_diffusion": return { prompt: buildStableDiffusionRulePrompt(task, options), mode: "rule", warnings };
      default: return { prompt: null, mode: "rule", warnings: ["Unsupported target model: " + options.targetModel] };
    }
  }

  global.PromptEngine = { generate, MODEL_PROFILES };
})(window);
```

- [ ] **Step 4: Run the test harness — all tests should pass**

Open `engine.test.html`. Expected: `11 passed, 0 failed` in green.

- [ ] **Step 5: Commit**

```bash
git add engine.js engine.test.html
git commit -m "feat(engine): ChatGPT, Midjourney, Stable Diffusion rule paths"
```

---

## Task 4: Engine — AI strategy, provider selection, temperature map, offline short-circuit

**Files:**
- Modify: `engine.js`
- Modify: `engine.test.html`

- [ ] **Step 1: Append new tests for the AI path and provider selection**

Insert these tests in `engine.test.html` **before the `// ---- Runner ----` line**:

```js
    test("AI mode with no API key falls back to rule with warning", () => {
      const r = window.PromptEngine.generate({
        task: "Explain how DNS works",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "ai",
        apiKey: "",
      });
      assertEqual(r.mode, "rule");
      assert(r.warnings && r.warnings.some(w => w.toLowerCase().includes("api key")), "expected API-key warning");
      assert(r.prompt && r.prompt.includes("Explain how DNS works"), "expected rule-based prompt as fallback");
    });

    test("AI mode: target ChatGPT but only Anthropic key set → rule fallback with mismatch warning", () => {
      const r = window.PromptEngine.generate({
        task: "Explain how DNS works",
        targetModel: "chatgpt",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "ai",
        apiKey: "sk-ant-fake-key",
      });
      assertEqual(r.mode, "rule");
      assert(r.warnings && r.warnings.some(w => w.toLowerCase().includes("chatgpt") || w.toLowerCase().includes("anthropic")), "expected mismatch warning");
    });

    test("AI mode: target Claude but only OpenAI key set → rule fallback with mismatch warning", () => {
      const r = window.PromptEngine.generate({
        task: "Explain how DNS works",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "ai",
        apiKey: "sk-fake-openai-key",
      });
      assertEqual(r.mode, "rule");
      assert(r.warnings && r.warnings.some(w => w.toLowerCase().includes("claude") || w.toLowerCase().includes("openai")), "expected mismatch warning");
    });

    test("AI mode with image target always uses rule and warns", () => {
      const r = window.PromptEngine.generate({
        task: "a fox in a snowy forest",
        targetModel: "midjourney",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "ai",
        apiKey: "sk-ant-fake-key",
      });
      assertEqual(r.mode, "rule");
      assert(r.warnings && r.warnings.some(w => w.toLowerCase().includes("image") || w.toLowerCase().includes("midjourney")), "expected image-AI warning");
    });

    test("temperatureForProvider: anthropic creativity 0 → 0.2, 5 → 0.6, 10 → 1.0", () => {
      assertEqual(window.PromptEngine.temperatureForProvider("anthropic", 0), 0.2);
      assertEqual(window.PromptEngine.temperatureForProvider("anthropic", 5), 0.6);
      assertEqual(window.PromptEngine.temperatureForProvider("anthropic", 10), 1.0);
    });

    test("temperatureForProvider: openai creativity 0 → 0.2, 5 → 1.1, 10 → 2.0", () => {
      assertEqual(window.PromptEngine.temperatureForProvider("openai", 0), 0.2);
      assertEqual(window.PromptEngine.temperatureForProvider("openai", 5), 1.1);
      assertEqual(window.PromptEngine.temperatureForProvider("openai", 10), 2.0);
    });

    test("AI mode + offline short-circuits to rule with offline warning, no fetch", () => {
      let fetchCalled = false;
      const realFetch = window.fetch;
      window.fetch = () => { fetchCalled = true; return Promise.reject(new Error("should not be called")); };
      const r = window.PromptEngine.generate({
        task: "Explain how DNS works",
        targetModel: "claude",
        tone: "neutral",
        length: "medium",
        creativity: 5,
        mode: "ai",
        apiKey: "sk-ant-fake-key",
        isOnline: false,
      });
      window.fetch = realFetch;
      assertEqual(r.mode, "rule");
      assertEqual(fetchCalled, false, "fetch should not be called when offline");
      assert(r.warnings && r.warnings.some(w => w.toLowerCase().includes("offline")), "expected offline warning");
    });
```

- [ ] **Step 2: Run the test harness — new tests should fail**

Open `engine.test.html`. Expected: 11 pass, 7 fail. All new tests fail because the engine has no AI path or temperature map yet.

- [ ] **Step 3: Replace `engine.js` with the full engine including AI strategy**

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
    const t = m.intercept + creativity * m.slope;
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

  function stripConversational(task) { return task.replace(CONVERSATIONAL_PREFIX, "").trim(); }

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

  function generate(options) {
    options = options || {};
    const warnings = [];
    const task = (options.task || "").trim();
    if (!task) return { prompt: null, mode: "rule", warnings: ["Task description is required."] };
    if (task.split(/\s+/).length < 5) warnings.push("Task description is very short — consider adding more detail for better results.");
    if (task.length > 3500) warnings.push("This is a long task description. AI mode may truncate it near provider token limits; rule-based mode will produce a long prompt.");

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

  global.PromptEngine = { generate, temperatureForProvider, MODEL_PROFILES, META_PROMPTS, TEMPERATURE_MAP };
})(window);
```

- [ ] **Step 4: Run the test harness — all tests should pass**

Open `engine.test.html`. Expected: `18 passed, 0 failed` in green.

- [ ] **Step 5: Commit**

```bash
git add engine.js engine.test.html
git commit -m "feat(engine): AI strategy with provider selection, temperature map, offline short-circuit"
```

---

## Task 5: Storage — basic API (settings, history) with schema versioning (TDD)

**Files:**
- Create: `storage.js`
- Modify: `engine.test.html` (add storage tests, also load storage.js)

- [ ] **Step 1: Add storage tests to `engine.test.html`**

First, modify the `<script src="engine.js">` line in `engine.test.html` to also load `storage.js`:

```html
  <script src="engine.js"></script>
  <script src="storage.js"></script>
```

Then insert these tests **before the `// ---- Runner ----` line**:

```js
    // ---- Storage tests ----
    test("storage: listHistory returns [] when no history", () => {
      localStorage.removeItem("pf.history");
      const list = window.PromptStorage.listHistory();
      assert(Array.isArray(list), "expected array");
      assertEqual(list.length, 0);
    });

    test("storage: saveEntry then listHistory returns the entry", () => {
      localStorage.removeItem("pf.history");
      const entry = { id: "test-1", schema_version: 1, timestamp: 1, task: "x", target: "claude", tone: "neutral", length: "short", creativity: 5, result: "y", modeUsed: "rule" };
      const r = window.PromptStorage.saveEntry(entry);
      assertEqual(r.ok, true);
      const list = window.PromptStorage.listHistory();
      assertEqual(list.length, 1);
      assertEqual(list[0].id, "test-1");
    });

    test("storage: deleteEntry removes the entry", () => {
      localStorage.removeItem("pf.history");
      window.PromptStorage.saveEntry({ id: "a", schema_version: 1, timestamp: 1, task: "x", target: "claude", tone: "neutral", length: "short", creativity: 5, result: "y", modeUsed: "rule" });
      window.PromptStorage.saveEntry({ id: "b", schema_version: 1, timestamp: 2, task: "z", target: "claude", tone: "neutral", length: "short", creativity: 5, result: "w", modeUsed: "rule" });
      window.PromptStorage.deleteEntry("a");
      const list = window.PromptStorage.listHistory();
      assertEqual(list.length, 1);
      assertEqual(list[0].id, "b");
    });

    test("storage: getSettings returns {} when no settings", () => {
      localStorage.removeItem("pf.settings");
      const s = window.PromptStorage.getSettings();
      assertEqual(typeof s, "object");
    });

    test("storage: saveSettings then getSettings returns the settings", () => {
      localStorage.removeItem("pf.settings");
      window.PromptStorage.saveSettings({ defaultTone: "casual" });
      assertEqual(window.PromptStorage.getSettings().defaultTone, "casual");
    });
```

- [ ] **Step 2: Run the test harness — storage tests should fail**

Open `engine.test.html`. Expected: 18 pass, 5 fail. All new tests fail because `storage.js` doesn't exist.

- [ ] **Step 3: Create `storage.js` with the basic API**

Create `storage.js` with this exact content:

```js
(function (global) {
  "use strict";

  const CURRENT_SCHEMA_VERSION = 1;
  const HISTORY_KEY = "pf.history";
  const SETTINGS_KEY = "pf.settings";
  const API_KEY_STORE = "sessionStorage";
  const API_KEY_KEY = "pf.apiKey";

  function _readJSON(store, key) {
    try {
      const raw = store.getItem(key);
      if (raw === null) return null;
      return JSON.parse(raw);
    } catch (e) {
      console.warn("storage: failed to parse", key, e);
      return null;
    }
  }

  function _writeJSON(store, key, value) {
    try {
      store.setItem(key, JSON.stringify(value));
      return { ok: true };
    } catch (e) {
      if (e && e.name === "QuotaExceededError") return { ok: false, error: "quota" };
      return { ok: false, error: "unknown" };
    }
  }

  function listHistory() {
    const arr = _readJSON(localStorage, HISTORY_KEY) || [];
    if (!Array.isArray(arr)) return [];
    return arr;
  }

  function saveEntry(entry) {
    if (!entry || typeof entry !== "object") return { ok: false, error: "invalid" };
    if (entry.schema_version === undefined) entry.schema_version = CURRENT_SCHEMA_VERSION;
    const arr = listHistory();
    arr.push(entry);
    return _writeJSON(localStorage, HISTORY_KEY, arr);
  }

  function deleteEntry(id) {
    const arr = listHistory();
    const filtered = arr.filter(e => e.id !== id);
    return _writeJSON(localStorage, HISTORY_KEY, filtered);
  }

  function getSettings() {
    return _readJSON(localStorage, SETTINGS_KEY) || {};
  }

  function saveSettings(settings) {
    return _writeJSON(localStorage, SETTINGS_KEY, settings);
  }

  function getApiKey() {
    try { return sessionStorage.getItem(API_KEY_KEY) || ""; } catch (e) { return ""; }
  }

  function setApiKey(key) {
    try {
      if (!key) sessionStorage.removeItem(API_KEY_KEY);
      else sessionStorage.setItem(API_KEY_KEY, key);
      return { ok: true };
    } catch (e) { return { ok: false, error: "unknown" }; }
  }

  function clearApiKey() {
    try { sessionStorage.removeItem(API_KEY_KEY); return { ok: true }; } catch (e) { return { ok: false, error: "unknown" }; }
  }

  function migrate(entry) {
    if (entry === null || typeof entry !== "object") return null;
    if (entry.schema_version === undefined) entry.schema_version = 1;
    if (entry.schema_version > CURRENT_SCHEMA_VERSION) return null;
    return entry;
  }

  global.PromptStorage = {
    CURRENT_SCHEMA_VERSION: CURRENT_SCHEMA_VERSION,
    listHistory: listHistory,
    saveEntry: saveEntry,
    deleteEntry: deleteEntry,
    getSettings: getSettings,
    saveSettings: saveSettings,
    getApiKey: getApiKey,
    setApiKey: setApiKey,
    clearApiKey: clearApiKey,
    migrate: migrate,
  };
})(window);
```

- [ ] **Step 4: Run the test harness — all tests should pass**

Open `engine.test.html`. Expected: `23 passed, 0 failed` in green.

- [ ] **Step 5: Commit**

```bash
git add storage.js engine.test.html
git commit -m "feat(storage): basic API with localStorage + sessionStorage split"
```

---

## Task 6: Storage — schema versioning on the read path (migrate + filter)

**Files:**
- Modify: `storage.js`
- Modify: `engine.test.html` (add migrate tests)

- [ ] **Step 1: Append migrate tests to `engine.test.html`**

Insert these tests **before the `// ---- Runner ----` line**:

```js
    test("storage: migrate passes v1 entry through unchanged", () => {
      const e = { id: "x", schema_version: 1, timestamp: 1, task: "x", target: "claude", tone: "neutral", length: "short", creativity: 5, result: "y", modeUsed: "rule" };
      const out = window.PromptStorage.migrate(e);
      assertEqual(out.schema_version, 1);
      assertEqual(out.id, "x");
    });

    test("storage: migrate returns null for entries with schema_version higher than CURRENT", () => {
      const originalWarn = console.warn;
      const warnings = [];
      console.warn = (...args) => warnings.push(args);
      const e = { id: "future", schema_version: 999, timestamp: 1, task: "x", target: "claude", tone: "neutral", length: "short", creativity: 5, result: "y", modeUsed: "rule" };
      const out = window.PromptStorage.migrate(e);
      console.warn = originalWarn;
      assertEqual(out, null);
    });

    test("storage: migrate treats missing schema_version as v1 (back-compat)", () => {
      const e = { id: "old", timestamp: 1, task: "x", target: "claude", tone: "neutral", length: "short", creativity: 5, result: "y", modeUsed: "rule" };
      const out = window.PromptStorage.migrate(e);
      assertEqual(out.schema_version, 1);
    });

    test("storage: listHistory runs migrate and filters newer-version entries with warning", () => {
      localStorage.removeItem("pf.history");
      const future = { id: "future", schema_version: 999, timestamp: 1, task: "x", target: "claude", tone: "neutral", length: "short", creativity: 5, result: "y", modeUsed: "rule" };
      const ok = { id: "ok", schema_version: 1, timestamp: 1, task: "x", target: "claude", tone: "neutral", length: "short", creativity: 5, result: "y", modeUsed: "rule" };
      localStorage.setItem("pf.history", JSON.stringify([future, ok]));
      const originalWarn = console.warn;
      const warnings = [];
      console.warn = (...args) => warnings.push(args.join(" "));
      const list = window.PromptStorage.listHistory();
      console.warn = originalWarn;
      assertEqual(list.length, 1);
      assertEqual(list[0].id, "ok");
      assert(warnings.some(w => w.includes("future") && w.includes("999")), "expected console warning naming the entry");
    });

    test("storage: API key is in sessionStorage, not localStorage", () => {
      window.PromptStorage.setApiKey("sk-ant-test");
      assertEqual(sessionStorage.getItem("pf.apiKey"), "sk-ant-test");
      assertEqual(localStorage.getItem("pf.apiKey"), null);
      window.PromptStorage.clearApiKey();
    });
```

- [ ] **Step 2: Run the test harness — migrate tests should fail**

Open `engine.test.html`. Expected: 23 pass, 5 fail. The new tests fail because `listHistory` does not yet run `migrate` and `migrate` does not yet filter newer-version entries.

- [ ] **Step 3: Update `storage.js` to wire `migrate` into `listHistory`**

Replace the `listHistory` function in `storage.js` with this version (everything else stays the same):

```js
  function listHistory() {
    const arr = _readJSON(localStorage, HISTORY_KEY) || [];
    if (!Array.isArray(arr)) return [];
    const out = [];
    for (const entry of arr) {
      const migrated = migrate(entry);
      if (migrated === null) {
        const id = entry && entry.id !== undefined ? String(entry.id) : "(unknown)";
        const ver = entry && entry.schema_version !== undefined ? String(entry.schema_version) : "(missing)";
        console.warn("storage: filtering history entry with unrecognized schema_version", { id: id, schema_version: ver });
        continue;
      }
      out.push(migrated);
    }
    return out;
  }
```

Also update `migrate` to ensure missing `schema_version` is treated as 1 (the v1 implementation already does this — verify the existing function has the `if (entry.schema_version === undefined) entry.schema_version = 1;` line; it does).

- [ ] **Step 4: Run the test harness — all tests should pass**

Open `engine.test.html`. Expected: `28 passed, 0 failed` in green.

- [ ] **Step 5: Commit**

```bash
git add storage.js engine.test.html
git commit -m "feat(storage): wire migrate() into listHistory, filter future-version entries"
```

---

## Task 7: Export module — clipboard + download

**Files:**
- Create: `export.js`

(No TDD for this task — the browser clipboard API and download anchor behavior are best verified manually. The function bodies are small and the test harness overhead isn't worth it for two utility functions.)

- [ ] **Step 1: Create `export.js`**

Create `export.js` with this exact content:

```js
(function (global) {
  "use strict";

  function copyToClipboard(text) {
    if (navigator && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
    }
    return Promise.resolve(false);
  }

  function downloadAsFile(text, filename) {
    filename = filename || "prompt.md";
    const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  global.PromptExport = { copyToClipboard: copyToClipboard, downloadAsFile: downloadAsFile };
})(window);
```

- [ ] **Step 2: Commit**

```bash
git add export.js
git commit -m "feat(export): clipboard copy and file download"
```

---

## Task 8: HTML shell + CSS

**Files:**
- Create: `index.html`
- Create: `styles.css`

- [ ] **Step 1: Create `styles.css`**

Create `styles.css` with this exact content:

```css
* { box-sizing: border-box; }

body {
  margin: 0;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 14px;
  color: #222;
  background: #f6f7f9;
}

header {
  background: #1f2430;
  color: #fff;
  padding: 0.75em 1em;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

header h1 { font-size: 16px; margin: 0; font-weight: 600; }

.tabs { display: flex; gap: 0.5em; }
.tabs button {
  background: transparent;
  color: #cfd2da;
  border: 1px solid #3a4150;
  padding: 0.3em 0.8em;
  border-radius: 4px;
  cursor: pointer;
  font-size: 13px;
}
.tabs button.active { background: #2a3142; color: #fff; border-color: #4a5266; }

main {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1em;
  padding: 1em;
  max-width: 1200px;
  margin: 0 auto;
}

@media (max-width: 800px) { main { grid-template-columns: 1fr; } }

.panel {
  background: #fff;
  border: 1px solid #d8dde5;
  border-radius: 6px;
  padding: 1em;
}

.panel h2 { font-size: 14px; margin: 0 0 0.75em 0; color: #1f2430; }

label { display: block; margin-top: 0.75em; font-size: 12px; color: #4a5266; font-weight: 500; }
label:first-of-type { margin-top: 0; }

input[type="text"], textarea, select {
  width: 100%;
  padding: 0.5em;
  border: 1px solid #c5cbd6;
  border-radius: 4px;
  font-family: inherit;
  font-size: 13px;
  background: #fff;
  color: #222;
}
textarea { resize: vertical; min-height: 100px; font-family: ui-monospace, "Cascadia Code", monospace; }

.counter { font-size: 11px; color: #6a7180; margin-top: 0.25em; text-align: right; }
.counter.warn { color: #b87a00; }
.counter.over { color: #c0392b; }

.row { display: flex; gap: 0.75em; }
.row > * { flex: 1; }

button.primary {
  background: #2f6feb;
  color: #fff;
  border: none;
  padding: 0.6em 1em;
  border-radius: 4px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  margin-top: 1em;
}
button.primary:disabled { background: #9bb6e8; cursor: not-allowed; }
button.secondary {
  background: #fff;
  color: #1f2430;
  border: 1px solid #c5cbd6;
  padding: 0.5em 0.9em;
  border-radius: 4px;
  font-size: 13px;
  cursor: pointer;
}
button.secondary:disabled { color: #aab0bb; cursor: not-allowed; }

.spinner {
  display: inline-block;
  width: 12px; height: 12px;
  border: 2px solid rgba(255,255,255,0.4);
  border-top-color: #fff;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
  vertical-align: middle;
  margin-right: 0.4em;
}
@keyframes spin { to { transform: rotate(360deg); } }

.warnings {
  background: #fff8e1;
  border: 1px solid #f0d97a;
  border-radius: 4px;
  padding: 0.5em 0.75em;
  margin: 0.5em 0;
  font-size: 12px;
  color: #6b5300;
}
.warnings ul { margin: 0; padding-left: 1.2em; }
.warnings li { margin: 0.15em 0; }

.offline-banner {
  background: #fde8e8;
  border: 1px solid #f5b7b7;
  color: #7a1a1a;
  padding: 0.5em 1em;
  text-align: center;
  font-size: 13px;
  font-weight: 500;
}

.output-box {
  background: #fafbfc;
  border: 1px solid #d8dde5;
  border-radius: 4px;
  padding: 0.75em;
  font-family: ui-monospace, "Cascadia Code", monospace;
  font-size: 13px;
  white-space: pre-wrap;
  min-height: 200px;
  max-height: 500px;
  overflow-y: auto;
}

.output-actions { display: flex; gap: 0.5em; margin-top: 0.75em; flex-wrap: wrap; }

.history-list { list-style: none; padding: 0; margin: 0; max-height: 400px; overflow-y: auto; }
.history-list li {
  border: 1px solid #e2e6ed;
  border-radius: 4px;
  padding: 0.5em 0.75em;
  margin-bottom: 0.5em;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.5em;
  cursor: pointer;
  font-size: 12px;
}
.history-list li:hover { background: #f6f7f9; }
.history-list .meta { color: #6a7180; font-size: 11px; }
.history-list .delete-btn { background: transparent; border: none; color: #c0392b; cursor: pointer; font-size: 14px; }

.toast {
  position: fixed;
  bottom: 1em;
  right: 1em;
  background: #1f2430;
  color: #fff;
  padding: 0.6em 1em;
  border-radius: 4px;
  font-size: 13px;
  z-index: 1000;
  opacity: 0;
  transition: opacity 0.2s;
}
.toast.show { opacity: 1; }

.hidden { display: none !important; }

.settings-row { display: flex; align-items: center; gap: 0.5em; }
.settings-row label { margin: 0; flex: 1; }
.security-note { font-size: 11px; color: #6a7180; margin-top: 0.25em; line-height: 1.4; }
.security-note details { margin-top: 0.25em; }
.security-note summary { cursor: pointer; color: #2f6feb; }
```

- [ ] **Step 2: Create `index.html`**

Create `index.html` with this exact content:

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Prompt Forge</title>
  <link rel="manifest" href="manifest.json">
  <meta name="theme-color" content="#1f2430">
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <header>
    <h1>Prompt Forge</h1>
    <nav class="tabs" id="tabs">
      <button data-tab="generate" class="active">Generate</button>
      <button data-tab="history">History</button>
      <button data-tab="settings">Settings</button>
    </nav>
  </header>

  <div id="offline-banner" class="offline-banner hidden">You are offline. AI mode is unavailable; rule-based mode still works.</div>

  <main>
    <!-- Generate panel -->
    <section id="panel-generate" class="panel" data-panel="generate">
      <h2>Generate a prompt</h2>

      <label for="task">Task description <span style="font-weight:normal;color:#6a7180;">(up to 4,000 characters, ~700 words)</span></label>
      <textarea id="task" rows="5" maxlength="4000" placeholder="Describe what you want the AI to do…"></textarea>
      <div id="counter" class="counter">0 / 4000</div>

      <div class="row">
        <div>
          <label for="target">Target model</label>
          <select id="target">
            <option value="claude">Claude</option>
            <option value="chatgpt">ChatGPT</option>
            <option value="midjourney">Midjourney</option>
            <option value="stable_diffusion">Stable Diffusion</option>
          </select>
        </div>
        <div>
          <label for="mode">Mode</label>
          <select id="mode">
            <option value="rule">Rule-based (offline)</option>
            <option value="ai">AI-powered (uses your key)</option>
          </select>
        </div>
      </div>

      <div class="row">
        <div>
          <label for="tone">Tone</label>
          <select id="tone">
            <option value="neutral">Neutral</option>
            <option value="professional">Professional</option>
            <option value="casual">Casual</option>
            <option value="technical">Technical</option>
            <option value="friendly">Friendly</option>
          </select>
        </div>
        <div>
          <label for="length">Length</label>
          <select id="length">
            <option value="short">Short</option>
            <option value="medium" selected>Medium</option>
            <option value="long">Long</option>
          </select>
        </div>
      </div>

      <label for="creativity">Creativity: <span id="creativity-value">5</span> / 10</label>
      <input type="range" id="creativity" min="0" max="10" value="5">

      <button id="generate" class="primary">Generate</button>
    </section>

    <!-- Output panel -->
    <section class="panel">
      <h2>Output</h2>
      <div id="warnings" class="warnings hidden"><ul></ul></div>
      <div id="output" class="output-box" contenteditable="true" spellcheck="false"></div>
      <div class="output-actions">
        <button id="regenerate" class="secondary">Regenerate</button>
        <button id="copy" class="secondary">Copy</button>
        <button id="download" class="secondary">Download .md</button>
        <button id="save" class="secondary">Save to history</button>
      </div>
    </section>

    <!-- History panel -->
    <section id="panel-history" class="panel hidden" data-panel="history" style="grid-column: 1 / -1;">
      <h2>History</h2>
      <ul id="history-list" class="history-list"></ul>
    </section>

    <!-- Settings panel -->
    <section id="panel-settings" class="panel hidden" data-panel="settings" style="grid-column: 1 / -1;">
      <h2>Settings</h2>

      <div class="settings-row">
        <label for="api-key">API key (Anthropic or OpenAI)</label>
      </div>
      <div class="settings-row">
        <input type="password" id="api-key" placeholder="sk-ant-… or sk-…">
        <button id="toggle-key-vis" class="secondary">Show</button>
        <button id="clear-key" class="secondary" disabled>Clear</button>
      </div>
      <div class="security-note">
        Your API key is stored in this browser tab only and is cleared when you close the tab. It is not synced or sent anywhere except to the AI provider you select.
        <details>
          <summary>Why?</summary>
          <p>localStorage is readable by any JavaScript on the page, so a single XSS vector could exfiltrate a key that persists indefinitely. sessionStorage is scoped to this tab, so a same-origin XSS would have access only while the tab is open. You re-enter the key each session in exchange for a meaningful security improvement.</p>
        </details>
      </div>

      <div class="row" style="margin-top: 1em;">
        <div>
          <label for="default-mode">Default mode</label>
          <select id="default-mode">
            <option value="rule">Rule-based</option>
            <option value="ai">AI-powered</option>
          </select>
        </div>
        <div>
          <label for="default-tone">Default tone</label>
          <select id="default-tone">
            <option value="neutral">Neutral</option>
            <option value="professional">Professional</option>
            <option value="casual">Casual</option>
            <option value="technical">Technical</option>
            <option value="friendly">Friendly</option>
          </select>
        </div>
        <div>
          <label for="default-creativity">Default creativity</label>
          <input type="number" id="default-creativity" min="0" max="10" value="5">
        </div>
      </div>

      <button id="save-settings" class="primary" style="margin-top: 1em;">Save settings</button>
    </section>
  </main>

  <div id="toast" class="toast"></div>

  <script src="engine.js"></script>
  <script src="storage.js"></script>
  <script src="export.js"></script>
  <script src="app.js"></script>
</body>
</html>
```

- [ ] **Step 3: Commit**

```bash
git add index.html styles.css
git commit -m "feat(ui): HTML shell and CSS"
```

---

## Task 9: App.js — UI wiring

**Files:**
- Create: `app.js`

- [ ] **Step 1: Create `app.js`**

Create `app.js` with this exact content:

```js
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const els = {
    tabs: $("tabs"),
    panels: document.querySelectorAll("[data-panel]"),
    offlineBanner: $("offline-banner"),
    task: $("task"),
    counter: $("counter"),
    target: $("target"),
    mode: $("mode"),
    tone: $("tone"),
    length: $("length"),
    creativity: $("creativity"),
    creativityValue: $("creativity-value"),
    generate: $("generate"),
    regenerate: $("regenerate"),
    copy: $("copy"),
    download: $("download"),
    save: $("save"),
    output: $("output"),
    warnings: $("warnings"),
    warningsList: $("warnings").querySelector("ul"),
    historyList: $("history-list"),
    apiKey: $("api-key"),
    toggleKeyVis: $("toggle-key-vis"),
    clearKey: $("clear-key"),
    defaultMode: $("default-mode"),
    defaultTone: $("default-tone"),
    defaultCreativity: $("default-creativity"),
    saveSettings: $("save-settings"),
    toast: $("toast"),
  };

  const MAX_CHARS = 4000;
  const WARN_CHARS = 3500;

  let lastResult = null;
  let outputDirty = false;

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add("show");
    setTimeout(() => els.toast.classList.remove("show"), 2500);
  }

  function setOfflineUI() {
    const offline = !navigator.onLine;
    els.offlineBanner.classList.toggle("hidden", !offline);
  }

  function updateCounter() {
    const n = els.task.value.length;
    els.counter.textContent = `${n} / ${MAX_CHARS}`;
    els.counter.classList.remove("warn", "over");
    if (n > MAX_CHARS) els.counter.classList.add("over");
    else if (n > WARN_CHARS) els.counter.classList.add("warn");
  }

  function switchTab(name) {
    els.tabs.querySelectorAll("button").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
    els.panels.forEach(p => p.classList.toggle("hidden", p.dataset.panel !== name));
    if (name === "history") renderHistory();
  }

  function setFormDisabled(disabled) {
    [els.task, els.target, els.mode, els.tone, els.length, els.creativity, els.regenerate, els.copy, els.download, els.save].forEach(el => { el.disabled = disabled; });
  }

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

  function renderResult(result) {
    lastResult = result;
    if (!result || !result.prompt) {
      els.output.textContent = "(no output)";
    } else {
      els.output.textContent = result.prompt;
    }
    if (result && result.warnings && result.warnings.length > 0) {
      els.warningsList.innerHTML = result.warnings.map(w => `<li>${w.replace(/[<>&]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]))}</li>`).join("");
      els.warnings.classList.remove("hidden");
    } else {
      els.warnings.classList.add("hidden");
    }
    outputDirty = false;
  }

  async function doGenerate() {
    if (els.generate.disabled) return;
    if (!els.task.value.trim()) {
      showToast("Please describe your task first.");
      return;
    }
    if (outputDirty && lastResult) {
      if (!confirm("Your edits to the output will be lost. Regenerate anyway?")) return;
    }
    setFormDisabled(true);
    els.generate.disabled = true;
    els.generate.innerHTML = '<span class="spinner"></span>Generating…';
    try {
      const result = await Promise.resolve(window.PromptEngine.generate(gatherOptions()));
      renderResult(result);
    } finally {
      setFormDisabled(false);
      els.generate.disabled = false;
      els.generate.textContent = "Generate";
    }
  }

  async function doCopy() {
    if (!lastResult || !lastResult.prompt) return;
    const ok = await window.PromptExport.copyToClipboard(lastResult.prompt);
    if (ok) showToast("Copied to clipboard.");
    else {
      // Fallback: select the output text so the user can copy manually
      const range = document.createRange();
      range.selectNodeContents(els.output);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      showToast("Clipboard unavailable — text selected, press Ctrl+C / Cmd+C.");
    }
  }

  function doDownload() {
    if (!lastResult || !lastResult.prompt) return;
    const filename = `prompt-${Date.now()}.md`;
    window.PromptExport.downloadAsFile(lastResult.prompt, filename);
  }

  function doSave() {
    if (!lastResult || !lastResult.prompt) return;
    const entry = {
      id: `pf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      schema_version: 1,
      timestamp: Date.now(),
      task: els.task.value,
      target: els.target.value,
      tone: els.tone.value,
      length: els.length.value,
      creativity: parseInt(els.creativity.value, 10),
      result: lastResult.prompt,
      modeUsed: lastResult.mode,
    };
    const r = window.PromptStorage.saveEntry(entry);
    if (r.ok) showToast("Saved to history.");
    else if (r.error === "quota") showToast("Storage full — delete some history entries.");
    else showToast("Failed to save.");
  }

  function renderHistory() {
    const list = window.PromptStorage.listHistory();
    list.sort((a, b) => b.timestamp - a.timestamp);
    if (list.length === 0) {
      els.historyList.innerHTML = `<li class="meta" style="cursor:default;">No history yet. Generate and save a prompt to see it here.</li>`;
      return;
    }
    els.historyList.innerHTML = list.map(e => {
      const when = new Date(e.timestamp).toLocaleString();
      const preview = (e.task || "").slice(0, 60).replace(/[<>&]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]));
      return `<li data-id="${e.id}">
        <div>
          <div>${preview}${(e.task || "").length > 60 ? "…" : ""}</div>
          <div class="meta">${when} · ${e.target} · ${e.modeUsed}</div>
        </div>
        <button class="delete-btn" data-del="${e.id}" title="Delete">×</button>
      </li>`;
    }).join("");
  }

  function loadFromHistory(id) {
    const list = window.PromptStorage.listHistory();
    const entry = list.find(e => e.id === id);
    if (!entry) return;
    els.task.value = entry.task;
    els.target.value = entry.target;
    els.tone.value = entry.tone;
    els.length.value = entry.length;
    els.creativity.value = entry.creativity;
    els.creativityValue.textContent = entry.creativity;
    updateCounter();
    renderResult({ prompt: entry.result, mode: entry.modeUsed, warnings: [] });
    switchTab("generate");
  }

  function loadSettings() {
    const s = window.PromptStorage.getSettings();
    if (s.defaultMode) els.defaultMode.value = s.defaultMode;
    if (s.defaultTone) els.defaultTone.value = s.defaultTone;
    if (s.defaultCreativity !== undefined) els.defaultCreativity.value = s.defaultCreativity;
    if (s.defaultTone) els.tone.value = s.defaultTone;
    if (s.defaultCreativity !== undefined) {
      els.creativity.value = s.defaultCreativity;
      els.creativityValue.textContent = s.defaultCreativity;
    }
    const k = window.PromptStorage.getApiKey();
    els.apiKey.value = k;
    els.clearKey.disabled = !k;
  }

  function wireEvents() {
    els.tabs.addEventListener("click", (e) => {
      if (e.target.tagName === "BUTTON") switchTab(e.target.dataset.tab);
    });

    els.task.addEventListener("input", () => { updateCounter(); outputDirty = !!lastResult; });
    els.creativity.addEventListener("input", () => { els.creativityValue.textContent = els.creativity.value; });
    els.output.addEventListener("input", () => { outputDirty = true; });

    els.generate.addEventListener("click", doGenerate);
    els.regenerate.addEventListener("click", doGenerate);
    els.copy.addEventListener("click", doCopy);
    els.download.addEventListener("click", doDownload);
    els.save.addEventListener("click", doSave);

    els.historyList.addEventListener("click", (e) => {
      const delId = e.target.getAttribute("data-del");
      if (delId) {
        e.stopPropagation();
        window.PromptStorage.deleteEntry(delId);
        renderHistory();
        return;
      }
      const li = e.target.closest("li[data-id]");
      if (li) loadFromHistory(li.dataset.id);
    });

    els.apiKey.addEventListener("input", () => { els.clearKey.disabled = !els.apiKey.value; });
    els.toggleKeyVis.addEventListener("click", () => {
      const showing = els.apiKey.type === "text";
      els.apiKey.type = showing ? "password" : "text";
      els.toggleKeyVis.textContent = showing ? "Show" : "Hide";
    });
    els.clearKey.addEventListener("click", () => {
      window.PromptStorage.clearApiKey();
      els.apiKey.value = "";
      els.clearKey.disabled = true;
      showToast("API key cleared.");
    });

    els.saveSettings.addEventListener("click", () => {
      window.PromptStorage.saveSettings({
        defaultMode: els.defaultMode.value,
        defaultTone: els.defaultTone.value,
        defaultCreativity: parseInt(els.defaultCreativity.value, 10),
      });
      if (els.apiKey.value) window.PromptStorage.setApiKey(els.apiKey.value);
      showToast("Settings saved.");
    });

    window.addEventListener("online", () => { setOfflineUI(); showToast("Back online."); });
    window.addEventListener("offline", () => { setOfflineUI(); showToast("You are offline."); });
  }

  document.addEventListener("DOMContentLoaded", () => {
    setOfflineUI();
    updateCounter();
    loadSettings();
    wireEvents();
  });
})();
```

- [ ] **Step 2: Manually smoke-test the UI in a browser**

Open `index.html` in a browser. Expected:
- Header renders with three tabs.
- Form renders, all controls are interactive.
- Default tab is "Generate"; clicking History/Settings switches panels.
- Type in the task box → counter updates; if you go over 3,500 it turns amber; at 4,000 it caps and turns red.
- Move the creativity slider → the number next to "Creativity" updates.
- Click Generate → button shows spinner and "Generating…", then the output appears.
- Click Copy → toast says "Copied to clipboard." (or, if clipboard is blocked, the text gets selected).
- Click Download → a `.md` file downloads.
- Click Save → toast says "Saved to history." Switch to History tab — the entry is there. Click it — form populates with its values.
- Open DevTools → Application → Session Storage → `pf.apiKey` is there if set. Application → Local Storage → `pf.history` and `pf.settings` are there.
- DevTools → Network → Offline → banner appears at the top. Switch to AI mode and click Generate → rule-based output, offline warning.

- [ ] **Step 3: Commit**

```bash
git add app.js
git commit -m "feat(ui): app.js wiring for form, output, history, settings, offline"
```

---

## Task 10: PWA manifest and service worker

**Files:**
- Create: `manifest.json`
- Create: `sw.js`

- [ ] **Step 1: Create `manifest.json`**

Create `manifest.json` with this exact content:

```json
{
  "name": "Prompt Forge",
  "short_name": "Prompt Forge",
  "start_url": "./index.html",
  "display": "standalone",
  "background_color": "#f6f7f9",
  "theme_color": "#1f2430",
  "icons": [
    { "src": "icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "icons/icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```

- [ ] **Step 2: Create `sw.js`**

Create `sw.js` with this exact content:

```js
const CACHE_NAME = "prompt-forge-v1";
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

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});
```

- [ ] **Step 3: Register the service worker in `app.js`**

Add this block at the very end of the `DOMContentLoaded` callback in `app.js`, after the existing `wireEvents();` call:

```js
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("sw.js").catch(() => {
        showToast("Offline mode unavailable.");
      });
    }
```

- [ ] **Step 4: Commit**

```bash
git add manifest.json sw.js app.js
git commit -m "feat(pwa): manifest and service worker with cache-first shell"
```

---

## Task 11: Placeholder icons

**Files:**
- Create: `icons/icon-192.png`
- Create: `icons/icon-512.png`

(No automated check — verify visually that the icons render in the manifest.)

- [ ] **Step 1: Create the `icons/` directory**

```bash
mkdir -p icons
```

- [ ] **Step 2: Generate placeholder icons**

The simplest cross-platform approach is a Python one-liner (Python is available on Windows by default). If Python is unavailable, use PowerShell with `System.Drawing`.

**Python route (preferred):**

Create a temporary script `make_icons.py` at the project root:

```python
import struct, zlib, os

def make_png(path, size, bg=(31, 36, 48), fg=(47, 111, 235)):
    raw = bytearray()
    for y in range(size):
        raw.append(0)  # filter type none
        for x in range(size):
            cx, cy = size // 2, size // 2
            r2 = (x - cx) ** 2 + (y - cy) ** 2
            inner = (size // 4) ** 2
            outer = (size // 3) ** 2
            if inner <= r2 <= outer:
                raw.extend(fg)
            else:
                raw.extend(bg)
    def chunk(typ, data):
        crc = zlib.crc32(typ + data) & 0xffffffff
        return struct.pack(">I", len(data)) + typ + data + struct.pack(">I", crc)
    sig = b"\x89PNG\r\n\x1a\n"
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)  # 8-bit RGB
    idat = zlib.compress(bytes(raw), 9)
    with open(path, "wb") as f:
        f.write(sig + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b""))

os.makedirs("icons", exist_ok=True)
make_png("icons/icon-192.png", 192)
make_png("icons/icon-512.png", 512)
print("icons created")
```

Run it:

```bash
python make_icons.py
```

Delete the script after it succeeds:

```bash
rm make_icons.py
```

**If Python is unavailable**, use PowerShell with `System.Drawing`:

```powershell
Add-Type -AssemblyName System.Drawing
function Make-Icon($size, $path) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::FromArgb(255, 31, 36, 48))
  $brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 47, 111, 235))
  $g.FillEllipse($brush, $size/3, $size/3, $size/3, $size/3)
  $g.Dispose()
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}
New-Item -ItemType Directory -Force -Path icons | Out-Null
Make-Icon 192 "icons/icon-192.png"
Make-Icon 512 "icons/icon-512.png"
```

- [ ] **Step 3: Verify the icons exist**

```bash
ls -la icons/
```

Expected: two `.png` files, sizes > 0 bytes.

- [ ] **Step 4: Commit**

```bash
git add icons/icon-192.png icons/icon-512.png
git commit -m "feat(pwa): placeholder icons"
```

---

## Task 12: Final test harness polish and manual checklist

**Files:**
- Modify: `engine.test.html` (verify it's the source of truth, add a header note)

- [ ] **Step 1: Verify the test harness still passes**

Open `engine.test.html` in a browser. Expected: `28 passed, 0 failed` in green. (If it has drifted during UI work, fix the engine/storage code, not the tests.)

- [ ] **Step 2: Walk the manual test checklist from the spec**

Open `index.html` in a browser and walk through the manual checklist in the spec under "Manual test checklist". For each item, mentally check it off. The full list lives in `docs/superpowers/specs/2026-07-06-prompt-forge-design.md` lines 301–352.

- [ ] **Step 3: Commit any fixes**

If the manual walk surfaced any issues, fix them and commit. If everything passes, no commit is needed.

---

## Spec coverage check

| Spec section | Covered by |
|---|---|
| Architecture (4 modules) | Tasks 1–9 (engine, storage, export, UI) |
| Service worker / manifest | Tasks 10, 11 |
| Generate data flow + button state | Task 9 (`doGenerate`, `setFormDisabled`) |
| Input length cap + counter | Task 8 (HTML `maxlength`, counter element) + Task 9 (`updateCounter`) |
| History view | Task 9 (`renderHistory`, `loadFromHistory`) |
| Regenerate | Task 9 (`doGenerate` is shared; confirmation dialog present) |
| Settings (incl. Clear button) | Task 9 (`loadSettings`, settings panel wiring) |
| Offline / install | Task 9 (`setOfflineUI`, online/offline events) + Task 10 (sw.js) |
| Rule-based engine (4 models) | Tasks 1–3 (TDD) |
| Refinement heuristics | Task 3 (TDD) |
| AI strategy + meta-prompts | Task 4 (TDD) |
| Provider selection | Task 4 (TDD) |
| Temperature map | Task 4 (TDD) |
| Offline short-circuit | Task 4 (TDD) |
| Storage `migrate()` | Tasks 5–6 (TDD) |
| Export module | Task 7 |
| Security note (sessionStorage) | Task 8 (UI text) + Task 5 (`getApiKey`/`setApiKey` use sessionStorage) |
| API key never logged/rendered | Task 9 (key never appears in error messages, only in `<input type="password">`) |
| `migrate()` tests | Task 6 (TDD) |
| Manual checklist | Task 12 |
