/**
 * FormaQuote — Quotes Dashboard (S8)
 * Pipeline totals in ₹ (Draft, Sent, Negotiation, Won), search, status filter,
 * sort, inline status dot-dropdown, duplicate, delete with confirm, and time-to-quote on hover.
 */
import { formatINR, computeTotals, computeProfitSummary } from "./calc.js";
import { generateId, escapeHtml, normalizeQuotation, VALID_STATUSES } from "./normalize.js";
import {
  listQuotations,
  saveQuotation,
  deleteQuotation,
  getNextQuoteNumber,
  getStorageMode
} from "./db.js";
import { openNewQuoteModal } from "./editor.js";
import {
  ICONS,
  navigate,
  showToast,
  openModal,
  openMenuPopover,
  renderEmptyState,
  renderLoadingState
} from "./app.js";

const STATUS_META = {
  draft: { label: "Draft", color: "#64748b" },
  sent: { label: "Sent", color: "#2563eb" },
  negotiation: { label: "Negotiation", color: "#d97706" },
  won: { label: "Won", color: "#15803d" },
  lost: { label: "Lost", color: "#dc2626" }
};

function formatShortDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

function formatTimeToQuote(quote) {
  const start = Date.parse(quote.createdAt || "");
  const end = Date.parse(quote.sentAt || quote.updatedAt || "");
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "";
  const mins = Math.max(1, Math.round((end - start) / 60000));
  if (mins < 60) return `Time to quote: ${mins} min`;
  const hrs = (mins / 60).toFixed(1);
  return `Time to quote: ${hrs} hr`;
}

function getFollowUpAgeDays(quote) {
  if (quote.status !== "sent" && quote.status !== "negotiation") return 0;
  const ts = Date.parse(quote.updatedAt || quote.sentAt || "");
  if (!Number.isFinite(ts)) return 0;
  const days = Math.floor((Date.now() - ts) / 86400000);
  return days >= 3 ? days : 0;
}

function formatRowHoverTitle(quote) {
  const parts = [];
  const tq = formatTimeToQuote(quote);
  if (tq) parts.push(tq);
  const profit = computeProfitSummary(quote);
  if (profit.perSqftRate > 0) parts.push(`${formatINR(profit.perSqftRate)}/sqft`);
  if (profit.hasCostData) parts.push(`Margin: ${profit.marginPercent}%`);
  return parts.join(" · ");
}

