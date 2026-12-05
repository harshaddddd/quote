/**
 * FormaQuote — Single Source of Truth Store
 * Manages active quotation state, undo/redo, serialized save queue,
 * localStorage mirror, multi-tab conflict detection, and double-click locks.
 */
import { normalizeQuotation, normalizeRoom } from "./normalize.js";
import { getQuotation, saveQuotation, getDocSizeBytes, DOC_SIZE_WARN_BYTES } from "./db.js";
import { logError } from "./errors.js";

const MIRROR_PREFIX = "formaquote_mirror_";
const MAX_UNDO = 50;

/* ---------- Action Lock (Double-Click Guard) ---------- */

const activeLocks = new Set();

export async function withActionLock(key, fn) {
  if (activeLocks.has(key)) {
    return { skipped: true };
  }
  activeLocks.add(key);
  try {
    const result = await fn();
    return { skipped: false, result };
  } finally {
    activeLocks.delete(key);
  }
}

export function isActionLocked(key) {
  return activeLocks.has(key);
}

/* ---------- Idempotent Default Room Helper ---------- */

export function ensureDefaultRoom(quote, defaultRoom = { type: "kitchen", name: "Kitchen" }) {
  const norm = normalizeQuotation(quote);
  if (norm.rooms.length > 0) {
    return norm;
  }
  const room = normalizeRoom(defaultRoom);
  return normalizeQuotation({ ...norm, rooms: [room] });
}

/* ---------- Serialized Save Queue ---------- */

export class SaveQueue {
  constructor(writerFn, options = {}) {
    this.writerFn = writerFn;
    this.debounceMs = options.debounceMs ?? 800;
    this.maxRetries = options.maxRetries ?? 3;
    this.baseRetryMs = options.baseRetryMs ?? 400;
    this.onStatus = options.onStatus || (() => {});

    this._timer = null;
    this._inFlight = false;
    this._pendingPayload = null;
    this._hasPending = false;
    this._idleResolvers = [];
  }

  enqueue(payload) {
    this._pendingPayload = payload;
    this._hasPending = true;
    this.onStatus("saving");

    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }

    if (this.debounceMs <= 0) {
      this._drain();
      return;
    }

    this._timer = setTimeout(() => {
      this._timer = null;
      this._drain();
    }, this.debounceMs);
  }

  flush() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    this._drain();
    return this.whenIdle();
  }

  isBusy() {
    return Boolean(this._timer || this._inFlight || this._hasPending);
  }

  whenIdle() {
    if (!this.isBusy()) return Promise.resolve();
    return new Promise((resolve) => {
      this._idleResolvers.push(resolve);
    });
  }

  _notifyIdle() {
    if (this.isBusy()) return;
    const resolvers = this._idleResolvers.splice(0);
    for (const r of resolvers) r();
  }

  async _drain() {
    if (this._inFlight) return;
    if (!this._hasPending) {
      this._notifyIdle();
      return;
    }

    this._inFlight = true;
    while (this._hasPending) {
      const payload = this._pendingPayload;
      this._hasPending = false;
      this._pendingPayload = null;

      let attempt = 0;
      let succeeded = false;
      let lastError = null;

      while (attempt <= this.maxRetries) {
        try {
          await this.writerFn(payload);
          succeeded = true;
          break;
        } catch (err) {
          lastError = err;
          if (err?.code === "CONFLICT") {
            this.onStatus("conflict", err);
            this._inFlight = false;
            this._notifyIdle();
            return;
          }
          attempt += 1;
          if (attempt <= this.maxRetries) {
            const delay = this.baseRetryMs * Math.pow(2, attempt - 1);
            await new Promise((res) => setTimeout(res, delay));
          }
        }
      }

      if (!succeeded) {
        const offline = typeof navigator !== "undefined" && navigator.onLine === false;
        this.onStatus(offline ? "offline" : "error", lastError);
        this._inFlight = false;
        this._notifyIdle();
        return;
      }
    }

    this._inFlight = false;
    this.onStatus("saved");
    this._notifyIdle();
  }
}

/* ---------- Local Mirror Helpers ---------- */

function mirrorKey(quoteId) {
  return `${MIRROR_PREFIX}${quoteId}`;
}

export function writeLocalMirror(quote) {
  if (!quote?.id) return;
  try {
    localStorage.setItem(
      mirrorKey(quote.id),
      JSON.stringify({
        savedAt: new Date().toISOString(),
        revision: quote.revision ?? 0,
        quote
      })
    );
  } catch (_err) {
    // Never crash on mirror write
  }
}

export function readLocalMirror(quoteId) {
  if (!quoteId) return null;
  try {
    const raw = localStorage.getItem(mirrorKey(quoteId));
    return raw ? JSON.parse(raw) : null;
  } catch (_err) {
    return null;
  }
}

export function clearLocalMirror(quoteId) {
  if (!quoteId) return;
  try {
    localStorage.removeItem(mirrorKey(quoteId));
  } catch (_err) {
    // Ignore
  }
}

export function checkLocalMirror(remoteQuote) {
  if (!remoteQuote?.id) return { hasNewerLocal: false };
  const mirror = readLocalMirror(remoteQuote.id);
  if (!mirror?.quote) return { hasNewerLocal: false };

  const remoteTime = Date.parse(remoteQuote.updatedAt || "") || 0;
  const localTime = Date.parse(mirror.quote.updatedAt || mirror.savedAt || "") || 0;
  const hasNewerLocal = localTime > remoteTime + 1000;

  return {
    hasNewerLocal,
    localQuote: hasNewerLocal ? normalizeQuotation(mirror.quote) : null,
    savedAt: mirror.savedAt
  };
}

