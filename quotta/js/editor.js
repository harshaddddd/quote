/**
 * FormaQuote — Editor Core (S4)
 * Focus-safe keyed editing, room tabs, room-wise spec chips, catalog slide-over drawer,
 * rate breakdown popover, autosave status, undo/redo, sticky totals bar, mobile cards.
 */
import {
  VALID_UNITS,
  formatINR,
  parseSizeInput,
  formatDims,
  computeItemQuantity,
  computeItemRate,
  computeItemAmount,
  computeTotals,
  computeProfitSummary,
  auditQuotation,
  roundRupee,
  toSafeNumber
} from "./calc.js";
import {
  generateId,
  escapeHtml,
  sanitizeText,
  normalizeQuotation,
  normalizeRoom,
  normalizeItem
} from "./normalize.js";
import {
  getQuotation,
  saveQuotation,
  listCollection,
  saveDocument,
  saveHistorySnapshot,
  getCompanySettings,
  getNextQuoteNumber
} from "./db.js";
import {
  quoteStore,
  withActionLock,
  ensureDefaultRoom,
  checkLocalMirror,
  clearLocalMirror
} from "./store.js";
import { ROOM_TYPES, ROOM_TYPE_MAP } from "./seed.js";
import { renderDescription, getCatalogUsageMap, recordCatalogUse } from "./catalog.js";
import {
  openQuickBuildDrawer,
  openPackagesDrawer,
  openCompareModal,
  openAdjustmentsModal,
  openFindReplaceModal,
  openGlobalSpecModal,
  openTermsDrawer,
  openHistoryDrawer
} from "./rooms.js";
import { openCommandPalette, closeCommandPalette } from "./palette.js";
import { openAiDrawer, runWhatsAppCoverMessage } from "./ai.js";
import { safeRender } from "./errors.js";
import {
  ICONS,
  navigate,
  showToast,
  openModal,
  openDrawer,
  openMenuPopover,
  openCustomPopover,
  renderEmptyState,
  renderLoadingState
} from "./app.js";

const QUICK_PICK_ROOMS = [
  { type: "kitchen", name: "Kitchen" },
  { type: "civil", name: "Civil Work" },
  { type: "living_room", name: "Living / TV Unit" },
  { type: "master_bedroom", name: "Master Bedroom" },
  { type: "bedroom", name: "Bedroom" },
  { type: "wardrobe", name: "Wardrobe" },
  { type: "dining", name: "Dining / Crockery" },
  { type: "pooja", name: "Pooja Unit" },
  { type: "foyer", name: "Foyer" },
  { type: "bathroom", name: "Bathroom / Vanity" },
  { type: "study", name: "Study" },
  { type: "custom", name: "Free Gifts", isFreeGift: true }
];

const BHK_ROOM_PRESETS = {
  "2 BHK": [
    { type: "kitchen", name: "Kitchen" },
    { type: "living_room", name: "Living / TV Unit" },
    { type: "master_bedroom", name: "Master Bedroom" },
    { type: "bedroom", name: "Bedroom 2" },
    { type: "foyer", name: "Foyer" }
  ],
  "3 BHK": [
    { type: "kitchen", name: "Kitchen" },
    { type: "living_room", name: "Living / TV Unit" },
    { type: "master_bedroom", name: "Master Bedroom" },
    { type: "bedroom", name: "Bedroom 2" },
    { type: "bedroom", name: "Bedroom 3" },
    { type: "foyer", name: "Foyer" }
  ]
};

/* ---------- New Quotation Modal (Choose ONLY the Rooms You Want) ---------- */

export async function openNewQuoteModal(onCreated) {
  const allPackages = await listCollection("packages").catch(() => []);
  const quoteTemplates = allPackages.filter((p) => p.roomType === "_quote_template" && Array.isArray(p.rooms));
  const selectedIndices = new Set([0]); // Only Kitchen selected by default

  openModal({
    title: "New quotation",
    bodyHtml: `
      <form id="new-quote-form" class="form-stack">
        <div class="form-grid-2">
          <div class="field">
            <label class="field-label" for="nq-name">Client name</label>
            <input id="nq-name" class="input" type="text" required placeholder="Client name">
          </div>
          <div class="field">
            <label class="field-label" for="nq-phone">Phone</label>
            <input id="nq-phone" class="input" type="tel" placeholder="10-digit mobile">
          </div>
        </div>
        <div class="form-grid-2">
          <div class="field">
            <label class="field-label" for="nq-prop">Property type</label>
            <select id="nq-prop" class="select">
              <option value="Apartment">Apartment</option>
              <option value="Villa">Villa</option>
              <option value="Independent House">Independent House</option>
              <option value="Commercial">Commercial</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="nq-bhk">Configuration</label>
            <select id="nq-bhk" class="select">
              <option value="Kitchen Only">Kitchen Only</option>
              <option value="1 BHK">1 BHK</option>
              <option value="2 BHK">2 BHK</option>
              <option value="3 BHK" selected>3 BHK</option>
              <option value="4 BHK">4 BHK</option>
            </select>
          </div>
        </div>
        <div class="form-grid-2">
          <div class="field">
            <label class="field-label" for="nq-area">Carpet area (sqft)</label>
            <input id="nq-area" class="input num" type="number" min="0" step="1" placeholder="1250">
          </div>
          <div class="field">
            <label class="field-label" for="nq-template">Start from template</label>
            <select id="nq-template" class="select">
              <option value="">Blank quotation</option>
              ${quoteTemplates.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="field" id="nq-rooms-wrap">
          <span class="field-label">Select rooms</span>
          <div class="room-chip-picker">
            ${QUICK_PICK_ROOMS.map(
              (r, idx) => `
              <button type="button" class="chip nq-room-chip${selectedIndices.has(idx) ? " is-active" : ""}" data-idx="${idx}">
                ${escapeHtml(r.name)}
              </button>`
            ).join("")}
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="nq-addr">Site address</label>
          <input id="nq-addr" class="input" type="text" placeholder="Project / locality">
        </div>
      </form>
    `,
    footerHtml: `
      <button id="btn-nq-cancel" type="button" class="btn-ghost">Cancel</button>
      <button id="btn-nq-create" type="button" class="btn-primary">Create</button>
    `,
    onMount: ({ bodyEl, footerEl, close }) => {
      const nameInput = bodyEl.querySelector("#nq-name");
      const tplSel = bodyEl.querySelector("#nq-template");
      const roomsWrap = bodyEl.querySelector("#nq-rooms-wrap");
      nameInput?.focus();

      tplSel?.addEventListener("change", () => {
        if (roomsWrap) roomsWrap.hidden = Boolean(tplSel.value);
      });

      bodyEl.querySelectorAll(".nq-room-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          const idx = Number(chip.dataset.idx);
          if (selectedIndices.has(idx)) {
            if (selectedIndices.size > 1) {
              selectedIndices.delete(idx);
              chip.classList.remove("is-active");
            }
          } else {
            selectedIndices.add(idx);
            chip.classList.add("is-active");
          }
        });
      });

      footerEl.querySelector("#btn-nq-cancel")?.addEventListener("click", close);

      const submit = async () => {
        const name = sanitizeText(nameInput?.value, 140);
        if (!name) {
          nameInput?.classList.add("is-invalid");
          nameInput?.focus();
          return;
        }
        const btn = footerEl.querySelector("#btn-nq-create");
        await withActionLock("create_quote", async () => {
          if (btn) btn.disabled = true;
          try {
            const [company, quoteNo] = await Promise.all([
              getCompanySettings(),
              getNextQuoteNumber()
            ]);

            const bhk = bodyEl.querySelector("#nq-bhk")?.value || "3 BHK";
            const tplId = tplSel?.value || "";

            let rooms = [];
            if (tplId) {
              const tpl = quoteTemplates.find((t) => t.id === tplId);
              if (tpl?.rooms?.length) {
                rooms = tpl.rooms.map((r) =>
                  normalizeRoom({
                    ...JSON.parse(JSON.stringify(r)),
                    id: generateId(),
                    items: (r.items || []).map((it) => ({ ...it, id: generateId() }))
                  })
                );
              }
            } else {
              rooms = Array.from(selectedIndices)
                .sort((a, b) => a - b)
                .map((idx) => {
                  const def = QUICK_PICK_ROOMS[idx];
                  return normalizeRoom({
                    id: generateId(),
                    type: def.type,
                    name: def.name,
                    isFreeGift: Boolean(def.isFreeGift),
                    items: []
                  });
                });
            }

            if (rooms.length === 0) {
              rooms = [normalizeRoom({ id: generateId(), type: "kitchen", name: "Kitchen", items: [] })];
            }

            const quote = normalizeQuotation({
              id: generateId(),
              quoteNo,
              status: "draft",
              client: {
                name,
                phone: sanitizeText(bodyEl.querySelector("#nq-phone")?.value, 40),
                propertyType: bodyEl.querySelector("#nq-prop")?.value || "Apartment",
                bhk,
                carpetAreaSqft: Math.max(0, toSafeNumber(bodyEl.querySelector("#nq-area")?.value, 0)),
                siteAddress: sanitizeText(bodyEl.querySelector("#nq-addr")?.value, 300)
              },
              rooms,
              adjustments: {
                discountType: "percent",
                discountValue: 0,
                gstEnabled: true,
                gstPercent: toSafeNumber(company.defaultGstPercent, 18),
                priceTier: "standard",
                extraCharges: []
              },
              paymentSchedule: company.defaultPaymentSchedule || [],
              terms: company.defaultTerms || [],
              inclusions: company.defaultInclusions || [],
              exclusions: company.defaultExclusions || []
            });

            await saveQuotation(quote);
            close();
            if (typeof onCreated === "function") onCreated(quote);
            navigate(`#/editor/${quote.id}`);
          } finally {
            if (btn) btn.disabled = false;
          }
        });
      };

      footerEl.querySelector("#btn-nq-create")?.addEventListener("click", submit);
      bodyEl.querySelector("#new-quote-form")?.addEventListener("submit", (e) => {
        e.preventDefault();
        submit();
      });
    }
  });
}

