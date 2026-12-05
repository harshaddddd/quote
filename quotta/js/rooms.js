/**
 * FormaQuote — Quick Build, Packages & Alternatives Compare View (S5)
 * Data-driven from roomTemplates & packages collections (with seed fallbacks).
 */
import {
  formatINR,
  parseSizeInput,
  formatDims,
  computeItemRate,
  computeItemAmount,
  computeTotals,
  computeProfitSummary,
  toSafeNumber
} from "./calc.js";
import {
  SCHEMA_VERSION,
  generateId,
  escapeHtml,
  sanitizeText,
  normalizeItem
} from "./normalize.js";
import { listCollection, saveDocument } from "./db.js";
import { quoteStore } from "./store.js";
import { SEED_ROOM_TEMPLATES, SEED_PACKAGES } from "./seed.js";
import { renderDescription } from "./catalog.js";
import {
  showToast,
  openDrawer,
  openModal,
  renderEmptyState
} from "./app.js";

/**
 * Helper: build a normalized item from catalog entry + current room spec.
 */
function buildItemFromCatalog(cat, roomSpec, specOptions, priceTier, overrides = {}) {
  const rateInfo = computeItemRate({}, cat, roomSpec, specOptions, priceTier);
  const desc = renderDescription(cat.descriptionTemplate, roomSpec, specOptions);
  const item = normalizeItem({
    id: generateId(),
    catalogId: cat.id,
    title: cat.title,
    description: desc,
    descriptionEdited: false,
    unit: cat.unit,
    dims: overrides.dims || (cat.unit === "sqft" ? { length: 10, height: 2.5, depth: 0 } : cat.unit === "rft" ? { length: 10, height: 0, depth: 0 } : { length: 0, height: 0, depth: 0 }),
    nos: overrides.nos ?? 1,
    rate: rateInfo.effectiveRate,
    costRate: Math.max(0, roundRupee(cat.costRate)),
    rateOverridden: false,
    isOptional: Boolean(cat.isOptionalByDefault)
  });
  item.amount = computeItemAmount(item);
  return item;
}

/* ---------- Quick Build Drawer ---------- */

