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
