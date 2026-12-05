/**
 * FormaQuote — Pure Calculation Engine (Zero DOM / Zero Side Effects)
 * Single source of truth for unit parsing, integer-paise money math,
 * computeTotals(quote), Indian currency formatting, and amount in words.
 */

export const VALID_UNITS = ["sqft", "rft", "nos", "lumpsum", "sqm", "set"];

export const PRICE_TIER_MULTIPLIERS = {
  economy: 0.85,
  standard: 1.0,
  premium: 1.25
};

/**
 * Safe finite number coercion.
 */
export function toSafeNumber(val, fallback = 0) {
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : fallback;
  }
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val.trim().replace(/,/g, ""));
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

/**
 * Clamp a number into [min, max].
 */
export function clamp(n, min, max) {
  const safe = toSafeNumber(n, min);
  return Math.min(Math.max(safe, min), max);
}

/**
 * Round to whole rupee using integer paise to avoid float drift.
 */
export function roundRupee(amount) {
  const safe = toSafeNumber(amount, 0);
  const paise = Math.round(safe * 100);
  return Math.round(paise / 100);
}

/**
 * Round to fixed decimals cleanly.
 */
export function roundDec(val, decimals = 2) {
  const safe = toSafeNumber(val, 0);
  const factor = Math.pow(10, decimals);
  return Math.round((safe + Number.EPSILON) * factor) / factor;
}

/**
 * Format number with Indian digit grouping (e.g. 12,34,567).
 */
export function formatINR(amount, withSymbol = true) {
  const rounded = roundRupee(amount);
  const neg = rounded < 0;
  const abs = Math.abs(rounded);
  const s = String(abs);
  let grouped = s;
  if (s.length > 3) {
    const last3 = s.slice(-3);
    const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    grouped = `${rest},${last3}`;
  }
  const prefix = neg ? "-" : "";
  return withSymbol ? `${prefix}₹${grouped}` : `${prefix}${grouped}`;
}

/**
 * Parse a single length expression into feet.
 * Accepts: "10.5", "10'6\"", "10'6", "10ft 6in", "10 ft", "6in", "3200mm", "320cm", "3.2m".
 */
