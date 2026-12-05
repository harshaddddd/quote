/**
 * FormaQuote — Data Access Layer (Firestore + Automatic Local Fallback)
 * Zero composite indexes: fetches single docs or whole collections and sorts in JS.
 * Automatically uses localStorage until Firebase config is pasted in js/config.js.
 */
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  runTransaction
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

import { isFirebaseConfigured } from "./config.js";
import { getDb, formatFirebaseError } from "./firebase.js";
import { SCHEMA_VERSION, generateId, normalizeQuotation } from "./normalize.js";
import { logError } from "./errors.js";

export const DOC_SIZE_WARN_BYTES = 800 * 1024;
const MAX_HISTORY_SNAPSHOTS = 20;
const LOCAL_PREFIX = "formaquote_local_db_";

export function getStorageMode() {
  return isFirebaseConfigured() ? "firestore" : "local";
}

/**
 * Estimate UTF-8 JSON byte size of a document (Firestore hard limit is 1 MiB).
 */
export function getDocSizeBytes(obj) {
  try {
    const json = JSON.stringify(obj ?? {});
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(json).length;
    }
    return json.length * 2;
  } catch (_err) {
    return 0;
  }
}

/* ---------- Local Storage Fallback Helpers ---------- */

function localKey(colName) {
  return `${LOCAL_PREFIX}${colName}`;
}

function readLocalMap(colName) {
  try {
    const raw = localStorage.getItem(localKey(colName));
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_err) {
    return {};
  }
}

function writeLocalMap(colName, map) {
  try {
    localStorage.setItem(localKey(colName), JSON.stringify(map));
  } catch (err) {
    throw new Error("Local storage full or unavailable");
  }
}

/* ---------- Generic Collection / Doc Operations ---------- */

export async function listCollection(colName) {
  if (getStorageMode() === "local") {
    const map = readLocalMap(colName);
    return Object.entries(map).map(([id, data]) => ({ ...data, id }));
  }

  try {
    const db = getDb();
    const snap = await getDocs(collection(db, colName));
    const items = [];
    snap.forEach((docSnap) => {
      items.push({ ...docSnap.data(), id: docSnap.id });
    });
    return items;
  } catch (err) {
    logError(`db.listCollection:${colName}`, err);
    throw new Error(formatFirebaseError(err));
  }
}

export async function getDocument(colName, id) {
  if (!id) return null;
  if (getStorageMode() === "local") {
    const map = readLocalMap(colName);
    return map[id] ? { ...map[id], id } : null;
  }

  try {
    const db = getDb();
    const snap = await getDoc(doc(db, colName, id));
    return snap.exists() ? { ...snap.data(), id: snap.id } : null;
  } catch (err) {
    logError(`db.getDocument:${colName}/${id}`, err);
    throw new Error(formatFirebaseError(err));
  }
}

export async function saveDocument(colName, id, data) {
  const docId = id || data?.id || generateId();
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    ...data,
    id: docId
  };

  if (getStorageMode() === "local") {
    const map = readLocalMap(colName);
    map[docId] = payload;
    writeLocalMap(colName, map);
    return payload;
  }

  try {
    const db = getDb();
    await setDoc(doc(db, colName, docId), payload);
    return payload;
  } catch (err) {
    logError(`db.saveDocument:${colName}/${docId}`, err);
    throw new Error(formatFirebaseError(err));
  }
}

export async function deleteDocument(colName, id) {
  if (!id) return;
  if (getStorageMode() === "local") {
    const map = readLocalMap(colName);
    delete map[id];
    writeLocalMap(colName, map);
    return;
  }

  try {
    const db = getDb();
    await deleteDoc(doc(db, colName, id));
  } catch (err) {
    logError(`db.deleteDocument:${colName}/${id}`, err);
    throw new Error(formatFirebaseError(err));
  }
}

/* ---------- Settings & Quote Counter ---------- */

export const DEFAULT_COMPANY_SETTINGS = {
  schemaVersion: SCHEMA_VERSION,
  name: "Mak Tech Kitchen",
  tagline: "Innovative Designs, Lasting Impressions",
  address: "Shop No 3, Ground Floor, Kings Palace, Opp. Park Spring Society, Porwal Rd, Lohegaon, Dhanori, Pune",
  phone: "Chandrapal Makwana · 9325202142",
  email: "Maktechkitchen142@gmail.com",
  GSTIN: "",
  logo: "",
  brandColor: "#1d5b6b",
  defaultGstPercent: 18,
  defaultValidityDays: 15,
  defaultTerms: [
    "Plywood: All modular furniture will be manufactured using BWP-grade plywood.",
    "Laminate: 1 mm laminate will be used on the exterior and interior surfaces as specified in the estimate.",
    "Acrylic Finish: 2 mm acrylic finish is available as an optional upgrade at additional cost.",
    "Hardware: The base estimate includes Sleek brand hardware. Premium brands such as Hafele and other brands are available at additional cost.",
    "Design & Specifications: Any changes in design, materials, dimensions or specifications after approval may result in additional charges.",
    "Additional Work: Any work not mentioned in the approved estimate will be charged separately.",
    "Final Measurements: Production will begin after final site measurements and design approval.",
    "Payment: Payments will be made as per the mutually agreed payment schedule."
  ],
  defaultPaymentSchedule: [
    { label: "Booking & design confirmation", percent: 10 },
    { label: "Production start", percent: 40 },
    { label: "Material dispatch to site", percent: 40 },
    { label: "Handover & completion", percent: 10 }
  ],
  defaultInclusions: [
    "BWP-grade plywood modular woodwork with 1 mm interior & exterior laminate",
    "Sleek brand soft-close hardware as specified in estimate",
    "Standard installation and site cleanup"
  ],
  defaultExclusions: [
    "Civil work, plumbing, and electrical shifting unless itemized",
    "2 mm acrylic upgrade and premium Hafele hardware unless specified",
    "Appliances unless listed under estimate or complimentary items"
  ]
};

