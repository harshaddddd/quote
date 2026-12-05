/**
 * FormaQuote — Fast Streaming Gemini AI Assistant (S9)
 * Direct browser calls to Gemini REST API (SSE streaming + compact NDJSON).
 * Supports 2-stage parallel per-room drafting, single-room edits, early floor plan
 * image downscaling (< 500 KB, never persisted), and pre-apply history snapshots.
 */
import {
  formatINR,
  clamp,
  toSafeNumber,
  computeItemRate,
  computeItemAmount,
  parseNDJSONLine
} from "./calc.js";
import {
  generateId,
  escapeHtml,
  sanitizeText,
  normalizeItem,
  normalizeRoom
} from "./normalize.js";
import { saveHistorySnapshot } from "./db.js";
import { quoteStore } from "./store.js";
import { ROOM_TYPES, ROOM_TYPE_MAP } from "./seed.js";
import { renderDescription } from "./catalog.js";
import {
  getGeminiConfig,
  showToast,
  openDrawer,
  openModal
} from "./app.js";

const MAX_CONCURRENT_ROOMS = 4;

const ROOM_KEYWORDS = [
  { id: "kitchen", re: /\b(kitchen|pantry|tandem|hob|chimney|sink|countertop)\b/i },
  { id: "master_bedroom", re: /\b(master\s*bed|master\s*bedroom|mbr)\b/i },
  { id: "kids_room", re: /\b(kids?\s*room|children'?s?\s*room)\b/i },
  { id: "guest_room", re: /\b(guest\s*room|guest\s*bed)\b/i },
  { id: "bedroom", re: /\b(bedroom|bed\s*room)\b/i },
  { id: "living_room", re: /\b(living|hall|tv\s*unit|drawing\s*room)\b/i },
  { id: "dining", re: /\b(dining|crockery|bar\s*unit)\b/i },
  { id: "wardrobe", re: /\b(wardrobe|closet|walk[\s-]*in)\b/i },
  { id: "pooja", re: /\b(pooja|puja|mandir|temple)\b/i },
  { id: "study", re: /\b(study|home\s*office|workstation)\b/i },
  { id: "foyer", re: /\b(foyer|entry|shoe\s*rack)\b/i },
  { id: "bathroom", re: /\b(bath|bathroom|vanity|washroom|toilet)\b/i },
  { id: "balcony", re: /\b(balcony|utility|dry\s*balcony)\b/i },
  { id: "false_ceiling", re: /\b(false\s*ceiling|gypsum|pop\s*ceiling)\b/i },
  { id: "civil", re: /\b(civil|demolition|platform|granite\s*work)\b/i }
];

function detectMentionedRoomTypes(notes) {
  const text = String(notes || "");
  if (!text.trim()) return [];
  const found = [];
  for (const entry of ROOM_KEYWORDS) {
    if (entry.re.test(text)) {
      // Avoid double-matching generic "bedroom" when "master bedroom" already matched
      if (entry.id === "bedroom" && found.includes("master_bedroom") && !/\b(2nd|second|other|all)\s*bed/i.test(text)) {
        continue;
      }
      found.push(entry.id);
    }
  }
  return found;
}

/* ---------- Early Floor Plan Image Downscaler (Never Persisted) ---------- */

export async function downscaleFloorPlan(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const maxSide = 1568;
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, w, h);

    let quality = 0.8;
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    while (dataUrl.length * 0.75 > 500 * 1024 && quality > 0.45) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL("image/jpeg", quality);
    }

    const base64 = dataUrl.split(",")[1] || "";
    const approxKB = Math.round((base64.length * 0.75) / 1024);
    return { mimeType: "image/jpeg", base64, approxKB, width: w, height: h, name: file.name };
  } finally {
    bitmap.close();
  }
}

/* ---------- Compact Pipe-Delimited Catalog Context ---------- */