export async function openQuickBuildDrawer({ room, catalogById, specOptions, ensureSpecs, onApplied }) {
  const storedTemplates = await listCollection("roomTemplates");
  const allTemplates = storedTemplates.length ? storedTemplates : SEED_ROOM_TEMPLATES;

  // Match exact roomType, or map bedroom/kids_room/guest_room -> master_bedroom template if needed
  let template = allTemplates.find((t) => t.roomType === room.type);
  if (!template && ["bedroom", "kids_room", "guest_room"].includes(room.type)) {
    template = allTemplates.find((t) => t.roomType === "master_bedroom");
  }

  // Fallback dynamic questions from catalog items matching room type
  const questions = template?.questions?.length
    ? template.questions
    : Array.from(catalogById.values())
        .filter((c) => (c.roomTypes || []).includes(room.type))
        .slice(0, 12)
        .map((c) => ({
          label: c.title,
          kind: c.unit === "sqft" || c.unit === "rft" ? "dimensions" : "count",
          catalogId: c.id,
          unit: c.unit,
          defaultValue: ""
        }));

  if (questions.length === 0) {
    openDrawer({
      title: `Quick Build — ${room.name}`,
      bodyHtml: renderEmptyState("No template items for this room type")
    });
    return;
  }

  const existingByCat = new Map();
  for (const it of room.items) {
    if (it.catalogId && !existingByCat.has(it.catalogId)) {
      existingByCat.set(it.catalogId, it);
    }
  }

  const rowsHtml = questions
    .map((q, idx) => {
      const existing = q.catalogId ? existingByCat.get(q.catalogId) : null;

      if (q.kind === "choice") {
        const curVal = room.spec?.[q.specVariable] || q.defaultValue || (q.choices?.[0] ?? "");
        return `
          <div class="qb-row" data-idx="${idx}" data-kind="choice">
            <label class="field-label" for="qb-${idx}">${escapeHtml(q.label)}</label>
            <select id="qb-${idx}" class="select qb-input">
              ${(q.choices || [])
                .map((c) => `<option value="${escapeHtml(c)}"${curVal === c ? " selected" : ""}>${escapeHtml(c)}</option>`)
                .join("")}
            </select>
          </div>
        `;
      }

      if (q.kind === "toggle") {
        const checked = existing ? true : Boolean(q.defaultValue);
        return `
          <label class="qb-row qb-toggle-row" data-idx="${idx}" data-kind="toggle">
            <span class="field-label">${escapeHtml(q.label)}</span>
            <input type="checkbox" class="qb-input" ${checked ? "checked" : ""}>
          </label>
        `;
      }

      if (q.kind === "count") {
        const val = existing ? toSafeNumber(existing.nos, 0) : toSafeNumber(q.defaultValue, 0);
        return `
          <div class="qb-row" data-idx="${idx}" data-kind="count">
            <span class="field-label">${escapeHtml(q.label)}</span>
            <div class="stepper">
              <button type="button" class="btn-outline step-dec" aria-label="Decrease">−</button>
              <input type="number" min="0" step="1" class="input num qb-input step-val" value="${val}">
              <button type="button" class="btn-outline step-inc" aria-label="Increase">+</button>
            </div>
          </div>
        `;
      }

      // dimensions
      const val = existing
        ? formatDims(existing.dims, existing.unit)
        : String(q.defaultValue ?? "");
      return `
        <div class="qb-row" data-idx="${idx}" data-kind="dimensions">
          <label class="field-label" for="qb-${idx}">${escapeHtml(q.label)}</label>
          <input id="qb-${idx}" class="input qb-input" type="text" value="${escapeHtml(val)}" placeholder="e.g. 10 x 2.5">
        </div>
      `;
    })
    .join("");

  openDrawer({
    title: `Quick Build — ${room.name}`,
    bodyHtml: `<div class="form-stack">${rowsHtml}</div>`,
    footerHtml: `
      <button id="qb-cancel" type="button" class="btn-ghost">Cancel</button>
      <button id="qb-apply" type="button" class="btn-primary">Apply</button>
    `,
    onMount: ({ bodyEl, footerEl, close }) => {
      // Wire steppers
      bodyEl.querySelectorAll(".stepper").forEach((st) => {
        const inp = st.querySelector(".step-val");
        st.querySelector(".step-dec")?.addEventListener("click", () => {
          inp.value = Math.max(0, toSafeNumber(inp.value, 0) - 1);
        });
        st.querySelector(".step-inc")?.addEventListener("click", () => {
          inp.value = toSafeNumber(inp.value, 0) + 1;
        });
      });

      // Kitchen convenience: switching Build type to Basic sets modular accessories to 0
      const buildIdx = questions.findIndex((q) => q.specVariable === "buildType");
      if (buildIdx >= 0) {
        const buildSel = bodyEl.querySelector(`#qb-${buildIdx}`);
        buildSel?.addEventListener("change", () => {
          if (buildSel.value === "Basic") {
            questions.forEach((q, i) => {
              const cat = q.catalogId ? catalogById.get(q.catalogId) : null;
              if (cat?.tier === "modular") {
                const row = bodyEl.querySelector(`.qb-row[data-idx="${i}"]`);
                const inp = row?.querySelector(".qb-input");
                if (!inp) return;
                if (q.kind === "toggle") inp.checked = false;
                else if (q.kind === "count") inp.value = "0";
                else if (q.kind === "dimensions") inp.value = "";
              }
            });
          }
        });
      }

      footerEl.querySelector("#qb-cancel")?.addEventListener("click", close);
      footerEl.querySelector("#qb-apply")?.addEventListener("click", () => {
        let added = 0;
        let updated = 0;

        quoteStore.mutate((d) => {
          const target = d.rooms.find((r) => r.id === room.id);
          if (!target) return;
          const activeSpec = ensureSpecs(target);
          target.spec = { ...activeSpec };

          questions.forEach((q, idx) => {
            const rowEl = bodyEl.querySelector(`.qb-row[data-idx="${idx}"]`);
            const inp = rowEl?.querySelector(".qb-input");
            if (!inp) return;

            if (q.kind === "choice" && q.specVariable) {
              target.spec[q.specVariable] = inp.value;
              return;
            }

            if (!q.catalogId) return;
            const cat = catalogById.get(q.catalogId);
            if (!cat) return;

            const existingIdx = target.items.findIndex((it) => it.catalogId === q.catalogId);

            if (q.kind === "toggle") {
              if (inp.checked && existingIdx < 0) {
                target.items.push(buildItemFromCatalog(cat, target.spec, specOptions, d.adjustments.priceTier));
                added += 1;
              } else if (!inp.checked && existingIdx >= 0) {
                target.items.splice(existingIdx, 1);
              }
              return;
            }

            if (q.kind === "count") {
              const count = Math.max(0, Math.round(toSafeNumber(inp.value, 0)));
              if (count > 0) {
                if (existingIdx >= 0) {
                  target.items[existingIdx].nos = count;
                  target.items[existingIdx].amount = computeItemAmount(target.items[existingIdx]);
                  updated += 1;
                } else {
                  target.items.push(
                    buildItemFromCatalog(cat, target.spec, specOptions, d.adjustments.priceTier, { nos: count })
                  );
                  added += 1;
                }
              } else if (existingIdx >= 0) {
                target.items.splice(existingIdx, 1);
              }
              return;
            }

            if (q.kind === "dimensions") {
              const raw = inp.value.trim();
              if (!raw) {
                if (existingIdx >= 0) target.items.splice(existingIdx, 1);
                return;
              }
              const parsed = parseSizeInput(raw, cat.unit);
              if (!parsed.ok) return;
              const dims = { length: parsed.length, height: parsed.height, depth: parsed.depth };
              if (existingIdx >= 0) {
                target.items[existingIdx].dims = dims;
                target.items[existingIdx].amount = computeItemAmount(target.items[existingIdx]);
                updated += 1;
              } else {
                target.items.push(
                  buildItemFromCatalog(cat, target.spec, specOptions, d.adjustments.priceTier, { dims, nos: 1 })
                );
                added += 1;
              }
            }
          });
        });

        close();
        if (typeof onApplied === "function") onApplied();
        showToast(`Applied (${added} added, ${updated} updated)`, { tone: "ok" });
      });
    }
  });
}

