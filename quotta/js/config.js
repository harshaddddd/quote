/**
 * FormaQuote — Firebase Configuration
 * Replace the placeholder values below with your Firebase Web App config.
 * Only Firestore is used (no Firebase Auth, no Firebase Storage).
 */
export const FIREBASE_CONFIG = {
  apiKey: "PASTE_API_KEY",
  authDomain: "PASTE_AUTH_DOMAIN",
  projectId: "PASTE_PROJECT_ID",
  storageBucket: "PASTE_STORAGE_BUCKET",
  messagingSenderId: "PASTE_MESSAGING_SENDER_ID",
  appId: "PASTE_APP_ID"
};

export function isFirebaseConfigured() {
  const required = ["apiKey", "projectId", "appId"];
  return required.every((key) => {
    const val = FIREBASE_CONFIG[key];
    return typeof val === "string" && val.trim().length > 0 && !val.startsWith("PASTE_");
  });
}
