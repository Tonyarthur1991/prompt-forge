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