/* ---------- Packages Drawer ---------- */

export async function openPackagesDrawer({ room, catalogById, specOptions, ensureSpecs, onApplied }) {
  const stored = await listCollection("packages");
  const allPackages = stored.length ? stored : SEED_PACKAGES;
  const matching = allPackages.filter((p) => p.roomType === room.type);
  const others = allPackages.filter((p) => p.roomType !== room.type);
  const ordered = [...matching, ...others];

  openDrawer({
    title: `Packages — ${room.name}`,
    bodyHtml: ordered.length
      ? `
        <div class="form-stack">
          ${ordered
            .map(
              (pkg) => `
            <div class="card pkg-card">
              <div class="pkg-card-head">
                <span class="t-emphasis truncate">${escapeHtml(pkg.name)}</span>
                <button type="button" class="btn-outline pkg-apply-btn" data-pkg-id="${escapeHtml(pkg.id)}">Apply</button>
              </div>
              <div class="t-muted">${(pkg.items || []).length} items</div>
            </div>`
            )
            .join("")}
        </div>
      `
      : renderEmptyState("No packages saved yet"),
    footerHtml: `
      <button id="btn-save-room-pkg" type="button" class="btn-outline">Save current room as package</button>
    `,
    onMount: ({ bodyEl, footerEl, close }) => {
      bodyEl.querySelectorAll(".pkg-apply-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const pkg = ordered.find((p) => p.id === btn.dataset.pkgId);
          if (!pkg) return;

          quoteStore.mutate((d) => {
            const target = d.rooms.find((r) => r.id === room.id);
            if (!target) return;
            const activeSpec = ensureSpecs(target);
            for (const entry of pkg.items || []) {
              const cat = catalogById.get(entry.catalogId);
              if (!cat) continue;
              target.items.push(
                buildItemFromCatalog(cat, activeSpec, specOptions, d.adjustments.priceTier, {
                  dims: entry.dims,
                  nos: entry.nos ?? entry.qty ?? 1
                })
              );
            }
          });

          close();
          if (typeof onApplied === "function") onApplied();
          showToast(`Applied ${pkg.name}`, { tone: "ok" });
        });
      });

      footerEl.querySelector("#btn-save-room-pkg")?.addEventListener("click", () => {
        if (!room.items.length) {
          showToast("Add items to the room first", { tone: "err" });
          return;
        }
        close();
        openModal({
          title: "Save room as package",
          bodyHtml: `
            <div class="field">
              <label class="field-label" for="pkg-name">Package name</label>
              <input id="pkg-name" class="input" value="${escapeHtml(room.name)} Package">
            </div>
          `,
          footerHtml: `<button id="pkg-save" type="button" class="btn-primary">Save</button>`,
          onMount: ({ bodyEl: mb, footerEl: mf, close: closeMod }) => {
            mf.querySelector("#pkg-save")?.addEventListener("click", async () => {
              const name = sanitizeText(mb.querySelector("#pkg-name").value, 120);
              if (!name) return;
              const pkg = {
                id: generateId(),
                schemaVersion: SCHEMA_VERSION,
                name,
                roomType: room.type,
                items: room.items
                  .filter((it) => it.catalogId)
                  .map((it) => ({ catalogId: it.catalogId, dims: it.dims, nos: it.nos }))
              };
              await saveDocument("packages", pkg.id, pkg);
              closeMod();
              showToast(`Saved ${name}`, { tone: "ok" });
            });
          }
        });
      });
    }
  });
}