export function parseLengthFeet(input, defaultUnit = "ft") {
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) {
      return { ok: false, error: "Invalid number" };
    }
    return { ok: true, feet: roundDec(input, 4) };
  }

  const raw = String(input ?? "")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .trim()
    .toLowerCase();
  if (!raw) {
    return { ok: false, error: "Empty" };
  }

  // Feet + inches: 10'6", 10' 6, 10ft 6in, 10 ft 6.5 in
  const ftInMatch = raw.match(
    /^(\d+(?:\.\d+)?)\s*(?:'|ft|feet)\s*(\d+(?:\.\d+)?)?\s*(?:"|''|in|inch|inches)?$/
  );
  if (ftInMatch) {
    const ft = Number(ftInMatch[1]);
    const inches = ftInMatch[2] !== undefined ? Number(ftInMatch[2]) : 0;
    if (inches >= 1200 || !Number.isFinite(ft) || !Number.isFinite(inches)) {
      return { ok: false, error: "Invalid feet/inches" };
    }
    return { ok: true, feet: roundDec(ft + inches / 12, 4) };
  }

  // Inches only: 18", 18in
  const inMatch = raw.match(/^(\d+(?:\.\d+)?)\s*(?:"|''|in|inch|inches)$/);
  if (inMatch) {
    return { ok: true, feet: roundDec(Number(inMatch[1]) / 12, 4) };
  }

  // Millimeters: 3200mm
  const mmMatch = raw.match(/^(\d+(?:\.\d+)?)\s*mm$/);
  if (mmMatch) {
    return { ok: true, feet: roundDec(Number(mmMatch[1]) / 304.8, 4) };
  }

  // Centimeters: 320cm
  const cmMatch = raw.match(/^(\d+(?:\.\d+)?)\s*cm$/);
  if (cmMatch) {
    return { ok: true, feet: roundDec(Number(cmMatch[1]) / 30.48, 4) };
  }

  // Meters: 3.2m
  const mMatch = raw.match(/^(\d+(?:\.\d+)?)\s*m$/);
  if (mMatch) {
    return { ok: true, feet: roundDec(Number(mMatch[1]) / 0.3048, 4) };
  }

  // Plain decimal number: inherit defaultUnit
  const plainMatch = raw.match(/^(\d+(?:\.\d+)?)$/);
  if (plainMatch) {
    const val = Number(plainMatch[1]);
    if (defaultUnit === "mm") return { ok: true, feet: roundDec(val / 304.8, 4) };
    if (defaultUnit === "cm") return { ok: true, feet: roundDec(val / 30.48, 4) };
    if (defaultUnit === "m") return { ok: true, feet: roundDec(val / 0.3048, 4) };
    return { ok: true, feet: roundDec(val, 4) };
  }

  return { ok: false, error: "Unrecognized measurement" };
}

/**
 * Evaluate a safe additive length expression like "10'6 + 8'" or "12 + 8 - 3" or "3200 + 1800mm".
 * No eval() used. Returns { ok: true, feet } or { ok: false, error }.
 */
export function parseLengthExpression(input, defaultUnit = "ft") {
  const raw = String(input ?? "").trim();
  if (!raw) return { ok: false, error: "Empty" };

  // Fast path: no + or - operators
  if (!/[+-]/.test(raw)) {
    return parseLengthFeet(raw, defaultUnit);
  }

  let exprUnit = defaultUnit;
  if (/mm\s*$/i.test(raw)) exprUnit = "mm";
  else if (/cm\s*$/i.test(raw)) exprUnit = "cm";
  else if (/\bm\s*$/i.test(raw) && !/mm\s*$/i.test(raw)) exprUnit = "m";

  const tokens = raw.match(/[+-]?\s*[^+-]+/g);
  if (!tokens || tokens.length === 0) return { ok: false, error: "Invalid expression" };

  let totalFeet = 0;
  for (const tok of tokens) {
    const trimmed = tok.trim();
    if (!trimmed) continue;
    const sign = trimmed.startsWith("-") ? -1 : 1;
    const body = trimmed.replace(/^[+-]\s*/, "").trim();
    if (!body) return { ok: false, error: "Invalid operator" };
    const parsed = parseLengthFeet(body, exprUnit);
    if (!parsed.ok) return parsed;
    totalFeet += sign * parsed.feet;
  }

  if (!Number.isFinite(totalFeet) || totalFeet < 0) {
    return { ok: false, error: "Negative measurement" };
  }
  return { ok: true, feet: roundDec(totalFeet, 4) };
}

/**
 * Parse a combined size string such as "10'6 x 7", "10'6 + 8' x 2.75", "3200 x 2100mm", "10.5", "8 x 7 x 2".
 * Returns { ok: true, length, height, depth } in feet.
 */
export function parseSizeInput(input, unit = "sqft") {
  const raw = String(input ?? "").trim();
  if (!raw) {
    return { ok: true, length: 0, height: 0, depth: 0 };
  }

  // Detect trailing metric unit shared across dimensions (e.g. "3200 x 2100mm")
  let inheritedUnit = "ft";
  if (/mm\s*$/i.test(raw)) inheritedUnit = "mm";
  else if (/cm\s*$/i.test(raw)) inheritedUnit = "cm";
  else if (/\bm\s*$/i.test(raw) && !/mm\s*$/i.test(raw)) inheritedUnit = "m";

  const parts = raw.split(/\s*[x×*]\s*/i).filter(Boolean);
  if (parts.length === 0 || parts.length > 3) {
    return { ok: false, error: "Use L or L x H or L x H x D" };
  }

  const parsed = parts.map((part) => parseLengthExpression(part, inheritedUnit));
  if (parsed.some((p) => !p.ok)) {
    return { ok: false, error: "Invalid measurement" };
  }

  if (parsed.length === 1) {
    const val = parsed[0].feet;
    if (unit === "sqft" || unit === "sqm") {
      return { ok: true, length: val, height: 1, depth: 0 };
    }
    return { ok: true, length: val, height: 0, depth: 0 };
  }

  return {
    ok: true,
    length: parsed[0].feet,
    height: parsed[1].feet,
    depth: parsed[2] ? parsed[2].feet : 0
  };
}

/**
 * Format stored feet dims back into a concise string for the Size cell.
 */
export function formatDims(dims, unit = "sqft") {
  const l = toSafeNumber(dims?.length, 0);
  const h = toSafeNumber(dims?.height, 0);
  const d = toSafeNumber(dims?.depth, 0);
  if (unit === "nos" || unit === "set" || unit === "lumpsum") {
    return l > 0 && h > 0 ? `${roundDec(l, 2)} × ${roundDec(h, 2)}` : "";
  }
  if (unit === "rft") {
    return l > 0 ? `${roundDec(l, 2)}` : "";
  }
  if (l === 0 && h === 0) return "";
  if (d > 0) return `${roundDec(l, 2)} × ${roundDec(h, 2)} × ${roundDec(d, 2)}`;
  if (h === 1 && l > 0) return `${roundDec(l, 2)}`;
  return `${roundDec(l, 2)} × ${roundDec(h, 2)}`;
}

/**
 * Compute unit-aware total quantity for a line item.
 */
export function computeItemQuantity(item) {
  const unit = VALID_UNITS.includes(item?.unit) ? item.unit : "sqft";
  const length = Math.max(0, toSafeNumber(item?.dims?.length, 0));
  const height = Math.max(0, toSafeNumber(item?.dims?.height, 0));
  const nos = Math.max(0, toSafeNumber(item?.nos, 1));

  if (unit === "sqft") {
    return roundDec(length * height * nos, 2);
  }
  if (unit === "sqm") {
    return roundDec(length * height * 0.09290304 * nos, 2);
  }
  if (unit === "rft") {
    return roundDec(length * nos, 2);
  }
  // nos, set, lumpsum
  return roundDec(nos, 2);
}

/**
 * Compute effective rate for an item given catalog base rate, room spec selections, and tier.
 * Every spec adjustment rounds to whole rupees so odd decimals never appear.
 */
export function computeItemRate(item, catalogItem, roomSpec = {}, specOptions = [], priceTier = "standard") {
  const baseRate = roundRupee(
    catalogItem ? toSafeNumber(catalogItem.defaultRate, 0) : toSafeNumber(item?.rate, 0)
  );
  const adjustments = [];
  let running = baseRate;

  if (catalogItem && Array.isArray(specOptions) && roomSpec) {
    for (const opt of specOptions) {
      const chosenName = roomSpec[opt.variable];
      if (!chosenName || !Array.isArray(opt.choices)) continue;
      const choice = opt.choices.find((c) => c.name === chosenName);
      if (!choice) continue;

      let delta = 0;
      const pct = toSafeNumber(choice.rateAdjustPercent, 0);
      const perUnit = toSafeNumber(choice.rateAdjustPerUnit, 0);
      if (pct !== 0) {
        delta += roundRupee((baseRate * pct) / 100);
      }
      if (perUnit !== 0) {
        delta += roundRupee(perUnit);
      }
      if (delta !== 0) {
        adjustments.push({ label: choice.name, delta });
        running += delta;
      }
    }
  }

  const tierMult = PRICE_TIER_MULTIPLIERS[priceTier] ?? 1.0;
  if (tierMult !== 1.0 && catalogItem) {
    const tierDelta = roundRupee(running * (tierMult - 1));
    if (tierDelta !== 0) {
      adjustments.push({ label: priceTier, delta: tierDelta });
      running += tierDelta;
    }
  }

  const computedRate = Math.max(0, roundRupee(running));
  const finalRate = item?.rateOverridden
    ? Math.max(0, roundRupee(item.rate))
    : computedRate;

  return {
    baseRate,
    adjustments,
    computedRate,
    effectiveRate: finalRate,
    isAdjusted: adjustments.length > 0 || Boolean(item?.rateOverridden)
  };
}

/**
 * Compute a single line item's rounded rupee amount.
 */
export function computeItemAmount(item) {
  const qty = computeItemQuantity(item);
  const rate = Math.max(0, roundRupee(item?.rate));
  const gross = roundRupee(qty * rate);
  const discount = Math.max(0, roundRupee(item?.discount));
  return Math.max(0, gross - discount);
}

/**
 * Single source of truth for all quotation totals.
 * Rounding rule:
 * 1. Round each line amount to whole rupee.
 * 2. Sum into section & room subtotals (respecting lumpsum override, optional, alternative).
 * 3. Apply overall discount (percent or fixed).
 * 4. Add extra charges.
 * 5. Compute GST on discounted subtotal + extra charges, round once for grand total.
 */
export function computeTotals(quote) {
  const rooms = Array.isArray(quote?.rooms) ? quote.rooms : [];
  const adj = quote?.adjustments || {};

  let subtotal = 0;
  let optionalTotal = 0;
  let freeGiftsTotal = 0;
  const roomTotals = {};
  const sectionTotals = {};
  const alternatives = [];

  for (const room of rooms) {
    const items = Array.isArray(room?.items) ? room.items : [];
    let roomIncludedSum = 0;
    let roomOptionalSum = 0;

    for (const item of items) {
      const amt = computeItemAmount(item);
      const secId = item?.sectionId || "_default";
      const secKey = `${room.id}:${secId}`;
      if (sectionTotals[secKey] === undefined) {
        sectionTotals[secKey] = 0;
      }

      const counted = !item?.isOptional && item?.includeInTotal !== false;
      if (counted) {
        if (item?.isFreeGift && !room?.isFreeGift) {
          freeGiftsTotal += amt;
        } else {
          roomIncludedSum += amt;
          sectionTotals[secKey] += amt;
        }
      } else {
        roomOptionalSum += amt;
      }
    }

    const hasOverride =
      room?.lumpsumOverride !== null &&
      room?.lumpsumOverride !== undefined &&
      room?.lumpsumOverride !== "";
    const rawRoomTotal = hasOverride
      ? Math.max(0, roundRupee(room.lumpsumOverride))
      : roomIncludedSum;

    const roomDiscount = Math.max(0, roundRupee(room?.discount));
    const finalRoomTotal = Math.max(0, rawRoomTotal - roomDiscount);

    roomTotals[room.id] = {
      itemSum: roomIncludedSum,
      optionalSum: roomOptionalSum,
      discount: roomDiscount,
      total: finalRoomTotal,
      isAlternative: Boolean(room?.isAlternative),
      isFreeGift: Boolean(room?.isFreeGift),
      includeInTotal: room?.includeInTotal !== false
    };

    optionalTotal += roomOptionalSum;

    if (room?.isFreeGift) {
      freeGiftsTotal += finalRoomTotal;
    } else if (room?.isAlternative || room?.includeInTotal === false) {
      alternatives.push({
        roomId: room.id,
        name: room.name || "Alternative",
        total: finalRoomTotal
      });
    } else {
      subtotal += finalRoomTotal;
    }
  }

  // Overall discount
  const discountType = adj.discountType === "fixed" ? "fixed" : "percent";
  const discountValue = Math.max(0, toSafeNumber(adj.discountValue, 0));
  let discountAmount = 0;
  if (discountType === "percent") {
    const pct = clamp(discountValue, 0, 100);
    discountAmount = roundRupee((subtotal * pct) / 100);
  } else {
    discountAmount = Math.min(subtotal, roundRupee(discountValue));
  }

  const afterDiscount = Math.max(0, subtotal - discountAmount);

  // Extra charges
  const extraCharges = Array.isArray(adj.extraCharges) ? adj.extraCharges : [];
  let extraChargesTotal = 0;
  for (const ch of extraCharges) {
    extraChargesTotal += Math.max(0, roundRupee(ch?.amount));
  }

  const taxableTotal = afterDiscount + extraChargesTotal;

  // GST
  const gstEnabled = adj.gstEnabled !== false;
  const gstPercent = clamp(toSafeNumber(adj.gstPercent, 18), 0, 100);
  const gstAmount = gstEnabled ? roundRupee((taxableTotal * gstPercent) / 100) : 0;

  const grandTotal = roundRupee(taxableTotal + gstAmount);
  const alternativeTotal = alternatives.reduce((acc, a) => acc + a.total, 0);
  const grossWithGifts = subtotal + freeGiftsTotal;
  const totalSavings = freeGiftsTotal + discountAmount;

  return {
    subtotal,
    freeGiftsTotal,
    grossWithGifts,
    totalSavings,
    discountType,
    discountValue,
    discountAmount,
    afterDiscount,
    extraChargesTotal,
    taxableTotal,
    gstEnabled,
    gstPercent,
    gstAmount,
    grandTotal,
    optionalTotal,
    alternativeTotal,
    alternatives,
    roomTotals,
    sectionTotals
  };
}

/**
 * Internal-only profit margin and ₹/sqft calculator (never shown on client PDF).
 */
export function computeProfitSummary(quote) {
  const totals = computeTotals(quote);
  const rooms = Array.isArray(quote?.rooms) ? quote.rooms : [];
  let totalCost = 0;

  for (const room of rooms) {
    if (room?.isAlternative || room?.includeInTotal === false) continue;
    for (const item of room?.items || []) {
      if (item?.isOptional || item?.includeInTotal === false) continue;
      const costRate = Math.max(0, roundRupee(item?.costRate));
      if (costRate > 0) {
        totalCost += roundRupee(computeItemQuantity(item) * costRate);
      }
    }
  }

  const netRevenue = totals.taxableTotal;
  const netProfit = netRevenue - totalCost;
  const marginPercent = netRevenue > 0 ? roundDec((netProfit / netRevenue) * 100, 1) : 0;
  const carpetArea = Math.max(0, toSafeNumber(quote?.client?.carpetAreaSqft, 0));
  const perSqftRate = carpetArea > 0 ? roundRupee(totals.grandTotal / carpetArea) : 0;

  return {
    netRevenue,
    totalCost,
    netProfit,
    marginPercent,
    hasCostData: totalCost > 0,
    carpetArea,
    perSqftRate
  };
}

/**
 * Pre-send smart audit: catches ₹0 rates, 0 qty, unverified AI items, and payment schedule != 100%.
 */
export function auditQuotation(quote) {
  const warnings = [];
  const rooms = Array.isArray(quote?.rooms) ? quote.rooms : [];

  for (const room of rooms) {
    if (room?.isAlternative || room?.includeInTotal === false) continue;
    for (const item of room?.items || []) {
      if (item?.isOptional || item?.includeInTotal === false) continue;
      const qty = computeItemQuantity(item);
      const isFree = Boolean(room?.isFreeGift || item?.isFreeGift || /\bfree\b/i.test(item?.title || ""));

      if (qty === 0) {
        warnings.push({
          kind: "zero_qty",
          roomId: room.id,
          itemId: item.id,
          unit: item.unit,
          roomName: room.name || "Room",
          itemTitle: item.title || "Item",
          message: `${room.name}: "${item.title}" has 0 ${item.unit}`
        });
      }
      if (!isFree && roundRupee(item?.rate) === 0) {
        warnings.push({
          kind: "zero_rate",
          roomId: room.id,
          itemId: item.id,
          unit: item.unit,
          roomName: room.name || "Room",
          itemTitle: item.title || "Item",
          message: `${room.name}: "${item.title}" has ₹0 rate`
        });
      }
      if (item?.needsVerify) {
        warnings.push({
          kind: "needs_verify",
          roomId: room.id,
          itemId: item.id,
          unit: item.unit,
          roomName: room.name || "Room",
          itemTitle: item.title || "Item",
          message: `${room.name}: "${item.title}" needs site/rate verification`
        });
      }
    }
  }

  const schedule = Array.isArray(quote?.paymentSchedule) ? quote.paymentSchedule : [];
  if (schedule.length > 0) {
    const pctSum = roundDec(
      schedule.reduce((acc, p) => acc + toSafeNumber(p?.percent, 0), 0),
      1
    );
    if (pctSum !== 100) {
      warnings.push({
        kind: "payment_schedule",
        roomName: "Payment",
        itemTitle: "Payment schedule",
        message: `Payment schedule totals ${pctSum}% (should be 100%)`
      });
    }
  }

  return {
    ok: warnings.length === 0,
    warnings
  };
}

/**
 * Convert a whole-rupee integer into Indian numbering words (Lakh, Crore).
 */
export function amountInWordsINR(amount) {
  const n = Math.abs(roundRupee(amount));
  if (n === 0) return "Rupees Zero Only";

  const ones = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
    "Seventeen", "Eighteen", "Nineteen"
  ];
  const tens = [
    "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"
  ];

  function twoDigits(num) {
    if (num === 0) return "";
    if (num < 20) return ones[num];
    const t = Math.floor(num / 10);
    const o = num % 10;
    return o ? `${tens[t]} ${ones[o]}` : tens[t];
  }

  function threeDigits(num) {
    const h = Math.floor(num / 100);
    const rem = num % 100;
    const parts = [];
    if (h > 0) parts.push(`${ones[h]} Hundred`);
    if (rem > 0) parts.push(twoDigits(rem));
    return parts.join(" ");
  }

  const parts = [];
  const crores = Math.floor(n / 10000000);
  const lakhs = Math.floor((n % 10000000) / 100000);
  const thousands = Math.floor((n % 100000) / 1000);
  const hundreds = n % 1000;

  if (crores > 0) {
    parts.push(`${crores >= 100 ? threeDigits(crores) : twoDigits(crores)} Crore`);
  }
  if (lakhs > 0) {
    parts.push(`${twoDigits(lakhs)} Lakh`);
  }
  if (thousands > 0) {
    parts.push(`${twoDigits(thousands)} Thousand`);
  }
  if (hundreds > 0) {
    parts.push(threeDigits(hundreds));
  }

  const sign = roundRupee(amount) < 0 ? "Minus " : "";
  return `${sign}Rupees ${parts.join(" ")} Only`;
}

/**
 * Parse a single NDJSON line from AI streaming output safely.
 * Returns { ok: true, value } or { ok: false, skipped: true }.
 */
export function parseNDJSONLine(rawLine) {
  if (typeof rawLine !== "string") return { ok: false, skipped: true };
  let line = rawLine.trim();
  if (!line || line.startsWith("```")) return { ok: false, skipped: false };

  // Strip optional trailing comma if model emitted array-like commas
  if (line.endsWith(",")) {
    line = line.slice(0, -1).trim();
  }
  if (!line.startsWith("{") || !line.endsWith("}")) {
    return { ok: false, skipped: true };
  }

  try {
    const obj = JSON.parse(line);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return { ok: false, skipped: true };
    }
    return { ok: true, value: obj };
  } catch (_err) {
    return { ok: false, skipped: true };
  }
}
