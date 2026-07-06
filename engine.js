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
