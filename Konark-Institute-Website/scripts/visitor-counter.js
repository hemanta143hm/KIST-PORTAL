(() => {
  "use strict";

  const endpoint = "/api/public/visitor-counter";
  const countElement = document.getElementById("kistVisitorCount");
  const statusElement = document.getElementById("kistVisitorStatus");
  if (!countElement || !statusElement) return;

  function createVisitorId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    if (!window.crypto || typeof window.crypto.getRandomValues !== "function") {
      return null;
    }
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  async function updateCounter() {
    let visitorId = null;
    let canCount = false;

    try {
      visitorId = localStorage.getItem("kist_visitor_id_v1");
      if (!visitorId) {
        visitorId = createVisitorId();
        if (visitorId) localStorage.setItem("kist_visitor_id_v1", visitorId);
      }
      canCount = Boolean(visitorId);
    } catch {
      // If browser storage is unavailable, display the count without counting a new visit.
    }

    try {
      const response = await fetch(endpoint, {
        method: canCount ? "POST" : "GET",
        headers: canCount ? { "Content-Type": "application/json" } : {},
        body: canCount ? JSON.stringify({ visitorId }) : undefined,
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok || !data.success || !Number.isFinite(Number(data.totalVisits))) {
        throw new Error("Counter unavailable");
      }
      countElement.textContent = Number(data.totalVisits).toLocaleString("en-IN");
      statusElement.textContent = "Live counter • Updated just now";
    } catch {
      countElement.textContent = "--";
      statusElement.textContent = "Live counter temporarily unavailable";
    }
  }

  updateCounter();
})();
