// luas-forecast.js — Cloudflare Worker relay for the TII Luas forecast feed.
//
// TII's forecast endpoint sends no Access-Control-Allow-Origin header, so a
// browser on GitHub Pages cannot read it directly. This Worker fetches the XML
// server-side and returns it with CORS headers for the allowed origins.
//
// Deployed at: https://luas-forcast.pftylr.workers.dev/ (the hostname carries
// that spelling). The Worker reads the `stop` query parameter and ignores the
// path and the feed's extra `action`/`encrypt` parameters.
//
// Written with AI assistance:
//   Assisted-by: Claude Code (DeepSeek Flash / deepseek-flash, effort: high)

const ALLOWED_ORIGINS = new Set([
  "https://ptaylor.github.io",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
]);

export default {
  async fetch(request) {
    const origin = request.headers.get("Origin");
    const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "";
    const cors = {
      "Access-Control-Allow-Origin": allowOrigin,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Vary": "Origin",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "GET") {
      return new Response("Method not allowed", { status: 405, headers: cors });
    }

    const url = new URL(request.url);
    const stop = (url.searchParams.get("stop") || "").toLowerCase();
    if (!/^[a-z]{3}$/.test(stop)) {
      return new Response("Bad stop code", { status: 400, headers: cors });
    }

    const upstream = await fetch(
      `https://luasforecasts.rpa.ie/xml/get.ashx?action=forecast&stop=${stop}&encrypt=false`,
      { redirect: "manual", cf: { cacheTtl: 0 } },
    );
    if (upstream.status !== 200) {
      return new Response("Luas feed error", { status: 502, headers: { ...cors, "Content-Type": "text/plain" } });
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        ...cors,
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  },
};
