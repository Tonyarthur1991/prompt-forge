(function (global) {
  "use strict";

  const CURRENT_SCHEMA_VERSION = 1;
  const HISTORY_KEY = "pf.history";
  const SETTINGS_KEY = "pf.settings";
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
    const out = [];
    for (const entry of arr) {
      const migrated = migrate(entry);
      if (migrated === null) {
        const id = entry && entry.id !== undefined ? String(entry.id) : "(unknown)";
        const ver = entry && entry.schema_version !== undefined ? String(entry.schema_version) : "(missing)";
        console.warn(`storage: filtering history entry with unrecognized schema_version — id=${id} schema_version=${ver}`);
        continue;
      }
      out.push(migrated);
    }
    return out;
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
