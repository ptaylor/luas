import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

function pngSize(rel) {
  const buf = fs.readFileSync(path.join(ROOT, rel));
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${rel} is not a PNG`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test("web app manifest is valid and installable", () => {
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.name, "Luas — next tram");
  assert.equal(manifest.short_name, "Luas");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.display, "standalone");
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/i);
  assert.equal(manifest.theme_color.toLowerCase(), "#ffd100");
  const sizes = new Set(manifest.icons.map((i) => i.sizes));
  assert.ok(sizes.has("192x192"));
  assert.ok(sizes.has("512x512"));
  assert.ok(manifest.icons.some((i) => i.purpose === "maskable" && i.sizes === "512x512"));
  for (const icon of manifest.icons) assert.ok(exists(icon.src), `missing ${icon.src}`);
});

test("icons have the sizes they claim", () => {
  assert.deepEqual(pngSize("icons/icon-192.png"), { width: 192, height: 192 });
  assert.deepEqual(pngSize("icons/icon-512.png"), { width: 512, height: 512 });
  assert.deepEqual(pngSize("icons/icon-512-maskable.png"), { width: 512, height: 512 });
  assert.deepEqual(pngSize("icons/icon-180.png"), { width: 180, height: 180 });
  const manifest = JSON.parse(read("manifest.webmanifest"));
  for (const icon of manifest.icons) {
    const [w, h] = icon.sizes.split("x").map(Number);
    assert.deepEqual(pngSize(icon.src), { width: w, height: h }, icon.src);
  }
});

test("index.html is a static PWA shell with no inline script", () => {
  const html = read("index.html");
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<meta name="viewport" content="[^"]*viewport-fit=cover/);
  assert.match(html, /<meta name="theme-color" content="#ffd100"/);
  assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/);
  assert.match(html, /<meta name="version" content="v\d+\.\d+">/);
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.ok(!html.includes("Service normal"));
  assert.ok(!html.includes("direction-badge"));
  assert.ok(!html.includes("updated"));
  assert.match(html, /<link rel="apple-touch-icon" href="icons\/icon-180\.png">/);
  assert.match(html, /<script type="module" src="\.\/js\/app\.js"><\/script>/);
  assert.equal((html.match(/<script/g) || []).length, 1, "only the module entry may be a script");
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), "inline <script> is not allowed under CSP script-src 'self'");
  assert.match(html, /http-equiv="Content-Security-Policy" content="[^"]*connect-src 'self' https:\/\/luas-forcast\.pftylr\.workers\.dev/);
  assert.match(html, /script-src 'self'/);
  assert.ok(!html.includes("/api/"));
  assert.ok(html.includes("Live times from"));
  assert.ok(html.includes("CC BY 4.0"));
  assert.match(html, /<input id="destination-search" type="search" role="combobox"/);
  assert.match(html, /aria-controls="destination-list"/);
  assert.match(html, /<ul id="destination-list"[^>]*role="listbox"/);
  assert.match(html, /<select id="start-select">/);
  assert.match(html, /id="locate-btn"/);
});

test("every local href/src in index.html resolves to a file", () => {
  const html = read("index.html");
  const refs = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  for (const ref of refs) {
    if (ref.startsWith("#") || ref.startsWith("http://") || ref.startsWith("https://") || ref.startsWith("data:")) continue;
    const clean = ref.split("#")[0].split("?")[0];
    assert.ok(exists(clean), `index.html references missing file: ${ref}`);
  }
});

test("service worker shell is versioned, relative and never caches forecasts", () => {
  const sw = read("sw.js");
  const version = sw.match(/const VERSION = "(v\d+\.\d+)";/);
  assert.ok(version, "sw.js needs a const VERSION = \"vX.Y\" stamp");
  const html = read("index.html");
  assert.equal(html.match(/<meta name="version" content="(v\d+\.\d+)">/)[1], version[1],
    "index.html and sw.js versions must match (publish.sh stamps both)");
  const urlsBlock = sw.match(/const SHELL_URLS = \[([\s\S]*?)\];/)[1];
  const urls = [...urlsBlock.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(urls.includes("./"));
  for (const required of ["./index.html", "./manifest.webmanifest", "./js/app.js", "./js/luas.js", "./js/stops.js",
    "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-512-maskable.png", "./icons/icon-180.png"]) {
    assert.ok(urls.includes(required), `shell is missing ${required}`);
  }
  for (const url of urls) {
    assert.ok(url.startsWith("./"), `${url} must be relative so GitHub Pages subpaths work`);
    const rel = url === "./" ? "index.html" : url.slice(2);
    assert.ok(exists(rel), `shell URL has no file: ${url}`);
  }
  assert.ok(sw.includes('key.startsWith("luas-shell-")'));
  assert.ok(sw.includes("url.origin !== self.location.origin"));
  assert.ok(sw.includes("cache.match(request, { ignoreSearch: true })"));
  assert.ok(!sw.includes("workers.dev"), "live forecasts must never be cached by the service worker");
  assert.ok(!sw.includes("luasforecasts"), "live forecasts must never be cached by the service worker");
});

test("engine stays pure and app module wires the feed and PWA hooks", () => {
  const engine = read("js/luas.js");
  assert.ok(!/document\.|window\.|localStorage|fetch\(/.test(engine), "luas.js must stay DOM-, storage- and network-free");
  assert.ok(engine.includes("https://luas-forcast.pftylr.workers.dev/forcast"));
  const stops = read("js/stops.js");
  assert.ok(!/document\.|window\.|localStorage|fetch\(/.test(stops), "stops.js must stay pure data");
  assert.ok(stops.includes("Assisted-by:"));
  assert.ok(stops.includes("CC BY 4.0"));

  const app = read("js/app.js");
  assert.match(app, /from "\.\/luas\.js";/);
  assert.match(app, /from "\.\/stops\.js";/);
  assert.ok(app.includes('navigator.serviceWorker.register("./sw.js")'));
  assert.ok(app.includes("beforeinstallprompt"));
  assert.ok(app.includes("appinstalled"));
  assert.ok(app.includes("forecastUrl("));
  assert.ok(app.includes("tramsToward("));
  assert.ok(app.includes("departuresToward("));
  assert.ok(app.includes("earlierOption("));
  assert.ok(app.includes("searchStops("));
  assert.ok(app.includes("journeyPlan("));
  assert.ok(app.includes("nearestJourneyOrigins("));
  assert.ok(app.includes("navigator.geolocation.getCurrentPosition"));
  assert.ok(!app.includes("/api/"));
});

test("publish.sh is valid, executable and whitelists only site files", () => {
  const st = fs.statSync(path.join(ROOT, "publish.sh"));
  assert.ok((st.mode & 0o111) !== 0, "publish.sh must be executable");
  const syntax = spawnSync("bash", ["-n", "publish.sh"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
  const script = read("publish.sh");
  assert.ok(script.includes('URL="https://ptaylor.github.io/luas/"'));
  assert.ok(script.includes('PAGES_BRANCH="${PUBLISH_BRANCH:-public}"') || script.includes('PAGES_BRANCH="public"'));
  const whitelist = script.match(/SITE_FILES=\(([\s\S]*?)\)/)[1];
  for (const entry of ["index.html", "manifest.webmanifest", "sw.js", "js", "icons"]) {
    assert.match(whitelist, new RegExp(`(^|\\s)${entry.replace(".", "\\.")}(\\s|$)`), `SITE_FILES must include ${entry}`);
  }
  for (const privateEntry of ["test", "tools", "worker", "icons.html", "node_modules", "README.md", "publish.sh"]) {
    assert.ok(!new RegExp(`(^|\\s)${privateEntry.replace(".", "\\.")}(\\s|$)`).test(whitelist),
      `SITE_FILES must not publish ${privateEntry}`);
  }
  assert.ok(script.includes("luas-shell-") || script.includes("const VERSION"));
  assert.ok(script.includes('content=\\"${NEXT_VERSION}\\"') || script.includes('content="${NEXT_VERSION}"'));
});

test("icon and stop-list tooling are executable and documented", () => {
  const icons = fs.statSync(path.join(ROOT, "tools/make-icons.sh"));
  assert.ok((icons.mode & 0o111) !== 0, "tools/make-icons.sh must be executable");
  const iconSyntax = spawnSync("sh", ["-n", "tools/make-icons.sh"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(iconSyntax.status, 0, iconSyntax.stderr);
  const iconScript = read("tools/make-icons.sh");
  assert.ok(iconScript.includes("icons/icon-512-maskable.png"));
  assert.ok(iconScript.includes("Assisted-by:"));

  const stops = fs.statSync(path.join(ROOT, "tools/refresh-stops.sh"));
  assert.ok((stops.mode & 0o111) !== 0, "tools/refresh-stops.sh must be executable");
  const stopsSyntax = spawnSync("bash", ["-n", "tools/refresh-stops.sh"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(stopsSyntax.status, 0, stopsSyntax.stderr);
  const stopsScript = read("tools/refresh-stops.sh");
  assert.ok(stopsScript.includes("action=stops"));
  assert.ok(stopsScript.includes("Assisted-by:"));
});

test("Cloudflare Worker relay source is complete and restricted to known origins", () => {
  const worker = read("worker/luas-forecast.js");
  const syntax = spawnSync("node", ["--check", "worker/luas-forecast.js"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
  assert.ok(worker.includes("https://ptaylor.github.io"));
  assert.ok(worker.includes("http://localhost:8000"));
  assert.ok(worker.includes("https://luasforecasts.rpa.ie/xml/get.ashx?action=forecast"));
  assert.ok(!worker.includes('"*"'), "the relay must not allow every origin");
  assert.ok(worker.includes("Assisted-by:"));
  const config = read("worker/wrangler.toml");
  assert.ok(config.includes('name = "luas-forcast"'));
  assert.ok(config.includes('main = "luas-forecast.js"'));
});

test("active Signature icon is in place and all study alternatives are saved as SVGs", () => {
  const icon = read("icons/icon.svg");
  const maskable = read("icons/icon-maskable.svg");
  assert.ok(!/<rect width="64" height="64"/.test(icon), "rounded icon uses a transparent background");
  assert.match(maskable, /<rect width="64" height="64" fill="#1b2022"\/>/);
  for (const svg of [icon, maskable]) {
    assert.ok(svg.includes('fill="#ffd100"'), "yellow signature band/rail");
    assert.ok(svg.includes("#1b2022"), "ink colour");
    assert.ok(svg.includes("#f4efe3"), "warm cream tram colour");
    assert.ok(!svg.includes("#4b1f7a"), "old purple background must be gone");
    assert.ok(!svg.includes("#e9e3d6"), "old sand background must be gone");
  }
  for (const id of [
    "signature", "current", "sand", "linen", "slate", "graphite", "clay", "moss", "ink",
    "profile-linen", "profile-slate", "profile-clay",
  ]) {
    const rel = `icons/alternatives/${id}.svg`;
    assert.ok(exists(rel), `missing saved sample ${rel}`);
    const svg = read(rel);
    assert.match(svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 64 64">/);
    assert.ok(svg.includes("Assisted-by:"), `${rel} should record its tooling`);
    assert.ok(!/<script|gradient|<filter/i.test(svg), `${rel} must stay flat and safe`);
  }
  assert.ok(read("icons.html").includes('<span class="tag in-use">In use</span>'));
});

test("icon alternatives study page is self-contained and stays out of the published site", () => {
  assert.ok(exists("icons.html"), "icons.html study page should exist");
  const html = read("icons.html");
  assert.match(html, /^<!doctype html>/);
  assert.ok(!/<script\b/i.test(html), "study page should need no script");
  assert.ok(!/\bsrc="https?:/i.test(html), "study page should bundle no external assets");
  for (const id of [
    "signature", "current", "sand", "linen", "slate", "graphite", "clay", "moss", "ink",
    "profile-linen", "profile-slate", "profile-clay",
  ]) {
    assert.ok(html.includes(`<symbol id="icon-${id}"`), `missing icon-${id} symbol`);
  }
  assert.ok(html.includes("Show maskable safe zone"));
  assert.ok(html.includes("Assisted-by") || html.includes("AI assistance"));
  assert.ok(!read("publish.sh").includes("icons.html"), "study page must not be published");
});

test("the static site has no Python or server-side dependency", () => {
  for (const legacy of ["luas.py", "test_luas.py", "install.sh"]) {
    assert.ok(!exists(legacy), `${legacy} should not exist in a static PWA`);
  }
  const html = read("index.html");
  assert.ok(!html.includes("/api/"));
  assert.ok(!read("js/app.js").includes("/api/"));
});
