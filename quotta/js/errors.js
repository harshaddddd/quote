/**
 * FormaQuote — Global Error Handling & Rolling Diagnostic Log
 * Keeps the last 50 errors in localStorage and isolates component render failures.
 */
import { escapeHtml } from "./normalize.js";

const LOG_STORAGE_KEY = "formaquote_error_log";
const MAX_LOG_ENTRIES = 50;

const listeners = new Set();
let installed = false;

function readRawLog() {
  try {
    const raw = localStorage.getItem(LOG_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_err) {
    return [];
  }
}

function writeRawLog(entries) {
  try {
    localStorage.setItem(LOG_STORAGE_KEY, JSON.stringify(entries.slice(-MAX_LOG_ENTRIES)));
  } catch (_err) {
    // Storage full or unavailable; never throw inside error handler
  }
}

/**
 * Record an error in the rolling log and notify UI listeners (e.g. toast).
 */
export function logError(source, err, context = null) {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "Unexpected error";

  const entry = {
    time: new Date().toISOString(),
    source: String(source || "app"),
    message: String(message).slice(0, 400),
    stack: err instanceof Error && err.stack ? String(err.stack).slice(0, 1000) : "",
    context: context ? String(context).slice(0, 200) : ""
  };

  const log = readRawLog();
  log.push(entry);
  writeRawLog(log);

  for (const fn of listeners) {
    try {
      fn(entry);
    } catch (_listenerErr) {
      // Isolate listener errors
    }
  }
  return entry;
}

export function getErrorLog() {
  return readRawLog().reverse();
}

export function clearErrorLog() {
  try {
    localStorage.removeItem(LOG_STORAGE_KEY);
  } catch (_err) {
    // Ignore
  }
}

export function onErrorEvent(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Format a compact diagnostics report for "Copy for support".
 */
export function formatSupportReport(extra = {}) {
  const entries = getErrorLog();
  return JSON.stringify(
    {
      app: "FormaQuote",
      timestamp: new Date().toISOString(),
      userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
      online: typeof navigator !== "undefined" ? navigator.onLine : true,
      ...extra,
      recentErrors: entries.slice(0, 20)
    },
    null,
    2
  );
}

/**
 * Install global window.onerror and unhandledrejection handlers once.
 */
export function installGlobalErrorHandlers() {
  if (installed || typeof window === "undefined") return;
  installed = true;

  window.addEventListener("error", (event) => {
    const err = event.error || new Error(event.message || "Script error");
    logError("window.error", err, `${event.filename || ""}:${event.lineno || 0}`);
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason instanceof Error ? event.reason : new Error(String(event.reason));
    logError("unhandledrejection", reason);
  });
}

/**
 * Isolate a component render call so one broken item never breaks the screen.
 */
export function safeRender(label, renderFn, fallbackFn) {
  try {
    return renderFn();
  } catch (err) {
    logError(`render:${label}`, err);
    if (typeof fallbackFn === "function") {
      return fallbackFn(err);
    }
    return `<div class="render-error" role="alert">This item has a problem (${escapeHtml(label)})</div>`;
  }
}
