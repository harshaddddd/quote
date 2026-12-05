/**
 * FormaQuote — Catalog, Spec Options & CSV Paste Import
 * Also exports renderDescription() for live spec variable substitution in the Editor.
 */
import { listCollection, saveDocument, deleteDocument } from "./db.js";
import { VALID_UNITS, roundRupee, toSafeNumber } from "./calc.js";
import { SCHEMA_VERSION, generateId, escapeHtml, sanitizeText } from "./normalize.js";
import { ROOM_TYPES, ROOM_TYPE_MAP, runIdempotentSeed } from "./seed.js";
import {
  showToast,
  openDrawer,
  closeDrawer,
  openModal,
  openMenuPopover,
  renderEmptyState,
  renderLoadingState
} from "./app.js";

const USAGE_KEY = "formaquote_cat_usage";

export function getCatalogUsageMap() {
  try {
    const raw = localStorage.getItem(USAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_err) {
    return {};
  }
}

export function recordCatalogUse(catalogId) {
  if (!catalogId) return;
  try {
    const map = getCatalogUsageMap();
    map[catalogId] = (Number(map[catalogId]) || 0) + 1;
    localStorage.setItem(USAGE_KEY, JSON.stringify(map));
  } catch (_err) {
    // Ignore storage errors
  }
}

/**
 * Resolve {variable} placeholders in a catalog descriptionTemplate using roomSpec + specOptions.
 */
export function renderDescription(template, roomSpec = {}, specOptions = []) {
  if (!template) return "";
  const optionMap = new Map();
  for (const opt of specOptions || []) {
    optionMap.set(opt.variable, opt);
  }

  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, varName) => {
    const chosen = roomSpec?.[varName];
    const opt = optionMap.get(varName);
    if (opt && Array.isArray(opt.choices) && opt.choices.length > 0) {
      const found = chosen
        ? opt.choices.find((c) => c.name === chosen)
        : opt.choices[0];
      if (found) return found.descriptionText || found.name;
    }
    return chosen || varName;
  });
}

/**
 * Parse pasted CSV or Excel TSV rows:
 * category, room, title, unit, rate, tier, description lines
 */
