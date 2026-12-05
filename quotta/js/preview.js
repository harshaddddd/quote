/**
 * FormaQuote — Preview & Output (S7 + Stage U4 Mak Tech Kitchen Estimate)
 * 5-column A4 ESTIMATE layout matching ROHIT SIR new.xlsx, Specifications & Brands box,
 * Free Gifts & Big Savings banner, Pre-Send Smart Audit, Print/PDF, WhatsApp, CSV & Revisions.
 */
import {
  formatINR,
  formatDims,
  parseSizeInput,
  computeItemQuantity,
  computeItemAmount,
  computeTotals,
  auditQuotation,
  amountInWordsINR,
  roundRupee,
  toSafeNumber
} from "./calc.js";
import { generateId, escapeHtml, sanitizeText, normalizeQuotation } from "./normalize.js";
import { getQuotation, listQuotations, saveQuotation, getCompanySettings } from "./db.js";
import {
  navigate,
  showToast,
  openModal,
  openMenuPopover,
  renderEmptyState,
  renderLoadingState
} from "./app.js";

function formatDateIN(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function addDaysIN(iso, days) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  d.setDate(d.getDate() + Math.max(1, toSafeNumber(days, 15)));
  return formatDateIN(d.toISOString());
}

const REPETITIVE_SPEC_RE = /^(carcass|shutter|hardware|handles|finish|base|framing)\s*:/i;

function renderBulletsHtml(desc, compactMode = true) {
  let lines = String(desc || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean);
  if (compactMode) {
    lines = lines.filter((l) => !REPETITIVE_SPEC_RE.test(l));
  }
  if (!lines.length) return "";
  return `<ul class="q-bullets">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>`;
}

function formatQtyCell(item) {
  if (item.unit === "lumpsum") return "l.s";
  const qty = computeItemQuantity(item);
  if (item.unit === "nos" || item.unit === "set") return `${qty}`;
  return `${qty} ${item.unit}`;
}

function collectBrandSummary(quote) {
  const found = { carcass: "", shutter: "", hardware: "", countertop: "" };
  for (const room of quote.rooms || []) {
    if (room.isAlternative || room.isFreeGift) continue;
    const sp = room.spec || {};
    if (!found.carcass && sp.carcass) found.carcass = sp.carcass;
    if (!found.shutter && sp.shutter) found.shutter = sp.shutter;
    if (!found.hardware && sp.hardware) found.hardware = sp.hardware;
    if (!found.countertop && sp.countertop) found.countertop = sp.countertop;
  }
  return [
    { label: "Plywood / Carcass", value: found.carcass || "BWP Grade Plywood (IS:710)" },
    { label: "Shutter Finish", value: found.shutter || "1mm Exterior & Interior Laminate" },
    { label: "Hardware", value: found.hardware || "Sleek Soft-Close Hardware" },
    { label: "Countertop", value: found.countertop || "Granite / Quartz as specified" }
  ];
}

/**
 * Build WhatsApp-ready summary text using computeTotals(quote).
 */
export function buildWhatsAppSummary(quote, company) {
  const totals = computeTotals(quote);
  const validUntil = addDaysIN(quote.createdAt, company.defaultValidityDays || 15);
  const lines = [
    `*Estimate — ${company.name || "Mak Tech Kitchen"}*`,
    `Client: ${quote.client?.name || "Client"}`,
    `Ref: ${quote.quoteNo || "Draft"}${quote.version > 1 ? ` (v${quote.version})` : ""}`,
    ""
  ];

  for (const room of quote.rooms) {
    if (room.isAlternative || room.isFreeGift || room.includeInTotal === false) continue;
    const rt = totals.roomTotals[room.id]?.total ?? 0;
    lines.push(`• ${room.name}: ${formatINR(rt)}`);
  }

  if (totals.freeGiftsTotal > 0) {
    lines.push(`• Free Gifts (Complimentary): ${formatINR(totals.freeGiftsTotal)} (FREE)`);
  }

  lines.push("");
  if (totals.discountAmount > 0) {
    lines.push(`Discount: -${formatINR(totals.discountAmount)}`);
  }
  if (totals.extraChargesTotal > 0) {
    lines.push(`Extra charges: ${formatINR(totals.extraChargesTotal)}`);
  }
  if (totals.gstEnabled) {
    lines.push(`GST (${totals.gstPercent}%): ${formatINR(totals.gstAmount)}`);
  }
  lines.push(`*Final Estimate: ${formatINR(totals.grandTotal)}*`);

  if (totals.totalSavings > 0) {
    lines.push(`*Big savings of ${formatINR(totals.totalSavings)}/-*`);
  }

  lines.push("");
  lines.push(`Valid until: ${validUntil}`);
  if (company.phone) lines.push(`Contact: ${company.phone}`);
  return lines.join("\n");
}

