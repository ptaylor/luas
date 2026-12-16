// app.js — DOM, rendering, URL state and PWA glue for Luas next tram.
//
// The flow: pick a destination station, find the nearest stop that can reach
// it (via geolocation), and count down to the next tram heading that way.
// The start stop can always be chosen manually when location is unavailable.
// All parsing, topology, selection and countdown maths live in luas.js so they
// can be tested in Node.

import { LINES } from "./stops.js";
import {
  getStop,
  lineName,
  searchStops,
  forecastUrl,
  parseForecastXml,
  tramsToward,
  departuresToward,
  earlierOption,
  journeyDirection,
  originsFor,
  nearestOrigins,
  formatDistance,
  tramCountdown,
  isServiceNormal,
  REFRESH_MS,
} from "./luas.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const COUNTDOWN_HORIZON_SECONDS = 600; // the ring empties over ten minutes

const destinationCombo = document.getElementById("destination-combo");
const destinationSearch = document.getElementById("destination-search");
const destinationList = document.getElementById("destination-list");
const startSelect = document.getElementById("start-select");
const fromField = document.getElementById("from-field");
const locateBtn = document.getElementById("locate-btn");
const locationNote = document.getElementById("location-note");
const resultEl = document.getElementById("result");
const toastEl = document.getElementById("toast");
const installBtn = document.getElementById("install-btn");

const state = {
  destinationCode: null,
  startCode: null,
  startManual: false,
  startDistance: null, // metres, only when the start was chosen by geolocation
  position: null, // { latitude, longitude }, cached for the page session
  locating: false,
  locationNote: "",
  locationTone: "", // "" | "good" | "warn"
  forecast: null,
  fetchedAt: 0,
  error: null,
  status: "idle", // idle | locating | loading | ready | stale | error
  refreshing: false,
};

let requestSeq = 0;
let locateSeq = 0;
let toastTimer = 0;
let blurTimer = 0;
let stopMatches = [];
let activeIndex = -1;

/* ------------------------------------------------------------------ helpers */

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
    else if (key === "style") Object.assign(node.style, value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function svgIcon(paths) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

function refreshIcon() {
  return svgIcon(["M21 12a9 9 0 1 1-2.64-6.36", "M21 3v6h-6"]);
}

function alertIcon() {
  return svgIcon(["M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z", "M12 9v4", "M12 17h.01"]);
}

function showToast(text) {
  clearTimeout(toastTimer);
  toastEl.textContent = text;
  toastEl.classList.add("show");
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 3200);
}