/* ---------- Alternatives Side-by-Side Compare Modal ---------- */

export function openCompareModal({ onSwapped }) {
  const quote = quoteStore.getQuote();
  if (!quote) return;
  const totals = computeTotals(quote);

  const mainRooms = quote.rooms.filter((r) => !r.isAlternative && r.includeInTotal !== false);
  const altRooms = quote.rooms.filter((r) => r.isAlternative || r.includeInTotal === false);

  if (altRooms.length === 0) {
    showToast("Duplicate a room as alternative to compare");
    return;
  }

  const cardsHtml = altRooms
    .map((alt) => {
      const matchMain =
        mainRooms.find((m) => m.type === alt.type) ||
        mainRooms[0] ||
        null;
      const altTotal = totals.roomTotals[alt.id]?.total ?? 0;
      const mainTotal = matchMain ? totals.roomTotals[matchMain.id]?.total ?? 0 : 0;
      const diff = altTotal - mainTotal;
      const diffSign = diff > 0 ? "+" : "";
      const pct = mainTotal > 0 ? Math.round((diff / mainTotal) * 100) : 0;

      const specLine = (r) =>
        Object.values(r?.spec || {})
          .slice(0, 3)
          .join(" · ") || "Standard";

      return `
        <div class="compare-pair card">
          <div class="compare-col">
            <div class="compare-tag">Included</div>
            <div class="t-emphasis">${escapeHtml(matchMain ? matchMain.name : "None")}</div>
            <div class="t-muted">${escapeHtml(specLine(matchMain))}</div>
            <div class="t-muted">${matchMain ? matchMain.items.length : 0} items</div>
            <div class="t-emphasis num">${formatINR(mainTotal)}</div>
          </div>
          <div class="compare-col">
            <div class="compare-tag is-alt">Alternative</div>
            <div class="t-emphasis">${escapeHtml(alt.name)}</div>
            <div class="t-muted">${escapeHtml(specLine(alt))}</div>
            <div class="t-muted">${alt.items.length} items</div>
            <div class="t-emphasis num">${formatINR(altTotal)}</div>
          </div>
          <div class="compare-diff-bar">
            <span class="num t-emphasis">Difference: ${diffSign}${formatINR(diff)} (${diffSign}${pct}%)</span>
            <button type="button" class="btn-outline btn-swap-alt" data-alt-id="${escapeHtml(alt.id)}" data-main-id="${escapeHtml(matchMain?.id || "")}">
              Use alternative
            </button>
          </div>
        </div>
      `;
    })
    .join("");

  openModal({
    title: "Compare options",
    bodyHtml: `<div class="form-stack">${cardsHtml}</div>`,
    footerHtml: `<button id="cmp-close" type="button" class="btn-primary">Done</button>`,
    onMount: ({ bodyEl, footerEl, close }) => {
      footerEl.querySelector("#cmp-close")?.addEventListener("click", close);
      bodyEl.querySelectorAll(".btn-swap-alt").forEach((btn) => {
        btn.addEventListener("click", () => {
          const altId = btn.dataset.altId;
          const mainId = btn.dataset.mainId;
          quoteStore.mutate((d) => {
            const altRoom = d.rooms.find((r) => r.id === altId);
            const mainRoom = mainId ? d.rooms.find((r) => r.id === mainId) : null;
            if (altRoom) {
              altRoom.isAlternative = false;
              altRoom.includeInTotal = true;
            }
            if (mainRoom) {
              mainRoom.isAlternative = true;
              mainRoom.includeInTotal = false;
            }
          });
          close();
          if (typeof onSwapped === "function") onSwapped(altId);
          showToast("Swapped active option", { tone: "ok" });
        });
      });
    }
  });
}

