/**
 * FormaQuote — App Shell, Router, Settings & Shared UI Primitives
 */
import { escapeHtml, sanitizeText } from "./normalize.js";
import { toSafeNumber } from "./calc.js";
import {
  installGlobalErrorHandlers,
  onErrorEvent,
  logError,
  getErrorLog,
  clearErrorLog,
  formatSupportReport
} from "./errors.js";
import {
  getCompanySettings,
  saveCompanySettings,
  getStorageMode,
  listCollection,
  listQuotations,
  saveDocument
} from "./db.js";
import { formatINR } from "./calc.js";
import { runIdempotentSeed } from "./seed.js";
import { renderCatalogScreen } from "./catalog.js";
import { renderEditorScreen } from "./editor.js";
import { renderPreviewScreen } from "./preview.js";
import { renderDashboardScreen } from "./dashboard.js";

/* ---------- AI Local Settings Helpers (Gemini Only, localStorage Only) ---------- */

const AI_KEY_STORAGE = "formaquote_gemini_key";
const AI_CFG_STORAGE = "formaquote_gemini_cfg";
const LAST_BACKUP_KEY = "formaquote_last_backup_at";
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function getLastBackupTime() {
  try {
    return Number(localStorage.getItem(LAST_BACKUP_KEY)) || 0;
  } catch (_err) {
    return 0;
  }
}

function isBackupDue() {
  const last = getLastBackupTime();
  return last > 0 && Date.now() - last > SEVEN_DAYS_MS;
}

export function getGeminiConfig() {
  let cfg = { fastModel: "gemini-3.5-flash-lite", accurateModel: "gemini-3.8-flash", mode: "fast" };
  try {
    const raw = localStorage.getItem(AI_CFG_STORAGE);
    if (raw) {
      const parsed = JSON.parse(raw);
      cfg = { ...cfg, ...parsed };
      // Auto-migrate deprecated 2.5 defaults
      if (cfg.fastModel === "gemini-2.5-flash") cfg.fastModel = "gemini-3.5-flash-lite";
      if (cfg.accurateModel === "gemini-2.5-pro") cfg.accurateModel = "gemini-3.8-flash";
    }
  } catch (_err) {
    // Use defaults
  }
  const apiKey = (() => {
    try {
      return localStorage.getItem(AI_KEY_STORAGE) || "";
    } catch (_err) {
      return "";
    }
  })();
  return { ...cfg, apiKey };
}

export function saveGeminiConfig({ apiKey, fastModel, accurateModel, mode }) {
  try {
    localStorage.setItem(AI_KEY_STORAGE, sanitizeText(apiKey, 200));
    localStorage.setItem(
      AI_CFG_STORAGE,
      JSON.stringify({
        fastModel: sanitizeText(fastModel, 80) || "gemini-3.5-flash-lite",
        accurateModel: sanitizeText(accurateModel, 80) || "gemini-3.8-flash",
        mode: mode === "accurate" ? "accurate" : "fast"
      })
    );
  } catch (err) {
    logError("settings.ai", err);
    throw new Error("Could not save AI settings locally");
  }
}

/* ---------- Crisp Uniform 1.75px Stroke SVG Icons ---------- */