/**
 * Export quotation line items as a clean CSV file.
 */
function exportQuoteCSV(quote) {
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["Room", "Section", "Item", "Size", "Qty", "Unit", "Rate (INR)", "Amount (INR)", "Optional", "Free Gift"]];

  for (const room of quote.rooms) {
    const secMap = new Map((room.sections || []).map((s) => [s.id, s.name]));
    for (const it of room.items) {
      rows.push([
        room.name,
        it.sectionId ? secMap.get(it.sectionId) || "" : "",
        it.title,
        formatDims(it.dims, it.unit),
        computeItemQuantity(it),
        it.unit,
        roundRupee(it.rate),
        roundRupee(it.amount),
        it.isOptional ? "Yes" : "No",
        room.isFreeGift || it.isFreeGift ? "Yes" : "No"
      ]);
    }
  }

  const csv = rows.map((r) => r.map(esc).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${quote.quoteNo || "estimate"}-v${quote.version || 1}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/* ---------- Preview Screen ---------- */

export async function renderPreviewScreen({ view, param }) {
  const quoteId = param;
  view.innerHTML = `<div class="page-content">${renderLoadingState("Preparing preview")}</div>`;

  const [quote, company, allQuotes] = await Promise.all([
    getQuotation(quoteId),
    getCompanySettings(),
    listQuotations()
  ]);

  if (!quote) {
    view.innerHTML = `
      <div class="page-content">
        ${renderEmptyState("Quotation not found", "Back to Quotes", "btn-prev-back")}
      </div>
    `;
    view.querySelector("#btn-prev-back")?.addEventListener("click", () => navigate("#/quotes"));
    return;
  }

  let showRates = true;
  let compactMode = true;
  const rootId = quote.parentId || quote.id;
  const revisions = allQuotes
    .filter((q) => q.id === rootId || q.parentId === rootId)
    .sort((a, b) => (a.version || 1) - (b.version || 1));

  function renderRoomTable(room, totals) {
    const roomTot = totals.roomTotals[room.id]?.total ?? 0;
    const specValues = Object.values(room.spec || {}).filter(Boolean).slice(0, 4).join(" · ");
    let serial = 0;

    const renderRow = (it) => {
      serial += 1;
      const sizeStr = formatDims(it.dims, it.unit);
      const qtyLabel = formatQtyCell(it);
      return `
        <tr>
          <td class="num">${serial}</td>
          <td>
            <div class="q-item-title">
              ${escapeHtml(it.title)}
              ${it.isOptional ? `<span class="q-opt-tag">Optional</span>` : ""}
            </div>
            ${renderBulletsHtml(it.description, compactMode)}
            ${sizeStr && it.unit === "sqft" ? `<div class="q-remark">Size: ${escapeHtml(sizeStr)} ft</div>` : ""}
            ${it.clientRemark ? `<div class="q-remark">Note: ${escapeHtml(it.clientRemark)}</div>` : ""}
          </td>
          <td class="num">${escapeHtml(qtyLabel)}</td>
          ${showRates ? `<td class="num">${it.rate > 0 ? formatINR(it.rate, false) : "Free"}</td>` : ""}
          ${showRates ? `<td class="num">${it.isOptional ? `(${formatINR(it.amount, false)})` : it.amount > 0 ? formatINR(it.amount, false) : "Free"}</td>` : ""}
        </tr>
      `;
    };

    const unsectioned = room.items.filter((i) => !i.sectionId);
    const bodyRows = [
      ...unsectioned.map(renderRow),
      ...(room.sections || []).flatMap((sec) => {
        const items = room.items.filter((i) => i.sectionId === sec.id);
        if (!items.length) return [];
        const secTot = totals.sectionTotals[`${room.id}:${sec.id}`] ?? 0;
        return [
          `<tr class="q-sec-row"><td colspan="${showRates ? 4 : 3}">${escapeHtml(sec.name)}</td>${showRates ? `<td class="num">${formatINR(secTot, false)}</td>` : ""}</tr>`,
          ...items.map(renderRow)
        ];
      })
    ].join("");

    return `
      <section class="q-room-block">
        <div class="q-room-head${room.isFreeGift ? " is-gift" : ""}">
          <span>${escapeHtml(room.name)}${room.isAlternative ? " (Alternative)" : room.isFreeGift ? " (Complimentary)" : ""}</span>
          <span class="q-room-specs">${escapeHtml(specValues)}</span>
        </div>
        <table class="q-table">
          <thead>
            <tr>
              <th class="num" style="width:42px">Sr.No</th>
              <th>Items</th>
              <th class="num" style="width:88px">Sq.ft / Qty</th>
              ${showRates ? `<th class="num" style="width:88px">Rate (₹)</th>` : ""}
              ${showRates ? `<th class="num" style="width:104px">Total (₹)</th>` : ""}
            </tr>
          </thead>
          <tbody>
            ${bodyRows || `<tr><td colspan="${showRates ? 5 : 3}" class="t-muted">No items</td></tr>`}
            <tr class="q-subtotal-row">
              <td colspan="${showRates ? 4 : 2}">${escapeHtml(room.name)} Total${room.lumpsumOverride !== null ? " (Lumpsum)" : ""}</td>
              <td class="num">${formatINR(roomTot)}</td>
            </tr>
          </tbody>
        </table>
      </section>
    `;
  }

  function renderSheet() {
    const totals = computeTotals(quote);
    const audit = auditQuotation(quote);
    const brands = collectBrandSummary(quote);
    const includedRooms = quote.rooms.filter((r) => !r.isAlternative && !r.isFreeGift && r.includeInTotal !== false);
    const giftRooms = quote.rooms.filter((r) => r.isFreeGift);
    const altRooms = quote.rooms.filter((r) => r.isAlternative || (!r.isFreeGift && r.includeInTotal === false));
    const validUntil = addDaysIN(quote.createdAt, company.defaultValidityDays || 15);

    const auditHtml = !audit.ok
      ? `
        <div class="audit-bar no-print" role="alert">
          <div class="audit-bar-head">
            <strong>Pre-send check: ${audit.warnings.length} item${audit.warnings.length > 1 ? "s" : ""} to review</strong>
            <button id="btn-audit-fix" type="button" class="btn-ghost">Open Editor</button>
          </div>
          <div class="audit-fix-list">
            ${audit.warnings
              .map((w, idx) => {
                let control = "";
                if (w.kind === "zero_rate") {
                  control = `
                    <div class="audit-fix-ctrl">
                      <input type="number" min="1" step="1" class="input num audit-fix-inp" data-widx="${idx}" placeholder="Rate (₹)">
                      <button type="button" class="btn-outline audit-apply-btn" data-widx="${idx}">Apply</button>
                    </div>`;
                } else if (w.kind === "zero_qty") {
                  const ph = w.unit === "nos" || w.unit === "set" || w.unit === "lumpsum" ? "Qty (e.g. 1)" : "Size (e.g. 10 x 2.5)";
                  control = `
                    <div class="audit-fix-ctrl">
                      <input type="text" class="input audit-fix-inp" data-widx="${idx}" placeholder="${ph}">
                      <button type="button" class="btn-outline audit-apply-btn" data-widx="${idx}">Apply</button>
                    </div>`;
                } else if (w.kind === "needs_verify") {
                  control = `<button type="button" class="btn-outline audit-apply-btn" data-widx="${idx}">✓ Verify</button>`;
                } else if (w.kind === "payment_schedule") {
                  control = `<button type="button" class="btn-outline audit-apply-btn" data-widx="${idx}">Fix %</button>`;
                }
                return `
                  <div class="audit-fix-row">
                    <span class="truncate">${escapeHtml(w.message)}</span>
                    ${control}
                  </div>`;
              })
              .join("")}
          </div>
        </div>
      `
      : "";

    const revBarHtml =
      revisions.length > 1
        ? `
        <div class="rev-compare-bar no-print">
          <div class="action-row">
            ${revisions
              .map((rev) => {
                const active = rev.id === quote.id;
                const tot = rev.totalsCache?.grandTotal ?? computeTotals(rev).grandTotal;
                return `<button type="button" class="${active ? "btn-outline" : "btn-ghost"} rev-jump" data-rev-id="${escapeHtml(rev.id)}">v${rev.version || 1} · ${formatINR(tot)}</button>`;
              })
              .join("")}
          </div>
        </div>
      `
        : "";

    const stage = view.querySelector("#prev-stage");
    if (!stage) return;

    stage.innerHTML = `
      ${auditHtml}
      ${revBarHtml}
      <article class="a4-sheet">
        <header class="q-header">
          <div class="q-brand">
            ${company.logo ? `<img class="q-logo" src="${escapeHtml(company.logo)}" alt="Logo">` : ""}
            <div>
              <h1 class="q-company-name">${escapeHtml(company.name || "Mak Tech Kitchen")}</h1>
              ${company.tagline ? `<div class="q-company-meta">${escapeHtml(company.tagline)}</div>` : ""}
              <div class="q-company-meta">
                ${[company.address, company.phone, company.email, company.GSTIN ? `GSTIN: ${company.GSTIN}` : ""].filter(Boolean).map(escapeHtml).join(" · ")}
              </div>
            </div>
          </div>
          <div class="q-doc-meta">
            <div class="q-doc-title">ESTIMATE</div>
            <div class="q-meta-line">No: <strong>${escapeHtml(quote.quoteNo || "DRAFT")}${quote.version > 1 ? ` (v${quote.version})` : ""}</strong></div>
            <div class="q-meta-line">Date: ${escapeHtml(formatDateIN(quote.createdAt))}</div>
            <div class="q-meta-line">Valid until: ${escapeHtml(validUntil)}</div>
          </div>
        </header>

        <section class="q-client-box">
          <div>
            <div class="q-label">Customer Name</div>
            <div class="q-client-name">${escapeHtml(quote.client?.name || "Client")}</div>
            ${quote.client?.phone ? `<div>Phone: ${escapeHtml(quote.client.phone)}</div>` : ""}
            ${quote.client?.email ? `<div>${escapeHtml(quote.client.email)}</div>` : ""}
          </div>
          <div>
            <div class="q-label">Site / Project</div>
            <div>${escapeHtml([quote.client?.propertyType, quote.client?.bhk, quote.client?.carpetAreaSqft ? `${quote.client.carpetAreaSqft} sqft` : ""].filter(Boolean).join(" · "))}</div>
            ${quote.client?.siteAddress ? `<div>${escapeHtml(quote.client.siteAddress)}</div>` : ""}
          </div>
        </section>

        <section class="q-brands-box" aria-label="Specifications and Brands">
          ${brands
            .map(
              (b) => `
            <div class="q-brand-item">
              <div class="q-label">${escapeHtml(b.label)}</div>
              <div class="q-brand-val">${escapeHtml(b.value)}</div>
            </div>`
            )
            .join("")}
        </section>

        ${includedRooms.map((r) => renderRoomTable(r, totals)).join("")}
        ${giftRooms.map((r) => renderRoomTable(r, totals)).join("")}

        ${altRooms.length ? `
          <div>
            <h2 class="q-section-title">Alternative Options (Excluded from Final Estimate)</h2>
            ${altRooms.map((r) => renderRoomTable(r, totals)).join("")}
          </div>
        ` : ""}

        <section class="q-summary-grid">
          <div>
            <h2 class="q-section-title">Estimate Summary</h2>
            <table class="q-table">
              <tbody>
                ${includedRooms
                  .map(
                    (r) => `
                  <tr>
                    <td>${escapeHtml(r.name)}</td>
                    <td class="num">${formatINR(totals.roomTotals[r.id]?.total ?? 0)}</td>
                  </tr>`
                  )
                  .join("")}
                ${giftRooms
                  .map(
                    (r) => `
                  <tr>
                    <td>${escapeHtml(r.name)} (Complimentary)</td>
                    <td class="num">${formatINR(totals.roomTotals[r.id]?.total ?? 0)}</td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
            <div class="q-words">${escapeHtml(amountInWordsINR(totals.grandTotal))}</div>
            ${totals.totalSavings > 0 ? `<div class="q-savings-banner">Big savings of ${formatINR(totals.totalSavings)}/-</div>` : ""}
          </div>
          <div class="q-summary-box">
            ${totals.freeGiftsTotal > 0 ? `
              <div class="q-sum-line"><span>Final Total</span><span>${formatINR(totals.grossWithGifts)}</span></div>
              <div class="q-sum-line"><span>Free Gifts</span><span>-${formatINR(totals.freeGiftsTotal)}</span></div>
            ` : `
              <div class="q-sum-line"><span>Subtotal</span><span>${formatINR(totals.subtotal)}</span></div>
            `}
            ${totals.discountAmount > 0 ? `<div class="q-sum-line"><span>Discount${totals.discountType === "percent" ? ` (${totals.discountValue}%)` : ""}</span><span>-${formatINR(totals.discountAmount)}</span></div>` : ""}
            ${(quote.adjustments?.extraCharges || []).map((c) => `<div class="q-sum-line"><span>${escapeHtml(c.label)}</span><span>${formatINR(c.amount)}</span></div>`).join("")}
            ${totals.gstEnabled ? `<div class="q-sum-line"><span>GST (${totals.gstPercent}%)</span><span>${formatINR(totals.gstAmount)}</span></div>` : ""}
            <div class="q-sum-line is-grand"><span>Final Estimate</span><span>${formatINR(totals.grandTotal)}</span></div>
          </div>
        </section>

        ${(quote.paymentSchedule || []).length ? `
          <section class="q-room-block">
            <h2 class="q-section-title">Payment Schedule</h2>
            <table class="q-table">
              <thead>
                <tr><th>Milestone</th><th class="num" style="width:72px">%</th><th class="num" style="width:120px">Amount</th></tr>
              </thead>
              <tbody>
                ${quote.paymentSchedule
                  .map((p) => {
                    const amt = roundRupee((totals.grandTotal * toSafeNumber(p.percent, 0)) / 100);
                    return `<tr><td>${escapeHtml(p.label)}</td><td class="num">${toSafeNumber(p.percent, 0)}%</td><td class="num">${formatINR(amt)}</td></tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </section>
        ` : ""}

        ${(quote.inclusions?.length || quote.exclusions?.length) ? `
          <section class="q-two-col">
            <div>
              <h2 class="q-section-title">Inclusions</h2>
              <ul class="q-list">${(quote.inclusions || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
            </div>
            <div>
              <h2 class="q-section-title">Exclusions</h2>
              <ul class="q-list">${(quote.exclusions || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
            </div>
          </section>
        ` : ""}

        ${quote.terms?.length ? `
          <section>
            <h2 class="q-section-title">Terms & Conditions — ${escapeHtml((company.name || "Mak Tech Kitchen").toUpperCase())}</h2>
            <ol class="q-list">${quote.terms.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ol>
          </section>
        ` : ""}

        <footer class="q-sign-block">
          <div>
            <div class="q-label">Client Acceptance</div>
            <div class="q-sign-line">${escapeHtml(quote.client?.name || "Client Signature & Date")}</div>
          </div>
          <div>
            <div class="q-label">Authorized Signatory</div>
            <div class="q-sign-line">${escapeHtml(company.name || "Mak Tech Kitchen")}</div>
          </div>
        </footer>
      </article>
    `;

    stage.querySelector("#btn-audit-fix")?.addEventListener("click", () => navigate(`#/editor/${quote.id}`));

    async function persistInlineFix() {
      quote.updatedAt = new Date().toISOString();
      const saved = await saveQuotation(quote);
      Object.assign(quote, saved.quote);
      const nextAudit = auditQuotation(quote);
      renderSheet();
      showToast(nextAudit.ok ? "All checks passed ✓" : "Updated", { tone: "ok", durationMs: 1800 });
    }

    const applyAuditFix = async (wIdx) => {
      const w = audit.warnings[wIdx];
      if (!w) return;
      if (w.kind === "payment_schedule") {
        const rows = (quote.paymentSchedule || []).map((p) => ({ ...p }));
        openModal({
          title: "Fix payment schedule (100%)",
          bodyHtml: `
            <div class="form-stack" id="ps-fix-list">
              ${rows
                .map(
                  (p, i) => `
                <div class="pay-row" data-idx="${i}">
                  <input class="input ps-lbl" value="${escapeHtml(p.label)}">
                  <input class="input num ps-pct" type="number" min="0" max="100" value="${toSafeNumber(p.percent, 0)}">
                  <span>%</span>
                </div>`
                )
                .join("")}
            </div>
          `,
          footerHtml: `<button id="ps-fix-save" type="button" class="btn-primary">Save</button>`,
          onMount: ({ bodyEl, footerEl, close }) => {
            footerEl.querySelector("#ps-fix-save")?.addEventListener("click", async () => {
              quote.paymentSchedule = Array.from(bodyEl.querySelectorAll(".pay-row")).map((r) => ({
                label: sanitizeText(r.querySelector(".ps-lbl").value, 140) || "Milestone",
                percent: Math.max(0, Math.min(100, toSafeNumber(r.querySelector(".ps-pct").value, 0)))
              }));
              close();
              await persistInlineFix();
            });
          }
        });
        return;
      }

      const targetRoom = quote.rooms.find((r) => r.id === w.roomId);
      const targetItem = targetRoom?.items.find((it) => it.id === w.itemId);
      if (!targetItem) return;

      if (w.kind === "needs_verify") {
        targetItem.needsVerify = false;
        await persistInlineFix();
        return;
      }

      const inp = stage.querySelector(`.audit-fix-inp[data-widx="${wIdx}"]`);
      const rawVal = inp?.value.trim() || "";
      if (!rawVal) {
        inp?.classList.add("is-invalid");
        inp?.focus();
        return;
      }

      if (w.kind === "zero_rate") {
        const num = roundRupee(toSafeNumber(rawVal, NaN));
        if (!Number.isFinite(num) || num <= 0) {
          inp?.classList.add("is-invalid");
          return;
        }
        targetItem.rate = num;
        targetItem.rateOverridden = true;
        targetItem.amount = computeItemAmount(targetItem);
        await persistInlineFix();
      } else if (w.kind === "zero_qty") {
        if (targetItem.unit === "nos" || targetItem.unit === "set" || targetItem.unit === "lumpsum") {
          const n = Math.max(0, toSafeNumber(rawVal, NaN));
          if (!Number.isFinite(n) || n <= 0) {
            inp?.classList.add("is-invalid");
            return;
          }
          targetItem.nos = n;
        } else {
          const parsed = parseSizeInput(rawVal, targetItem.unit);
          if (!parsed.ok || parsed.length <= 0) {
            inp?.classList.add("is-invalid");
            return;
          }
          targetItem.dims = { length: parsed.length, height: parsed.height, depth: parsed.depth };
          if (targetItem.nos <= 0) targetItem.nos = 1;
        }
        targetItem.amount = computeItemAmount(targetItem);
        await persistInlineFix();
      }
    };

    stage.querySelectorAll(".audit-apply-btn").forEach((btn) => {
      btn.addEventListener("click", () => applyAuditFix(Number(btn.dataset.widx)));
    });
    stage.querySelectorAll(".audit-fix-inp").forEach((inp) => {
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          applyAuditFix(Number(inp.dataset.widx));
        }
      });
    });

    stage.querySelectorAll(".rev-jump").forEach((btn) => {
      btn.addEventListener("click", () => navigate(`#/preview/${btn.dataset.revId}`));
    });
  }

  view.innerHTML = `
    <header class="page-toolbar no-print">
      <div class="toolbar-left">
        <button id="prev-back" type="button" class="btn-icon" title="Back to Editor" aria-label="Back">←</button>
        <span class="t-emphasis truncate">${escapeHtml(quote.client?.name || "Preview")}</span>
        <span class="status-pill">${escapeHtml(quote.quoteNo || "Draft")} v${quote.version || 1}</span>
      </div>
      <div class="toolbar-right">
        <button id="prev-toggle-compact" type="button" class="btn-ghost">Detailed specs</button>
        <button id="prev-toggle-rates" type="button" class="btn-ghost">Hide rates</button>
        <button id="prev-wa" type="button" class="btn-ghost">Copy WhatsApp</button>
        <button id="prev-print" type="button" class="btn-primary">Print / PDF</button>
        <button id="prev-more" type="button" class="btn-icon" data-popover-trigger title="More" aria-label="More">⋯</button>
      </div>
    </header>
    <div id="prev-stage" class="preview-stage"></div>
  `;

  view.querySelector("#prev-back")?.addEventListener("click", () => navigate(`#/editor/${quote.id}`));

  view.querySelector("#prev-toggle-compact")?.addEventListener("click", (e) => {
    compactMode = !compactMode;
    e.currentTarget.textContent = compactMode ? "Detailed specs" : "Compact specs";
    renderSheet();
  });

  view.querySelector("#prev-toggle-rates")?.addEventListener("click", (e) => {
    showRates = !showRates;
    e.currentTarget.textContent = showRates ? "Hide rates" : "Show rates";
    renderSheet();
  });

  view.querySelector("#prev-wa")?.addEventListener("click", async () => {
    const text = buildWhatsAppSummary(quote, company);
    await navigator.clipboard.writeText(text);
    showToast("WhatsApp summary copied", { tone: "ok" });
  });

  view.querySelector("#prev-print")?.addEventListener("click", () => {
    window.print();
  });

  view.querySelector("#prev-more")?.addEventListener("click", (e) => {
    e.stopPropagation();
    openMenuPopover(e.currentTarget, [
      {
        label: "Create revision (v" + ((revisions[revisions.length - 1]?.version || 1) + 1) + ")",
        onClick: async () => {
          const nextVer = (revisions[revisions.length - 1]?.version || 1) + 1;
          const rev = normalizeQuotation({
            ...JSON.parse(JSON.stringify(quote)),
            id: generateId(),
            parentId: rootId,
            version: nextVer,
            revision: 0,
            status: "draft",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          });
          await saveQuotation(rev);
          showToast(`Created revision v${nextVer}`, { tone: "ok" });
          navigate(`#/editor/${rev.id}`);
        }
      },
      {
        label: "Export CSV",
        onClick: () => {
          exportQuoteCSV(quote);
          showToast("CSV exported", { tone: "ok" });
        }
      }
    ]);
  });

  renderSheet();
}
