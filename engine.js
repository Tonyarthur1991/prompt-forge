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