export async function getCompanySettings() {
  const existing = await getDocument("settings", "company");
  return { ...DEFAULT_COMPANY_SETTINGS, ...(existing || {}) };
}

export async function saveCompanySettings(settings) {
  const merged = {
    ...DEFAULT_COMPANY_SETTINGS,
    ...settings,
    schemaVersion: SCHEMA_VERSION
  };
  return saveDocument("settings", "company", merged);
}

/**
 * Increment settings/counters via Firestore transaction (or local fallback)
 * and return formatted quote number like QT-2026-0001.
 */
export async function getNextQuoteNumber() {
  const year = new Date().getFullYear();

  if (getStorageMode() === "local") {
    const map = readLocalMap("settings");
    const current = Number(map.counters?.nextQuoteNumber) || 1;
    map.counters = { schemaVersion: SCHEMA_VERSION, nextQuoteNumber: current + 1 };
    writeLocalMap("settings", map);
    return `QT-${year}-${String(current).padStart(4, "0")}`;
  }

  try {
    const db = getDb();
    const counterRef = doc(db, "settings", "counters");
    const assigned = await runTransaction(db, async (tx) => {
      const snap = await tx.get(counterRef);
      const current = snap.exists() ? Number(snap.data()?.nextQuoteNumber) || 1 : 1;
      tx.set(counterRef, { schemaVersion: SCHEMA_VERSION, nextQuoteNumber: current + 1 });
      return current;
    });
    return `QT-${year}-${String(assigned).padStart(4, "0")}`;
  } catch (err) {
    logError("db.getNextQuoteNumber", err);
    throw new Error(formatFirebaseError(err));
  }
}

/* ---------- Quotations ---------- */

export async function listQuotations() {
  const rows = await listCollection("quotations");
  return rows
    .map((r) => normalizeQuotation(r))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export async function getQuotation(id) {
  const raw = await getDocument("quotations", id);
  return raw ? normalizeQuotation(raw) : null;
}

export async function saveQuotation(quote) {
  const normalized = normalizeQuotation(quote);
  const sizeBytes = getDocSizeBytes(normalized);
  const nearLimit = sizeBytes >= DOC_SIZE_WARN_BYTES;

  await saveDocument("quotations", normalized.id, normalized);
  return { ok: true, quote: normalized, sizeBytes, nearLimit };
}

export async function deleteQuotation(id) {
  return deleteDocument("quotations", id);
}

/* ---------- Quotation History Subcollection (last 20) ---------- */

export async function listHistorySnapshots(quoteId) {
  if (!quoteId) return [];
  if (getStorageMode() === "local") {
    const map = readLocalMap(`history_${quoteId}`);
    return Object.entries(map)
      .map(([id, data]) => ({ ...data, id }))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  try {
    const db = getDb();
    const snap = await getDocs(collection(db, "quotations", quoteId, "history"));
    const list = [];
    snap.forEach((docSnap) => {
      list.push({ ...docSnap.data(), id: docSnap.id });
    });
    return list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  } catch (err) {
    logError(`db.listHistorySnapshots:${quoteId}`, err);
    throw new Error(formatFirebaseError(err));
  }
}

export async function saveHistorySnapshot(quoteId, quote, reason = "auto") {
  if (!quoteId || !quote) return null;
  const snapId = generateId();
  const entry = {
    schemaVersion: SCHEMA_VERSION,
    id: snapId,
    reason,
    createdAt: new Date().toISOString(),
    grandTotal: quote.totalsCache?.grandTotal ?? 0,
    snapshot: normalizeQuotation(quote)
  };

  if (getStorageMode() === "local") {
    const map = readLocalMap(`history_${quoteId}`);
    map[snapId] = entry;
    const sorted = Object.values(map).sort((a, b) =>
      String(b.createdAt).localeCompare(String(a.createdAt))
    );
    const trimmed = {};
    for (const item of sorted.slice(0, MAX_HISTORY_SNAPSHOTS)) {
      trimmed[item.id] = item;
    }
    writeLocalMap(`history_${quoteId}`, trimmed);
    return entry;
  }

  try {
    const db = getDb();
    await setDoc(doc(db, "quotations", quoteId, "history", snapId), entry);
    const all = await listHistorySnapshots(quoteId);
    const excess = all.slice(MAX_HISTORY_SNAPSHOTS);
    for (const old of excess) {
      await deleteDoc(doc(db, "quotations", quoteId, "history", old.id));
    }
    return entry;
  } catch (err) {
    logError(`db.saveHistorySnapshot:${quoteId}`, err);
    throw new Error(formatFirebaseError(err));
  }
}