/* ---------- Main Editor Screen ---------- */

export async function renderEditorScreen({ view, param }) {
  const quoteId = param;
  view.innerHTML = `<div class="page-content">${renderLoadingState("Loading quotation")}</div>`;

  const [remote, catalogList, specOptions] = await Promise.all([
    getQuotation(quoteId),
    listCollection("catalog"),
    listCollection("specOptions")
  ]);

  if (!remote) {
    view.innerHTML = `
      <div class="page-content">
        ${renderEmptyState("Quotation not found", "Back to Quotes", "btn-missing-back")}
      </div>
    `;
    view.querySelector("#btn-missing-back")?.addEventListener("click", () => navigate("#/quotes"));
    return;
  }

  const catalogById = new Map(catalogList.map((c) => [c.id, c]));
  let loadedQuote = ensureDefaultRoom(remote);
  const mirrorCheck = checkLocalMirror(loadedQuote);
  quoteStore.load(loadedQuote);

  let activeRoomId = quoteStore.getQuote().rooms[0]?.id || null;
  const expandedItemIds = new Set();
  const selectedItemIds = new Set();
  let draggedItemId = null;

  function getActiveRoom(q = quoteStore.getQuote()) {
    if (!q || !q.rooms.length) return null;
    const found = q.rooms.find((r) => r.id === activeRoomId);
    if (found) return found;
    activeRoomId = q.rooms[0].id;
    return q.rooms[0];
  }

  function getSpecsForRoom(roomType) {
    return specOptions.filter((opt) => !opt.roomTypes?.length || opt.roomTypes.includes(roomType));
  }

  function ensureDefaultRoomSpecs(room) {
    const specs = getSpecsForRoom(room.type);
    const merged = { ...(room.spec || {}) };
    for (const opt of specs) {
      if (!merged[opt.variable] && opt.choices?.[0]?.name) {
        merged[opt.variable] = opt.choices[0].name;
      }
    }
    return merged;
  }

  /* ---------- Build Static Shell Once ---------- */
  view.innerHTML = `
    <header class="page-toolbar editor-toolbar">
      <div class="toolbar-left">
        <button id="ed-back" type="button" class="btn-icon" title="Back to Quotes" aria-label="Back">${ICONS.back}</button>
        <button id="ed-client-btn" type="button" class="btn-ghost ed-title-btn">
          <span id="ed-client-name" class="t-emphasis truncate"></span>
          <span id="ed-quote-no" class="t-muted"></span>
        </button>
        <span id="ed-save-status" class="status-pill is-ok">Saved ✓</span>
        <button id="ed-readiness" type="button" class="status-pill readiness-pill" title="Pre-send readiness"></button>
      </div>
      <div class="toolbar-right">
        <button id="ed-undo" type="button" class="btn-icon" title="Undo (Ctrl+Z)" aria-label="Undo">${ICONS.undo}</button>
        <button id="ed-redo" type="button" class="btn-icon" title="Redo (Ctrl+Y)" aria-label="Redo">${ICONS.redo}</button>
        <button id="ed-ai" type="button" class="btn-ghost">${ICONS.sparkle}<span>AI</span></button>
        <button id="ed-preview" type="button" class="btn-primary">Preview</button>
        <button id="ed-more" type="button" class="btn-icon" data-popover-trigger title="More" aria-label="More">${ICONS.more}</button>
      </div>
    </header>

    <div id="ed-alert-slot"></div>

    <div class="editor-body">
      <div class="room-tabs-wrap">
        <div id="ed-room-tabs" class="room-tabs" role="tablist"></div>
        <button id="ed-add-room" type="button" class="btn-icon room-tab-add" title="Add room" aria-label="Add room">${ICONS.plus}</button>
      </div>

      <div class="spec-strip-row">
        <div id="ed-spec-pills" class="spec-pills-bar"></div>
        <div class="action-row">
          <button id="ed-quick-build" type="button" class="btn-ghost">Quick Build</button>
          <button id="ed-packages" type="button" class="btn-ghost">Packages</button>
          <button id="ed-compare" type="button" class="btn-ghost" hidden>Compare</button>
          <button id="ed-add-item" type="button" class="btn-outline">+ Add item</button>
        </div>
      </div>

      <div id="ed-table-wrap" class="card table-card"></div>
    </div>

    <div id="ed-bulk-bar" class="bulk-bar" hidden></div>
    <footer id="ed-sticky-bar" class="sticky-totals-bar" title="Click to edit discount, GST, tier, and extra charges"></footer>
  `;

  /* ---------- Partial Update Helpers (Focus-Safe!) ---------- */

  function updateToolbar(snap) {
    const q = snap.quote;
    if (!q) return;
    const nameEl = view.querySelector("#ed-client-name");
    const noEl = view.querySelector("#ed-quote-no");
    const statusEl = view.querySelector("#ed-save-status");
    const undoBtn = view.querySelector("#ed-undo");
    const redoBtn = view.querySelector("#ed-redo");

    if (nameEl) nameEl.textContent = q.client?.name || "Untitled";
    if (noEl) noEl.textContent = q.quoteNo || "";
    if (undoBtn) undoBtn.disabled = !snap.canUndo;
    if (redoBtn) redoBtn.disabled = !snap.canRedo;

    if (statusEl) {
      statusEl.classList.remove("is-ok", "is-warn", "is-err");
      if (snap.saveStatus === "saved") {
        statusEl.classList.add("is-ok");
        statusEl.textContent = "Saved ✓";
      } else if (snap.saveStatus === "saving") {
        statusEl.classList.add("is-warn");
        statusEl.textContent = "Saving…";
      } else if (snap.saveStatus === "offline") {
        statusEl.classList.add("is-warn");
        statusEl.textContent = "Offline, saved locally";
      } else if (snap.saveStatus === "conflict") {
        statusEl.classList.add("is-err");
        statusEl.textContent = "Conflict";
      } else {
        statusEl.classList.add("is-err");
        statusEl.textContent = "Save error";
      }
    }

    renderAlerts(snap);
  }

  function renderAlerts(snap) {
    const slot = view.querySelector("#ed-alert-slot");
    if (!slot) return;
    const alerts = [];

    if (mirrorCheck.hasNewerLocal && !slot.dataset.mirrorHandled) {
      alerts.push(`
        <div class="inline-alert is-warn">
          <span>Unsaved local changes found</span>
          <div class="action-row">
            <button id="btn-recover-local" type="button" class="btn-outline">Recover</button>
            <button id="btn-discard-local" type="button" class="btn-ghost">Dismiss</button>
          </div>
        </div>
      `);
    }

    if (snap.saveStatus === "conflict" && snap.conflictRemote) {
      alerts.push(`
        <div class="inline-alert is-err">
          <span>Changed in another tab</span>
          <div class="action-row">
            <button id="btn-conflict-reload" type="button" class="btn-outline">Reload</button>
            <button id="btn-conflict-keep" type="button" class="btn-ghost">Keep mine</button>
          </div>
        </div>
      `);
    }

    if (snap.nearSizeLimit) {
      alerts.push(`
        <div class="inline-alert is-warn">
          <span>Quotation nearing 800 KB size limit</span>
        </div>
      `);
    }

    slot.innerHTML = alerts.join("");
    slot.querySelector("#btn-recover-local")?.addEventListener("click", () => {
      slot.dataset.mirrorHandled = "1";
      quoteStore.load(mirrorCheck.localQuote);
      quoteStore.mutate(() => {}, { skipUndo: true });
      showToast("Recovered unsaved changes", { tone: "ok" });
      renderAll();
    });
    slot.querySelector("#btn-discard-local")?.addEventListener("click", () => {
      slot.dataset.mirrorHandled = "1";
      clearLocalMirror(quoteId);
      renderAlerts(quoteStore.getSnapshot());
    });
    slot.querySelector("#btn-conflict-reload")?.addEventListener("click", () => {
      quoteStore.resolveConflict("reload");
      renderAll();
    });
    slot.querySelector("#btn-conflict-keep")?.addEventListener("click", () => {
      quoteStore.resolveConflict("keep");
    });
  }

  function updateTotalsOnly() {
    const q = quoteStore.getQuote();
    if (!q) return;
    const totals = computeTotals(q);
    const room = getActiveRoom(q);

    // Update tab totals
    view.querySelectorAll(".room-tab[data-room-id]").forEach((tab) => {
      const rTot = totals.roomTotals[tab.dataset.roomId]?.total ?? 0;
      const amtEl = tab.querySelector(".room-tab-amt");
      if (amtEl) amtEl.textContent = formatINR(rTot);
    });

    // Update readiness pill
    const readyEl = view.querySelector("#ed-readiness");
    if (readyEl) {
      const audit = auditQuotation(q);
      readyEl.classList.remove("is-ok", "is-warn");
      if (audit.ok) {
        readyEl.classList.add("is-ok");
        readyEl.textContent = "Ready ✓";
      } else {
        readyEl.classList.add("is-warn");
        readyEl.textContent = `${audit.warnings.length} check${audit.warnings.length > 1 ? "s" : ""}`;
      }
    }

    // Update Compare button visibility
    const cmpBtn = view.querySelector("#ed-compare");
    if (cmpBtn) cmpBtn.hidden = totals.alternatives.length === 0;

    // Update sticky bottom bar (single line)
    const bar = view.querySelector("#ed-sticky-bar");
    if (bar && room) {
      const rTot = totals.roomTotals[room.id]?.total ?? 0;
      const profit = computeProfitSummary(q);
      const tips = ["Click to edit discount, GST, tier, and extra charges"];
      if (profit.perSqftRate > 0) tips.push(`${formatINR(profit.perSqftRate)} / sqft`);
      if (profit.hasCostData) tips.push(`Est. margin: ${profit.marginPercent}%`);
      bar.title = tips.join(" · ");

      bar.innerHTML = `
        <div class="sticky-item">
          <span class="t-muted">${escapeHtml(room.name)}</span>
          <span class="num">${formatINR(rTot)}</span>
        </div>
        ${totals.freeGiftsTotal > 0 ? `
          <div class="sticky-item">
            <span class="t-muted">Free gifts</span>
            <span class="num">-${formatINR(totals.freeGiftsTotal)}</span>
          </div>` : ""}
        ${totals.alternativeTotal > 0 ? `
          <div class="sticky-item">
            <span class="t-muted">Alt</span>
            <span class="num">${formatINR(totals.alternativeTotal)}</span>
          </div>` : ""}
        ${totals.discountAmount > 0 ? `
          <div class="sticky-item">
            <span class="t-muted">Discount</span>
            <span class="num">-${formatINR(totals.discountAmount)}</span>
          </div>` : ""}
        ${totals.gstEnabled ? `
          <div class="sticky-item">
            <span class="t-muted">GST (${totals.gstPercent}%)</span>
            <span class="num">${formatINR(totals.gstAmount)}</span>
          </div>` : ""}
        <div class="sticky-item sticky-grand">
          <span>Grand total</span>
          <span class="t-emphasis num val-pulse">${formatINR(totals.grandTotal)}</span>
        </div>
      `;
    }
  }

  function renderRoomTabs() {
    const q = quoteStore.getQuote();
    const tabsEl = view.querySelector("#ed-room-tabs");
    if (!q || !tabsEl) return;
    const totals = computeTotals(q);
    const active = getActiveRoom(q);

    tabsEl.innerHTML = q.rooms
      .map((room) => {
        const isActive = active && room.id === active.id;
        const rTot = totals.roomTotals[room.id]?.total ?? 0;
        return `
          <div class="room-tab${isActive ? " is-active" : ""}${room.isAlternative ? " is-alt" : ""}${room.isFreeGift ? " is-gift" : ""}" data-room-id="${escapeHtml(room.id)}" role="tab" aria-selected="${isActive}">
            <button type="button" class="room-tab-btn" data-room-select="${escapeHtml(room.id)}">
              <span class="truncate">${escapeHtml(room.name)}</span>
              <span class="room-tab-amt num">${formatINR(rTot)}</span>
            </button>
            <button type="button" class="room-tab-more" data-popover-trigger data-room-menu="${escapeHtml(room.id)}" title="Room actions" aria-label="Room actions">⋯</button>
          </div>
        `;
      })
      .join("");

    tabsEl.querySelectorAll("[data-room-select]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeRoomId = btn.dataset.roomSelect;
        renderRoomTabs();
        renderSpecStrip();
        renderItemsTable();
        updateTotalsOnly();
      });
    });

    const openRoomActions = (roomId, anchorEl) => {
      const roomIdx = q.rooms.findIndex((r) => r.id === roomId);
      const room = q.rooms[roomIdx];
      if (!room) return;
      openMenuPopover(anchorEl, [
        ...(roomIdx > 0
          ? [{
              label: "Move left",
              onClick: () => {
                quoteStore.mutate((d) => {
                  const i = d.rooms.findIndex((r) => r.id === roomId);
                  if (i > 0) [d.rooms[i - 1], d.rooms[i]] = [d.rooms[i], d.rooms[i - 1]];
                });
                renderAll();
              }
            }]
          : []),
        ...(roomIdx < q.rooms.length - 1
          ? [{
              label: "Move right",
              onClick: () => {
                quoteStore.mutate((d) => {
                  const i = d.rooms.findIndex((r) => r.id === roomId);
                  if (i >= 0 && i < d.rooms.length - 1) [d.rooms[i], d.rooms[i + 1]] = [d.rooms[i + 1], d.rooms[i]];
                });
                renderAll();
              }
            }]
          : []),
        {
          label: "Room discount (₹)",
          onClick: () => {
            openModal({
              title: `Discount — ${room.name}`,
              bodyHtml: `<input id="rd-val" class="input num" type="number" min="0" step="1" value="${roundRupee(room.discount)}">`,
              footerHtml: `<button id="rd-save" type="button" class="btn-primary">Apply</button>`,
              onMount: ({ bodyEl, footerEl, close }) => {
                const inp = bodyEl.querySelector("#rd-val");
                inp?.focus();
                footerEl.querySelector("#rd-save")?.addEventListener("click", () => {
                  quoteStore.mutate((d) => {
                    const target = d.rooms.find((r) => r.id === roomId);
                    if (target) target.discount = Math.max(0, roundRupee(toSafeNumber(inp.value, 0)));
                  });
                  close();
                  renderAll();
                });
              }
            });
          }
        },
        {
          label: room.isFreeGift ? "Unmark Free Gifts" : "Mark as Free Gifts",
          onClick: () => {
            quoteStore.mutate((d) => {
              const target = d.rooms.find((r) => r.id === roomId);
              if (target) {
                target.isFreeGift = !target.isFreeGift;
                if (target.isFreeGift) target.isAlternative = false;
              }
            });
            renderAll();
          }
        },
        {
          label: "Rename",
          onClick: () => {
            openModal({
              title: "Rename room",
              bodyHtml: `<input id="rn-input" class="input" value="${escapeHtml(room.name)}">`,
              footerHtml: `<button id="rn-save" type="button" class="btn-primary">Save</button>`,
              onMount: ({ bodyEl, footerEl, close }) => {
                const inp = bodyEl.querySelector("#rn-input");
                inp?.focus();
                inp?.select();
                footerEl.querySelector("#rn-save")?.addEventListener("click", () => {
                  const nextName = sanitizeText(inp.value, 100);
                  if (!nextName) return;
                  quoteStore.mutate((d) => {
                    const target = d.rooms.find((r) => r.id === roomId);
                    if (target) target.name = nextName;
                  });
                  close();
                  renderAll();
                });
              }
            });
          }
        },
        {
          label: "Duplicate",
          onClick: () => {
            let newId = null;
            quoteStore.mutate((d) => {
              const idx = d.rooms.findIndex((r) => r.id === roomId);
              if (idx < 0) return;
              const copy = normalizeRoom({
                ...JSON.parse(JSON.stringify(d.rooms[idx])),
                id: generateId(),
                name: `${d.rooms[idx].name} (Copy)`,
                items: d.rooms[idx].items.map((it) => ({ ...it, id: generateId() }))
              });
              newId = copy.id;
              d.rooms.splice(idx + 1, 0, copy);
            });
            if (newId) activeRoomId = newId;
            renderAll();
          }
        },
        {
          label: "Duplicate as alternative",
          onClick: () => {
            let newId = null;
            quoteStore.mutate((d) => {
              const idx = d.rooms.findIndex((r) => r.id === roomId);
              if (idx < 0) return;
              const copy = normalizeRoom({
                ...JSON.parse(JSON.stringify(d.rooms[idx])),
                id: generateId(),
                name: `${d.rooms[idx].name} (Alt)`,
                isAlternative: true,
                includeInTotal: false,
                items: d.rooms[idx].items.map((it) => ({ ...it, id: generateId() }))
              });
              newId = copy.id;
              d.rooms.splice(idx + 1, 0, copy);
            });
            if (newId) activeRoomId = newId;
            renderAll();
          }
        },
        {
          label: "Add section",
          onClick: () => {
            openModal({
              title: "Add section",
              bodyHtml: `<input id="sec-name" class="input" placeholder="e.g. Base units">`,
              footerHtml: `<button id="sec-add" type="button" class="btn-primary">Add</button>`,
              onMount: ({ bodyEl, footerEl, close }) => {
                const inp = bodyEl.querySelector("#sec-name");
                inp?.focus();
                footerEl.querySelector("#sec-add")?.addEventListener("click", () => {
                  const name = sanitizeText(inp.value, 100);
                  if (!name) return;
                  quoteStore.mutate((d) => {
                    const target = d.rooms.find((r) => r.id === roomId);
                    if (target) target.sections.push({ id: generateId(), name, collapsed: false });
                  });
                  close();
                  renderAll();
                });
              }
            });
          }
        },
        {
          label: room.lumpsumOverride !== null ? "Edit / clear lumpsum" : "Lumpsum override",
          onClick: () => {
            openModal({
              title: "Room lumpsum override",
              bodyHtml: `<input id="ls-val" class="input num" type="number" min="0" step="1" value="${room.lumpsumOverride ?? ""}" placeholder="Leave empty to use item sum">`,
              footerHtml: `
                <button id="ls-clear" type="button" class="btn-ghost">Clear</button>
                <button id="ls-save" type="button" class="btn-primary">Apply</button>
              `,
              onMount: ({ bodyEl, footerEl, close }) => {
                const inp = bodyEl.querySelector("#ls-val");
                inp?.focus();
                footerEl.querySelector("#ls-clear")?.addEventListener("click", () => {
                  quoteStore.mutate((d) => {
                    const target = d.rooms.find((r) => r.id === roomId);
                    if (target) target.lumpsumOverride = null;
                  });
                  close();
                  renderAll();
                });
                footerEl.querySelector("#ls-save")?.addEventListener("click", () => {
                  const raw = inp.value.trim();
                  quoteStore.mutate((d) => {
                    const target = d.rooms.find((r) => r.id === roomId);
                    if (target) target.lumpsumOverride = raw === "" ? null : Math.max(0, roundRupee(toSafeNumber(raw, 0)));
                  });
                  close();
                  renderAll();
                });
              }
            });
          }
        },
        { divider: true },
        {
          label: "Delete room",
          danger: true,
          onClick: () => {
            if (quoteStore.getQuote().rooms.length <= 1) {
              showToast("At least one room is required", { tone: "err" });
              return;
            }
            quoteStore.mutate((d) => {
              d.rooms = d.rooms.filter((r) => r.id !== roomId);
            });
            activeRoomId = quoteStore.getQuote().rooms[0]?.id || null;
            renderAll();
            showToast("Room deleted", { actionLabel: "Undo", onAction: () => { quoteStore.undo(); renderAll(); } });
          }
        }
      ]);
    };

    tabsEl.querySelectorAll("[data-room-menu]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openRoomActions(btn.dataset.roomMenu, e.currentTarget);
      });
    });

    tabsEl.querySelectorAll(".room-tab").forEach((tab) => {
      tab.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        openRoomActions(tab.dataset.roomId, tab);
      });
    });
  }

  function applyRoomSpecChange(roomId, varName, chosen) {
    quoteStore.mutate((d) => {
      const target = d.rooms.find((r) => r.id === roomId);
      if (!target) return;
      target.spec = { ...ensureDefaultRoomSpecs(target), [varName]: chosen };
      for (const item of target.items) {
        const cat = item.catalogId ? catalogById.get(item.catalogId) : null;
        if (cat) {
          if (!item.descriptionEdited && cat.descriptionTemplate) {
            item.description = renderDescription(cat.descriptionTemplate, target.spec, specOptions);
          }
          if (!item.rateOverridden) {
            item.rate = computeItemRate(item, cat, target.spec, specOptions, d.adjustments.priceTier).effectiveRate;
          }
          item.amount = computeItemAmount(item);
        }
      }
    });
    renderSpecStrip();
    renderItemsTable();
    updateTotalsOnly();
    showToast(`Applied ${chosen}`, { tone: "ok", durationMs: 1600 });
  }

  function renderSpecStrip() {
    const q = quoteStore.getQuote();
    const room = getActiveRoom(q);
    const pillsEl = view.querySelector("#ed-spec-pills");
    if (!room || !pillsEl) return;

    const roomSpecs = getSpecsForRoom(room.type);
    if (roomSpecs.length === 0) {
      pillsEl.innerHTML = "";
      return;
    }

    const activeSpec = ensureDefaultRoomSpecs(room);
    pillsEl.innerHTML = roomSpecs
      .slice(0, 4)
      .map((opt) => {
        const val = activeSpec[opt.variable] || opt.choices?.[0]?.name || "";
        return `
          <button type="button" class="spec-pill" data-popover-trigger data-spec-var="${escapeHtml(opt.variable)}">
            <span class="spec-pill-k">${escapeHtml(opt.label)}:</span>
            <span>${escapeHtml(val)}</span>
          </button>`;
      })
      .join("");

    pillsEl.querySelectorAll(".spec-pill").forEach((pill) => {
      pill.addEventListener("click", (e) => {
        e.stopPropagation();
        const opt = roomSpecs.find((o) => o.variable === pill.dataset.specVar);
        if (!opt) return;
        const curVal = activeSpec[opt.variable];
        openMenuPopover(
          pill,
          (opt.choices || []).map((c) => ({
            label: `${c.name}${c.rateAdjustPercent ? ` (${c.rateAdjustPercent > 0 ? "+" : ""}${c.rateAdjustPercent}%)` : ""}${c.name === curVal ? " ✓" : ""}`,
            onClick: () => applyRoomSpecChange(room.id, opt.variable, c.name)
          }))
        );
      });
    });
  }

  function renderBulkBar() {
    const bar = view.querySelector("#ed-bulk-bar");
    if (!bar) return;
    const count = selectedItemIds.size;
    if (count === 0) {
      bar.hidden = true;
      bar.innerHTML = "";
      return;
    }

    bar.hidden = false;
    bar.innerHTML = `
      <span>${count} selected</span>
      <div class="action-row">
        <button id="blk-rate" type="button" class="btn-ghost">Rate ±%</button>
        <button id="blk-opt" type="button" class="btn-ghost">Toggle optional</button>
        <button id="blk-move" type="button" class="btn-ghost">Move room</button>
        <button id="blk-del" type="button" class="btn-ghost">Delete</button>
        <button id="blk-clear" type="button" class="btn-ghost">Clear</button>
      </div>
    `;

    bar.querySelector("#blk-clear")?.addEventListener("click", () => {
      selectedItemIds.clear();
      renderItemsTable();
      renderBulkBar();
    });

    bar.querySelector("#blk-opt")?.addEventListener("click", () => {
      const room = getActiveRoom();
      quoteStore.mutate((d) => {
        const r = d.rooms.find((x) => x.id === room.id);
        for (const it of r?.items || []) {
          if (selectedItemIds.has(it.id)) it.isOptional = !it.isOptional;
        }
      });
      renderItemsTable();
      updateTotalsOnly();
    });

    bar.querySelector("#blk-rate")?.addEventListener("click", () => {
      openModal({
        title: "Adjust rate for selected items",
        bodyHtml: `<input id="blk-pct" class="input num" type="number" step="1" value="10" placeholder="Percent (e.g. 10 or -10)">`,
        footerHtml: `<button id="blk-pct-apply" type="button" class="btn-primary">Apply %</button>`,
        onMount: ({ bodyEl, footerEl, close }) => {
          footerEl.querySelector("#blk-pct-apply")?.addEventListener("click", () => {
            const pct = toSafeNumber(bodyEl.querySelector("#blk-pct").value, 0);
            const room = getActiveRoom();
            quoteStore.mutate((d) => {
              const r = d.rooms.find((x) => x.id === room.id);
              for (const it of r?.items || []) {
                if (!selectedItemIds.has(it.id)) continue;
                it.rate = Math.max(0, roundRupee(it.rate * (1 + pct / 100)));
                it.rateOverridden = true;
                it.amount = computeItemAmount(it);
              }
            });
            close();
            renderItemsTable();
            updateTotalsOnly();
          });
        }
      });
    });

    bar.querySelector("#blk-move")?.addEventListener("click", () => {
      const q = quoteStore.getQuote();
      const curRoom = getActiveRoom(q);
      const others = q.rooms.filter((r) => r.id !== curRoom.id);
      if (!others.length) {
        showToast("Add another room first");
        return;
      }
      openModal({
        title: "Move selected items",
        bodyHtml: `<select id="blk-dest" class="select">${others.map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)}</option>`).join("")}</select>`,
        footerHtml: `<button id="blk-move-go" type="button" class="btn-primary">Move</button>`,
        onMount: ({ bodyEl, footerEl, close }) => {
          footerEl.querySelector("#blk-move-go")?.addEventListener("click", () => {
            const destId = bodyEl.querySelector("#blk-dest").value;
            quoteStore.mutate((d) => {
              const src = d.rooms.find((r) => r.id === curRoom.id);
              const dst = d.rooms.find((r) => r.id === destId);
              if (!src || !dst) return;
              const moving = src.items.filter((it) => selectedItemIds.has(it.id));
              src.items = src.items.filter((it) => !selectedItemIds.has(it.id));
              for (const it of moving) {
                it.sectionId = null;
                dst.items.push(it);
              }
            });
            selectedItemIds.clear();
            close();
            renderAll();
          });
        }
      });
    });

    bar.querySelector("#blk-del")?.addEventListener("click", () => {
      const room = getActiveRoom();
      quoteStore.mutate((d) => {
        const r = d.rooms.find((x) => x.id === room.id);
        if (r) r.items = r.items.filter((it) => !selectedItemIds.has(it.id));
      });
      selectedItemIds.clear();
      renderItemsTable();
      renderBulkBar();
      updateTotalsOnly();
      showToast("Deleted selected items", { actionLabel: "Undo", onAction: () => { quoteStore.undo(); renderAll(); } });
    });
  }

  function renderItemsTable() {
    const wrap = view.querySelector("#ed-table-wrap");
    const q = quoteStore.getQuote();
    const room = getActiveRoom(q);
    if (!wrap || !room) return;

    if (room.items.length === 0 && room.sections.length === 0) {
      wrap.innerHTML = renderEmptyState("No items in this room", "+ Add item", "ed-empty-add", "outline");
      wrap.querySelector("#ed-empty-add")?.addEventListener("click", openCatalogDrawer);
      renderBulkBar();
      return;
    }

    const activeSpec = ensureDefaultRoomSpecs(room);
    const totals = computeTotals(q);

    const renderRowHtml = (item) =>
      safeRender(`item:${item.id}`, () => {
        const isExpanded = expandedItemIds.has(item.id);
        const isSelected = selectedItemIds.has(item.id);
        const qty = computeItemQuantity(item);
        const cat = item.catalogId ? catalogById.get(item.catalogId) : null;
        const rateInfo = computeItemRate(item, cat, activeSpec, specOptions, q.adjustments.priceTier);
        const dotClass = item.rateOverridden
          ? "rate-dot is-override"
          : rateInfo.adjustments.length > 0
            ? "rate-dot is-adjusted"
            : "";

        return `
          <div class="item-wrap${isExpanded ? " is-expanded" : ""}${item.isOptional ? " is-optional" : ""}" data-item-id="${escapeHtml(item.id)}" draggable="true">
            <div class="item-grid item-row">
              <div class="item-select-cell">
                <input type="checkbox" class="item-chk" aria-label="Select item"${isSelected ? " checked" : ""}>
                <button type="button" class="btn-icon item-expand-btn" title="Expand" aria-label="Expand">${isExpanded ? ICONS.chevDown : ICONS.chevRight}</button>
              </div>
              <input class="cell-input item-title-inp" type="text" value="${escapeHtml(item.title)}" title="${escapeHtml(item.title)}">
              <input class="cell-input item-size-inp" type="text" value="${escapeHtml(formatDims(item.dims, item.unit))}" placeholder="—">
              <input class="cell-input num item-nos-inp" type="number" min="0" step="1" value="${toSafeNumber(item.nos, 1)}">
              <span class="num item-qty-cell">${qty} ${escapeHtml(item.unit)}</span>
              <div class="rate-cell">
                ${dotClass ? `<button type="button" class="${dotClass}" data-popover-trigger title="Rate breakdown" aria-label="Rate breakdown"></button>` : ""}
                <input class="cell-input num item-rate-inp" type="number" min="0" step="1" value="${roundRupee(item.rate)}">
              </div>
              <span class="num item-amt-cell">${formatINR(item.amount)}</span>
              <button type="button" class="btn-icon item-more-btn" data-popover-trigger title="Item actions" aria-label="Item actions">${ICONS.more}</button>
            </div>
            ${isExpanded ? `
              <div class="item-drawer-body">
                <div class="field">
                  <div class="spec-card-head">
                    <label class="field-label">Description</label>
                    ${item.descriptionEdited ? `<button type="button" class="btn-ghost item-reset-desc">Reset to auto</button>` : ""}
                  </div>
                  <textarea class="textarea item-desc-inp" rows="4">${escapeHtml(item.description)}</textarea>
                </div>
                <div class="form-grid-3">
                  <div class="field">
                    <label class="field-label">Unit</label>
                    <select class="select item-unit-sel">
                      ${VALID_UNITS.map((u) => `<option value="${u}"${item.unit === u ? " selected" : ""}>${u}</option>`).join("")}
                    </select>
                  </div>
                  <div class="field">
                    <label class="field-label">Internal note</label>
                    <input class="input item-note-inp" value="${escapeHtml(item.internalNote)}">
                  </div>
                  <div class="field">
                    <label class="field-label">Client remark</label>
                    <input class="input item-remark-inp" value="${escapeHtml(item.clientRemark)}">
                  </div>
                </div>
                <div class="form-grid-2">
                  <div class="field">
                    <label class="field-label">Item discount (₹)</label>
                    <input class="input num item-disc-inp" type="number" min="0" step="1" value="${roundRupee(item.discount)}">
                  </div>
                  <div class="field">
                    <label class="field-label">Internal cost rate (₹)</label>
                    <input class="input num item-cost-inp" type="number" min="0" step="1" value="${roundRupee(item.costRate)}">
                  </div>
                </div>
              </div>
            ` : ""}
          </div>
        `;
      });

    const unsectioned = room.items.filter((it) => !it.sectionId);
    const sectionsHtml = room.sections
      .map((sec) => {
        const secItems = room.items.filter((it) => it.sectionId === sec.id);
        const secTotal = totals.sectionTotals[`${room.id}:${sec.id}`] ?? 0;
        return `
          <div class="section-header-row" data-section-id="${escapeHtml(sec.id)}">
            <button type="button" class="btn-ghost sec-toggle-btn" data-sec-toggle="${escapeHtml(sec.id)}">
              ${sec.collapsed ? "▸" : "▾"} ${escapeHtml(sec.name)}
            </button>
            <span class="num">${formatINR(secTotal)}</span>
          </div>
          ${sec.collapsed ? "" : secItems.map(renderRowHtml).join("")}
        `;
      })
      .join("");

    wrap.innerHTML = `
      <div class="item-grid item-head">
        <span></span>
        <span>Item</span>
        <span>Size</span>
        <span class="num">Nos</span>
        <span class="num">Total</span>
        <span class="num">Rate (₹)</span>
        <span class="num">Amount</span>
        <span></span>
      </div>
      <div id="ed-item-rows">
        ${unsectioned.map(renderRowHtml).join("")}
        ${sectionsHtml}
      </div>
    `;

    // Wire collapsible sections & drag-drop targets
    wrap.querySelectorAll("[data-sec-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const secId = btn.dataset.secToggle;
        quoteStore.mutate((d) => {
          const r = d.rooms.find((x) => x.id === room.id);
          const s = r?.sections.find((x) => x.id === secId);
          if (s) s.collapsed = !s.collapsed;
        }, { skipUndo: true });
        renderItemsTable();
      });
    });

    wrap.querySelectorAll(".section-header-row").forEach((secRow) => {
      secRow.addEventListener("dragover", (e) => {
        e.preventDefault();
        secRow.classList.add("is-drop-target");
      });
      secRow.addEventListener("dragleave", () => secRow.classList.remove("is-drop-target"));
      secRow.addEventListener("drop", (e) => {
        e.preventDefault();
        secRow.classList.remove("is-drop-target");
        if (!draggedItemId) return;
        const targetSecId = secRow.dataset.sectionId;
        quoteStore.mutate((d) => {
          const r = d.rooms.find((x) => x.id === room.id);
          const it = r?.items.find((x) => x.id === draggedItemId);
          if (it) it.sectionId = targetSecId;
        });
        draggedItemId = null;
        renderItemsTable();
      });
    });

    // Bind focus-safe row handlers + drag-to-reorder
    wrap.querySelectorAll(".item-wrap").forEach((rowWrap) => {
      const itemId = rowWrap.dataset.itemId;
      rowWrap.addEventListener("dragstart", () => { draggedItemId = itemId; });
      rowWrap.addEventListener("dragover", (e) => {
        if (!draggedItemId || draggedItemId === itemId) return;
        e.preventDefault();
        rowWrap.classList.add("is-drop-row");
      });
      rowWrap.addEventListener("dragleave", () => rowWrap.classList.remove("is-drop-row"));
      rowWrap.addEventListener("drop", (e) => {
        e.preventDefault();
        rowWrap.classList.remove("is-drop-row");
        if (!draggedItemId || draggedItemId === itemId) return;
        const movingId = draggedItemId;
        draggedItemId = null;
        quoteStore.mutate((d) => {
          const r = d.rooms.find((x) => x.id === room.id);
          if (!r) return;
          const fromIdx = r.items.findIndex((x) => x.id === movingId);
          const toIdx = r.items.findIndex((x) => x.id === itemId);
          if (fromIdx < 0 || toIdx < 0) return;
          const [moved] = r.items.splice(fromIdx, 1);
          moved.sectionId = r.items[toIdx > fromIdx ? toIdx - 1 : toIdx]?.sectionId ?? moved.sectionId;
          r.items.splice(toIdx, 0, moved);
        });
        renderItemsTable();
      });
      rowWrap.querySelector(".item-chk")?.addEventListener("change", (e) => {
        if (e.target.checked) selectedItemIds.add(itemId);
        else selectedItemIds.delete(itemId);
        renderBulkBar();
      });

      const patchRowDisplay = (updatedItem) => {
        const qtyCell = rowWrap.querySelector(".item-qty-cell");
        const amtCell = rowWrap.querySelector(".item-amt-cell");
        if (qtyCell) qtyCell.textContent = `${computeItemQuantity(updatedItem)} ${updatedItem.unit}`;
        if (amtCell) {
          amtCell.textContent = formatINR(updatedItem.amount);
          amtCell.classList.remove("val-pulse");
          void amtCell.offsetWidth;
          amtCell.classList.add("val-pulse");
        }
        updateTotalsOnly();
      };

      const mutateItem = (fn) => {
        let updated = null;
        quoteStore.mutate((d) => {
          const r = d.rooms.find((rm) => rm.id === room.id);
          const it = r?.items.find((x) => x.id === itemId);
          if (!it) return;
          fn(it, r, d);
          it.amount = computeItemAmount(it);
          updated = it;
        });
        if (updated) patchRowDisplay(updated);
      };

      rowWrap.querySelector(".item-expand-btn")?.addEventListener("click", () => {
        if (expandedItemIds.has(itemId)) expandedItemIds.delete(itemId);
        else expandedItemIds.add(itemId);
        renderItemsTable();
      });

      rowWrap.querySelector(".item-title-inp")?.addEventListener("change", (e) => {
        const val = sanitizeText(e.target.value, 200);
        if (!val) return;
        mutateItem((it) => { it.title = val; });
      });

      const sizeInp = rowWrap.querySelector(".item-size-inp");
      const commitSize = () => {
        const qNow = quoteStore.getQuote();
        const curItem = qNow.rooms.find((r) => r.id === room.id)?.items.find((x) => x.id === itemId);
        if (!curItem) return;
        const parsed = parseSizeInput(sizeInp.value, curItem.unit);
        if (!parsed.ok) {
          sizeInp.classList.add("is-invalid");
          return;
        }
        sizeInp.classList.remove("is-invalid");
        mutateItem((it) => {
          it.dims = { length: parsed.length, height: parsed.height, depth: parsed.depth };
        });
        const formatted = formatDims(parsed, curItem.unit);
        if (formatted) sizeInp.value = formatted;
      };
      sizeInp?.addEventListener("blur", commitSize);
      sizeInp?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commitSize();
        }
      });

      rowWrap.querySelector(".item-nos-inp")?.addEventListener("input", (e) => {
        const val = toSafeNumber(e.target.value, NaN);
        if (!Number.isFinite(val) || val < 0) {
          e.target.classList.add("is-invalid");
          return;
        }
        e.target.classList.remove("is-invalid");
        mutateItem((it) => { it.nos = val; });
      });

      const rateInp = rowWrap.querySelector(".item-rate-inp");
      rateInp?.addEventListener("change", (e) => {
        const val = toSafeNumber(e.target.value, NaN);
        if (!Number.isFinite(val) || val < 0) {
          e.target.classList.add("is-invalid");
          return;
        }
        e.target.classList.remove("is-invalid");
        const rounded = roundRupee(val);
        e.target.value = rounded;
        mutateItem((it) => {
          it.rate = rounded;
          it.rateOverridden = true;
        });
      });
      // Enter on last cell (Rate) adds a row below
      rateInp?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          let createdId = null;
          quoteStore.mutate((d) => {
            const r = d.rooms.find((rm) => rm.id === room.id);
            const idx = r.items.findIndex((x) => x.id === itemId);
            const blank = normalizeItem({ id: generateId(), sectionId: r.items[idx]?.sectionId || null, title: "New item", unit: "sqft", nos: 1, rate: 0 });
            createdId = blank.id;
            r.items.splice(idx + 1, 0, blank);
          });
          renderItemsTable();
          if (createdId) {
            const newTitle = view.querySelector(`.item-wrap[data-item-id="${createdId}"] .item-title-inp`);
            newTitle?.focus();
            newTitle?.select();
          }
        }
      });

      rowWrap.querySelector(".rate-dot")?.addEventListener("click", (e) => {
        e.stopPropagation();
        const qNow = quoteStore.getQuote();
        const rNow = qNow.rooms.find((r) => r.id === room.id);
        const itNow = rNow?.items.find((x) => x.id === itemId);
        if (!itNow) return;
        const cat = itNow.catalogId ? catalogById.get(itNow.catalogId) : null;
        const info = computeItemRate(itNow, cat, ensureDefaultRoomSpecs(rNow), specOptions, qNow.adjustments.priceTier);
        const parts = [`Base ${formatINR(info.baseRate)}`];
        for (const a of info.adjustments) {
          parts.push(`${a.label} ${a.delta >= 0 ? "+" : ""}${formatINR(a.delta)}`);
        }
        openCustomPopover(
          e.currentTarget,
          `
            <div class="rate-popover">
              <div>${escapeHtml(parts.join(" · "))}</div>
              ${itNow.rateOverridden ? `<button id="btn-reset-rate" type="button" class="btn-ghost">Reset to ${formatINR(info.computedRate)}</button>` : ""}
            </div>
          `,
          ({ pop, close }) => {
            pop.querySelector("#btn-reset-rate")?.addEventListener("click", () => {
              mutateItem((it) => {
                it.rate = info.computedRate;
                it.rateOverridden = false;
              });
              close();
              renderItemsTable();
            });
          }
        );
      });

      rowWrap.querySelector(".item-desc-inp")?.addEventListener("change", (e) => {
        mutateItem((it) => {
          it.description = sanitizeText(e.target.value, 2000);
          it.descriptionEdited = true;
        });
      });

      rowWrap.querySelector(".item-reset-desc")?.addEventListener("click", () => {
        mutateItem((it, r) => {
          const cat = it.catalogId ? catalogById.get(it.catalogId) : null;
          if (cat?.descriptionTemplate) {
            it.description = renderDescription(cat.descriptionTemplate, ensureDefaultRoomSpecs(r), specOptions);
            it.descriptionEdited = false;
          }
        });
        renderItemsTable();
      });

      rowWrap.querySelector(".item-unit-sel")?.addEventListener("change", (e) => {
        mutateItem((it) => { it.unit = e.target.value; });
        renderItemsTable();
      });

      rowWrap.querySelector(".item-note-inp")?.addEventListener("change", (e) => {
        mutateItem((it) => { it.internalNote = sanitizeText(e.target.value, 500); });
      });

      rowWrap.querySelector(".item-remark-inp")?.addEventListener("change", (e) => {
        mutateItem((it) => { it.clientRemark = sanitizeText(e.target.value, 500); });
      });

      rowWrap.querySelector(".item-disc-inp")?.addEventListener("change", (e) => {
        const val = Math.max(0, roundRupee(toSafeNumber(e.target.value, 0)));
        e.target.value = val;
        mutateItem((it) => { it.discount = val; });
      });

      rowWrap.querySelector(".item-cost-inp")?.addEventListener("change", (e) => {
        const val = Math.max(0, roundRupee(toSafeNumber(e.target.value, 0)));
        e.target.value = val;
        mutateItem((it) => { it.costRate = val; });
      });

      rowWrap.querySelector(".item-more-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        const qNow = quoteStore.getQuote();
        const curItem = qNow.rooms.find((r) => r.id === room.id)?.items.find((x) => x.id === itemId);
        if (!curItem) return;
        const otherRooms = qNow.rooms.filter((r) => r.id !== room.id);

        openMenuPopover(e.currentTarget, [
          {
            label: "Duplicate",
            onClick: () => {
              quoteStore.mutate((d) => {
                const r = d.rooms.find((rm) => rm.id === room.id);
                const idx = r.items.findIndex((x) => x.id === itemId);
                if (idx < 0) return;
                r.items.splice(idx + 1, 0, normalizeItem({ ...r.items[idx], id: generateId() }));
              });
              renderItemsTable();
              updateTotalsOnly();
            }
          },
          ...(otherRooms.length
            ? [
                {
                  label: "Move to another room",
                  onClick: () => {
                    openModal({
                      title: "Move item",
                      bodyHtml: `<select id="mv-dest" class="select">${otherRooms.map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)}</option>`).join("")}</select>`,
                      footerHtml: `<button id="mv-go" type="button" class="btn-primary">Move</button>`,
                      onMount: ({ bodyEl, footerEl, close }) => {
                        footerEl.querySelector("#mv-go")?.addEventListener("click", () => {
                          const destId = bodyEl.querySelector("#mv-dest").value;
                          quoteStore.mutate((d) => {
                            const src = d.rooms.find((r) => r.id === room.id);
                            const dst = d.rooms.find((r) => r.id === destId);
                            const idx = src.items.findIndex((x) => x.id === itemId);
                            if (idx >= 0 && dst) {
                              const [moved] = src.items.splice(idx, 1);
                              moved.sectionId = null;
                              dst.items.push(moved);
                            }
                          });
                          close();
                          renderAll();
                        });
                      }
                    });
                  }
                },
                {
                  label: "Copy to other rooms",
                  onClick: () => {
                    quoteStore.mutate((d) => {
                      const src = d.rooms.find((r) => r.id === room.id);
                      const orig = src?.items.find((x) => x.id === itemId);
                      if (!orig) return;
                      for (const r of d.rooms) {
                        if (r.id !== room.id) {
                          r.items.push(normalizeItem({ ...orig, id: generateId(), sectionId: null }));
                        }
                      }
                    });
                    renderAll();
                    showToast("Copied to other rooms", { tone: "ok" });
                  }
                }
              ]
            : []),
          {
            label: curItem.isOptional ? "Include in total" : "Mark optional",
            onClick: () => {
              mutateItem((it) => { it.isOptional = !it.isOptional; });
              renderItemsTable();
            }
          },
          { divider: true },
          {
            label: "Delete",
            danger: true,
            onClick: () => {
              quoteStore.mutate((d) => {
                const r = d.rooms.find((rm) => rm.id === room.id);
                r.items = r.items.filter((x) => x.id !== itemId);
              });
              selectedItemIds.delete(itemId);
              renderItemsTable();
              renderBulkBar();
              updateTotalsOnly();
              showToast("Item deleted", { actionLabel: "Undo", onAction: () => { quoteStore.undo(); renderAll(); } });
            }
          }
        ]);
      });
    });
    renderBulkBar();
  }

  function addItemFromCatalog(cat) {
    const q = quoteStore.getQuote();
    const room = getActiveRoom(q);
    if (!room) return;
    const activeSpec = ensureDefaultRoomSpecs(room);
    const rateInfo = computeItemRate({}, cat, activeSpec, specOptions, q.adjustments.priceTier);
    const desc = renderDescription(cat.descriptionTemplate, activeSpec, specOptions);

    const newItem = normalizeItem({
      id: generateId(),
      catalogId: cat.id,
      title: cat.title,
      description: desc,
      descriptionEdited: false,
      unit: cat.unit,
      dims: cat.unit === "sqft" ? { length: 10, height: 2.5, depth: 0 } : cat.unit === "rft" ? { length: 10, height: 0, depth: 0 } : { length: 0, height: 0, depth: 0 },
      nos: 1,
      rate: rateInfo.effectiveRate,
      costRate: Math.max(0, roundRupee(cat.costRate)),
      rateOverridden: false,
      isOptional: Boolean(cat.isOptionalByDefault)
    });

    recordCatalogUse(cat.id);
    quoteStore.mutate((d) => {
      const r = d.rooms.find((rm) => rm.id === room.id);
      if (r) r.items.push(newItem);
    });
    renderItemsTable();
    updateTotalsOnly();
    showToast(`Added ${cat.title}`, { tone: "ok", durationMs: 1400 });
  }

  function openCatalogDrawer() {
    const room = getActiveRoom();
    if (!room) return;
    let search = "";

    const renderList = (bodyEl) => {
      const q = search.trim().toLowerCase();
      const usageMap = getCatalogUsageMap();
      const forRoom = catalogList.filter((c) => (c.roomTypes || []).includes(room.type));
      const base = q ? catalogList : forRoom.length ? forRoom : catalogList;
      const filtered = base
        .filter(
          (c) => !q || c.title.toLowerCase().includes(q) || (c.category || "").toLowerCase().includes(q)
        )
        .sort((a, b) => {
          const diff = (Number(usageMap[b.id]) || 0) - (Number(usageMap[a.id]) || 0);
          return diff !== 0 ? diff : (a.sortOrder ?? 999) - (b.sortOrder ?? 999);
        });

      const listEl = bodyEl.querySelector("#drawer-cat-list");
      if (!listEl) return;
      if (filtered.length === 0) {
        listEl.innerHTML = renderEmptyState("No catalog items found");
        return;
      }

      listEl.innerHTML = filtered
        .map(
          (c) => `
          <button type="button" class="drawer-cat-item" data-cat-id="${escapeHtml(c.id)}">
            <span class="truncate">${escapeHtml(c.title)}</span>
            <span class="num t-muted">${formatINR(c.defaultRate)}</span>
          </button>`
        )
        .join("");

      listEl.querySelectorAll(".drawer-cat-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          const cat = catalogById.get(btn.dataset.catId);
          if (cat) addItemFromCatalog(cat);
        });
      });
    };

    openDrawer({
      title: `Add to ${room.name}`,
      bodyHtml: `
        <div class="form-stack">
          <input id="drawer-cat-search" class="input" type="search" placeholder="Search catalog">
          <div id="drawer-cat-list" class="drawer-cat-list"></div>
        </div>
      `,
      footerHtml: `<button id="btn-add-blank" type="button" class="btn-outline">+ Blank item</button>`,
      onMount: ({ bodyEl, footerEl }) => {
        const searchInp = bodyEl.querySelector("#drawer-cat-search");
        searchInp?.focus();
        searchInp?.addEventListener("input", () => {
          search = searchInp.value;
          renderList(bodyEl);
        });
        footerEl.querySelector("#btn-add-blank")?.addEventListener("click", () => {
          quoteStore.mutate((d) => {
            const r = d.rooms.find((rm) => rm.id === room.id);
            if (r) r.items.push(normalizeItem({ id: generateId(), title: "Custom item", unit: "sqft", nos: 1, rate: 0 }));
          });
          renderItemsTable();
          updateTotalsOnly();
        });
        renderList(bodyEl);
      }
    });
  }

  function openAddRoomModal() {
    openModal({
      title: "Add room",
      bodyHtml: `
        <div class="form-stack">
          <div class="field">
            <label class="field-label" for="ar-type">Room type</label>
            <select id="ar-type" class="select">
              ${ROOM_TYPES.map((r) => `<option value="${r.id}">${escapeHtml(r.label)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="ar-name">Room name</label>
            <input id="ar-name" class="input" value="Kitchen">
          </div>
          <div class="menu-divider"></div>
          <div class="field">
            <span class="field-label">Quick add standard rooms</span>
            <div class="action-row">
              <button type="button" class="btn-outline ar-preset" data-preset="2 BHK">+ 2BHK rooms</button>
              <button type="button" class="btn-outline ar-preset" data-preset="3 BHK">+ 3BHK rooms</button>
              <button type="button" class="btn-outline ar-gift">+ Free Gifts</button>
            </div>
          </div>
        </div>
      `,
      footerHtml: `
        <button id="ar-cancel" type="button" class="btn-ghost">Cancel</button>
        <button id="ar-add" type="button" class="btn-primary">Add room</button>
      `,
      onMount: ({ bodyEl, footerEl, close }) => {
        const typeSel = bodyEl.querySelector("#ar-type");
        const nameInp = bodyEl.querySelector("#ar-name");
        typeSel?.addEventListener("change", () => {
          nameInp.value = ROOM_TYPE_MAP[typeSel.value] || "Room";
        });
        bodyEl.querySelectorAll(".ar-preset").forEach((btn) => {
          btn.addEventListener("click", () => {
            const preset = BHK_ROOM_PRESETS[btn.dataset.preset] || [];
            let addedCount = 0;
            quoteStore.mutate((d) => {
              const existingNames = new Set(d.rooms.map((r) => r.name.toLowerCase()));
              for (const def of preset) {
                if (existingNames.has(def.name.toLowerCase())) continue;
                d.rooms.push(normalizeRoom({ id: generateId(), type: def.type, name: def.name, items: [] }));
                addedCount += 1;
              }
            });
            close();
            renderAll();
            showToast(addedCount > 0 ? `Added ${addedCount} rooms` : "All standard rooms already exist", { tone: "ok" });
          });
        });
        bodyEl.querySelector(".ar-gift")?.addEventListener("click", () => {
          let newId = null;
          quoteStore.mutate((d) => {
            const nr = normalizeRoom({ id: generateId(), type: "custom", name: "Free Gifts", isFreeGift: true, items: [] });
            newId = nr.id;
            d.rooms.push(nr);
          });
          if (newId) activeRoomId = newId;
          close();
          renderAll();
        });
        footerEl.querySelector("#ar-cancel")?.addEventListener("click", close);
        footerEl.querySelector("#ar-add")?.addEventListener("click", () => {
          const type = typeSel.value || "custom";
          const name = sanitizeText(nameInp.value, 100) || ROOM_TYPE_MAP[type] || "Room";
          let newId = null;
          quoteStore.mutate((d) => {
            const nr = normalizeRoom({ id: generateId(), type, name, items: [] });
            newId = nr.id;
            d.rooms.push(nr);
          });
          if (newId) activeRoomId = newId;
          close();
          renderAll();
        });
      }
    });
  }

  function renderAll() {
    updateToolbar(quoteStore.getSnapshot());
    renderRoomTabs();
    renderSpecStrip();
    renderItemsTable();
    updateTotalsOnly();
  }

  /* ---------- Power Actions, Keyboard Flow & 10-Min History Timer ---------- */

  const openAdjustments = () =>
    openAdjustmentsModal({ catalogById, specOptions, ensureSpecs: ensureDefaultRoomSpecs, onUpdated: renderAll });

  const openFindReplace = () => openFindReplaceModal({ onUpdated: renderAll });

  const openGlobalSpec = () =>
    openGlobalSpecModal({ catalogById, specOptions, ensureSpecs: ensureDefaultRoomSpecs, onUpdated: renderAll });

  const openTerms = () => openTermsDrawer({ onUpdated: renderAll });

  const openHistory = () => openHistoryDrawer({ quoteId, onRestored: renderAll });

  async function duplicateCurrentQuote() {
    const cur = quoteStore.getQuote();
    const quoteNo = await getNextQuoteNumber();
    const copy = normalizeQuotation({
      ...JSON.parse(JSON.stringify(cur)),
      id: generateId(),
      quoteNo,
      status: "draft",
      revision: 0,
      version: 1,
      parentId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    await saveQuotation(copy);
    showToast(`Duplicated as ${quoteNo}`, { tone: "ok" });
    cleanupEditor();
    navigate(`#/editor/${copy.id}`);
  }

  function launchPalette() {
    const q = quoteStore.getQuote();
    const actions = [
      { id: "act_add_item", label: "Open Catalog drawer", group: "Edit", run: openCatalogDrawer },
      { id: "act_quick_build", label: "Open Quick Build", group: "Edit", run: () => view.querySelector("#ed-quick-build")?.click() },
      { id: "act_add_room", label: "Add room", group: "Room", run: openAddRoomModal },
      { id: "act_adjust", label: "Discount, GST, Price tier & Extra charges", group: "Totals", run: openAdjustments },
      { id: "act_find_rep", label: "Find & replace in descriptions", group: "Tools", run: openFindReplace },
      { id: "act_global_spec", label: "Global spec change (all rooms)", group: "Tools", run: openGlobalSpec },
      { id: "act_terms", label: "Terms, inclusions & exclusions", group: "Tools", run: openTerms },
      { id: "act_history", label: "Version history snapshots", group: "Tools", run: openHistory },
      { id: "act_dup_quote", label: "Duplicate quotation", group: "Quote", run: duplicateCurrentQuote },
      { id: "act_preview", label: "Open Preview", group: "Output", hint: "Ctrl+Enter", run: () => view.querySelector("#ed-preview")?.click() },
      { id: "act_ai", label: "Open Gemini AI Assist", group: "AI", run: () => view.querySelector("#ed-ai")?.click() },
      ...q.rooms.map((r) => ({
        id: `room:${r.id}`,
        label: `Jump to room: ${r.name}`,
        group: "Rooms",
        run: () => {
          activeRoomId = r.id;
          renderAll();
        }
      }))
    ];
    openCommandPalette({ actions, catalog: catalogList, onAddCatalogItem: addItemFromCatalog });
  }

  const onKeyDown = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const tag = (e.target?.tagName || "").toLowerCase();
    const inInput = tag === "input" || tag === "textarea" || tag === "select";

    if (mod && e.key.toLowerCase() === "k") {
      e.preventDefault();
      launchPalette();
      return;
    }
    if (mod && e.key === "Enter") {
      e.preventDefault();
      view.querySelector("#ed-preview")?.click();
      return;
    }
    if (mod && e.key.toLowerCase() === "d" && !inInput) {
      e.preventDefault();
      const firstId = Array.from(selectedItemIds)[0];
      const room = getActiveRoom();
      if (firstId && room) {
        quoteStore.mutate((d) => {
          const r = d.rooms.find((x) => x.id === room.id);
          const idx = r.items.findIndex((x) => x.id === firstId);
          if (idx >= 0) r.items.splice(idx + 1, 0, normalizeItem({ ...r.items[idx], id: generateId() }));
        });
        renderItemsTable();
        updateTotalsOnly();
      }
      return;
    }
    if (mod && !inInput && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) {
        if (quoteStore.redo()) renderAll();
      } else if (quoteStore.undo()) {
        renderAll();
      }
      return;
    }
    if (mod && !inInput && e.key.toLowerCase() === "y") {
      e.preventDefault();
      if (quoteStore.redo()) renderAll();
      return;
    }
    if (e.key === "Delete" && !inInput && selectedItemIds.size > 0) {
      e.preventDefault();
      view.querySelector("#blk-del")?.click();
    }
  };

  document.addEventListener("keydown", onKeyDown);

  // Automatic 10-minute history snapshot timer
  const historyTimer = setInterval(() => {
    const cur = quoteStore.getQuote();
    if (cur && cur.id === quoteId) {
      saveHistorySnapshot(quoteId, cur, "auto").catch(() => {});
    }
  }, 10 * 60 * 1000);

  const unsubscribe = quoteStore.subscribe((snap) => {
    updateToolbar(snap);
  });

  function cleanupEditor() {
    unsubscribe();
    document.removeEventListener("keydown", onKeyDown);
    clearInterval(historyTimer);
    closeCommandPalette();
  }

  window.addEventListener("hashchange", cleanupEditor, { once: true });

  view.querySelector("#ed-back")?.addEventListener("click", () => {
    cleanupEditor();
    navigate("#/quotes");
  });
  view.querySelector("#ed-sticky-bar")?.addEventListener("click", openAdjustments);
  view.querySelector("#ed-undo")?.addEventListener("click", () => {
    if (quoteStore.undo()) renderAll();
  });
  view.querySelector("#ed-redo")?.addEventListener("click", () => {
    if (quoteStore.redo()) renderAll();
  });
  view.querySelector("#ed-add-room")?.addEventListener("click", openAddRoomModal);
  view.querySelector("#ed-add-item")?.addEventListener("click", openCatalogDrawer);
  view.querySelector("#ed-quick-build")?.addEventListener("click", () => {
    const room = getActiveRoom();
    if (!room) return;
    openQuickBuildDrawer({
      room,
      catalogById,
      specOptions,
      ensureSpecs: ensureDefaultRoomSpecs,
      onApplied: renderAll
    });
  });
  view.querySelector("#ed-packages")?.addEventListener("click", () => {
    const room = getActiveRoom();
    if (!room) return;
    openPackagesDrawer({
      room,
      catalogById,
      specOptions,
      ensureSpecs: ensureDefaultRoomSpecs,
      onApplied: renderAll
    });
  });
  view.querySelector("#ed-compare")?.addEventListener("click", () => {
    openCompareModal({
      onSwapped: (newActiveId) => {
        if (newActiveId) activeRoomId = newActiveId;
        renderAll();
      }
    });
  });
  view.querySelector("#ed-readiness")?.addEventListener("click", async () => {
    await quoteStore.flush();
    cleanupEditor();
    navigate(`#/preview/${quoteId}`);
  });
  view.querySelector("#ed-client-btn")?.addEventListener("click", () => {
    const c = quoteStore.getQuote().client;
    openModal({
      title: "Client details",
      bodyHtml: `
        <div class="form-stack">
          <div class="field"><label class="field-label" for="ec-name">Client name</label><input id="ec-name" class="input" value="${escapeHtml(c.name)}"></div>
          <div class="form-grid-2">
            <div class="field"><label class="field-label" for="ec-phone">Phone</label><input id="ec-phone" class="input" value="${escapeHtml(c.phone)}"></div>
            <div class="field"><label class="field-label" for="ec-bhk">Configuration</label><input id="ec-bhk" class="input" value="${escapeHtml(c.bhk)}"></div>
          </div>
          <div class="field"><label class="field-label" for="ec-addr">Site address</label><input id="ec-addr" class="input" value="${escapeHtml(c.siteAddress)}"></div>
        </div>
      `,
      footerHtml: `<button id="ec-save" type="button" class="btn-primary">Save</button>`,
      onMount: ({ bodyEl, footerEl, close }) => {
        footerEl.querySelector("#ec-save")?.addEventListener("click", () => {
          quoteStore.mutate((d) => {
            d.client.name = sanitizeText(bodyEl.querySelector("#ec-name").value, 140) || d.client.name;
            d.client.phone = sanitizeText(bodyEl.querySelector("#ec-phone").value, 40);
            d.client.bhk = sanitizeText(bodyEl.querySelector("#ec-bhk").value, 30);
            d.client.siteAddress = sanitizeText(bodyEl.querySelector("#ec-addr").value, 300);
          });
          close();
          updateToolbar(quoteStore.getSnapshot());
        });
      }
    });
  });
  view.querySelector("#ed-ai")?.addEventListener("click", () => {
    openAiDrawer({
      quoteId,
      activeRoom: getActiveRoom(),
      catalogList,
      catalogById,
      specOptions,
      ensureSpecs: ensureDefaultRoomSpecs,
      onApplied: renderAll
    });
  });
  view.querySelector("#ed-preview")?.addEventListener("click", async () => {
    await quoteStore.flush();
    cleanupEditor();
    navigate(`#/preview/${quoteId}`);
  });
  view.querySelector("#ed-more")?.addEventListener("click", (e) => {
    e.stopPropagation();
    openMenuPopover(e.currentTarget, [
      { label: "Command palette (Ctrl+K)", onClick: launchPalette },
      { label: "Totals, discount & price tier", onClick: openAdjustments },
      { label: "Find & replace", onClick: openFindReplace },
      { label: "Global spec change", onClick: openGlobalSpec },
      { label: "Terms & clauses", onClick: openTerms },
      { label: "History snapshots", onClick: openHistory },
      { label: "AI WhatsApp cover message", onClick: () => runWhatsAppCoverMessage(quoteStore.getQuote()) },
      { divider: true },
      { label: "Duplicate quote", onClick: duplicateCurrentQuote },
      {
        label: "Save quote as template",
        onClick: async () => {
          const cur = quoteStore.getQuote();
          await saveDocument("packages", generateId(), {
            name: `${cur.client?.name || "Quote"} Template`,
            roomType: "_quote_template",
            rooms: cur.rooms
          });
          showToast("Saved quote template", { tone: "ok" });
        }
      },
      {
        label: "Save now",
        onClick: async () => {
          await quoteStore.flush();
          showToast("Saved", { tone: "ok" });
        }
      }
    ]);
  });

  renderAll();
}