function formatClock(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

function updatedLabel(elapsedMs) {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  if (seconds < 5) return "updated just now";
  if (seconds < 60) return `updated ${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  return `updated ${minutes} min ago`;
}

function withFocusPreserved(render) {
  const active = document.activeElement;
  const id = active && active.id ? active.id : null;
  render();
  if (id) {
    const next = document.getElementById(id);
    if (next && next !== document.activeElement) next.focus({ preventScroll: true });
  }
}

/* ------------------------------------------------------------------ URL state */

function readUrl() {
  const params = new URLSearchParams(window.location.search);
  const to = getStop(params.get("to"));
  const from = getStop(params.get("from") || params.get("stop"));
  const startValid = Boolean(
    to && from && from.code !== to.code && originsFor(to.code).some((s) => s.code === from.code),
  );
  return {
    destinationCode: to ? to.code : null,
    startCode: startValid ? from.code : null,
  };
}

function syncUrl() {
  const params = new URLSearchParams();
  if (state.destinationCode) {
    params.set("to", state.destinationCode.toLowerCase());
    if (state.startCode) params.set("from", state.startCode.toLowerCase());
  }
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
}

/* ------------------------------------------------------------------ selectors */

function setActiveOption(index) {
  const options = [...destinationList.querySelectorAll(".station-option")];
  if (!options.length) {
    activeIndex = -1;
    destinationSearch.removeAttribute("aria-activedescendant");
    return;
  }
  activeIndex = Math.max(0, Math.min(index, options.length - 1));
  options.forEach((option, i) => {
    const active = i === activeIndex;
    option.classList.toggle("is-active", active);
    option.setAttribute("aria-selected", active ? "true" : "false");
  });
  const activeOption = options[activeIndex];
  destinationSearch.setAttribute("aria-activedescendant", activeOption.id);
  activeOption.scrollIntoView({ block: "nearest" });
}

function showDestinationList({ query, activeCode = null }) {
  const stops = searchStops(query);
  stopMatches = stops;
  if (!stops.length) {
    destinationList.replaceChildren(
      el("li", {
        class: "station-empty",
        role: "presentation",
        text: `No stations match “${query.trim()}”.`,
      }),
    );
    destinationList.hidden = false;
    destinationSearch.setAttribute("aria-expanded", "true");
    destinationSearch.removeAttribute("aria-activedescendant");
    activeIndex = -1;
    return;
  }
  const nodes = stops.map((stop) =>
    el(
      "li",
      {
        id: `dest-opt-${stop.code}`,
        role: "option",
        class: "station-option",
        "data-code": stop.code,
        "aria-selected": "false",
      },
      el("span", { class: `station-dot ${stop.line}` }),
      el("span", { class: "station-name", text: stop.name }),
      el("span", { class: "station-line", text: lineName(stop.line) }),
    ),
  );
  destinationList.replaceChildren(...nodes);
  destinationList.hidden = false;
  destinationSearch.setAttribute("aria-expanded", "true");
  const code = activeCode || (query.trim() ? stops[0].code : null);
  if (code) {
    const idx = stops.findIndex((s) => s.code === code);
    setActiveOption(idx >= 0 ? idx : 0);
  } else {
    activeIndex = -1;
    destinationSearch.removeAttribute("aria-activedescendant");
  }
}

function closeDestinationList() {
  destinationList.hidden = true;
  destinationList.replaceChildren();
  destinationSearch.setAttribute("aria-expanded", "false");
  destinationSearch.removeAttribute("aria-activedescendant");
  stopMatches = [];
  activeIndex = -1;
}

function openForFocus() {
  clearTimeout(blurTimer);
  const selected = getStop(state.destinationCode);
  const matchesSelected = selected && destinationSearch.value.trim() === selected.name;
  showDestinationList({
    query: matchesSelected ? "" : destinationSearch.value,
    activeCode: selected ? selected.code : null,
  });
}

function selectDestination(stop) {
  if (!stop) return;
  destinationSearch.value = stop.name;
  closeDestinationList();
  applyDestination(stop.code);
  destinationSearch.blur();
}

function populateStartSelect() {
  const dest = getStop(state.destinationCode);
  fromField.hidden = !dest;
  locateBtn.hidden = !("geolocation" in navigator);
  if (!dest) {
    startSelect.replaceChildren(el("option", { value: "", text: "Choose your stop…" }));
    renderLocationNote();
    return;
  }
  const options = state.position ? nearestOrigins(state.position, dest.code) : originsFor(dest.code);
  const nodes = [el("option", { value: "", text: "Choose your stop…" })];
  for (const stop of options) {
    const suffix = typeof stop.distanceMeters === "number" ? ` · ${formatDistance(stop.distanceMeters)}` : "";
    nodes.push(el("option", { value: stop.code, text: `${stop.name}${suffix}` }));
  }
  startSelect.replaceChildren(...nodes);
  if (state.startCode) startSelect.value = state.startCode;
  renderLocationNote();
}

function renderLocationNote() {
  locationNote.textContent = state.locationNote;
  locationNote.className = `field-note${state.locationTone ? ` ${state.locationTone}` : ""}`;
}

function setLocationNote(text, tone = "") {
  state.locationNote = text;
  state.locationTone = tone;
  renderLocationNote();
}

/* ------------------------------------------------------------------ journey selection */

function resetForecast() {
  state.forecast = null;
  state.fetchedAt = 0;
  state.error = null;
  state.refreshing = false;
}

function selectStartAndLoad(code, { manual, distance, note, tone = "" }) {
  state.startCode = code;
  state.startManual = manual;
  state.startDistance = distance;
  state.locating = false;
  state.status = "loading";
  resetForecast();
  setLocationNote(note, tone);
  populateStartSelect();
  startSelect.value = code;
  syncUrl();
  renderResult();
  loadForecast();
}

function chooseNearestFromPosition() {
  const dest = getStop(state.destinationCode);
  if (!dest || !state.position) return;
  const ranked = nearestOrigins(state.position, dest.code);
  if (!ranked.length) {
    setLocationNote("No starting stop found for this destination — pick your stop above.", "warn");
    state.locating = false;
    state.status = "idle";
    populateStartSelect();
    renderResult();
    return;
  }
  const nearest = ranked[0];
  selectStartAndLoad(nearest.code, {
    manual: false,
    distance: nearest.distanceMeters,
    note: `Nearest stop to you: ${nearest.name} · ${formatDistance(nearest.distanceMeters)} away`,
    tone: "good",
  });
}

function startLocate() {
  const dest = getStop(state.destinationCode);
  if (!dest) return;
  locateBtn.hidden = !("geolocation" in navigator);
  if (!("geolocation" in navigator)) {
    state.locating = false;
    state.status = state.startCode ? state.status : "idle";
    setLocationNote("Location isn't available here — choose your starting stop above.", "warn");
    renderResult();
    return;
  }
  const seq = ++locateSeq;
  requestSeq++;
  state.locating = true;
  state.status = "locating";
  state.refreshing = false;
  setLocationNote("Finding your nearest stop…");
  populateStartSelect();
  renderResult();

  navigator.geolocation.getCurrentPosition(
    (position) => {
      if (seq !== locateSeq || !state.destinationCode) return;
      state.position = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };
      chooseNearestFromPosition();
    },
    (error) => {
      if (seq !== locateSeq) return;
      state.locating = false;
      const denied = error && error.code === 1;
      setLocationNote(
        denied
          ? "Location permission was denied — pick your starting stop above."
          : "Couldn't work out your location — pick your starting stop above.",
        "warn",
      );
      state.status = state.startCode ? (state.forecast ? "ready" : "loading") : "idle";
      renderResult();
    },
    { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
  );
}

function applyDestination(code) {
  const dest = getStop(code);
  requestSeq++;
  locateSeq++;
  resetForecast();
  state.destinationCode = dest ? dest.code : null;

  if (!dest) {
    destinationSearch.value = "";
    state.startCode = null;
    state.startManual = false;
    state.startDistance = null;
    state.locating = false;
    state.status = "idle";
    setLocationNote("");
    populateStartSelect();
    syncUrl();
    renderResult();
    return;
  }

  // A manually chosen start survives a destination change when it is still a
  // valid origin for the new destination.
  const stillValid =
    state.startManual &&
    state.startCode &&
    originsFor(dest.code).some((s) => s.code === state.startCode);

  if (stillValid) {
    state.locating = false;
    state.status = "loading";
    setLocationNote("Picked manually — use “Use my location” to find your nearest stop.");
    populateStartSelect();
    startSelect.value = state.startCode;
    syncUrl();
    renderResult();
    loadForecast();
    return;
  }

  state.startCode = null;
  state.startManual = false;
  state.startDistance = null;
  state.locating = false;
  setLocationNote("");
  populateStartSelect();
  if (state.position) {
    chooseNearestFromPosition();
  } else {
    startLocate();
  }
}

function onStartChange() {
  const stop = getStop(startSelect.value);
  requestSeq++;
  locateSeq++;
  state.locating = false;
  state.startManual = Boolean(stop);
  state.startCode = stop ? stop.code : null;
  state.startDistance = null;
  resetForecast();

  if (!stop) {
    state.status = "idle";
    setLocationNote("");
    syncUrl();
    renderResult();
    return;
  }

  selectStartAndLoad(stop.code, {
    manual: true,
    distance: null,
    note: "Picked manually — use “Use my location” to find your nearest stop.",
  });
}

function onLocateClick() {
  if (!state.destinationCode) return;
  requestSeq++;
  locateSeq++;
  state.locating = false;
  state.status = state.startCode ? (state.forecast ? "ready" : "loading") : "idle";
  startLocate();
}

/* ------------------------------------------------------------------ result views */

function iconImg() {
  return el("img", { src: "./icons/icon.svg", alt: "", width: "48", height: "48" });
}

function renderIntro() {
  const legend = el(
    "div",
    { class: "line-legend", "aria-label": "Luas lines" },
    ...LINES.map((line) => el("span", { class: `line-pill ${line.id}`, text: line.name })),
  );
  resultEl.replaceChildren(
    el(
      "div",
      { class: "card intro" },
      el("div", { class: "intro-icon" }, iconImg()),
      el("h2", { text: "Where are you headed?" }),
      el("p", { text: "Pick your destination station above and we'll find your nearest stop and the next tram going your way." }),
      legend,
    ),
  );
}

function renderLoading(note) {
  resultEl.replaceChildren(
    el(
      "div",
      { class: "card loading-card", "aria-busy": "true" },
      el("div", { class: "row" }, el("div", { class: "skeleton sm" }), el("div", { class: "skeleton ring" })),
      el("div", { class: "skeleton lg" }),
      el("p", { class: "loading-note", text: note }),
    ),
  );
}

function renderPickStart() {
  const dest = getStop(state.destinationCode);
  const hint =
    state.locationTone === "warn" && state.locationNote
      ? state.locationNote
      : `Pick your starting stop above and we'll show the next tram to ${dest ? dest.name : "your destination"}.`;
  resultEl.replaceChildren(
    el(
      "div",
      { class: "card intro" },
      el("div", { class: "intro-icon" }, iconImg()),
      el("h2", { text: "Choose your starting stop" }),
      el("p", { text: hint }),
    ),
  );
}

function renderErrorCard() {
  const offline = !navigator.onLine;
  const title = offline ? "You're offline" : "Couldn't reach live times";
  const body = offline
    ? "Live Luas times need a connection. Reconnect and try again — the app itself still works offline."
    : "The Luas forecast service didn't respond. It may be having a moment — try again shortly.";
  resultEl.replaceChildren(
    el(
      "div",
      { class: "card notice-card" },
      el("span", { class: "notice-icon" }, alertIcon()),
      el("h2", { text: title }),
      el("p", { text: body }),
      el(
        "button",
        { type: "button", class: "btn primary", id: "retry-btn", onclick: () => loadForecast() },
        refreshIcon(),
        el("span", { text: "Try again" }),
      ),
    ),
  );
}

function serviceBadge() {
  const message = state.forecast?.message || "";
  const normal = isServiceNormal(message);
  return el("span", {
    class: `status-badge${normal ? "" : " disrupted"}`,
    text: normal ? "Service normal" : message,
  });
}

function renderNoTrams() {
  const start = getStop(state.startCode);
  const dest = getStop(state.destinationCode);
  const journey = journeyDirection(state.startCode, state.destinationCode);
  const message = state.forecast?.message;
  const earlier = earlierOption(state.forecast, state.startCode, state.destinationCode);
  const nodes = [
    el(
      "div",
      { class: "card notice-card" },
      el("span", { class: "notice-icon" }, alertIcon()),
      el("h2", { text: `No trams to ${dest.name}` }),
      el("p", {
        text: `No upcoming trams to ${dest.name} are forecast from ${start.name}${
          journey ? ` (${journey.direction})` : ""
        } right now.${message ? ` ${message}.` : ""}`,
      }),
      el(
        "button",
        { type: "button", class: "btn primary", id: "retry-btn", onclick: () => loadForecast() },
        refreshIcon(),
        el("span", { text: "Refresh" }),
      ),
    ),
  ];
  if (earlier) nodes.push(buildEarlierCard(earlier, dest, false));
  const departures = departuresToward(state.forecast, state.startCode, state.destinationCode);
  if (departures.length) nodes.push(buildDepartureList(start, dest, departures));
  resultEl.replaceChildren(...nodes);
}

function buildDepartureList(start, dest, departures) {
  const elapsed = Date.now() - state.fetchedAt;
  const rows = departures.map((dep, i) => {
    const cd = tramCountdown(dep, elapsed);
    const shortLabel = `${dep.stopsShort} stop${dep.stopsShort === 1 ? "" : "s"}`;
    const note = dep.reachesDestination
      ? `reaches ${dest.name}`
      : `${shortLabel} short · does not reach ${dest.name}`;
    return el(
      "li",
      { class: `later-row departure-row${dep.reachesDestination ? "" : " is-partial"}` },
      el(
        "div",
        { class: "dep-time" },
        el("span", { class: "later-time", dataset: { liveDeparture: String(i) }, text: cd.label }),
        el("span", { class: "dep-clock", dataset: { liveDepartureClock: String(i) }, text: laterNote(dep, cd) }),
      ),
      el(
        "div",
        { class: "dep-info" },
        el("span", { class: "dep-dest", text: `to ${dep.destination}` }),
        el("span", { class: "dep-note", text: note }),
      ),
    );
  });
  return el(
    "section",
    { class: "card later-card", "aria-label": `Next times from ${start.name}` },
    el(
      "div",
      { class: "later-head" },
      el("h3", { text: `Next times from ${start.name}` }),
      el("span", { class: "later-legend", text: `Faded rows do not reach ${dest.name}` }),
    ),
    el("ul", { class: "later-list" }, rows),
  );
}

function buildEarlierCard(earlier, dest, hasMain) {
  const elapsed = Date.now() - state.fetchedAt;
  const shortLabel = `${earlier.stopsShort} stop${earlier.stopsShort === 1 ? "" : "s"} short of ${dest.name}`;
  const rows = earlier.trams.slice(0, 3).map((tram, i) => {
    const cd = tramCountdown(tram, elapsed);
    return el(
      "div",
      { class: "earlier-time" },
      el("span", { class: "earlier-time-value", dataset: { liveEarlier: String(i) }, text: cd.label }),
      el("small", { dataset: { liveEarlierNote: String(i) }, text: laterNote(tram, cd) }),
    );
  });
  return el(
    "section",
    { class: "card earlier-card", "aria-label": hasMain ? "Earlier tram option" : "Closest tram option" },
    el(
      "div",
      { class: "earlier-head" },
      el("span", { class: "earlier-badge", text: hasMain ? "Earlier option" : "Closest option" }),
      el("span", { class: "earlier-short", text: shortLabel }),
    ),
    el(
      "div",
      { class: "earlier-body" },
      el(
        "div",
        { class: "earlier-copy" },
        el("p", { class: "earlier-kicker", text: "Only goes as far as" }),
        el("h2", { class: "earlier-dest", text: earlier.stop.name }),
      ),
      el("div", { class: "earlier-times" }, rows),
    ),
    el("p", {
      class: "earlier-note",
      text: `This tram terminates at ${earlier.stop.name} and does not reach ${dest.name}.`,
    }),
  );
}

function buildCountdown(cd) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 120 120");
  svg.setAttribute("aria-hidden", "true");
  const track = document.createElementNS(SVG_NS, "circle");
  track.setAttribute("class", "ring-track");
  track.setAttribute("cx", "60");
  track.setAttribute("cy", "60");
  track.setAttribute("r", "52");
  const progress = document.createElementNS(SVG_NS, "circle");
  progress.setAttribute("class", "ring-progress");
  progress.setAttribute("cx", "60");
  progress.setAttribute("cy", "60");
  progress.setAttribute("r", "52");
  progress.setAttribute("pathLength", "100");
  progress.setAttribute("stroke-dasharray", "100");
  progress.setAttribute("stroke-dashoffset", String(ringOffset(cd)));
  progress.dataset.live = "ring";
  svg.append(track, progress);

  const value = el("span", {
    class: `countdown-value${cd.due ? " due" : ""}`,
    dataset: { live: "value" },
    text: cd.due ? "Due" : String(cd.minutes),
  });
  const unit = el("span", { class: "countdown-unit", dataset: { live: "unit" }, text: "min" });
  return el(
    "div",
    { class: "countdown", role: "timer", dataset: { live: "countdown" }, "aria-label": countdownAria(cd) },
    svg,
    el("div", { class: "countdown-face" }, value, unit),
  );
}

