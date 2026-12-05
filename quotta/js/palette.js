/**
 * FormaQuote — Ctrl+K Command Palette (S6)
 * Recent actions first, fuzzy search across commands, rooms, and catalog items.
 * Enter on a catalog item adds it immediately and keeps the palette open.
 */
import { escapeHtml } from "./normalize.js";
import { formatINR } from "./calc.js";

const RECENT_KEY = "formaquote_palette_recent";
const MAX_RECENT = 6;

function getRecentIds() {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (_err) {
    return [];
  }
}

function recordRecentId(id) {
  try {
    const list = getRecentIds().filter((x) => x !== id);
    list.unshift(id);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
  } catch (_err) {
    // Ignore
  }
}

let paletteEl = null;

export function closeCommandPalette() {
  if (paletteEl) {
    paletteEl.remove();
    paletteEl = null;
  }
}

/**
 * Open the Ctrl+K command palette.
 * actions: [{ id, label, group, hint, keepOpen, run }]
 */
export function openCommandPalette({ actions = [], catalog = [], onAddCatalogItem }) {
  closeCommandPalette();

  const recentIds = getRecentIds();
  const allEntries = [
    ...actions.map((a) => ({ ...a, isCatalog: false })),
    ...catalog.map((c) => ({
      id: `cat:${c.id}`,
      label: `Add: ${c.title}`,
      group: "Catalog",
      hint: `${formatINR(c.defaultRate)} / ${c.unit}`,
      keepOpen: true,
      isCatalog: true,
      run: () => onAddCatalogItem && onAddCatalogItem(c)
    }))
  ];

  let query = "";
  let activeIdx = 0;

  const backdrop = document.createElement("div");
  backdrop.className = "palette-backdrop";
  backdrop.innerHTML = `
    <div class="palette-box" role="dialog" aria-modal="true" aria-label="Command palette">
      <input id="palette-input" class="palette-input" type="text" placeholder="Type a command, room, or catalog item…">
      <div id="palette-list" class="palette-list"></div>
    </div>
  `;
  document.body.appendChild(backdrop);
  paletteEl = backdrop;

  const input = backdrop.querySelector("#palette-input");
  const listEl = backdrop.querySelector("#palette-list");
  input.focus();

  function getFiltered() {
    const q = query.trim().toLowerCase();
    let list;
    if (!q) {
      const recentSet = new Set(recentIds);
      const recents = recentIds
        .map((id) => allEntries.find((e) => e.id === id))
        .filter(Boolean);
      const rest = allEntries.filter((e) => !recentSet.has(e.id)).slice(0, 18);
      list = [...recents, ...rest];
    } else {
      list = allEntries
        .filter(
          (e) =>
            e.label.toLowerCase().includes(q) ||
            (e.group || "").toLowerCase().includes(q)
        )
        .slice(0, 24);
    }
    return list;
  }

  function render() {
    const filtered = getFiltered();
    if (activeIdx >= filtered.length) activeIdx = Math.max(0, filtered.length - 1);

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="palette-empty t-muted">No matching commands</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        (item, idx) => `
        <button type="button" class="palette-item${idx === activeIdx ? " is-active" : ""}" data-idx="${idx}">
          <span class="truncate">${escapeHtml(item.label)}</span>
          <span class="palette-hint">${escapeHtml(item.hint || item.group || "")}</span>
        </button>`
      )
      .join("");

    listEl.querySelectorAll(".palette-item").forEach((btn) => {
      btn.addEventListener("click", () => execute(filtered[Number(btn.dataset.idx)]));
    });
  }

  function execute(item) {
    if (!item) return;
    recordRecentId(item.id);
    if (typeof item.run === "function") item.run();
    if (!item.keepOpen) {
      closeCommandPalette();
    } else {
      input.focus();
      input.select();
    }
  }

  input.addEventListener("input", () => {
    query = input.value;
    activeIdx = 0;
    render();
  });

  input.addEventListener("keydown", (e) => {
    const filtered = getFiltered();
    if (e.key === "Escape") {
      e.preventDefault();
      closeCommandPalette();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filtered.length) {
        activeIdx = (activeIdx + 1) % filtered.length;
        render();
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length) {
        activeIdx = (activeIdx - 1 + filtered.length) % filtered.length;
        render();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      execute(filtered[activeIdx]);
    }
  });

  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeCommandPalette();
  });

  render();
}