function buildCompactCatalog(catalogList, roomTypes = null) {
  const filterSet = roomTypes && roomTypes.length ? new Set(roomTypes) : null;
  const rows = catalogList.filter(
    (c) => c.active !== false && (!filterSet || (c.roomTypes || []).some((rt) => filterSet.has(rt)))
  );
  const source = rows.length ? rows : catalogList.slice(0, 40);
  return source
    .map((c) => `${c.id}|${c.title}|${c.unit}|${c.defaultRate}|${c.tier || "both"}`)
    .join("\n");
}

/* ---------- Gemini Streaming SSE Client (with 429 Backoff + AbortController) ---------- */

function formatGeminiError(status, msg) {
  if (status === 404) return "Paste your Gemini API key in Settings → AI (or deploy on Vercel with GEMINI_API_KEY)";
  if (status === 400 || status === 401 || status === 403) return "Invalid Gemini API key or model";
  if (status === 429) return "Gemini rate limit reached — retry in a moment";
  if (status >= 500) return msg || "Gemini service temporarily unavailable";
  return msg || `Gemini request failed (HTTP ${status})`;
}

async function streamGeminiNDJSON({ apiKey, model, systemText, userText, image, signal, onLine, onSkipped }) {
  const parts = [{ text: userText }];
  if (image?.base64) {
    parts.push({ inlineData: { mimeType: image.mimeType, data: image.base64 } });
  }

  const payload = {
    systemInstruction: { parts: [{ text: systemText }] },
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 2048
    }
  };

  const useProxy = !apiKey;
  const url = useProxy
    ? "/api/gemini"
    : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
  const body = JSON.stringify(
    useProxy ? { model, action: "streamGenerateContent", payload } : payload
  );

  let response = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal
    });
    if (response.status !== 429) break;
    await new Promise((r) => setTimeout(r, 700 * Math.pow(2, attempt)));
  }

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(formatGeminiError(response.status, errBody?.error?.message));
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = "";
  let textBuffer = "";

  const flushTextLines = (final = false) => {
    const lines = textBuffer.split(/\r?\n/);
    textBuffer = final ? "" : lines.pop() || "";
    for (const line of lines) {
      const parsed = parseNDJSONLine(line);
      if (parsed.ok) onLine(parsed.value);
      else if (parsed.skipped && onSkipped) onSkipped();
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sseBuffer += decoder.decode(value, { stream: true });

    const events = sseBuffer.split(/\r?\n\r?\n/);
    sseBuffer = events.pop() || "";

    for (const evt of events) {
      const dataLines = evt
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim());
      if (!dataLines.length) continue;

      try {
        const chunk = JSON.parse(dataLines.join("\n"));
        const text = (chunk?.candidates?.[0]?.content?.parts || [])
          .map((p) => p.text || "")
          .join("");
        if (text) {
          textBuffer += text;
          flushTextLines(false);
        }
      } catch (_err) {
        // Ignore partial SSE JSON
      }
    }
  }

  if (textBuffer.trim()) {
    flushTextLines(true);
  }
}

async function callGeminiText({ apiKey, model, prompt, signal }) {
  const payload = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.3, maxOutputTokens: 1024 }
  };
  const useProxy = !apiKey;
  const url = useProxy
    ? "/api/gemini"
    : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(useProxy ? { model, action: "generateContent", payload } : payload),
    signal
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(formatGeminiError(res.status, errBody?.error?.message));
  }
  const data = await res.json();
  return (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
}

/* ---------- AI Drawer UI ---------- */