function ringOffset(cd) {
  const progress = cd.due ? 0 : Math.min(1, cd.seconds / COUNTDOWN_HORIZON_SECONDS);
  return (100 * (1 - progress)).toFixed(2);
}

function countdownAria(cd) {
  if (cd.due) return "Next tram is due";
  return `Next tram in ${cd.minutes} minute${cd.minutes === 1 ? "" : "s"}`;
}

function laterNote(tram, cd) {
  if (cd.due) return "arriving now";
  return `due ${formatClock(state.fetchedAt + tram.dueMins * 60_000)}`;
}

function renderJourney(trams) {
  const start = getStop(state.startCode);
  const dest = getStop(state.destinationCode);
  const journey = journeyDirection(state.startCode, state.destinationCode);
  const directionLabel = journey ? journey.direction : trams[0].direction;
  const first = trams[0];
  const elapsed = Date.now() - state.fetchedAt;
  const cd = tramCountdown(first, elapsed);

  const metaParts = [directionLabel, trams.length === 1 ? "last tram forecast" : `${trams.length} trams forecast`];
  if (typeof state.startDistance === "number") metaParts.push(`${formatDistance(state.startDistance)} away`);

  const nextCard = el(
    "article",
    { class: `card next-card line-${start.line}` },
    el(
      "div",
      { class: "next-head" },
      el("span", { class: "line-badge", text: lineName(start.line) }),
      el("span", { class: "direction-badge", text: directionLabel }),
      serviceBadge(),
    ),
    el(
      "div",
      { class: "next-body" },
      el(
        "div",
        { class: "next-copy" },
        el("p", { class: "next-kicker", text: `Next tram from ${start.name}` }),
        el("h2", { class: "next-dest", text: `to ${dest.name}` }),
        el("p", { class: "next-meta", text: metaParts.join(" · ") }),
      ),
      buildCountdown(cd),
    ),
    el(
      "div",
      { class: "next-foot" },
      el("p", { class: "updated", dataset: { live: "updated" }, text: `${updatedLabel(elapsed)} · refreshes every ${REFRESH_MS / 1000}s` }),
      el(
        "button",
        {
          type: "button",
          class: "btn refresh-btn",
          id: "refresh-btn",
          dataset: { live: "refresh" },
          onclick: () => loadForecast(),
        },
        refreshIcon(),
        el("span", { text: state.refreshing ? "Refreshing…" : "Refresh" }),
      ),
    ),
  );

  const nodes = [];
  if (state.error) {
    nodes.push(
      el(
        "div",
        { class: "stale-banner", role: "status" },
        el("span", { text: `Showing last known times · updated ${formatClock(state.fetchedAt)}` }),
        el("button", { type: "button", class: "btn", onclick: () => loadForecast() }, "Retry"),
      ),
    );
  }
  nodes.push(nextCard);

  const earlier = earlierOption(state.forecast, state.startCode, state.destinationCode);
  if (earlier) nodes.push(buildEarlierCard(earlier, dest, true));

  const departures = departuresToward(state.forecast, state.startCode, state.destinationCode);
  if (departures.length) nodes.push(buildDepartureList(start, dest, departures));

  resultEl.replaceChildren(...nodes);
}

