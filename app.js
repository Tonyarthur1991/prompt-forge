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
    attachButton: $("attach-button"),
    attachInput: $("attach-input"),
    attachmentChips: $("attachment-chips"),
    attachmentCounter: $("attachment-counter"),
  };

  const MAX_CHARS = 4000;
  const WARN_CHARS = 3500;

  let lastResult = null;
  let outputDirty = false;
  let attachments = [];

  function renderAttachmentChips() {
    els.attachmentCounter.textContent = `${attachments.length} / ${window.PromptAttachments.MAX_FILES}`;
    els.attachmentChips.innerHTML = attachments.map((a, i) => {
      const icon = a.kind === "image"
        ? `<img src="${a.dataUrl}" alt="">`
        : `<span class="chip-icon">${a.kind === "pdf" ? "📄" : "📝"}</span>`;
      const safeName = a.name.replace(/[<>&"']/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" }[c]));
      return `<div class="attachment-chip" title="${safeName}"><span class="chip-icon-wrap">${icon}</span><span class="chip-name">${safeName}</span><button class="chip-remove" data-remove="${i}" aria-label="Remove ${safeName}" title="Remove">✕</button></div>`;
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
    [els.task, els.target, els.mode, els.tone, els.length, els.creativity, els.regenerate, els.copy, els.download, els.save, els.attachButton].forEach(el => { el.disabled = disabled; });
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
      attachments: attachments,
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
    const analyzing = attachments.some(a => a.kind === "image" || a.kind === "pdf");
    els.generate.innerHTML = `<span class="spinner"></span>${analyzing ? "Analyzing attachments…" : "Generating…"}`;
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
    if (r.ok) { showToast("Saved to history."); clearAttachments(); }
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

    els.attachButton.addEventListener("click", () => els.attachInput.click());
    els.attachInput.addEventListener("change", () => {
      const files = Array.from(els.attachInput.files);
      els.attachInput.value = "";
      handleFilesSelected(files).catch(() => showToast("Could not attach files."));
    });
    els.attachmentChips.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-remove]");
      if (btn) removeAttachment(parseInt(btn.getAttribute("data-remove"), 10));
    });

    window.addEventListener("online", () => { setOfflineUI(); showToast("Back online."); });
    window.addEventListener("offline", () => { setOfflineUI(); showToast("You are offline."); });
  }

  document.addEventListener("DOMContentLoaded", () => {
    setOfflineUI();
    updateCounter();
    loadSettings();
    wireEvents();

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("sw.js").catch(() => {
        showToast("Offline mode unavailable.");
      });
    }
  });
})();