/* ---------- S6 Power Modals & Drawers ---------- */

import {
  listHistorySnapshots,
  saveHistorySnapshot
} from "./db.js";
import { SEED_CLAUSES } from "./seed.js";
import { roundRupee } from "./calc.js";

/**
 * Adjustments Modal: overall discount, GST, price tier (reversible), and extra charges.
 */
export function openAdjustmentsModal({ catalogById, specOptions, ensureSpecs, onUpdated }) {
  const q = quoteStore.getQuote();
  if (!q) return;
  const adj = q.adjustments;
  let extras = (adj.extraCharges || []).map((c) => ({ ...c }));

  openModal({
    title: "Totals & adjustments",
    bodyHtml: `
      <div class="form-stack">
        <div class="form-grid-2">
          <div class="field">
            <label class="field-label" for="adj-disc-type">Discount type</label>
            <select id="adj-disc-type" class="select">
              <option value="percent"${adj.discountType === "percent" ? " selected" : ""}>Percent (%)</option>
              <option value="fixed"${adj.discountType === "fixed" ? " selected" : ""}>Fixed (₹)</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="adj-disc-val">Discount value</label>
            <input id="adj-disc-val" class="input num" type="number" min="0" step="1" value="${toSafeNumber(adj.discountValue, 0)}">
          </div>
        </div>
        <div class="form-grid-2">
          <label class="check-item">
            <input id="adj-gst-on" type="checkbox"${adj.gstEnabled !== false ? " checked" : ""}>
            <span>Include GST</span>
          </label>
          <div class="field">
            <label class="field-label" for="adj-gst-pct">GST (%)</label>
            <input id="adj-gst-pct" class="input num" type="number" min="0" max="100" step="1" value="${toSafeNumber(adj.gstPercent, 18)}">
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="adj-tier">Price tier</label>
          <select id="adj-tier" class="select">
            <option value="economy"${adj.priceTier === "economy" ? " selected" : ""}>Economy (0.85×)</option>
            <option value="standard"${adj.priceTier === "standard" ? " selected" : ""}>Standard (1.0×)</option>
            <option value="premium"${adj.priceTier === "premium" ? " selected" : ""}>Premium (1.25×)</option>
          </select>
        </div>
        <div class="field">
          <span class="field-label">Extra charges</span>
          <div id="adj-extras-list" class="form-stack"></div>
          <div><button id="btn-add-extra" type="button" class="btn-ghost">+ Add charge</button></div>
        </div>
        <div id="adj-margin-box" class="margin-box"></div>
      </div>
    `,
    footerHtml: `
      <button id="adj-cancel" type="button" class="btn-ghost">Cancel</button>
      <button id="adj-save" type="button" class="btn-primary">Apply</button>
    `,
    onMount: ({ bodyEl, footerEl, close }) => {
      function renderLiveMargin() {
        const box = bodyEl.querySelector("#adj-margin-box");
        if (!box) return;
        const previewQuote = JSON.parse(JSON.stringify(q));
        previewQuote.adjustments.discountType = bodyEl.querySelector("#adj-disc-type").value === "fixed" ? "fixed" : "percent";
        previewQuote.adjustments.discountValue = Math.max(0, toSafeNumber(bodyEl.querySelector("#adj-disc-val").value, 0));
        previewQuote.adjustments.gstEnabled = Boolean(bodyEl.querySelector("#adj-gst-on").checked);
        previewQuote.adjustments.gstPercent = Math.max(0, Math.min(100, toSafeNumber(bodyEl.querySelector("#adj-gst-pct").value, 18)));
        const p = computeProfitSummary(previewQuote);
        const parts = [];
        if (p.hasCostData) {
          parts.push(`Est. cost ${formatINR(p.totalCost)} · Profit ${formatINR(p.netProfit)} (${p.marginPercent}%)`);
        }
        if (p.perSqftRate > 0) {
          parts.push(`${formatINR(p.perSqftRate)} / sqft`);
        }
        box.hidden = parts.length === 0;
        box.textContent = parts.join("  ·  ");
      }

      ["#adj-disc-type", "#adj-disc-val", "#adj-gst-on", "#adj-gst-pct"].forEach((sel) => {
        bodyEl.querySelector(sel)?.addEventListener("input", renderLiveMargin);
        bodyEl.querySelector(sel)?.addEventListener("change", renderLiveMargin);
      });
      renderLiveMargin();
      function renderExtras() {
        const list = bodyEl.querySelector("#adj-extras-list");
        list.innerHTML = extras
          .map(
            (ex, i) => `
          <div class="pay-row" data-idx="${i}">
            <input class="input ex-label" value="${escapeHtml(ex.label)}" placeholder="Design fee / Transport">
            <input class="input num ex-amt" type="number" min="0" step="1" value="${roundRupee(ex.amount)}">
            <button type="button" class="btn-icon ex-del" aria-label="Remove">×</button>
          </div>`
          )
          .join("");
        list.querySelectorAll(".ex-del").forEach((b) => {
          b.addEventListener("click", () => {
            extras.splice(Number(b.closest(".pay-row").dataset.idx), 1);
            renderExtras();
          });
        });
      }
      renderExtras();

      bodyEl.querySelector("#btn-add-extra")?.addEventListener("click", () => {
        extras.push({ label: "Transport & handling", amount: 0 });
        renderExtras();
      });

      footerEl.querySelector("#adj-cancel")?.addEventListener("click", close);
      footerEl.querySelector("#adj-save")?.addEventListener("click", () => {
        const nextTier = bodyEl.querySelector("#adj-tier").value || "standard";
        const extraRows = Array.from(bodyEl.querySelectorAll(".pay-row"))
          .map((row) => ({
            label: sanitizeText(row.querySelector(".ex-label").value, 120) || "Extra charge",
            amount: Math.max(0, roundRupee(toSafeNumber(row.querySelector(".ex-amt").value, 0)))
          }))
          .filter((r) => r.amount > 0);

        quoteStore.mutate((d) => {
          d.adjustments.discountType = bodyEl.querySelector("#adj-disc-type").value === "fixed" ? "fixed" : "percent";
          d.adjustments.discountValue = Math.max(0, toSafeNumber(bodyEl.querySelector("#adj-disc-val").value, 0));
          d.adjustments.gstEnabled = Boolean(bodyEl.querySelector("#adj-gst-on").checked);
          d.adjustments.gstPercent = Math.max(0, Math.min(100, toSafeNumber(bodyEl.querySelector("#adj-gst-pct").value, 18)));
          const tierChanged = d.adjustments.priceTier !== nextTier;
          d.adjustments.priceTier = nextTier;
          d.adjustments.extraCharges = extraRows;

          if (tierChanged) {
            for (const room of d.rooms) {
              const sp = ensureSpecs(room);
              for (const item of room.items) {
                if (item.rateOverridden || !item.catalogId) continue;
                const cat = catalogById.get(item.catalogId);
                if (!cat) continue;
                item.rate = computeItemRate(item, cat, sp, specOptions, nextTier).effectiveRate;
                item.amount = computeItemAmount(item);
              }
            }
          }
        });

        close();
        if (typeof onUpdated === "function") onUpdated();
        showToast("Adjustments applied", { tone: "ok" });
      });
    }
  });
}