function renderResult() {
  if (!state.destinationCode) {
    renderIntro();
    return;
  }
  if (state.locating) {
    renderLoading("Finding your nearest stop…");
    return;
  }
  if (!state.startCode) {
    renderPickStart();
    return;
  }
  if (state.status === "loading" || (!state.forecast && !state.error)) {
    renderLoading("Checking live times…");
    return;
  }
  if (!state.forecast) {
    renderErrorCard();
    return;
  }
  const trams = tramsToward(state.forecast, state.startCode, state.destinationCode);
  if (!trams.length) {
    renderNoTrams();
    return;
  }
  renderJourney(trams);
}

/* ------------------------------------------------------------------ live ticking */

function updateLive() {
  if (!state.forecast || !state.startCode || !state.destinationCode) return;
  const elapsed = Date.now() - state.fetchedAt;
  const trams = tramsToward(state.forecast, state.startCode, state.destinationCode);

  if (trams.length) {
    const first = trams[0];
    const cd = tramCountdown(first, elapsed);
    const value = resultEl.querySelector('[data-live="value"]');
    if (value) {
      value.textContent = cd.due ? "Due" : String(cd.minutes);
      value.classList.toggle("due", cd.due);
    }
    const ring = resultEl.querySelector('[data-live="ring"]');
    if (ring) ring.setAttribute("stroke-dashoffset", String(ringOffset(cd)));
    const timer = resultEl.querySelector('[data-live="countdown"]');
    if (timer) timer.setAttribute("aria-label", countdownAria(cd));

    const updated = resultEl.querySelector('[data-live="updated"]');
    if (updated && !state.error) {
      updated.textContent = `${updatedLabel(elapsed)} · refreshes every ${REFRESH_MS / 1000}s`;
    }
  }

  const departures = departuresToward(state.forecast, state.startCode, state.destinationCode);
  departures.forEach((dep, i) => {
    const dcd = tramCountdown(dep, elapsed);
    const timeNode = resultEl.querySelector(`[data-live-departure="${i}"]`);
    if (timeNode) timeNode.textContent = dcd.label;
    const clockNode = resultEl.querySelector(`[data-live-departure-clock="${i}"]`);
    if (clockNode) clockNode.textContent = laterNote(dep, dcd);
  });

  const earlier = earlierOption(state.forecast, state.startCode, state.destinationCode);
  if (!earlier) return;
  earlier.trams.slice(0, 3).forEach((tram, i) => {
    const ecd = tramCountdown(tram, elapsed);
    const timeNode = resultEl.querySelector(`[data-live-earlier="${i}"]`);
    if (timeNode) timeNode.textContent = ecd.label;
    const noteNode = resultEl.querySelector(`[data-live-earlier-note="${i}"]`);
    if (noteNode) noteNode.textContent = laterNote(tram, ecd);
  });
}

