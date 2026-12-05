/**
 * FormaQuote — Schema Normalization, Sanitization & Migrations
 * Runs on every load, import, AI apply, and before every save.
 */
import { VALID_UNITS, toSafeNumber, roundRupee, computeItemAmount, computeTotals } from "./calc.js";

export const SCHEMA_VERSION = 1;

export const VALID_STATUSES = ["draft", "sent", "negotiation", "won", "lost"];

/**
 * Generate a unique UUID v4 string.
 */
export function generateId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Escape HTML special characters so user/AI text never breaks or injects markup.
 */
export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Trim and remove control characters from text inputs.
 */
export function sanitizeText(str, maxLen = 2000) {
  if (str === null || str === undefined) return "";
  const cleaned = String(str)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

/**
 * Migrate legacy quotation shapes (v0) into v1 before normalizing.
 */
function migrateQuoteShape(raw) {
  const src = raw && typeof raw === "object" ? { ...raw } : {};
  const version = toSafeNumber(src.schemaVersion, 0);

  if (version < 1) {
    // v0 migration: flat clientName / clientPhone -> client object
    if (!src.client || typeof src.client !== "object") {
      src.client = {
        name: src.clientName || "",
        phone: src.clientPhone || "",
        email: src.clientEmail || "",
        siteAddress: src.siteAddress || "",
        propertyType: src.propertyType || "Apartment",
        bhk: src.bhk || "",
        carpetAreaSqft: toSafeNumber(src.carpetAreaSqft, 0),
        leadSource: src.leadSource || ""
      };
    }
    // v0 migration: flat gstPercent / discount -> adjustments object
    if (!src.adjustments || typeof src.adjustments !== "object") {
      src.adjustments = {
        discountType: src.discountType || "percent",
        discountValue: toSafeNumber(src.discountValue ?? src.discount, 0),
        gstEnabled: src.gstEnabled !== false,
        gstPercent: toSafeNumber(src.gstPercent, 18),
        priceTier: src.priceTier || "standard",
        extraCharges: Array.isArray(src.extraCharges) ? src.extraCharges : []
      };
    }
    // v0 migration: flat items[] without rooms[] -> wrap into one room
    if (!Array.isArray(src.rooms) && Array.isArray(src.items)) {
      src.rooms = [
        {
          id: generateId(),
          type: "custom",
          name: "General",
          items: src.items
        }
      ];
    }
  }

  return src;
}

/**
 * Normalize a single line item.
 */
export function normalizeItem(raw, seenIds = new Set(), defaultSectionId = null) {
  const src = raw && typeof raw === "object" ? raw : {};
  let id = sanitizeText(src.id, 64);
  if (!id || seenIds.has(id)) {
    id = generateId();
  }
  seenIds.add(id);

  const unit = VALID_UNITS.includes(src.unit) ? src.unit : "sqft";
  const dimsSrc = src.dims && typeof src.dims === "object" ? src.dims : {};
  const dims = {
    length: Math.max(0, toSafeNumber(dimsSrc.length ?? src.length, 0)),
    height: Math.max(0, toSafeNumber(dimsSrc.height ?? src.height, 0)),
    depth: Math.max(0, toSafeNumber(dimsSrc.depth ?? src.depth, 0))
  };

  const nos = Math.max(0, toSafeNumber(src.nos ?? src.qty, 1));
  const rate = Math.max(0, roundRupee(src.rate));
  const costRate = Math.max(0, roundRupee(src.costRate));
  const discount = Math.max(0, roundRupee(src.discount));

  const item = {
    id,
    sectionId: sanitizeText(src.sectionId, 64) || defaultSectionId || null,
    catalogId: sanitizeText(src.catalogId, 64) || null,
    title: sanitizeText(src.title, 200) || "Untitled item",
    description: sanitizeText(src.description, 2000),
    descriptionEdited: Boolean(src.descriptionEdited),
    unit,
    dims,
    nos,
    rate,
    costRate,
    rateOverridden: Boolean(src.rateOverridden),
    discount,
    amount: 0,
    isOptional: Boolean(src.isOptional),
    isFreeGift: Boolean(src.isFreeGift),
    includeInTotal: src.includeInTotal !== false,
    internalNote: sanitizeText(src.internalNote, 500),
    clientRemark: sanitizeText(src.clientRemark, 500),
    aiGenerated: Boolean(src.aiGenerated),
    needsVerify: Boolean(src.needsVerify)
  };

  item.amount = computeItemAmount(item);
  return item;
}

/**
 * Normalize a single room.
 */
export function normalizeRoom(raw, seenRoomIds = new Set(), seenItemIds = new Set()) {
  const src = raw && typeof raw === "object" ? raw : {};
  let id = sanitizeText(src.id, 64);
  if (!id || seenRoomIds.has(id)) {
    id = generateId();
  }
  seenRoomIds.add(id);

  const seenSectionIds = new Set();
  const sections = (Array.isArray(src.sections) ? src.sections : []).map((s) => {
    let secId = sanitizeText(s?.id, 64);
    if (!secId || seenSectionIds.has(secId)) secId = generateId();
    seenSectionIds.add(secId);
    return {
      id: secId,
      name: sanitizeText(s?.name, 100) || "Section",
      collapsed: Boolean(s?.collapsed)
    };
  });

  const validSecIds = new Set(sections.map((s) => s.id));
  const items = (Array.isArray(src.items) ? src.items : []).map((it) => {
    const normalized = normalizeItem(it, seenItemIds, null);
    if (normalized.sectionId && !validSecIds.has(normalized.sectionId)) {
      normalized.sectionId = null;
    }
    return normalized;
  });

  const spec = {};
  if (src.spec && typeof src.spec === "object" && !Array.isArray(src.spec)) {
    for (const [k, v] of Object.entries(src.spec)) {
      const cleanKey = sanitizeText(k, 64);
      const cleanVal = sanitizeText(v, 120);
      if (cleanKey && cleanVal) spec[cleanKey] = cleanVal;
    }
  }

  const hasLumpsum =
    src.lumpsumOverride !== null &&
    src.lumpsumOverride !== undefined &&
    src.lumpsumOverride !== "";

  return {
    id,
    type: sanitizeText(src.type, 64) || "custom",
    name: sanitizeText(src.name, 100) || "Room",
    includeInTotal: src.includeInTotal !== false,
    isAlternative: Boolean(src.isAlternative),
    isFreeGift: Boolean(src.isFreeGift),
    lumpsumOverride: hasLumpsum ? Math.max(0, roundRupee(src.lumpsumOverride)) : null,
    discount: Math.max(0, roundRupee(src.discount)),
    spec,
    sections,
    items
  };
}

/**
 * Normalize an entire quotation document.
 * Guarantees valid structure, non-NaN numbers, unique IDs, no duplicate empty rooms, and fresh totalsCache.
 */
export function normalizeQuotation(raw) {
  const src = migrateQuoteShape(raw);
  const nowIso = new Date().toISOString();

  const seenRoomIds = new Set();
  const seenItemIds = new Set();
  const rawRooms = Array.isArray(src.rooms) ? src.rooms : [];

  // Deduplicate accidental duplicate empty rooms with identical type + name
  const emptySignatures = new Set();
  const rooms = [];
  for (const r of rawRooms) {
    const norm = normalizeRoom(r, seenRoomIds, seenItemIds);
    const isEmpty = norm.items.length === 0 && !norm.isAlternative && norm.lumpsumOverride === null;
    const sig = `${norm.type.toLowerCase()}::${norm.name.toLowerCase()}`;
    if (isEmpty && emptySignatures.has(sig)) {
      continue;
    }
    if (isEmpty) emptySignatures.add(sig);
    rooms.push(norm);
  }

  const clientSrc = src.client && typeof src.client === "object" ? src.client : {};
  const adjSrc = src.adjustments && typeof src.adjustments === "object" ? src.adjustments : {};

  const extraCharges = (Array.isArray(adjSrc.extraCharges) ? adjSrc.extraCharges : [])
    .filter((c) => c && typeof c === "object")
    .map((c) => ({
      label: sanitizeText(c.label, 120) || "Extra charge",
      amount: Math.max(0, roundRupee(c.amount))
    }));

  const paymentSchedule = (Array.isArray(src.paymentSchedule) ? src.paymentSchedule : [])
    .filter((p) => p && typeof p === "object")
    .map((p) => ({
      label: sanitizeText(p.label, 160) || "Milestone",
      percent: Math.max(0, Math.min(100, toSafeNumber(p.percent, 0)))
    }));

  const quote = {
    schemaVersion: SCHEMA_VERSION,
    id: sanitizeText(src.id, 64) || generateId(),
    quoteNo: sanitizeText(src.quoteNo, 40) || "",
    version: Math.max(1, Math.round(toSafeNumber(src.version, 1))),
    parentId: sanitizeText(src.parentId, 64) || null,
    status: VALID_STATUSES.includes(src.status) ? src.status : "draft",
    revision: Math.max(0, Math.round(toSafeNumber(src.revision, 0))),
    createdAt: sanitizeText(src.createdAt, 40) || nowIso,
    updatedAt: sanitizeText(src.updatedAt, 40) || nowIso,
    sentAt: sanitizeText(src.sentAt, 40) || null,
    client: {
      name: sanitizeText(clientSrc.name, 140),
      phone: sanitizeText(clientSrc.phone, 40),
      email: sanitizeText(clientSrc.email, 140),
      siteAddress: sanitizeText(clientSrc.siteAddress, 300),
      propertyType: sanitizeText(clientSrc.propertyType, 60) || "Apartment",
      bhk: sanitizeText(clientSrc.bhk, 30),
      carpetAreaSqft: Math.max(0, toSafeNumber(clientSrc.carpetAreaSqft, 0)),
      leadSource: sanitizeText(clientSrc.leadSource, 80)
    },
    rooms,
    adjustments: {
      discountType: adjSrc.discountType === "fixed" ? "fixed" : "percent",
      discountValue: Math.max(0, toSafeNumber(adjSrc.discountValue, 0)),
      gstEnabled: adjSrc.gstEnabled !== false,
      gstPercent: Math.max(0, Math.min(100, toSafeNumber(adjSrc.gstPercent, 18))),
      priceTier: ["economy", "standard", "premium"].includes(adjSrc.priceTier)
        ? adjSrc.priceTier
        : "standard",
      extraCharges
    },
    paymentSchedule,
    terms: (Array.isArray(src.terms) ? src.terms : []).map((t) => sanitizeText(t, 400)).filter(Boolean),
    inclusions: (Array.isArray(src.inclusions) ? src.inclusions : []).map((t) => sanitizeText(t, 400)).filter(Boolean),
    exclusions: (Array.isArray(src.exclusions) ? src.exclusions : []).map((t) => sanitizeText(t, 400)).filter(Boolean),
    internalNotes: sanitizeText(src.internalNotes, 2000),
    totalsCache: null
  };

  const totals = computeTotals(quote);
  quote.totalsCache = {
    subtotal: totals.subtotal,
    discountAmount: totals.discountAmount,
    gstAmount: totals.gstAmount,
    grandTotal: totals.grandTotal
  };

  return quote;
}