export function openAiDrawer({ quoteId, activeRoom, catalogList, catalogById, specOptions, ensureSpecs, onApplied }) {
  const quoteRooms = (quoteStore.getQuote()?.rooms || []).filter((r) => !r.isAlternative && !r.isFreeGift);
  const hasItems = Boolean(activeRoom?.items?.length);
  let mode = hasItems ? "edit" : "draft";
  const selectedRoomIds = new Set(quoteRooms.map((r) => r.id));
  let attachedImage = null;
  let controller = null;
  let proposals = [];
  let skippedCount = 0;

  // Pre-build compact catalog context immediately on drawer open
  const fullCatalogText = buildCompactCatalog(catalogList);

  openDrawer({
    title: "AI Assist (Gemini)",
    bodyHtml: `
      <div class="form-stack">
        <div class="ai-mode-row">
          <div class="action-row">
            <button id="ai-mode-draft" type="button" class="chip${mode === "draft" ? " is-active" : ""}">Draft</button>
            <button id="ai-mode-edit" type="button" class="chip${mode === "edit" ? " is-active" : ""}">Edit room</button>
          </div>
          <span id="ai-timing" class="t-muted num"></span>
        </div>

        <div id="ai-rooms-section" class="field"${mode === "edit" ? " hidden" : ""}>
          <div class="ai-mode-row">
            <span class="field-label">Rooms to quote</span>
            <div class="action-row">
              <button id="ai-rooms-all" type="button" class="btn-ghost" style="height:26px;padding:0 8px">All</button>
              ${activeRoom ? `<button id="ai-rooms-only" type="button" class="btn-ghost" style="height:26px;padding:0 8px">Only ${escapeHtml(activeRoom.name)}</button>` : ""}
            </div>
          </div>
          <div id="ai-room-chips" class="room-chip-picker">
            ${quoteRooms
              .map(
                (r) => `
              <button type="button" class="chip ai-room-chip is-active" data-rid="${escapeHtml(r.id)}">
                ✓ ${escapeHtml(r.name)}
              </button>`
              )
              .join("")}
          </div>
        </div>

        <div class="chip-bar">
          <button type="button" class="chip ai-quick" data-prompt="Draft modular woodwork and essential items for the selected rooms using the floor plan">Draft selected rooms</button>
          <button type="button" class="chip ai-quick" data-prompt="Check missing essential items for this room and suggest additions">Check missing items</button>
        </div>

        <textarea id="ai-prompt" class="textarea" rows="4" placeholder="Paste consultation notes or edit instruction…"></textarea>

        <div class="action-row">
          <input id="ai-file" type="file" accept="image/*" hidden>
          <button id="ai-attach-btn" type="button" class="btn-outline">Attach floor plan</button>
          <span id="ai-file-meta" class="t-muted truncate"></span>
        </div>

        <div class="action-row">
          <button id="ai-run-btn" type="button" class="btn-primary">Generate</button>
          <button id="ai-cancel-btn" type="button" class="btn-ghost btn-danger" hidden>Cancel</button>
          <button id="ai-accurate-btn" type="button" class="btn-ghost" hidden>Re-run with Accurate</button>
        </div>

        <div id="ai-results" class="form-stack"></div>
      </div>
    `,
    footerHtml: `
      <button id="ai-discard" type="button" class="btn-ghost" hidden>Discard</button>
      <button id="ai-apply-sel" type="button" class="btn-outline" hidden>Apply selected</button>
      <button id="ai-apply-all" type="button" class="btn-primary" hidden>Apply all</button>
    `,
    onMount: ({ bodyEl, footerEl, close }) => {
      const promptEl = bodyEl.querySelector("#ai-prompt");
      const fileEl = bodyEl.querySelector("#ai-file");
      const fileMetaEl = bodyEl.querySelector("#ai-file-meta");
      const timingEl = bodyEl.querySelector("#ai-timing");
      const resultsEl = bodyEl.querySelector("#ai-results");
      const runBtn = bodyEl.querySelector("#ai-run-btn");
      const cancelBtn = bodyEl.querySelector("#ai-cancel-btn");
      const accBtn = bodyEl.querySelector("#ai-accurate-btn");
      const discardBtn = footerEl.querySelector("#ai-discard");
      const applySelBtn = footerEl.querySelector("#ai-apply-sel");
      const applyAllBtn = footerEl.querySelector("#ai-apply-all");

      const roomsSectionEl = bodyEl.querySelector("#ai-rooms-section");

      const syncRoomChips = () => {
        bodyEl.querySelectorAll(".ai-room-chip").forEach((chip) => {
          const rid = chip.dataset.rid;
          const roomObj = quoteRooms.find((r) => r.id === rid);
          const on = selectedRoomIds.has(rid);
          chip.classList.toggle("is-active", on);
          chip.textContent = `${on ? "✓ " : ""}${roomObj?.name || "Room"}`;
        });
      };

      const setMode = (next) => {
        mode = next;
        bodyEl.querySelector("#ai-mode-draft")?.classList.toggle("is-active", mode === "draft");
        bodyEl.querySelector("#ai-mode-edit")?.classList.toggle("is-active", mode === "edit");
        if (roomsSectionEl) roomsSectionEl.hidden = mode === "edit";
      };

      bodyEl.querySelector("#ai-mode-draft")?.addEventListener("click", () => setMode("draft"));
      bodyEl.querySelector("#ai-mode-edit")?.addEventListener("click", () => setMode("edit"));

      bodyEl.querySelectorAll(".ai-room-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          const rid = chip.dataset.rid;
          if (selectedRoomIds.has(rid)) {
            if (selectedRoomIds.size > 1) selectedRoomIds.delete(rid);
          } else {
            selectedRoomIds.add(rid);
          }
          syncRoomChips();
        });
      });

      bodyEl.querySelector("#ai-rooms-all")?.addEventListener("click", () => {
        quoteRooms.forEach((r) => selectedRoomIds.add(r.id));
        syncRoomChips();
      });

      bodyEl.querySelector("#ai-rooms-only")?.addEventListener("click", () => {
        if (!activeRoom) return;
        selectedRoomIds.clear();
        selectedRoomIds.add(activeRoom.id);
        syncRoomChips();
      });

      bodyEl.querySelectorAll(".ai-quick").forEach((chip) => {
        chip.addEventListener("click", () => {
          promptEl.value = chip.dataset.prompt;
          setMode("draft");
          promptEl.focus();
        });
      });

      // Shrink image immediately on file select (never on Generate)
      bodyEl.querySelector("#ai-attach-btn")?.addEventListener("click", () => fileEl.click());
      fileEl?.addEventListener("change", async () => {
        const file = fileEl.files?.[0];
        if (!file) return;
        fileMetaEl.textContent = "Optimizing…";
        try {
          attachedImage = await downscaleFloorPlan(file);
          fileMetaEl.textContent = `${attachedImage.name} (${attachedImage.approxKB} KB)`;
        } catch (_err) {
          attachedImage = null;
          fileMetaEl.textContent = "Invalid image";
        }
      });

      function renderProposals() {
        const hasAny = proposals.length > 0;
        discardBtn.hidden = !hasAny;
        applySelBtn.hidden = !hasAny;
        applyAllBtn.hidden = !hasAny;

        if (!hasAny) {
          resultsEl.innerHTML = skippedCount > 0 ? `<div class="t-muted">${skippedCount} lines skipped</div>` : "";
          return;
        }

        resultsEl.innerHTML = `
          ${skippedCount > 0 ? `<div class="t-muted">${skippedCount} lines skipped</div>` : ""}
          ${proposals
            .map(
              (p, idx) => `
            <label class="card ai-prop-row">
              <input type="checkbox" class="ai-prop-chk" data-idx="${idx}" ${p.selected ? "checked" : ""}>
              <div class="ai-prop-info">
                <div class="ai-prop-head">
                  <span class="t-emphasis truncate">${escapeHtml(p.title)}</span>
                  <span class="status-pill">AI</span>
                </div>
                <div class="ai-prop-meta t-muted">
                  <span>${escapeHtml(p.op.toUpperCase())} · ${escapeHtml(p.roomName)}</span>
                  <span class="num">${formatINR(p.amount)}</span>
                </div>
                ${p.flags.length ? `<div class="ai-flags">${p.flags.map((f) => `<span class="status-pill is-warn">${escapeHtml(f)}</span>`).join("")}</div>` : ""}
              </div>
            </label>`
            )
            .join("")}
        `;

        resultsEl.querySelectorAll(".ai-prop-chk").forEach((chk) => {
          chk.addEventListener("change", () => {
            proposals[Number(chk.dataset.idx)].selected = chk.checked;
          });
        });
      }

      function normalizeProposal(obj, fallbackRoomType, fallbackRoomName, fromFloorPlan) {
        const op = ["add", "update", "remove"].includes(obj.op) ? obj.op : "add";
        const catId = sanitizeText(obj.c, 64);
        const cat = catId ? catalogById.get(catId) : null;
        const roomType = ROOM_TYPE_MAP[obj.r] ? obj.r : fallbackRoomType;
        const roomName = sanitizeText(obj.rn, 80) || fallbackRoomName || ROOM_TYPE_MAP[roomType] || "Room";
        const q = quoteStore.getQuote();
        const existingRoom = q.rooms.find((r) => r.type === roomType) || activeRoom;
        const specs = existingRoom ? ensureSpecs(existingRoom) : {};

        const l = clamp(toSafeNumber(obj.l, cat?.unit === "sqft" ? 8 : 0), 0, 200);
        const h = clamp(toSafeNumber(obj.h, cat?.unit === "sqft" ? 2.5 : 0), 0, 50);
        const nos = clamp(Math.round(toSafeNumber(obj.q, 1)), 1, 500);

        const flags = [];
        let title = cat ? cat.title : sanitizeText(obj.n, 140) || "Custom AI item";
        let rate = 0;
        let description = "";
        let unit = cat?.unit || "nos";

        if (cat) {
          rate = computeItemRate({}, cat, specs, specOptions, q.adjustments.priceTier).effectiveRate;
          description = renderDescription(cat.descriptionTemplate, specs, specOptions);
        } else if (op !== "remove") {
          flags.push("new, set rate");
        }

        if (fromFloorPlan && (l > 0 || h > 0)) {
          flags.push("confirm on site");
        }

        const item = normalizeItem({
          id: sanitizeText(obj.id, 64) || generateId(),
          catalogId: cat ? cat.id : null,
          title,
          description,
          unit,
          dims: { length: l, height: h, depth: 0 },
          nos,
          rate,
          aiGenerated: true,
          needsVerify: flags.length > 0
        });

        return {
          selected: true,
          op,
          targetItemId: sanitizeText(obj.id, 64) || null,
          roomType,
          roomName,
          title: op === "remove" ? `Remove item ${obj.id || ""}` : item.title,
          amount: op === "remove" ? 0 : item.amount,
          item,
          flags
        };
      }

      async function runGeneration(useAccurate = false) {
        const liveCfg = getGeminiConfig();
        const notes = promptEl.value.trim();
        if (!notes && !attachedImage) {
          showToast("Enter notes or attach a floor plan", { tone: "err" });
          return;
        }

        const model = useAccurate ? liveCfg.accurateModel : liveCfg.fastModel;
        controller = new AbortController();
        proposals = [];
        skippedCount = 0;
        renderProposals();

        runBtn.disabled = true;
        cancelBtn.hidden = false;
        accBtn.hidden = true;
        const t0 = performance.now();
        let firstItemMs = null;
        timingEl.textContent = "Streaming…";

        const onItemArrived = (prop) => {
          if (firstItemMs === null) {
            firstItemMs = Math.round(performance.now() - t0);
          }
          proposals.push(prop);
          renderProposals();
        };

        try {
          if (mode === "edit" && activeRoom) {
            // Single-room compact edit mode (skips Call 1)
            const compactItems = activeRoom.items
              .map((it) => `${it.id}|${it.catalogId || ""}|${it.title}|${it.dims.length}x${it.dims.height}|q=${it.nos}`)
              .join("\n");
            const roomCat = buildCompactCatalog(catalogList, [activeRoom.type]);
            const sys = [
              "Return ONLY NDJSON lines (one JSON object per line, no prose, no markdown).",
              'Each line: {"op":"add"|"update"|"remove","id":"existing_id_if_update_or_remove","c":"catalog_id","l":feet,"h":feet,"q":nos,"n":"short_title_only_if_not_in_catalog"}.',
              "Use ONLY catalog IDs from the list below. Never invent rates or descriptions.",
              "CATALOG (id|title|unit|rate|tier):",
              roomCat
            ].join("\n");

            await streamGeminiNDJSON({
              apiKey: liveCfg.apiKey,
              model,
              systemText: sys,
              userText: `ROOM: ${activeRoom.name} (${activeRoom.type})\nCURRENT ITEMS:\n${compactItems}\nINSTRUCTION: ${notes}`,
              image: attachedImage,
              signal: controller.signal,
              onLine: (obj) => onItemArrived(normalizeProposal(obj, activeRoom.type, activeRoom.name, Boolean(attachedImage))),
              onSkipped: () => { skippedCount += 1; }
            });
          } else {
            // Draft Mode: run directly for the exact ticked room tabs (parallel max 4, zero wasted Call 1!)
            const targetRooms = quoteRooms.filter((r) => selectedRoomIds.has(r.id));
            const roomsToRun = targetRooms.length
              ? targetRooms
              : [activeRoom || { id: null, type: "kitchen", name: "Kitchen" }];

            const activeWorkers = new Set();
            const jobs = roomsToRun.map((roomObj) =>
              (async () => {
                while (activeWorkers.size >= MAX_CONCURRENT_ROOMS) {
                  await Promise.race(activeWorkers);
                }
                const task = (async () => {
                  const rType = roomObj.type || "custom";
                  const rName = roomObj.name || ROOM_TYPE_MAP[rType] || "Room";
                  const catText = buildCompactCatalog(catalogList, [rType]) || fullCatalogText;
                  const sys = [
                    `STRICT SCOPE: Quote ONLY for the room "${rName}" (${rType}).`,
                    `If a full-home floor plan image is attached, read ONLY the dimensions and layout of "${rName}" and COMPLETELY IGNORE every other room on the drawing.`,
                    "Output ONLY NDJSON lines (one JSON object per line, no prose, no markdown).",
                    'Each line: {"c":"catalog_id","l":feet,"h":feet,"q":nos,"n":"short_title_only_if_missing"}.',
                    "Use ONLY catalog IDs below. Never output rates or descriptions.",
                    "CATALOG:",
                    catText
                  ].join("\n");

                  await streamGeminiNDJSON({
                    apiKey: liveCfg.apiKey,
                    model,
                    systemText: sys,
                    userText: `Target room ONLY: ${rName} (${rType})\nNotes: ${notes || `Draft ${rName} from the attached floor plan.`}`,
                    image: attachedImage,
                    signal: controller.signal,
                    onLine: (obj) => {
                      const prop = normalizeProposal(obj, rType, rName, Boolean(attachedImage));
                      prop.targetRoomId = roomObj.id || null;
                      onItemArrived(prop);
                    },
                    onSkipped: () => { skippedCount += 1; }
                  });
                })().finally(() => activeWorkers.delete(task));

                activeWorkers.add(task);
                await task;
              })()
            );

            await Promise.all(jobs);
          }

          const totalSec = ((performance.now() - t0) / 1000).toFixed(1);
          timingEl.textContent = `Drafted in ${totalSec} s`;
          if (!useAccurate) accBtn.hidden = false;
          renderProposals();
        } catch (err) {
          if (err.name === "AbortError") {
            timingEl.textContent = "Cancelled";
          } else {
            timingEl.textContent = "Failed";
            showToast(err.message || "AI request failed", { tone: "err" });
          }
        } finally {
          controller = null;
          runBtn.disabled = false;
          cancelBtn.hidden = true;
        }
      }

      async function applyProposals(onlySelected) {
        const chosen = proposals.filter((p) => !onlySelected || p.selected);
        if (!chosen.length) {
          showToast("No items selected");
          return;
        }

        // Automatic pre-AI history snapshot
        const before = quoteStore.getQuote();
        if (before) {
          await saveHistorySnapshot(quoteId, before, "pre-ai").catch(() => {});
        }

        quoteStore.mutate((d) => {
          for (const p of chosen) {
            let targetRoom =
              (p.targetRoomId ? d.rooms.find((r) => r.id === p.targetRoomId) : null) ||
              (mode === "edit" && activeRoom ? d.rooms.find((r) => r.id === activeRoom.id) : null) ||
              d.rooms.find((r) => r.name.toLowerCase() === p.roomName.toLowerCase() || r.type === p.roomType);

            if (!targetRoom && p.op !== "remove") {
              targetRoom = normalizeRoom({ id: generateId(), type: p.roomType, name: p.roomName, items: [] });
              d.rooms.push(targetRoom);
            }
            if (!targetRoom) continue;

            if (p.op === "remove" && p.targetItemId) {
              targetRoom.items = targetRoom.items.filter((it) => it.id !== p.targetItemId);
            } else if (p.op === "update" && p.targetItemId) {
              const idx = targetRoom.items.findIndex((it) => it.id === p.targetItemId);
              if (idx >= 0) {
                targetRoom.items[idx] = normalizeItem({ ...targetRoom.items[idx], ...p.item, id: p.targetItemId });
              } else {
                targetRoom.items.push(p.item);
              }
            } else {
              targetRoom.items.push(p.item);
            }
          }
        });

        close();
        if (typeof onApplied === "function") onApplied();
        showToast(`Applied ${chosen.length} AI items`, {
          tone: "ok",
          actionLabel: "Undo",
          onAction: () => {
            quoteStore.undo();
            if (typeof onApplied === "function") onApplied();
          }
        });
      }

      runBtn?.addEventListener("click", () => runGeneration(false));
      accBtn?.addEventListener("click", () => runGeneration(true));
      cancelBtn?.addEventListener("click", () => controller?.abort());
      discardBtn?.addEventListener("click", () => {
        proposals = [];
        skippedCount = 0;
        renderProposals();
      });
      applySelBtn?.addEventListener("click", () => applyProposals(true));
      applyAllBtn?.addEventListener("click", () => applyProposals(false));
    },
    onClose: () => {
      controller?.abort();
      attachedImage = null;
    }
  });
}

