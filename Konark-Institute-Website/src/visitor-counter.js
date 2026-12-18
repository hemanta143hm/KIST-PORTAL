const COUNTER_PATH = "/api/public/visitor-counter";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function response(data, status, corsHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function hashVisitorId(visitorId) {
  const bytes = new TextEncoder().encode(visitorId);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function handleVisitorCounter({ request, env, path, corsHeaders }) {
  if (path !== COUNTER_PATH) return null;

  if (request.method !== "GET" && request.method !== "POST") {
    return response({ success: false, message: "Method not allowed." }, 405, {
      ...corsHeaders,
      Allow: "GET, POST, OPTIONS",
    });
  }

  if (!env.DB) {
    return response({ success: false, message: "Visitor counter temporarily unavailable." }, 503, corsHeaders);
  }

  try {
    if (request.method === "POST") {
      const body = await request.json().catch(() => null);
      const visitorId = body && typeof body.visitorId === "string"
        ? body.visitorId.trim()
        : "";

      if (!UUID_PATTERN.test(visitorId)) {
        return response({ success: false, message: "Invalid visitor identifier." }, 400, corsHeaders);
      }

      const visitorHash = await hashVisitorId(visitorId);

      await env.DB.prepare(`
        INSERT INTO d1_public_visitors (visitor_hash, first_seen_at, last_counted_at)
        VALUES (?, datetime('now'), datetime('now'))
        ON CONFLICT(visitor_hash) DO UPDATE
        SET last_counted_at = datetime('now')
        WHERE datetime(d1_public_visitors.last_counted_at) <= datetime('now', '-24 hours')
      `).bind(visitorHash).run();
    }

    const result = await env.DB.prepare(
      "SELECT total_visits FROM d1_public_visitor_counter WHERE id = 1"
    ).first();

    return response({
      success: true,
      totalVisits: Number(result?.total_visits || 0),
    }, 200, corsHeaders);
  } catch {
    return response({ success: false, message: "Visitor counter temporarily unavailable." }, 503, corsHeaders);
  }
}
