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