/**
 * Find & Replace across all item descriptions in the quote with match preview.
 */
export function openFindReplaceModal({ onUpdated }) {
  openModal({
    title: "Find & replace",
    bodyHtml: `
      <div class="form-stack">
        <div class="field">
          <label class="field-label" for="fr-find">Find</label>
          <input id="fr-find" class="input" type="text" placeholder="e.g. Hettich">
        </div>
        <div class="field">
          <label class="field-label" for="fr-rep">Replace with</label>
          <input id="fr-rep" class="input" type="text" placeholder="e.g. Hafele">
        </div>
        <div id="fr-preview" class="t-muted">0 matches</div>
      </div>
    `,
    footerHtml: `
      <button id="fr-cancel" type="button" class="btn-ghost">Cancel</button>
      <button id="fr-apply" type="button" class="btn-primary">Replace all</button>
    `,
    onMount: ({ bodyEl, footerEl, close }) => {
      const findInp = bodyEl.querySelector("#fr-find");
      const repInp = bodyEl.querySelector("#fr-rep");
      const prevEl = bodyEl.querySelector("#fr-preview");
      findInp?.focus();

      function countMatches() {
        const term = findInp.value;
        if (!term) {
          prevEl.textContent = "0 matches";
          return 0;
        }
        const q = quoteStore.getQuote();
        let hits = 0;
        const lower = term.toLowerCase();
        for (const r of q.rooms) {
          for (const it of r.items) {
            if ((it.description || "").toLowerCase().includes(lower)) hits += 1;
          }
        }
        prevEl.textContent = `${hits} matching items`;
        return hits;
      }

      findInp?.addEventListener("input", countMatches);
      footerEl.querySelector("#fr-cancel")?.addEventListener("click", close);
      footerEl.querySelector("#fr-apply")?.addEventListener("click", () => {
        const term = findInp.value;
        if (!term || countMatches() === 0) return;
        const replacement = repInp.value;
        const regex = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
        let changed = 0;

        quoteStore.mutate((d) => {
          for (const r of d.rooms) {
            for (const it of r.items) {
              if (regex.test(it.description || "")) {
                it.description = (it.description || "").replace(regex, replacement);
                it.descriptionEdited = true;
                changed += 1;
              }
              regex.lastIndex = 0;
            }
          }
        });

        close();
        if (typeof onUpdated === "function") onUpdated();
        showToast(`Replaced in ${changed} items`, { tone: "ok" });
      });
    }
  });
}

