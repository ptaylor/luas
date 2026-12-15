import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/luas-forecast.js";

const RELAY = "https://luas-forcast.pftylr.workers.dev/forcast";
const UPSTREAM = "https://luasforecasts.rpa.ie/xml/get.ashx?action=forecast&stop=ran&encrypt=false";

function mockUpstream(t, handler) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  t.after(() => {
    globalThis.fetch = original;
  });
}

test("relay fetches upstream and returns XML with CORS for the site origin", async (t) => {
  let seenUrl = null;
  let seenOptions = null;
  mockUpstream(t, async (url, options) => {
    seenUrl = url;
    seenOptions = options;
    return new Response("<stopInfo stopAbv=\"RAN\" />", { status: 200 });
  });

  const response = await worker.fetch(
    new Request(`${RELAY}?action=forecast&stop=RAN&encrypt=false`, {
      headers: { Origin: "https://ptaylor.github.io" },
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://ptaylor.github.io");
  assert.equal(response.headers.get("content-type"), "application/xml; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(seenUrl, UPSTREAM);
  assert.equal(seenOptions.redirect, "manual");
  assert.equal(await response.text(), "<stopInfo stopAbv=\"RAN\" />");
});

test("relay also allows local development on port 8000 and does not echo other origins", async (t) => {
  mockUpstream(t, async () => new Response("<stopInfo />", { status: 200 }));

  const local = await worker.fetch(
    new Request(`${RELAY}?stop=ran`, { headers: { Origin: "http://localhost:8000" } }),
  );
  assert.equal(local.headers.get("access-control-allow-origin"), "http://localhost:8000");

  const other = await worker.fetch(
    new Request(`${RELAY}?stop=ran`, { headers: { Origin: "https://example.com" } }),
  );
  assert.equal(other.headers.get("access-control-allow-origin"), "");
});

test("relay validates stop codes without calling upstream", async (t) => {
  let called = false;
  mockUpstream(t, async () => {
    called = true;
    return new Response("<stopInfo />", { status: 200 });
  });

  const bad = await worker.fetch(new Request(`${RELAY}?stop=not-a-code`, { headers: { Origin: "https://ptaylor.github.io" } }));
  assert.equal(bad.status, 400);
  assert.equal(bad.headers.get("access-control-allow-origin"), "https://ptaylor.github.io");
  assert.equal(called, false);

  const missing = await worker.fetch(new Request(RELAY));
  assert.equal(missing.status, 400);
});

test("relay handles preflight, other methods and upstream failures", async (t) => {
  mockUpstream(t, async () => new Response(null, { status: 302, headers: { Location: "/Error.html" } }));

  const preflight = await worker.fetch(
    new Request(RELAY, { method: "OPTIONS", headers: { Origin: "https://ptaylor.github.io" } }),
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "https://ptaylor.github.io");
  assert.equal(preflight.headers.get("access-control-allow-methods"), "GET, OPTIONS");

  const post = await worker.fetch(new Request(RELAY, { method: "POST" }));
  assert.equal(post.status, 405);

  const failed = await worker.fetch(
    new Request(`${RELAY}?stop=ran`, { headers: { Origin: "https://ptaylor.github.io" } }),
  );
  assert.equal(failed.status, 502);
  assert.equal(failed.headers.get("access-control-allow-origin"), "https://ptaylor.github.io");
  assert.equal(await failed.text(), "Luas feed error");
});