export function parseCatalogPaste(rawText) {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const items = [];
  const roomLookup = new Map();
  for (const rt of ROOM_TYPES) {
    roomLookup.set(rt.id.toLowerCase(), rt.id);
    roomLookup.set(rt.label.toLowerCase(), rt.id);
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sep = line.includes("\t") ? "\t" : ",";
    const cols = line.split(sep).map((c) => c.replace(/^"|"$/g, "").trim());
    if (cols.length < 3) continue;

    // Skip header row if detected
    if (i === 0 && /^category$/i.test(cols[0]) && /^title$/i.test(cols[2] || "")) {
      continue;
    }

    const category = sanitizeText(cols[0], 60) || "Woodwork";
    const roomRaw = (cols[1] || "custom").split(/[;|]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    const roomTypes = roomRaw.map((r) => roomLookup.get(r) || "custom");
    const title = sanitizeText(cols[2], 160);
    if (!title) continue;

    const unitRaw = (cols[3] || "sqft").toLowerCase();
    const unit = VALID_UNITS.includes(unitRaw) ? unitRaw : "sqft";
    const defaultRate = Math.max(0, roundRupee(toSafeNumber(cols[4], 0)));
    const tierRaw = (cols[5] || "both").toLowerCase();
    const tier = ["basic", "modular", "both"].includes(tierRaw) ? tierRaw : "both";
    const descRaw = cols.slice(6).join("\n").replace(/\\n/g, "\n");
    const descriptionTemplate = sanitizeText(descRaw, 1500);

    items.push({
      id: generateId(),
      schemaVersion: SCHEMA_VERSION,
      category,
      roomTypes: roomTypes.length ? roomTypes : ["custom"],
      title,
      unit,
      defaultRate,
      tier,
      descriptionTemplate,
      isOptionalByDefault: false,
      active: true,
      sortOrder: (i + 1) * 10,
      notes: ""
    });
  }

  return items;
}

/* ---------- Catalog Screen ---------- */

export async function renderCatalogScreen({ view }) {
  let items = [];
  let specOptions = [];
  let search = "";
  let activeRoom = "all";

  view.innerHTML = `
    <header class="page-toolbar">
      <div class="toolbar-left">
        <h1 class="t-title">Catalog</h1>
        <input id="cat-search" class="input toolbar-search" type="search" placeholder="Search catalog">
      </div>
      <div class="toolbar-right">
        <button id="btn-cat-more" type="button" class="btn-icon" data-popover-trigger title="More" aria-label="More">⋯</button>
        <button id="btn-cat-add" type="button" class="btn-primary">+ Add item</button>
      </div>
    </header>
    <div class="page-content">
      <div id="cat-chips" class="chip-bar"></div>
      <div id="cat-body">${renderLoadingState("Loading catalog")}</div>
    </div>
  `;

  async function reload() {
    const [rawItems, rawSpecs] = await Promise.all([
      listCollection("catalog"),
      listCollection("specOptions")
    ]);
    items = rawItems.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
    specOptions = rawSpecs;
    renderChips();
    renderTable();
  }

  function renderChips() {
    const bar = view.querySelector("#cat-chips");
    if (!bar) return;

    const usedRooms = new Set();
    for (const it of items) {
      for (const rt of it.roomTypes || []) usedRooms.add(rt);
    }

    const chipList = [{ id: "all", label: "All" }];
    for (const rt of ROOM_TYPES) {
      if (usedRooms.has(rt.id)) chipList.push(rt);
    }

    bar.innerHTML = chipList
      .map(
        (c) => `
        <button type="button" class="chip${activeRoom === c.id ? " is-active" : ""}" data-room="${escapeHtml(c.id)}">
          ${escapeHtml(c.label)}
        </button>`
      )
      .join("");

    bar.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeRoom = btn.dataset.room;
        renderChips();
        renderTable();
      });
    });
  }

  function renderTable() {
    const body = view.querySelector("#cat-body");
    if (!body) return;

    const q = search.trim().toLowerCase();
    const filtered = items.filter((it) => {
      if (activeRoom !== "all" && !(it.roomTypes || []).includes(activeRoom)) return false;
      if (!q) return true;
      return (
        String(it.title || "").toLowerCase().includes(q) ||
        String(it.category || "").toLowerCase().includes(q)
      );
    });

    if (items.length === 0) {
      body.innerHTML = renderEmptyState("No catalog items yet", "Seed starter catalog", "btn-cat-seed-empty", "outline");
      body.querySelector("#btn-cat-seed-empty")?.addEventListener("click", handleSeed);
      return;
    }

    if (filtered.length === 0) {
      body.innerHTML = renderEmptyState("No matching items");
      return;
    }

    body.innerHTML = `
      <div class="card table-card">
        <div class="cat-grid cat-head">
          <span>Item</span>
          <span>Category</span>
          <span>Unit</span>
          <span class="num">Rate (₹)</span>
          <span></span>
        </div>
        <div id="cat-rows">
          ${filtered
            .map(
              (it) => `
            <div class="cat-grid cat-row" data-id="${escapeHtml(it.id)}">
              <input class="cell-input cat-title-input" type="text" value="${escapeHtml(it.title)}" title="${escapeHtml(it.title)}">
              <span class="truncate t-muted" title="${escapeHtml(it.category)}">${escapeHtml(it.category)}</span>
              <select class="cell-select cat-unit-select" aria-label="Unit">
                ${VALID_UNITS.map((u) => `<option value="${u}"${it.unit === u ? " selected" : ""}>${u}</option>`).join("")}
              </select>
              <input class="cell-input num cat-rate-input" type="number" min="0" step="1" value="${roundRupee(it.defaultRate)}">
              <button type="button" class="btn-icon cat-row-more" data-popover-trigger title="Actions" aria-label="Actions">⋯</button>
            </div>`
            )
            .join("")}
        </div>
      </div>
    `;

    body.querySelectorAll(".cat-row").forEach((row) => {
      const id = row.dataset.id;
      const item = items.find((x) => x.id === id);
      if (!item) return;

      const titleInp = row.querySelector(".cat-title-input");
      const unitSel = row.querySelector(".cat-unit-select");
      const rateInp = row.querySelector(".cat-rate-input");

      async function saveInline() {
        const nextTitle = sanitizeText(titleInp.value, 160);
        if (!nextTitle) {
          titleInp.value = item.title;
          return;
        }
        const nextRate = Math.max(0, roundRupee(toSafeNumber(rateInp.value, item.defaultRate)));
        const nextUnit = VALID_UNITS.includes(unitSel.value) ? unitSel.value : item.unit;

        if (nextTitle === item.title && nextRate === item.defaultRate && nextUnit === item.unit) {
          return;
        }
        item.title = nextTitle;
        item.defaultRate = nextRate;
        item.unit = nextUnit;
        rateInp.value = nextRate;
        await saveDocument("catalog", item.id, item);
        showToast("Saved", { tone: "ok", durationMs: 1600 });
      }

      titleInp?.addEventListener("blur", saveInline);
      unitSel?.addEventListener("change", saveInline);
      rateInp?.addEventListener("blur", saveInline);

      row.querySelector(".cat-row-more")?.addEventListener("click", (e) => {
        e.stopPropagation();
        openMenuPopover(e.currentTarget, [
          { label: "Edit details", onClick: () => openItemDrawer(item) },
          {
            label: "Duplicate",
            onClick: async () => {
              const copy = { ...item, id: generateId(), title: `${item.title} (Copy)` };
              await saveDocument("catalog", copy.id, copy);
              showToast("Duplicated", { tone: "ok" });
              await reload();
            }
          },
          { divider: true },
          {
            label: "Delete",
            danger: true,
            onClick: async () => {
              await deleteDocument("catalog", item.id);
              showToast("Deleted");
              await reload();
            }
          }
        ]);
      });
    });
  }

  function openItemDrawer(existing = null) {
    const isNew = !existing;
    const item = existing
      ? { ...existing }
      : {
          id: generateId(),
          category: "Woodwork",
          roomTypes: activeRoom !== "all" ? [activeRoom] : ["kitchen"],
          title: "",
          unit: "sqft",
          defaultRate: 0,
          tier: "both",
          descriptionTemplate: "- Carcass: {carcass}\n- Shutter: {shutter}\n- Hardware: {hardware}",
          isOptionalByDefault: false,
          active: true,
          sortOrder: (items.length + 1) * 10
        };

    openDrawer({
      title: isNew ? "Add catalog item" : "Edit catalog item",
      bodyHtml: `
        <form id="cat-item-form" class="form-stack">
          <div class="field">
            <label class="field-label" for="ci-title">Title</label>
            <input id="ci-title" class="input" type="text" required value="${escapeHtml(item.title)}">
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label class="field-label" for="ci-cat">Category</label>
              <input id="ci-cat" class="input" type="text" value="${escapeHtml(item.category)}">
            </div>
            <div class="field">
              <label class="field-label" for="ci-tier">Tier</label>
              <select id="ci-tier" class="select">
                <option value="both"${item.tier === "both" ? " selected" : ""}>Both</option>
                <option value="basic"${item.tier === "basic" ? " selected" : ""}>Basic</option>
                <option value="modular"${item.tier === "modular" ? " selected" : ""}>Modular</option>
              </select>
            </div>
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label class="field-label" for="ci-rate">Selling Rate (₹)</label>
              <input id="ci-rate" class="input num" type="number" min="0" step="1" value="${roundRupee(item.defaultRate)}">
            </div>
            <div class="field">
              <label class="field-label" for="ci-cost">Internal Cost (₹)</label>
              <input id="ci-cost" class="input num" type="number" min="0" step="1" value="${roundRupee(item.costRate)}">
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="ci-unit">Unit</label>
            <select id="ci-unit" class="select">
              ${VALID_UNITS.map((u) => `<option value="${u}"${item.unit === u ? " selected" : ""}>${u}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <span class="field-label">Rooms</span>
            <div class="checkbox-grid">
              ${ROOM_TYPES.map((rt) => `
                <label class="check-item">
                  <input type="checkbox" name="roomTypes" value="${rt.id}"${(item.roomTypes || []).includes(rt.id) ? " checked" : ""}>
                  <span>${escapeHtml(rt.label)}</span>
                </label>`).join("")}
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="ci-desc">Description bullets</label>
            <textarea id="ci-desc" class="textarea" rows="5">${escapeHtml(item.descriptionTemplate)}</textarea>
          </div>
          <label class="check-item">
            <input id="ci-opt" type="checkbox"${item.isOptionalByDefault ? " checked" : ""}>
            <span>Optional by default</span>
          </label>
        </form>
      `,
      footerHtml: `
        <button id="btn-ci-cancel" type="button" class="btn-ghost">Cancel</button>
        <button id="btn-ci-save" type="button" class="btn-primary">Save</button>
      `,
      onMount: ({ bodyEl, footerEl, close }) => {
        footerEl.querySelector("#btn-ci-cancel")?.addEventListener("click", close);
        footerEl.querySelector("#btn-ci-save")?.addEventListener("click", async () => {
          const title = sanitizeText(bodyEl.querySelector("#ci-title")?.value, 160);
          if (!title) {
            bodyEl.querySelector("#ci-title")?.classList.add("is-invalid");
            return;
          }
          const checkedRooms = Array.from(bodyEl.querySelectorAll('input[name="roomTypes"]:checked')).map((el) => el.value);
          const payload = {
            ...item,
            title,
            category: sanitizeText(bodyEl.querySelector("#ci-cat")?.value, 60) || "Woodwork",
            tier: bodyEl.querySelector("#ci-tier")?.value || "both",
            unit: bodyEl.querySelector("#ci-unit")?.value || "sqft",
            defaultRate: Math.max(0, roundRupee(toSafeNumber(bodyEl.querySelector("#ci-rate")?.value, 0))),
            costRate: Math.max(0, roundRupee(toSafeNumber(bodyEl.querySelector("#ci-cost")?.value, 0))),
            roomTypes: checkedRooms.length ? checkedRooms : ["custom"],
            descriptionTemplate: sanitizeText(bodyEl.querySelector("#ci-desc")?.value, 1500),
            isOptionalByDefault: Boolean(bodyEl.querySelector("#ci-opt")?.checked)
          };
          await saveDocument("catalog", payload.id, payload);
          close();
          showToast("Saved", { tone: "ok" });
          await reload();
        });
      }
    });
  }

  function openCsvImportModal() {
    openModal({
      title: "Import CSV / Excel",
      bodyHtml: `
        <div class="field">
          <label class="field-label" for="csv-paste">Category, Room, Title, Unit, Rate, Tier, Description</label>
          <textarea id="csv-paste" class="textarea" rows="8" placeholder="Woodwork, kitchen, Base Unit, sqft, 1850, both, - 18mm BWP Ply"></textarea>
        </div>
        <div id="csv-count" class="t-muted">0 items detected</div>
      `,
      footerHtml: `
        <button id="btn-csv-cancel" type="button" class="btn-ghost">Cancel</button>
        <button id="btn-csv-import" type="button" class="btn-primary">Import</button>
      `,
      onMount: ({ bodyEl, footerEl, close }) => {
        const ta = bodyEl.querySelector("#csv-paste");
        const countEl = bodyEl.querySelector("#csv-count");
        ta?.addEventListener("input", () => {
          const parsed = parseCatalogPaste(ta.value);
          countEl.textContent = `${parsed.length} items detected`;
        });
        footerEl.querySelector("#btn-csv-cancel")?.addEventListener("click", close);
        footerEl.querySelector("#btn-csv-import")?.addEventListener("click", async () => {
          const parsed = parseCatalogPaste(ta?.value || "");
          if (parsed.length === 0) {
            showToast("No valid rows found", { tone: "err" });
            return;
          }
          for (const rec of parsed) {
            await saveDocument("catalog", rec.id, rec);
          }
          close();
          showToast(`Imported ${parsed.length} items`, { tone: "ok" });
          await reload();
        });
      }
    });
  }

  function openSpecOptionsDrawer() {
    openDrawer({
      title: "Spec options",
      bodyHtml: specOptions.length
        ? `<div class="form-stack">${specOptions
            .map(
              (opt) => `
            <div class="card spec-card" data-spec-id="${escapeHtml(opt.id)}">
              <div class="spec-card-head">
                <span class="t-emphasis">${escapeHtml(opt.label)}</span>
                <span class="t-muted">{${escapeHtml(opt.variable)}}</span>
              </div>
              <div class="spec-choice-list">
                ${(opt.choices || [])
                  .map(
                    (c, idx) => `
                  <div class="spec-choice-row">
                    <input class="input" data-field="name" data-idx="${idx}" value="${escapeHtml(c.name)}">
                    <input class="input num" data-field="pct" data-idx="${idx}" type="number" step="1" value="${toSafeNumber(c.rateAdjustPercent, 0)}" title="% adjust">
                  </div>`
                  )
                  .join("")}
              </div>
            </div>`
            )
            .join("")}</div>`
        : renderEmptyState("No spec options yet", "Seed starter data", "btn-seed-specs", "outline"),
      footerHtml: specOptions.length
        ? `<button id="btn-spec-save" type="button" class="btn-primary">Save</button>`
        : "",
      onMount: ({ bodyEl, footerEl, close }) => {
        bodyEl.querySelector("#btn-seed-specs")?.addEventListener("click", async () => {
          close();
          await handleSeed();
        });
        footerEl.querySelector("#btn-spec-save")?.addEventListener("click", async () => {
          for (const card of bodyEl.querySelectorAll(".spec-card")) {
            const spec = specOptions.find((s) => s.id === card.dataset.specId);
            if (!spec) continue;
            spec.choices.forEach((c, idx) => {
              const nameEl = card.querySelector(`input[data-field="name"][data-idx="${idx}"]`);
              const pctEl = card.querySelector(`input[data-field="pct"][data-idx="${idx}"]`);
              if (nameEl) c.name = sanitizeText(nameEl.value, 80) || c.name;
              if (pctEl) c.rateAdjustPercent = toSafeNumber(pctEl.value, 0);
            });
            await saveDocument("specOptions", spec.id, spec);
          }
          close();
          showToast("Spec options saved", { tone: "ok" });
        });
      }
    });
  }

  async function handleSeed() {
    const res = await runIdempotentSeed();
    showToast(`Added ${res.totalCreated} starter records`, { tone: "ok" });
    await reload();
  }

  view.querySelector("#cat-search")?.addEventListener("input", (e) => {
    search = e.target.value;
    renderTable();
  });

  view.querySelector("#btn-cat-add")?.addEventListener("click", () => openItemDrawer(null));
  view.querySelector("#btn-cat-more")?.addEventListener("click", (e) => {
    e.stopPropagation();
    openMenuPopover(e.currentTarget, [
      { label: "Import CSV / Excel", onClick: openCsvImportModal },
      { label: "Spec options", onClick: openSpecOptionsDrawer },
      { divider: true },
      { label: "Seed starter data", onClick: handleSeed }
    ]);
  });

  await reload();
}