/* ------------------------------------------------------------------ data loading */

function syncRefreshButton() {
  const button = document.getElementById("refresh-btn");
  if (!button) return;
  button.disabled = state.refreshing;
  button.classList.toggle("spinning", state.refreshing);
  const label = button.querySelector("span");
  if (label) label.textContent = state.refreshing ? "Refreshing…" : "Refresh";
}

async function loadForecast({ silent = false } = {}) {
  const code = state.startCode;
  if (!code) return;
  const seq = ++requestSeq;
  state.refreshing = true;
  syncRefreshButton();
  if (!state.forecast) {
    state.status = "loading";
    state.error = null;
    renderResult();
  } else if (!silent) {
    state.error = null;
  }

  try {
    if (!navigator.onLine) throw new TypeError("offline");
    const response = await fetch(forecastUrl(code), { cache: "no-store" });
    if (!response.ok) throw new Error(`Luas feed returned HTTP ${response.status}`);
    const text = await response.text();
    if (seq !== requestSeq) return;
    const forecast = parseForecastXml(text);
    state.forecast = forecast;
    state.fetchedAt = Date.now();
    state.error = null;
    state.status = "ready";
    withFocusPreserved(renderResult);
  } catch (error) {
    if (seq !== requestSeq) return;
    state.error = error;
    state.status = state.forecast ? "stale" : "error";
    withFocusPreserved(renderResult);
  } finally {
    if (seq === requestSeq) {
      state.refreshing = false;
      syncRefreshButton();
    }
  }
}