/* ---------- Utility AI Actions in Editor ⋯ Menu ---------- */

export async function runWhatsAppCoverMessage(quote) {
  const cfg = getGeminiConfig();
  showToast("Drafting WhatsApp message…");
  try {
    const prompt = `Write a short, warm, professional 3-sentence WhatsApp cover message from an Indian interior designer sending quotation ${quote.quoteNo} for ${quote.client?.name || "the client"} (${quote.rooms.length} rooms, Grand Total ${formatINR(quote.totalsCache?.grandTotal ?? 0)}). No placeholders.`;
    const text = await callGeminiText({ apiKey: cfg.apiKey, model: cfg.fastModel, prompt });
    openModal({
      title: "WhatsApp cover message",
      bodyHtml: `<textarea id="wa-ai-text" class="textarea" rows="5">${escapeHtml(text)}</textarea>`,
      footerHtml: `<button id="wa-ai-copy" type="button" class="btn-primary">Copy</button>`,
      onMount: ({ bodyEl, footerEl, close }) => {
        footerEl.querySelector("#wa-ai-copy")?.addEventListener("click", async () => {
          await navigator.clipboard.writeText(bodyEl.querySelector("#wa-ai-text").value);
          close();
          showToast("Copied", { tone: "ok" });
        });
      }
    });
  } catch (err) {
    showToast(err.message || "AI request failed", { tone: "err" });
  }
}