export async function renderDashboardScreen({ view }) {
  let quotes = [];
  let search = "";
  let statusFilter = "all";
  let sortBy = "updated";

  view.innerHTML = `
    <header class="page-toolbar">
      <div class="toolbar-left">
        <h1 class="t-title">Quotes</h1>
        <span class="status-pill">${getStorageMode() === "firestore" ? "Cloud" : "Local"}</span>
      </div>
      <div class="toolbar-right">
        <input id="dash-search" class="input toolbar-search" type="search" placeholder="Search client or quote no">
        <select id="dash-sort" class="select dash-sort" aria-label="Sort by">
          <option value="updated">Updated</option>
          <option value="total">Total</option>
          <option value="client">Client</option>
        </select>
        <button id="btn-new-quote" type="button" class="btn-primary">+ New quote</button>
      </div>
    </header>
    <div class="page-content">
      <div id="dash-pipeline" class="pipeline-grid"></div>
      <div id="dash-body">${renderLoadingState("Loading quotations")}</div>
    </div>
  `;

  async function reload() {
    quotes = await listQuotations();
    renderPipeline();
    renderTable();
  }

  function renderPipeline() {
    const el = view.querySelector("#dash-pipeline");
    if (!el) return;

    const buckets = { draft: 0, sent: 0, negotiation: 0, won: 0 };
    for (const q of quotes) {
      if (buckets[q.status] !== undefined) {
        buckets[q.status] += computeTotals(q).grandTotal;
      }
    }

    el.innerHTML = ["draft", "sent", "negotiation", "won"]
      .map((st) => {
        const active = statusFilter === st;
        return `
          <button type="button" class="pipe-card card${active ? " is-active" : ""}" data-status="${st}">
            <span class="pipe-label">
              <span class="pipe-dot" style="background:${STATUS_META[st].color}"></span>
              ${STATUS_META[st].label}
            </span>
            <span class="t-emphasis num">${formatINR(buckets[st])}</span>
          </button>
        `;
      })
      .join("");

    el.querySelectorAll(".pipe-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        statusFilter = statusFilter === btn.dataset.status ? "all" : btn.dataset.status;
        renderPipeline();
        renderTable();
      });
    });
  }

  function renderTable() {
    const body = view.querySelector("#dash-body");
    if (!body) return;

    if (quotes.length === 0) {
      body.innerHTML = renderEmptyState("No quotations yet", "New quote", "btn-dash-empty-new", "outline");
      body.querySelector("#btn-dash-empty-new")?.addEventListener("click", () => openNewQuoteModal());
      return;
    }

    const qStr = search.trim().toLowerCase();
    let list = quotes.filter((q) => {
      if (statusFilter !== "all" && q.status !== statusFilter) return false;
      if (!qStr) return true;
      return (
        String(q.client?.name || "").toLowerCase().includes(qStr) ||
        String(q.quoteNo || "").toLowerCase().includes(qStr) ||
        String(q.client?.siteAddress || "").toLowerCase().includes(qStr)
      );
    });

    list = [...list].sort((a, b) => {
      if (sortBy === "total") {
        return computeTotals(b).grandTotal - computeTotals(a).grandTotal;
      }
      if (sortBy === "client") {
        return String(a.client?.name || "").localeCompare(String(b.client?.name || ""));
      }
      return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
    });

    if (list.length === 0) {
      body.innerHTML = renderEmptyState("No matching quotations");
      return;
    }

    body.innerHTML = `
      <div class="card table-card">
        <div class="dash-grid dash-head">
          <span>Client</span>
          <span>Quote no</span>
          <span>Status</span>
          <span class="num">Total</span>
          <span class="num">Updated</span>
          <span></span>
        </div>
        <div>
          ${list
            .map((q) => {
              const total = computeTotals(q).grandTotal;
              const meta = STATUS_META[q.status] || STATUS_META.draft;
              const hoverTitle = formatRowHoverTitle(q);
              const ageDays = getFollowUpAgeDays(q);
              return `
                <div class="dash-grid dash-row" data-quote-id="${escapeHtml(q.id)}" title="${escapeHtml(hoverTitle)}">
                  <div class="dash-client-cell">
                    <span class="t-emphasis truncate">${escapeHtml(q.client?.name || "Untitled")}</span>
                    ${ageDays > 0 ? `<span class="age-pill" title="Needs follow-up (${ageDays} days since update)">${ageDays}d</span>` : ""}
                  </div>
                  <span class="t-muted truncate">${escapeHtml(q.quoteNo || "Draft")}${q.version > 1 ? ` v${q.version}` : ""}</span>
                  <div class="status-select-wrap">
                    <span class="pipe-dot" style="background:${meta.color}"></span>
                    <select class="status-select" data-status-id="${escapeHtml(q.id)}" aria-label="Status">
                      ${VALID_STATUSES.map((s) => `<option value="${s}"${q.status === s ? " selected" : ""}>${STATUS_META[s].label}</option>`).join("")}
                    </select>
                  </div>
                  <span class="num t-emphasis">${formatINR(total)}</span>
                  <span class="num t-muted">${escapeHtml(formatShortDate(q.updatedAt))}</span>
                  <div class="dash-actions">
                    <button type="button" class="btn-icon dash-quick-btn dash-quick-preview" data-qid="${escapeHtml(q.id)}" title="Preview / PDF" aria-label="Preview">${ICONS.eye}</button>
                    <button type="button" class="btn-icon dash-quick-btn dash-quick-dup" data-qid="${escapeHtml(q.id)}" title="Duplicate" aria-label="Duplicate">${ICONS.copy}</button>
                    <button type="button" class="btn-icon dash-row-more" data-popover-trigger data-more-id="${escapeHtml(q.id)}" title="Actions" aria-label="Actions">${ICONS.more}</button>
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      </div>
    `;

    body.querySelectorAll(".dash-row").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest(".status-select-wrap, .dash-actions")) return;
        navigate(`#/editor/${row.dataset.quoteId}`);
      });
    });

    body.querySelectorAll(".dash-quick-preview").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        navigate(`#/preview/${btn.dataset.qid}`);
      });
    });

    body.querySelectorAll(".dash-quick-dup").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const target = quotes.find((q) => q.id === btn.dataset.qid);
        if (!target) return;
        const quoteNo = await getNextQuoteNumber();
        const copy = normalizeQuotation({
          ...JSON.parse(JSON.stringify(target)),
          id: generateId(),
          quoteNo,
          version: 1,
          parentId: null,
          revision: 0,
          status: "draft",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          sentAt: null
        });
        await saveQuotation(copy);
        showToast(`Duplicated as ${quoteNo}`, { tone: "ok" });
        await reload();
      });
    });

    body.querySelectorAll(".status-select").forEach((sel) => {
      sel.addEventListener("change", async (e) => {
        e.stopPropagation();
        const id = sel.dataset.statusId;
        const target = quotes.find((q) => q.id === id);
        if (!target) return;
        target.status = sel.value;
        if (sel.value === "sent" && !target.sentAt) {
          target.sentAt = new Date().toISOString();
        }
        target.updatedAt = new Date().toISOString();
        await saveQuotation(target);
        renderPipeline();
        renderTable();
        showToast(`Marked ${STATUS_META[sel.value].label}`, { tone: "ok", durationMs: 1600 });
      });
    });

    body.querySelectorAll(".dash-row-more").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = btn.dataset.moreId;
        const target = quotes.find((q) => q.id === id);
        if (!target) return;

        openMenuPopover(e.currentTarget, [
          { label: "Open editor", onClick: () => navigate(`#/editor/${id}`) },
          { label: "Preview / PDF", onClick: () => navigate(`#/preview/${id}`) },
          {
            label: "Duplicate",
            onClick: async () => {
              const quoteNo = await getNextQuoteNumber();
              const copy = normalizeQuotation({
                ...JSON.parse(JSON.stringify(target)),
                id: generateId(),
                quoteNo,
                version: 1,
                parentId: null,
                revision: 0,
                status: "draft",
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                sentAt: null
              });
              await saveQuotation(copy);
              showToast(`Duplicated as ${quoteNo}`, { tone: "ok" });
              await reload();
            }
          },
          { divider: true },
          {
            label: "Delete",
            danger: true,
            onClick: () => {
              openModal({
                title: "Delete quotation",
                bodyHtml: `<div>Delete <strong>${escapeHtml(target.client?.name || target.quoteNo || "this quotation")}</strong>?</div>`,
                footerHtml: `
                  <button id="del-q-cancel" type="button" class="btn-ghost">Cancel</button>
                  <button id="del-q-confirm" type="button" class="btn-primary" style="background:var(--err);border-color:var(--err)">Delete</button>
                `,
                onMount: ({ footerEl, close }) => {
                  footerEl.querySelector("#del-q-cancel")?.addEventListener("click", close);
                  footerEl.querySelector("#del-q-confirm")?.addEventListener("click", async () => {
                    await deleteQuotation(id);
                    close();
                    showToast("Quotation deleted");
                    await reload();
                  });
                }
              });
            }
          }
        ]);
      });
    });
  }

  view.querySelector("#btn-new-quote")?.addEventListener("click", () => openNewQuoteModal());
  view.querySelector("#dash-search")?.addEventListener("input", (e) => {
    search = e.target.value;
    renderTable();
  });
  view.querySelector("#dash-sort")?.addEventListener("change", (e) => {
    sortBy = e.target.value;
    renderTable();
  });

  await reload();
}