/* ------------------------------------------------------------------ PWA chrome */

function setupInstallPrompt() {
  let deferredPrompt = null;
  const standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  if (standalone) {
    installBtn.hidden = true;
    return;
  }
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
    installBtn.hidden = false;
  });
  installBtn.addEventListener("click", async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    try {
      await deferredPrompt.userChoice;
    } catch {
      // The prompt can be dismissed; nothing to do.
    }
    deferredPrompt = null;
    installBtn.hidden = true;
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    installBtn.hidden = true;
    showToast("Installed — open Luas from your home screen.");
  });
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // Offline caching is a progressive enhancement; the app still works.
    });
  });
}

function setupLifecycle() {
  window.addEventListener("offline", () => {
    showToast("You're offline — live times paused");
  });
  window.addEventListener("online", () => {
    showToast("Back online");
    if (state.destinationCode && state.startCode) loadForecast({ silent: true });
  });
  document.addEventListener("visibilitychange", () => {
    if (
      document.visibilityState === "visible" &&
      state.destinationCode &&
      state.startCode &&
      Date.now() - state.fetchedAt > REFRESH_MS &&
      navigator.onLine
    ) {
      loadForecast({ silent: true });
    }
  });
  setInterval(() => {
    updateLive();
  }, 1000);
  setInterval(() => {
    if (
      document.visibilityState === "visible" &&
      state.destinationCode &&
      state.startCode &&
      !state.refreshing &&
      navigator.onLine
    ) {
      loadForecast({ silent: true });
    }
  }, REFRESH_MS);
}