/**
 * Global Spec Change: set one spec across all rooms in the quote.
 */
export function openGlobalSpecModal({ catalogById, specOptions, ensureSpecs, onUpdated }) {
  if (!specOptions.length) {
    showToast("No spec options available");
    return;
  }

  openModal({
    title: "Global spec change",
    bodyHtml: `
      <div class="form-stack">
        <div class="field">
          <label class="field-label" for="gs-var">Spec</label>
          <select id="gs-var" class="select">
            ${specOptions.map((o) => `<option value="${escapeHtml(o.variable)}">${escapeHtml(o.label)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label class="field-label" for="gs-choice">Value</label>
          <select id="gs-choice" class="select"></select>
        </div>
      </div>
    `,
    footerHtml: `
      <button id="gs-cancel" type="button" class="btn-ghost">Cancel</button>
      <button id="gs-apply" type="button" class="btn-primary">Apply to all rooms</button>
    `,
    onMount: ({ bodyEl, footerEl, close }) => {
      const varSel = bodyEl.querySelector("#gs-var");
      const choiceSel = bodyEl.querySelector("#gs-choice");

      function populateChoices() {
        const opt = specOptions.find((o) => o.variable === varSel.value);
        choiceSel.innerHTML = (opt?.choices || [])
          .map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`)
          .join("");
      }
      populateChoices();
      varSel.addEventListener("change", populateChoices);

      footerEl.querySelector("#gs-cancel")?.addEventListener("click", close);
      footerEl.querySelector("#gs-apply")?.addEventListener("click", () => {
        const variable = varSel.value;
        const chosen = choiceSel.value;
        quoteStore.mutate((d) => {
          for (const room of d.rooms) {
            room.spec = { ...ensureSpecs(room), [variable]: chosen };
            for (const item of room.items) {
              const cat = item.catalogId ? catalogById.get(item.catalogId) : null;
              if (!cat) continue;
              if (!item.descriptionEdited && cat.descriptionTemplate) {
                item.description = renderDescription(cat.descriptionTemplate, room.spec, specOptions);
              }
              if (!item.rateOverridden) {
                item.rate = computeItemRate(item, cat, room.spec, specOptions, d.adjustments.priceTier).effectiveRate;
              }
              item.amount = computeItemAmount(item);
            }
          }
        });
        close();
        if (typeof onUpdated === "function") onUpdated();
        showToast(`Applied ${chosen} to all rooms`, { tone: "ok" });
      });
    }
  });
}

/**
 * Terms, Inclusions & Exclusions Library Drawer.
 */
