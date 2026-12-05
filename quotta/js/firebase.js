/**
 * FormaQuote — Firebase & Firestore Initialization
 * Pinned official gstatic modular SDK v11.6.0 (Firestore only, offline persistence enabled).
 */
import {
  initializeApp,
  getApps,
  getApp
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";

import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  doc,
  setDoc,
  getDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

import { FIREBASE_CONFIG, isFirebaseConfigured } from "./config.js";

export const FIREBASE_SDK_VERSION = "11.6.0";
export const FIREBASE_SDK_URLS = [
  "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js",
  "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js"
];

let appInstance = null;
let dbInstance = null;
let persistenceMode = "uninitialized";

/**
 * Initialize Firebase app and Firestore with persistent offline cache.
 * Safe to call multiple times (idempotent).
 */
export function initFirebase() {
  if (dbInstance) {
    return { app: appInstance, db: dbInstance, persistenceMode };
  }

  if (!isFirebaseConfigured()) {
    throw new Error("Firebase config missing in js/config.js");
  }

  appInstance = getApps().length > 0 ? getApp() : initializeApp(FIREBASE_CONFIG);

  try {
    dbInstance = initializeFirestore(appInstance, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      })
    });
    persistenceMode = "indexeddb-multi-tab";
  } catch (err) {
    if (err && err.code === "failed-precondition") {
      dbInstance = getFirestore(appInstance);
      persistenceMode = "existing-instance";
    } else {
      try {
        dbInstance = initializeFirestore(appInstance, {
          localCache: memoryLocalCache()
        });
        persistenceMode = "memory-fallback";
      } catch (_fallbackErr) {
        dbInstance = getFirestore(appInstance);
        persistenceMode = "default";
      }
    }
  }

  return { app: appInstance, db: dbInstance, persistenceMode };
}

/**
 * Return the initialized Firestore instance.
 */
export function getDb() {
  if (!dbInstance) {
    initFirebase();
  }
  return dbInstance;
}

/**
 * Return current offline persistence mode.
 */
export function getPersistenceMode() {
  return persistenceMode;
}

/**
 * Convert Firebase error codes into short, actionable messages.
 */
export function formatFirebaseError(err) {
  const code = err?.code || "";
  if (code === "permission-denied") {
    return "Permission denied — check Firestore Rules";
  }
  if (code === "unavailable") {
    return "Offline or Firestore unreachable";
  }
  if (code === "not-found") {
    return "Firestore database not created yet";
  }
  if (code === "invalid-argument" || code === "failed-precondition") {
    return "Firestore configuration error";
  }
  if (err?.message) {
    return err.message;
  }
  return "Connection failed";
}

/**
 * S0 Connection Test: write one document and read it back.
 */
export async function testFirestoreConnection() {
  const { db } = initFirebase();
  const ref = doc(db, "_connection_test", "ping");
  const clientTime = new Date().toISOString();
  const started = performance.now();

  try {
    await setDoc(ref, {
      ok: true,
      sdkVersion: FIREBASE_SDK_VERSION,
      clientTime,
      updatedAt: serverTimestamp()
    });

    const snap = await getDoc(ref);
    const latencyMs = Math.round(performance.now() - started);

    if (!snap.exists() || snap.data()?.ok !== true) {
      throw new Error("Document write succeeded but read-back failed");
    }

    return {
      ok: true,
      latencyMs,
      fromCache: snap.metadata.fromCache,
      persistenceMode,
      projectId: FIREBASE_CONFIG.projectId,
      clientTime: snap.data().clientTime
    };
  } catch (err) {
    throw new Error(formatFirebaseError(err));
  }
}