/* ---------- Active Quotation Store ---------- */

function cloneQuote(q) {
  return JSON.parse(JSON.stringify(q));
}

export function createQuoteStore(deps = {}) {
  const fetchRemote = deps.getQuotation || getQuotation;
  const persistRemote = deps.saveQuotation || saveQuotation;

  const state = {
    quote: null,
    baseRevision: 0,
    dirty: false,
    saveStatus: "saved",
    lastError: null,
    conflictRemote: null,
    docSizeBytes: 0,
    nearSizeLimit: false,
    undoStack: [],
    redoStack: []
  };

  const listeners = new Set();

  function emit() {
    for (const fn of listeners) {
      try {
        fn(getSnapshot());
      } catch (err) {
        logError("store.listener", err);
      }
    }
  }

  const queue = new SaveQueue(
    async (payload) => {
      // Multi-tab conflict check
      const remote = await fetchRemote(payload.id);
      if (remote && remote.revision > state.baseRevision) {
        state.conflictRemote = remote;
        const conflictErr = new Error("Changed in another tab");
        conflictErr.code = "CONFLICT";
        throw conflictErr;
      }

      const toSave = normalizeQuotation({
        ...payload,
        revision: state.baseRevision + 1,
        updatedAt: new Date().toISOString()
      });

      const res = await persistRemote(toSave);
      state.baseRevision = toSave.revision;
      if (state.quote && state.quote.id === toSave.id) {
        state.quote.revision = toSave.revision;
        state.quote.updatedAt = toSave.updatedAt;
      }
      state.docSizeBytes = res.sizeBytes ?? getDocSizeBytes(toSave);
      state.nearSizeLimit = state.docSizeBytes >= DOC_SIZE_WARN_BYTES;
      state.dirty = false;
      state.lastError = null;
      clearLocalMirror(toSave.id);
    },
    {
      debounceMs: deps.debounceMs ?? 800,
      onStatus(status, err) {
        state.saveStatus = status;
        state.lastError = err ? err.message : null;
        emit();
      }
    }
  );

  function getSnapshot() {
    return {
      quote: state.quote,
      dirty: state.dirty,
      saveStatus: state.saveStatus,
      lastError: state.lastError,
      conflictRemote: state.conflictRemote,
      docSizeBytes: state.docSizeBytes,
      nearSizeLimit: state.nearSizeLimit,
      canUndo: state.undoStack.length > 0,
      canRedo: state.redoStack.length > 0
    };
  }

  function load(rawQuote) {
    const norm = normalizeQuotation(rawQuote);
    state.quote = norm;
    state.baseRevision = norm.revision;
    state.dirty = false;
    state.saveStatus = "saved";
    state.lastError = null;
    state.conflictRemote = null;
    state.undoStack = [];
    state.redoStack = [];
    state.docSizeBytes = getDocSizeBytes(norm);
    state.nearSizeLimit = state.docSizeBytes >= DOC_SIZE_WARN_BYTES;
    emit();
    return norm;
  }

  function mutate(mutatorFn, options = {}) {
    if (!state.quote) return null;
    const prev = cloneQuote(state.quote);
    const draft = cloneQuote(state.quote);
    mutatorFn(draft);
    draft.updatedAt = new Date().toISOString();

    const next = normalizeQuotation(draft);
    if (!options.skipUndo) {
      state.undoStack.push(prev);
      if (state.undoStack.length > MAX_UNDO) {
        state.undoStack.shift();
      }
      state.redoStack = [];
    }

    state.quote = next;
    state.dirty = true;
    state.docSizeBytes = getDocSizeBytes(next);
    state.nearSizeLimit = state.docSizeBytes >= DOC_SIZE_WARN_BYTES;

    writeLocalMirror(next);
    queue.enqueue(cloneQuote(next));
    emit();
    return next;
  }

  function undo() {
    if (state.undoStack.length === 0 || !state.quote) return false;
    state.redoStack.push(cloneQuote(state.quote));
    const prev = normalizeQuotation(state.undoStack.pop());
    prev.updatedAt = new Date().toISOString();
    state.quote = prev;
    state.dirty = true;
    writeLocalMirror(prev);
    queue.enqueue(cloneQuote(prev));
    emit();
    return true;
  }

  function redo() {
    if (state.redoStack.length === 0 || !state.quote) return false;
    state.undoStack.push(cloneQuote(state.quote));
    const next = normalizeQuotation(state.redoStack.pop());
    next.updatedAt = new Date().toISOString();
    state.quote = next;
    state.dirty = true;
    writeLocalMirror(next);
    queue.enqueue(cloneQuote(next));
    emit();
    return true;
  }

  function resolveConflict(choice) {
    if (!state.conflictRemote) return;
    if (choice === "reload") {
      clearLocalMirror(state.conflictRemote.id);
      load(state.conflictRemote);
      return;
    }
    if (choice === "keep" && state.quote) {
      state.baseRevision = state.conflictRemote.revision;
      state.conflictRemote = null;
      queue.enqueue(cloneQuote(state.quote));
      emit();
    }
  }

  function hasPendingChanges() {
    return state.dirty || queue.isBusy();
  }

  return {
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getSnapshot,
    getQuote: () => state.quote,
    load,
    mutate,
    undo,
    redo,
    flush: () => queue.flush(),
    resolveConflict,
    hasPendingChanges
  };
}

export const quoteStore = createQuoteStore();

// Warn before leaving only when unsaved writes are pending
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    if (quoteStore.hasPendingChanges()) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
}