export const ICONS = {
  back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`,
  undo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>`,
  redo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>`,
  more: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
  chevRight: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>`,
  chevDown: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`,
  sparkle: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.8L20 10.7l-6.1 1.9L12 18.5l-1.9-5.9L4 10.7l6.1-1.9z"/></svg>`,
  eye: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`
};

const STUDIO_SWATCHES = [
  { name: "Deep Teal", hex: "#1d5b6b" },
  { name: "Terracotta", hex: "#b85032" },
  { name: "Espresso", hex: "#3f342e" },
  { name: "Forest Sage", hex: "#2f5d50" },
  { name: "Midnight", hex: "#1e3a5f" }
];

/* ---------- Shared UI Primitives ---------- */

export function applyBrandColor(hex) {
  if (typeof hex === "string" && /^#[0-9a-fA-F]{6}$/.test(hex.trim())) {
    document.documentElement.style.setProperty("--accent", hex.trim());
  }
}

export function showToast(message, options = {}) {
  const stack = document.getElementById("toast-stack");
  if (!stack) return;

  const toast = document.createElement("div");
  toast.className = "toast";
  if (options.tone === "ok") toast.classList.add("is-ok");
  if (options.tone === "err") toast.classList.add("is-err");

  const span = document.createElement("span");
  span.textContent = String(message ?? "");
  toast.appendChild(span);

  if (options.actionLabel && typeof options.onAction === "function") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-action";
    btn.textContent = options.actionLabel;
    btn.addEventListener("click", () => {
      options.onAction();
      toast.remove();
    });
    toast.appendChild(btn);
  }

  stack.appendChild(toast);
  setTimeout(() => toast.remove(), options.durationMs ?? 3200);
}

/* ---------- Modal ---------- */

let activeModalCleanup = null;

export function closeModal() {
  const backdrop = document.getElementById("modal-backdrop");
  if (backdrop) backdrop.hidden = true;
  if (activeModalCleanup) {
    activeModalCleanup();
    activeModalCleanup = null;
  }
}

export function openModal({ title = "", bodyHtml = "", footerHtml = "", onMount = null, onClose = null }) {
  closePopover();
  const backdrop = document.getElementById("modal-backdrop");
  const titleEl = document.getElementById("modal-title");
  const bodyEl = document.getElementById("modal-body");
  const footerEl = document.getElementById("modal-footer");
  if (!backdrop || !titleEl || !bodyEl || !footerEl) return;

  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;
  footerEl.innerHTML = footerHtml || "";
  footerEl.hidden = !footerHtml;
  backdrop.hidden = false;
  activeModalCleanup = onClose;

  if (typeof onMount === "function") {
    onMount({ bodyEl, footerEl, close: closeModal });
  }
}

/* ---------- Slide-over Drawer ---------- */

let activeDrawerCleanup = null;

export function closeDrawer() {
  const backdrop = document.getElementById("drawer-backdrop");
  const drawer = document.getElementById("app-drawer");
  if (backdrop) backdrop.hidden = true;
  if (drawer) drawer.hidden = true;
  if (activeDrawerCleanup) {
    activeDrawerCleanup();
    activeDrawerCleanup = null;
  }
}

export function openDrawer({ title = "", bodyHtml = "", footerHtml = "", onMount = null, onClose = null }) {
  closePopover();
  const backdrop = document.getElementById("drawer-backdrop");
  const drawer = document.getElementById("app-drawer");
  const titleEl = document.getElementById("drawer-title");
  const bodyEl = document.getElementById("drawer-body");
  const footerEl = document.getElementById("drawer-footer");
  if (!backdrop || !drawer || !titleEl || !bodyEl || !footerEl) return;

  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;
  footerEl.innerHTML = footerHtml || "";
  footerEl.hidden = !footerHtml;
  backdrop.hidden = false;
  drawer.hidden = false;
  activeDrawerCleanup = onClose;

  if (typeof onMount === "function") {
    onMount({ bodyEl, footerEl, close: closeDrawer });
  }
}

/* ---------- Popover / Action Menu ---------- */

export function closePopover() {
  const pop = document.getElementById("app-popover");
  if (pop) {
    pop.hidden = true;
    pop.innerHTML = "";
  }
}

export function openMenuPopover(anchorEl, items = []) {
  const pop = document.getElementById("app-popover");
  if (!pop || !anchorEl) return;

  pop.innerHTML = "";
  for (const item of items) {
    if (item.divider) {
      const div = document.createElement("div");
      div.className = "menu-divider";
      pop.appendChild(div);
      continue;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `menu-item${item.danger ? " is-danger" : ""}`;
    btn.textContent = item.label;
    btn.addEventListener("click", () => {
      closePopover();
      if (typeof item.onClick === "function") item.onClick();
    });
    pop.appendChild(btn);
  }

  pop.hidden = false;
  const rect = anchorEl.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  const top = Math.min(rect.bottom + 6, window.innerHeight - popRect.height - 8);
  const left = Math.max(8, Math.min(rect.right - popRect.width, window.innerWidth - popRect.width - 8));
  pop.style.top = `${Math.max(8, top)}px`;
  pop.style.left = `${left}px`;
}

export function openCustomPopover(anchorEl, html, onMount) {
  const pop = document.getElementById("app-popover");
  if (!pop || !anchorEl) return;

  pop.innerHTML = html;
  pop.hidden = false;
  const rect = anchorEl.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  const top = Math.min(rect.bottom + 6, window.innerHeight - popRect.height - 8);
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - popRect.width - 8));
  pop.style.top = `${Math.max(8, top)}px`;
  pop.style.left = `${left}px`;

  if (typeof onMount === "function") {
    onMount({ pop, close: closePopover });
  }
}

/* ---------- Empty & Loading Helpers ---------- */

export function renderEmptyState(text, buttonLabel = "", buttonId = "", variant = "primary") {
  const cls = variant === "outline" ? "btn-outline" : "btn-primary";
  const btn = buttonLabel
    ? `<button id="${escapeHtml(buttonId)}" type="button" class="${cls}">${escapeHtml(buttonLabel)}</button>`
    : "";
  return `
    <div class="empty-state">
      <p class="empty-state-text">${escapeHtml(text)}</p>
      ${btn}
    </div>
  `;
}

export function renderLoadingState(label = "Loading") {
  return `
    <div class="loading-state" role="status">
      <div class="spinner" aria-hidden="true"></div>
      <span>${escapeHtml(label)}</span>
    </div>
  `;
}

/* ---------- Settings Screen (4 Collapsible Groups) ---------- */

function resizeLogoToBase64(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 320;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Invalid image file"));
    };
    img.src = url;
  });
}

async function renderSettingsScreen({ view }) {
  view.innerHTML = `
    <header class="page-toolbar">
      <div class="toolbar-left">
        <h1 class="t-title">Settings</h1>
      </div>
      <div class="toolbar-right">
        <span class="status-pill">${getStorageMode() === "firestore" ? "Firestore" : "Local"}</span>
      </div>
    </header>
    <div class="page-content">${renderLoadingState("Loading settings")}</div>
  `;

  const company = await getCompanySettings();
  const ai = getGeminiConfig();
  let logoData = company.logo || "";
  let payRows = Array.isArray(company.defaultPaymentSchedule) ? [...company.defaultPaymentSchedule] : [];

  const content = view.querySelector(".page-content");
  content.innerHTML = `
    <div class="settings-stack">
      <details class="settings-group" open>
        <summary class="settings-summary">Company</summary>
        <div class="settings-body">
          <div class="form-grid-2">
            <div class="field">
              <label class="field-label" for="s-name">Company name</label>
              <input id="s-name" class="input" value="${escapeHtml(company.name)}">
            </div>
            <div class="field">
              <label class="field-label" for="s-tagline">Tagline</label>
              <input id="s-tagline" class="input" value="${escapeHtml(company.tagline)}">
            </div>
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label class="field-label" for="s-phone">Phone</label>
              <input id="s-phone" class="input" value="${escapeHtml(company.phone)}">
            </div>
            <div class="field">
              <label class="field-label" for="s-email">Email</label>
              <input id="s-email" class="input" type="email" value="${escapeHtml(company.email)}">
            </div>
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label class="field-label" for="s-gstin">GSTIN</label>
              <input id="s-gstin" class="input" value="${escapeHtml(company.GSTIN)}">
            </div>
            <div class="field">
              <label class="field-label" for="s-color-hex">Accent colour</label>
              <div class="color-row">
                <input id="s-color-pick" class="color-swatch" type="color" value="${escapeHtml(company.brandColor || "#1d5b6b")}">
                <input id="s-color-hex" class="input" value="${escapeHtml(company.brandColor || "#1d5b6b")}">
              </div>
              <div class="swatch-row">
                ${STUDIO_SWATCHES.map(
                  (s) => `<button type="button" class="studio-swatch" data-hex="${s.hex}" style="background:${s.hex}" title="${s.name}" aria-label="${s.name}"></button>`
                ).join("")}
              </div>
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="s-address">Address</label>
            <textarea id="s-address" class="textarea" rows="2">${escapeHtml(company.address)}</textarea>
          </div>
          <div class="field">
            <span class="field-label">Logo</span>
            <div class="logo-row">
              <img id="s-logo-img" class="logo-preview" src="${escapeHtml(logoData)}" alt="Logo"${logoData ? "" : " hidden"}>
              <input id="s-logo-file" type="file" accept="image/*" hidden>
              <button id="btn-logo-upload" type="button" class="btn-outline">Upload logo</button>
              <button id="btn-logo-clear" type="button" class="btn-ghost btn-danger"${logoData ? "" : " hidden"}>Remove</button>
            </div>
          </div>
          <div class="settings-actions">
            <button id="btn-save-company" type="button" class="btn-primary">Save</button>
          </div>
        </div>
      </details>

      <details class="settings-group">
        <summary class="settings-summary">Quote defaults</summary>
        <div class="settings-body">
          <div class="form-grid-2">
            <div class="field">
              <label class="field-label" for="s-gst">Default GST (%)</label>
              <input id="s-gst" class="input num" type="number" min="0" max="100" value="${toSafeNumber(company.defaultGstPercent, 18)}">
            </div>
            <div class="field">
              <label class="field-label" for="s-validity">Validity (days)</label>
              <input id="s-validity" class="input num" type="number" min="1" max="365" value="${toSafeNumber(company.defaultValidityDays, 15)}">
            </div>
          </div>
          <div class="field">
            <span class="field-label">Payment schedule</span>
            <div id="s-pay-list" class="form-stack"></div>
            <div><button id="btn-add-pay" type="button" class="btn-ghost">+ Add milestone</button></div>
          </div>
          <div class="field">
            <label class="field-label" for="s-terms">Default terms</label>
            <textarea id="s-terms" class="textarea" rows="4">${escapeHtml((company.defaultTerms || []).join("\n"))}</textarea>
          </div>
          <div class="field">
            <label class="field-label" for="s-inc">Default inclusions</label>
            <textarea id="s-inc" class="textarea" rows="3">${escapeHtml((company.defaultInclusions || []).join("\n"))}</textarea>
          </div>
          <div class="field">
            <label class="field-label" for="s-exc">Default exclusions</label>
            <textarea id="s-exc" class="textarea" rows="3">${escapeHtml((company.defaultExclusions || []).join("\n"))}</textarea>
          </div>
          <div class="settings-actions">
            <button id="btn-save-defaults" type="button" class="btn-outline">Save</button>
          </div>
        </div>
      </details>

      <details class="settings-group">
        <summary class="settings-summary">AI (Gemini)</summary>
        <div class="settings-body">
          <div class="field">
            <label class="field-label" for="s-ai-key">Gemini API key</label>
            <input id="s-ai-key" class="input" type="password" autocomplete="off" value="${escapeHtml(ai.apiKey)}">
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label class="field-label" for="s-ai-fast">Fast model</label>
              <input id="s-ai-fast" class="input" value="${escapeHtml(ai.fastModel)}">
            </div>
            <div class="field">
              <label class="field-label" for="s-ai-acc">Accurate model</label>
              <input id="s-ai-acc" class="input" value="${escapeHtml(ai.accurateModel)}">
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="s-ai-mode">Default mode</label>
            <select id="s-ai-mode" class="select">
              <option value="fast"${ai.mode === "fast" ? " selected" : ""}>Fast</option>
              <option value="accurate"${ai.mode === "accurate" ? " selected" : ""}>Accurate</option>
            </select>
          </div>
          <div class="settings-actions">
            <button id="btn-test-ai" type="button" class="btn-ghost">Test connection</button>
            <button id="btn-save-ai" type="button" class="btn-outline">Save</button>
          </div>
        </div>
      </details>

      <details class="settings-group">
        <summary class="settings-summary">Data and backup${isBackupDue() ? " · Backup due" : ""}</summary>
        <div class="settings-body">
          <div class="action-row">
            <button id="btn-seed-data" type="button" class="btn-outline">Seed starter data</button>
            <button id="btn-export-json" type="button" class="btn-outline">Export JSON</button>
            <input id="s-import-file" type="file" accept="application/json" hidden>
            <button id="btn-import-json" type="button" class="btn-outline">Import JSON</button>
          </div>
          <div class="menu-divider"></div>
          <div class="action-row">
            <button id="btn-view-logs" type="button" class="btn-ghost">Diagnostics (${getErrorLog().length})</button>
            <button id="btn-copy-support" type="button" class="btn-ghost">Copy for support</button>
            <button id="btn-run-checks" type="button" class="btn-ghost">Run self-checks</button>
          </div>
        </div>
      </details>
    </div>
  `;

  function renderPayRows() {
    const list = content.querySelector("#s-pay-list");
    list.innerHTML = payRows
      .map(
        (p, idx) => `
      <div class="pay-row" data-idx="${idx}">
        <input class="input pay-label" value="${escapeHtml(p.label)}">
        <input class="input num pay-pct" type="number" min="0" max="100" value="${toSafeNumber(p.percent, 0)}">
        <button type="button" class="btn-icon pay-del" title="Remove" aria-label="Remove">×</button>
      </div>`
      )
      .join("");
    list.querySelectorAll(".pay-del").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.closest(".pay-row").dataset.idx);
        payRows.splice(idx, 1);
        renderPayRows();
      });
    });
  }
  renderPayRows();

  content.querySelector("#btn-add-pay")?.addEventListener("click", () => {
    payRows.push({ label: "Milestone", percent: 0 });
    renderPayRows();
  });

  // Color picker & studio swatches sync
  const colorPick = content.querySelector("#s-color-pick");
  const colorHex = content.querySelector("#s-color-hex");
  colorPick?.addEventListener("input", () => { colorHex.value = colorPick.value; applyBrandColor(colorPick.value); });
  colorHex?.addEventListener("input", () => {
    if (/^#[0-9a-fA-F]{6}$/.test(colorHex.value.trim())) {
      colorPick.value = colorHex.value.trim();
      applyBrandColor(colorPick.value);
    }
  });
  content.querySelectorAll(".studio-swatch").forEach((sw) => {
    sw.addEventListener("click", () => {
      colorPick.value = sw.dataset.hex;
      colorHex.value = sw.dataset.hex;
      applyBrandColor(sw.dataset.hex);
    });
  });

  // Logo upload
  const logoFile = content.querySelector("#s-logo-file");
  const logoImg = content.querySelector("#s-logo-img");
  const logoClear = content.querySelector("#btn-logo-clear");
  content.querySelector("#btn-logo-upload")?.addEventListener("click", () => logoFile.click());
  logoFile?.addEventListener("change", async () => {
    const file = logoFile.files?.[0];
    if (!file) return;
    try {
      logoData = await resizeLogoToBase64(file);
      logoImg.src = logoData;
      logoImg.hidden = false;
      logoClear.hidden = false;
      showToast("Logo ready — click Save", { tone: "ok" });
    } catch (err) {
      showToast(err.message, { tone: "err" });
    }
  });
  logoClear?.addEventListener("click", () => {
    logoData = "";
    logoImg.hidden = true;
    logoClear.hidden = true;
  });

  // Save Company
  content.querySelector("#btn-save-company")?.addEventListener("click", async () => {
    const brandColor = sanitizeText(colorHex.value, 10) || "#2563eb";
    const updated = {
      ...company,
      name: sanitizeText(content.querySelector("#s-name").value, 140),
      tagline: sanitizeText(content.querySelector("#s-tagline").value, 160),
      phone: sanitizeText(content.querySelector("#s-phone").value, 40),
      email: sanitizeText(content.querySelector("#s-email").value, 140),
      GSTIN: sanitizeText(content.querySelector("#s-gstin").value, 30),
      address: sanitizeText(content.querySelector("#s-address").value, 400),
      brandColor,
      logo: logoData
    };
    await saveCompanySettings(updated);
    Object.assign(company, updated);
    applyBrandColor(brandColor);
    showToast("Company saved", { tone: "ok" });
  });

  // Save Defaults
  content.querySelector("#btn-save-defaults")?.addEventListener("click", async () => {
    const rows = Array.from(content.querySelectorAll(".pay-row")).map((row) => ({
      label: sanitizeText(row.querySelector(".pay-label").value, 140) || "Milestone",
      percent: Math.max(0, Math.min(100, toSafeNumber(row.querySelector(".pay-pct").value, 0)))
    }));
    const lines = (id) => content.querySelector(id).value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const updated = {
      ...company,
      defaultGstPercent: Math.max(0, Math.min(100, toSafeNumber(content.querySelector("#s-gst").value, 18))),
      defaultValidityDays: Math.max(1, Math.round(toSafeNumber(content.querySelector("#s-validity").value, 15))),
      defaultPaymentSchedule: rows,
      defaultTerms: lines("#s-terms"),
      defaultInclusions: lines("#s-inc"),
      defaultExclusions: lines("#s-exc")
    };
    await saveCompanySettings(updated);
    Object.assign(company, updated);
    showToast("Defaults saved", { tone: "ok" });
  });

  // Save & Test Gemini AI
  content.querySelector("#btn-save-ai")?.addEventListener("click", () => {
    saveGeminiConfig({
      apiKey: content.querySelector("#s-ai-key").value,
      fastModel: content.querySelector("#s-ai-fast").value,
      accurateModel: content.querySelector("#s-ai-acc").value,
      mode: content.querySelector("#s-ai-mode").value
    });
    showToast("AI settings saved", { tone: "ok" });
  });

  content.querySelector("#btn-test-ai")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const key = content.querySelector("#s-ai-key").value.trim();
    const model = content.querySelector("#s-ai-fast").value.trim() || "gemini-3.5-flash-lite";
    btn.disabled = true;
    try {
      const res = key
        ? await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}?key=${encodeURIComponent(key)}`
          )
        : await fetch("/api/gemini", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model, action: "check" })
          });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(
          res.status === 404 && !key
            ? "Paste Gemini API key (or deploy on Vercel with GEMINI_API_KEY)"
            : body?.error?.message || `HTTP ${res.status}`
        );
      }
      showToast(`Connected to ${model}${key ? "" : " (server key)"}`, { tone: "ok" });
    } catch (err) {
      showToast(err.message || "Connection failed", { tone: "err" });
    } finally {
      btn.disabled = false;
    }
  });

  // Seed, Export, Import, Diagnostics
  content.querySelector("#btn-seed-data")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await runIdempotentSeed();
      showToast(`Added ${res.totalCreated} records (${res.totalSkipped} existed)`, { tone: "ok" });
    } finally {
      btn.disabled = false;
    }
  });

  content.querySelector("#btn-export-json")?.addEventListener("click", async () => {
    const cols = ["catalog", "specOptions", "roomTemplates", "packages", "clauses", "quotations"];
    const dump = { exportedAt: new Date().toISOString(), company: await getCompanySettings() };
    for (const c of cols) dump[c] = await listCollection(c);
    const blob = new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `formaquote-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    try { localStorage.setItem(LAST_BACKUP_KEY, String(Date.now())); } catch (_err) {}
    showToast("Backup exported", { tone: "ok" });
  });

  const importFile = content.querySelector("#s-import-file");
  content.querySelector("#btn-import-json")?.addEventListener("click", () => importFile.click());
  importFile?.addEventListener("change", async () => {
    const file = importFile.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.company) await saveCompanySettings(data.company);
      const cols = ["catalog", "specOptions", "roomTemplates", "packages", "clauses", "quotations"];
      let count = 0;
      for (const c of cols) {
        if (!Array.isArray(data[c])) continue;
        for (const rec of data[c]) {
          await saveDocument(c, rec.id, rec);
          count += 1;
        }
      }
      showToast(`Imported ${count} records`, { tone: "ok" });
      await renderSettingsScreen({ view });
    } catch (err) {
      showToast("Invalid backup JSON", { tone: "err" });
    }
  });

  content.querySelector("#btn-view-logs")?.addEventListener("click", () => {
    const logs = getErrorLog();
    openDrawer({
      title: "Diagnostics",
      bodyHtml: logs.length
        ? `<div class="form-stack">${logs
            .map(
              (l) => `
            <div class="card spec-card">
              <div class="spec-card-head">
                <span class="t-emphasis">${escapeHtml(l.source)}</span>
                <span class="t-muted">${escapeHtml(l.time.slice(11, 19))}</span>
              </div>
              <div>${escapeHtml(l.message)}</div>
            </div>`
            )
            .join("")}</div>`
        : renderEmptyState("No errors logged"),
      footerHtml: logs.length
        ? `<button id="btn-clear-logs" type="button" class="btn-ghost btn-danger">Clear log</button>`
        : "",
      onMount: ({ footerEl, close }) => {
        footerEl.querySelector("#btn-clear-logs")?.addEventListener("click", () => {
          clearErrorLog();
          close();
          showToast("Log cleared");
          renderSettingsScreen({ view });
        });
      }
    });
  });

  content.querySelector("#btn-copy-support")?.addEventListener("click", async () => {
    const report = formatSupportReport({ storageMode: getStorageMode() });
    await navigator.clipboard.writeText(report);
    showToast("Copied diagnostics", { tone: "ok" });
  });

  content.querySelector("#btn-run-checks")?.addEventListener("click", () => {
    window.open("./tests.html", "_blank");
  });
}

/* ---------- Global Error Banner & Router ---------- */

function showErrorBanner(message) {
  const banner = document.getElementById("global-error-banner");
  const text = document.getElementById("global-error-text");
  if (!banner || !text) return;
  text.textContent = message;
  banner.hidden = false;
}

function hideErrorBanner() {
  const banner = document.getElementById("global-error-banner");
  if (banner) banner.hidden = true;
}

const routes = {};

export function registerRoute(name, handler) {
  routes[name] = handler;
}

export function navigate(hashPath) {
  window.location.hash = hashPath;
}

function parseRoute() {
  const raw = (window.location.hash || "#/quotes").replace(/^#\/?/, "");
  const [section, param] = raw.split("/");
  return { section: section || "quotes", param: param || "" };
}

function updateActiveNav(section) {
  const activeKey = section === "editor" || section === "preview" ? "quotes" : section;
  document.querySelectorAll(".nav-item[data-nav]").forEach((el) => {
    el.classList.toggle("is-active", el.dataset.nav === activeKey);
  });
}

async function handleRouteChange() {
  closePopover();
  const { section, param } = parseRoute();
  updateActiveNav(section);
  const view = document.getElementById("app-view");
  if (!view) return;

  const handler = routes[section] || routes.quotes;
  try {
    await handler({ view, param });
  } catch (err) {
    logError(`route:${section}`, err);
    showErrorBanner(err.message || "Screen failed to load");
  }
}

function registerRoutes() {
  registerRoute("quotes", renderDashboardScreen);
  registerRoute("editor", renderEditorScreen);
  registerRoute("preview", renderPreviewScreen);
  registerRoute("catalog", renderCatalogScreen);
  registerRoute("settings", renderSettingsScreen);
}

function wireGlobalShellEvents() {
  document.getElementById("btn-drawer-close")?.addEventListener("click", closeDrawer);
  document.getElementById("drawer-backdrop")?.addEventListener("click", closeDrawer);
  document.getElementById("btn-modal-close")?.addEventListener("click", closeModal);
  document.getElementById("modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-backdrop") closeModal();
  });
  document.getElementById("btn-error-dismiss")?.addEventListener("click", hideErrorBanner);
  document.getElementById("btn-error-diagnostics")?.addEventListener("click", () => {
    hideErrorBanner();
    navigate("#/settings");
  });
  document.addEventListener("click", (e) => {
    const pop = document.getElementById("app-popover");
    if (!pop || pop.hidden) return;
    if (!pop.contains(e.target) && !e.target.closest("[data-popover-trigger]")) {
      closePopover();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closePopover();
      closeDrawer();
      closeModal();
    }
  });
}

async function boot() {
  installGlobalErrorHandlers();
  onErrorEvent((entry) => {
    showErrorBanner(entry.message);
    showToast(entry.message, { tone: "err" });
  });

  wireGlobalShellEvents();
  registerRoutes();

  try {
    const company = await getCompanySettings();
    const color = company?.brandColor === "#2563eb" ? "#1d5b6b" : company?.brandColor;
    if (color) applyBrandColor(color);
  } catch (_err) {
    // Non-fatal
  }

  window.addEventListener("hashchange", handleRouteChange);
  await handleRouteChange();

  if (isBackupDue()) {
    showToast("Weekly JSON backup due", {
      actionLabel: "Settings",
      onAction: () => navigate("#/settings"),
      durationMs: 5000
    });
  }
}

boot();
