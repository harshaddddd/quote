/**
 * FormaQuote — Secure Server-Side Gemini Proxy (Vercel Edge Function)
 * Automatically served at /api/gemini.
 * Reads GEMINI_API_KEY from Vercel Environment Variables so the key
 * never reaches the browser or any code file. Supports native SSE streaming.
 */
export const config = {
  runtime: "edge"
};

const MODEL_RE = /^[a-zA-Z0-9._-]{3,80}$/;

export default async function handler(request) {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: { message: "Method not allowed" } }), {
      status: 405,
      headers: { "Content-Type": "application/json" }
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return new Response(
      JSON.stringify({
        error: { message: "Server GEMINI_API_KEY is not configured in Vercel Environment Variables" }
      }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  let reqBody;
  try {
    reqBody = await request.json();
  } catch (_err) {
    return new Response(JSON.stringify({ error: { message: "Invalid JSON body" } }), {
      status: 400,
      headers: { "Content-Type": "application/json" }
    });
  }

  const model = String(reqBody.model || "gemini-3.5-flash-lite").trim();
  const action = String(reqBody.action || "streamGenerateContent").trim();

  if (!MODEL_RE.test(model)) {
    return new Response(JSON.stringify({ error: { message: "Invalid model name" } }), {
      status: 400,
      headers: { "Content-Type": "application/json" }
    });
  }

  // Lightweight connection check
  if (action === "check") {
    const checkUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`;
    const upstream = await fetch(checkUrl, {
      headers: { "x-goog-api-key": apiKey }
    });
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: { "Content-Type": "application/json" }
    });
  }

  if (action !== "streamGenerateContent" && action !== "generateContent") {
    return new Response(JSON.stringify({ error: { message: "Unsupported action" } }), {
      status: 400,
      headers: { "Content-Type": "application/json" }
    });
  }

  const isStream = action === "streamGenerateContent";
  const upstreamUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${action}${isStream ? "?alt=sse" : ""}`;

  const upstream = await fetch(upstreamUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey
    },
    body: JSON.stringify(reqBody.payload || {})
  });

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "Content-Type": isStream
        ? upstream.headers.get("content-type") || "text/event-stream; charset=utf-8"
        : "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}