export async function openTermsDrawer({ onUpdated }) {
  const q = quoteStore.getQuote();
  if (!q) return;
  const storedClauses = await listCollection("clauses");
  const clauses = storedClauses.length ? storedClauses : SEED_CLAUSES;

  openDrawer({
    title: "Terms & clauses",
    bodyHtml: `
      <div class="form-stack">
        <div class="field">
          <label class="field-label" for="tm-terms">Terms</label>
          <textarea id="tm-terms" class="textarea" rows="5">${escapeHtml((q.terms || []).join("\n"))}</textarea>
        </div>
        <div class="field">
          <label class="field-label" for="tm-inc">Inclusions</label>
          <textarea id="tm-inc" class="textarea" rows="3">${escapeHtml((q.inclusions || []).join("\n"))}</textarea>
        </div>
        <div class="field">
          <label class="field-label" for="tm-exc">Exclusions</label>
          <textarea id="tm-exc" class="textarea" rows="3">${escapeHtml((q.exclusions || []).join("\n"))}</textarea>
        </div>
        <div class="field">
          <span class="field-label">Library clauses (click to append)</span>
          <div class="drawer-cat-list">
            ${clauses
              .map(
                (c) => `
              <button type="button" class="drawer-cat-item clause-pick" data-kind="${escapeHtml(c.kind)}" data-text="${escapeHtml(c.text)}">
                <span class="truncate">${escapeHtml(c.text)}</span>
                <span class="t-muted">${escapeHtml(c.kind)}</span>
              </button>`
              )
              .join("")}
          </div>
        </div>
      </div>
    `,
    footerHtml: `<button id="tm-save" type="button" class="btn-primary">Save</button>`,
    onMount: ({ bodyEl, footerEl, close }) => {
      bodyEl.querySelectorAll(".clause-pick").forEach((btn) => {
        btn.addEventListener("click", () => {
          const targetId = btn.dataset.kind === "inclusion" ? "#tm-inc" : btn.dataset.kind === "exclusion" ? "#tm-exc" : "#tm-terms";
          const ta = bodyEl.querySelector(targetId);
          if (!ta) return;
          ta.value = ta.value.trim() ? `${ta.value.trim()}\n${btn.dataset.text}` : btn.dataset.text;
        });
      });

      footerEl.querySelector("#tm-save")?.addEventListener("click", () => {
        const split = (id) => bodyEl.querySelector(id).value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        quoteStore.mutate((d) => {
          d.terms = split("#tm-terms");
          d.inclusions = split("#tm-inc");
          d.exclusions = split("#tm-exc");
        });
        close();
        if (typeof onUpdated === "function") onUpdated();
        showToast("Terms updated", { tone: "ok" });
      });
    }
  });
}

/**
 * History Snapshots Drawer (last 20 snapshots, 2-click restore).
 */
export async function openHistoryDrawer({ quoteId, onRestored }) {
  const list = await listHistorySnapshots(quoteId);

  openDrawer({
    title: "History",
    bodyHtml: list.length
      ? `
        <div class="form-stack">
          ${list
            .map(
              (s) => `
            <div class="card pkg-card">
              <div class="pkg-card-head">
                <span class="t-emphasis">${escapeHtml(new Date(s.createdAt).toLocaleString("en-IN"))}</span>
                <button type="button" class="btn-outline hist-restore" data-snap-id="${escapeHtml(s.id)}">Restore</button>
              </div>
              <div class="spec-card-head t-muted">
                <span>${escapeHtml(s.reason || "auto")}</span>
                <span class="num">${formatINR(s.grandTotal ?? 0)}</span>
              </div>
            </div>`
            )
            .join("")}
        </div>
      `
      : renderEmptyState("No snapshots yet"),
    footerHtml: `<button id="hist-snap-now" type="button" class="btn-outline">Save snapshot now</button>`,
    onMount: ({ bodyEl, footerEl, close }) => {
      bodyEl.querySelectorAll(".hist-restore").forEach((btn) => {
        btn.addEventListener("click", () => {
          const snap = list.find((x) => x.id === btn.dataset.snapId);
          if (!snap?.snapshot) return;
          quoteStore.mutate((d) => {
            Object.assign(d, JSON.parse(JSON.stringify(snap.snapshot)));
          });
          close();
          if (typeof onRestored === "function") onRestored();
          showToast("Snapshot restored", {
            tone: "ok",
            actionLabel: "Undo",
            onAction: () => {
              quoteStore.undo();
              if (typeof onRestored === "function") onRestored();
            }
          });
        });
      });

      footerEl.querySelector("#hist-snap-now")?.addEventListener("click", async () => {
        const cur = quoteStore.getQuote();
        if (!cur) return;
        await saveHistorySnapshot(quoteId, cur, "manual");
        close();
        showToast("Snapshot saved", { tone: "ok" });
      });
    }
  });
}