function setupDestinationSearch() {
  destinationSearch.addEventListener("focus", openForFocus);
  destinationSearch.addEventListener("click", () => {
    if (destinationList.hidden) openForFocus();
  });
  destinationSearch.addEventListener("input", () => {
    const query = destinationSearch.value;
    if (!query.trim() && state.destinationCode) applyDestination(null);
    showDestinationList({ query });
  });
  destinationSearch.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (destinationList.hidden) {
        openForFocus();
        if (!stopMatches.length) return;
        setActiveOption(event.key === "ArrowDown" ? 0 : stopMatches.length - 1);
        return;
      }
      if (!stopMatches.length) return;
      if (event.key === "ArrowDown") setActiveOption(activeIndex < stopMatches.length - 1 ? activeIndex + 1 : activeIndex);
      else setActiveOption(activeIndex > 0 ? activeIndex - 1 : 0);
      return;
    }
    if (event.key === "Enter") {
      if (!destinationList.hidden && activeIndex >= 0 && stopMatches[activeIndex]) {
        event.preventDefault();
        selectDestination(stopMatches[activeIndex]);
      }
      return;
    }
    if (event.key === "Escape" && !destinationList.hidden) {
      event.preventDefault();
      closeDestinationList();
      const selected = getStop(state.destinationCode);
      destinationSearch.value = selected ? selected.name : "";
    }
  });
  destinationSearch.addEventListener("blur", () => {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      if (destinationCombo.contains(document.activeElement)) return;
      closeDestinationList();
      const selected = getStop(state.destinationCode);
      destinationSearch.value = selected ? selected.name : "";
    }, 160);
  });
  // Keep focus in the input while clicking an option so the tap selects
  // before any blur closes the list (especially on touch screens).
  destinationList.addEventListener("mousedown", (event) => event.preventDefault());
  destinationList.addEventListener("click", (event) => {
    const option = event.target.closest(".station-option");
    if (!option) return;
    selectDestination(getStop(option.dataset.code));
  });
}

function init() {
  const version = document.querySelector('meta[name="version"]')?.content;
  const versionEl = document.getElementById("app-version");
  if (version && versionEl) versionEl.textContent = version;

  setupDestinationSearch();
  startSelect.addEventListener("change", onStartChange);
  locateBtn.addEventListener("click", onLocateClick);
  setupInstallPrompt();
  registerServiceWorker();
  setupLifecycle();

  const initial = readUrl();
  if (initial.destinationCode) {
    const initialStop = getStop(initial.destinationCode);
    state.destinationCode = initialStop.code;
    destinationSearch.value = initialStop.name;
    if (initial.startCode) {
      state.startCode = initial.startCode;
      state.startManual = true;
      state.startDistance = null;
      state.status = "loading";
      populateStartSelect();
      startSelect.value = initial.startCode;
      setLocationNote("Picked manually — use “Use my location” to find your nearest stop.");
    }
  }

  renderResult();
  if (state.destinationCode) {
    if (state.startCode) loadForecast();
    else startLocate();
  }
}

init();
