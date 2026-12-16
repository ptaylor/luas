// luas.js — pure Luas forecast engine.
//
// DOM-free, storage-free and network-free so it imports cleanly into Node for
// the unit tests. `app.js` passes in the XML text fetched from the live feed;
// everything here is deterministic parsing, selection and countdown maths.

import { LINES, STOPS } from "./stops.js";

// Live forecasts come through the small Cloudflare Worker relay in worker/.
// TII's own feed (https://luasforecasts.rpa.ie/xml/get.ashx) sends no
// Access-Control-Allow-Origin header, so a browser cannot read it directly.
// The Worker fetches the XML server-side and adds CORS headers for the allowed
// origins; see README.md ("Live feed and CORS"). `forecastUrl` takes a base so
// the endpoint can be swapped without touching the rest of the engine.
export const FORECAST_ENDPOINT = "https://luas-forcast.pftylr.workers.dev/forcast";
export const REFRESH_MS = 30_000;

const STOPS_BY_CODE = new Map(STOPS.map((stop) => [stop.code.toUpperCase(), stop]));

export function getStop(code) {
  return STOPS_BY_CODE.get(String(code || "").toUpperCase()) || null;
}

export function stopsForLine(lineId) {
  return STOPS.filter((stop) => stop.line === lineId);
}

export function lineName(lineId) {
  const line = LINES.find((l) => l.id === lineId);
  return line ? line.name : lineId;
}

/* ------------------------------------------------------------------ network topology
 *
 * Red Line: a trunk (The Point → Belgard) that forks into two branches —
 * Tallaght (Cookstown, Hospital, Tallaght) and Saggart (Fettercairn → Saggart).
 * Trams run both ways along each path; a stop on the Tallaght branch cannot
 * reach Saggart directly, and vice versa.
 *
 * Green Line: one-way in the city centre around O'Connell Street and Abbey
 * Street. Northbound (Inbound) trams run:
 *   … St. Stephen's Green → Dawson → Westmoreland → O'Connell - GPO →
 *   O'Connell Upper → Dominick → … → Broombridge
 * Southbound (Outbound) trams run:
 *   Broombridge → … → Dominick → Parnell → Marlborough → Trinity → Dawson →
 *   St. Stephen's Green → …
 * So Westmoreland, O'Connell - GPO and O'Connell Upper are Inbound-only;
 * Parnell, Marlborough and Trinity are Outbound-only; Dawson, Dominick and the
 * outer stops are served both ways. Inbound short turns terminate at Parnell
 * after O'Connell Upper.
 */

const GREEN_NORTH_TO_SOUTH = stopsForLine("green").filter((s) => s.order <= 5).map((s) => s.code);
const GREEN_SOUTH_TO_NORTH = stopsForLine("green").filter((s) => s.order >= 13).map((s) => s.code);
const GREEN_OUTBOUND = [
  ...GREEN_NORTH_TO_SOUTH,
  "PAR", "MAR", "TRY", "DAW",
  ...GREEN_SOUTH_TO_NORTH,
];
const GREEN_INBOUND = [
  ...[...GREEN_SOUTH_TO_NORTH].reverse(),
  "DAW", "WES", "OGP", "OUP",
  ...[...GREEN_NORTH_TO_SOUTH].reverse(),
];
const GREEN_INBOUND_PARNELL = [
  ...[...GREEN_SOUTH_TO_NORTH].reverse(),
  "DAW", "WES", "OGP", "OUP", "PAR",
];

const RED_BRANCH_CODES = new Set(["COO", "HOS", "TAL", "FET", "CVN", "CIT", "FOR", "SAG"]);
const RED_TRUNK = stopsForLine("red").filter((s) => !RED_BRANCH_CODES.has(s.code)).map((s) => s.code);
const RED_TALLAGHT_BRANCH = ["COO", "HOS", "TAL"];
const RED_SAGGART_BRANCH = ["FET", "CVN", "CIT", "FOR", "SAG"];

const PATHS = [
  { line: "green", direction: "Inbound", increasing: "Inbound", branch: "Northbound", codes: GREEN_INBOUND },
  { line: "green", direction: "Inbound", increasing: "Inbound", branch: "Parnell", codes: GREEN_INBOUND_PARNELL },
  { line: "green", direction: "Outbound", increasing: "Outbound", branch: "Southbound", codes: GREEN_OUTBOUND },
  { line: "red", direction: null, increasing: "Outbound", branch: "Tallaght", codes: [...RED_TRUNK, ...RED_TALLAGHT_BRANCH] },
  { line: "red", direction: null, increasing: "Outbound", branch: "Saggart", codes: [...RED_TRUNK, ...RED_SAGGART_BRANCH] },
].map((path) => ({ ...path, index: new Map(path.codes.map((code, i) => [code, i])) }));

function pathsForLine(line) {
  return PATHS.filter((path) => path.line === line);
}

function normalizeName(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/\./g, "")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

const STOPS_BY_NAME = new Map(STOPS.map((stop) => [normalizeName(stop.name), stop]));

export function getStopByName(name) {
  return STOPS_BY_NAME.get(normalizeName(name)) || null;
}

/**
 * Search the stop list for the destination picker. Case-, accent- and
 * punctuation-insensitive; matches substrings of the station name or its
 * 3-letter code. Empty query returns every stop in line order, otherwise
 * name-prefix matches rank first, then name substrings, then code matches.
 */
export function searchStops(query) {
  const q = normalizeName(query);
  if (!q) return [...STOPS];
  const results = [];
  STOPS.forEach((stop, index) => {
    const name = normalizeName(stop.name);
    const code = stop.code.toLowerCase();
    if (!name.includes(q) && !code.includes(q)) return;
    let rank = 2;
    if (name.startsWith(q)) rank = 0;
    else if (name.includes(q)) rank = 1;
    results.push({ stop, rank, index });
  });
  results.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return results.map((entry) => entry.stop);
}

function directionOnPath(path, fromIndex, toIndex) {
  if (path.direction) {
    // One-way path (Green Line): indices increase in the direction of travel.
    return path.increasing === path.direction && fromIndex < toIndex ? path.direction : null;
  }
  if (fromIndex === toIndex) return null;
  return toIndex > fromIndex ? path.increasing : path.increasing === "Outbound" ? "Inbound" : "Outbound";
}

/**
 * Direction to travel from one stop to another on the same line:
 * { line, direction: "Inbound" | "Outbound", from, to }, or null when no
 * single tram runs between them (different lines, different Red Line branches,
 * against the one-way Green Line city loop, same stop or unknown stop).
 */
export function journeyDirection(fromCode, toCode) {
  const from = getStop(fromCode);
  const to = getStop(toCode);
  if (!from || !to || from.code === to.code || from.line !== to.line) return null;
  for (const path of pathsForLine(from.line)) {
    const fromIndex = path.index.get(from.code);
    const toIndex = path.index.get(to.code);
    if (fromIndex === undefined || toIndex === undefined) continue;
    const direction = directionOnPath(path, fromIndex, toIndex);
    if (direction) return { line: from.line, direction, from: from.code, to: to.code };
  }
  return null;
}

/** Every stop from which a single tram can reach `destinationCode`, excluding the destination itself. */
export function originsFor(destinationCode) {
  const destination = getStop(destinationCode);
  if (!destination) return [];
  return STOPS.filter(
    (stop) =>
      stop.code !== destination.code &&
      stop.line === destination.line &&
      journeyDirection(stop.code, destination.code) !== null,
  );
}

const EARTH_RADIUS_M = 6_371_000;

function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

/** Great-circle distance in metres between two WGS84 points. */
export function distanceMeters(lat1, lon1, lat2, lon2) {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Valid starting stops for a destination, nearest first, each with
 * `distanceMeters` added. `position` is { latitude, longitude }.
 */
export function nearestOrigins(position, destinationCode) {
  if (!position || typeof position.latitude !== "number" || typeof position.longitude !== "number") return [];
  return originsFor(destinationCode)
    .map((stop) => ({
      ...stop,
      distanceMeters: distanceMeters(position.latitude, position.longitude, stop.lat, stop.lon),
    }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters || a.order - b.order);
}

export function formatDistance(meters) {
  if (!Number.isFinite(meters) || meters < 0) return "";
  if (meters < 1000) {
    const rounded = Math.max(10, Math.round(meters / 10) * 10);
    if (rounded < 1000) return `${rounded} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

/* ------------------------------------------------------------------ cross-line interchange
 *
 * The Red and Green Lines cross in the city centre without sharing a stop, and
 * the Green Line city loop is one-way:
 *   - From the south (Green Inbound, northbound), the interchange is with
 *     O'Connell - GPO (Green) ↔ Abbey Street (Red), about 120 m apart.
 *   - From the north (Green Outbound, southbound), the interchange is with
 *     Marlborough (Green) ↔ Abbey Street (Red), about 80 m apart.
 * Red Line passengers heading to the Green Line use whichever Green stop
 * serves their destination in the right direction.
 */

const INTERCHANGE_PAIRS = [
  { red: "ABB", green: "OGP" }, // northbound Green side: O'Connell - GPO
  { red: "ABB", green: "MAR" }, // southbound Green side: Marlborough
];
const INTERCHANGE_LINKS = INTERCHANGE_PAIRS.map(({ red, green }) => {
  const redStop = getStop(red);
  const greenStop = getStop(green);
  return {
    red: redStop,
    green: greenStop,
    walkMeters: distanceMeters(redStop.lat, redStop.lon, greenStop.lat, greenStop.lon),
  };
});

function makeInterchangePlan(from, destination, link, firstLeg, onwardDirection) {
  return {
    mode: "interchange",
    from,
    destination,
    tramDestination: from.line === "green" ? link.green : link.red,
    direction: firstLeg.direction,
    changeTo: from.line === "green" ? link.red : link.green,
    walkMeters: link.walkMeters,
    onwardDirection,
  };
}

/**
 * Plan a single-line journey or a cross-line journey via the city-centre
 * interchange. Returns null when `fromCode` cannot reach `destinationCode`
 * directly or via the other line. For an interchange plan:
 *   mode              — "interchange"
 *   tramDestination   — the crossover stop to ride to on the start line
 *   direction         — Inbound/Outbound for the first tram leg
 *   changeTo          — the stop on the destination line to walk to
 *   walkMeters        — walking distance between crossover and changeTo
 *   onwardDirection   — Inbound/Outbound for the second leg, or null when
 *                       changeTo is already the final destination
 */
export function journeyPlan(fromCode, destinationCode) {
  const from = getStop(fromCode);
  const destination = getStop(destinationCode);
  if (!from || !destination || from.code === destination.code) return null;
  if (from.line === destination.line) {
    const dir = journeyDirection(from.code, destination.code);
    if (!dir) return null;
    return {
      mode: "direct",
      from,
      destination,
      tramDestination: destination,
      direction: dir.direction,
      changeTo: null,
      walkMeters: 0,
      onwardDirection: null,
    };
  }
  if (from.line === "green" && destination.line === "red") {
    let best = null;
    for (const link of INTERCHANGE_LINKS) {
      const firstLeg = journeyDirection(from.code, link.green.code);
      if (!firstLeg) continue;
      let onwardDirection = null;
      if (link.red.code !== destination.code) {
        const onward = journeyDirection(link.red.code, destination.code);
        if (!onward) continue;
        onwardDirection = onward.direction;
      }
      if (!best || link.walkMeters < best.link.walkMeters) best = { link, firstLeg, onwardDirection };
    }
    return best ? makeInterchangePlan(from, destination, best.link, best.firstLeg, best.onwardDirection) : null;
  }
  if (from.line === "red" && destination.line === "green") {
    const firstLeg = journeyDirection(from.code, INTERCHANGE_PAIRS[0].red);
    if (!firstLeg) return null;
    let best = null;
    for (const link of INTERCHANGE_LINKS) {
      let onwardDirection = null;
      if (link.green.code !== destination.code) {
        const onward = journeyDirection(link.green.code, destination.code);
        if (!onward) continue;
        onwardDirection = onward.direction;
      }
      if (!best || link.walkMeters < best.link.walkMeters) best = { link, onwardDirection };
    }
    return best ? makeInterchangePlan(from, destination, best.link, firstLeg, best.onwardDirection) : null;
  }
  return null;
}

/** Every stop from which the destination can be reached, directly or via the interchange. */
export function journeyOrigins(destinationCode) {
  const destination = getStop(destinationCode);
  if (!destination) return [];
  return STOPS.filter(
    (stop) => stop.code !== destination.code && journeyPlan(stop.code, destination.code) !== null,
  );
}

/**
 * All valid journey origins for a destination, nearest first, with
 * `distanceMeters` added. This includes destinations on the other line via
 * the interchange when that stop is nearer to the passenger.
 */
export function nearestJourneyOrigins(position, destinationCode) {
  if (!position || typeof position.latitude !== "number" || typeof position.longitude !== "number") return [];
  return journeyOrigins(destinationCode)
    .map((stop) => ({
      ...stop,
      distanceMeters: distanceMeters(position.latitude, position.longitude, stop.lat, stop.lon),
    }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters || a.order - b.order);
}

export function forecastUrl(code, base = FORECAST_ENDPOINT) {
  const stop = getStop(code);
  if (!stop) throw new Error(`Unknown Luas stop code: ${code}`);
  return `${base}?action=forecast&stop=${encodeURIComponent(stop.code.toLowerCase())}&encrypt=false`;
}

function decodeXml(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseAttrs(raw) {
  const attrs = {};
  for (const match of raw.matchAll(/([A-Za-z_:][\w:.-]*)="([^"]*)"/g)) {
    attrs[match[1]] = decodeXml(match[2]);
  }
  return attrs;
}

function parseTram(attrs) {
  const raw = (attrs.dueMins || "").trim();
  const destination = (attrs.destination || "").trim();
  if (raw.toUpperCase() === "DUE") {
    return { destination, due: true, dueMins: 0, rawDue: raw };
  }
  if (/^\d+$/.test(raw)) {
    return { destination, due: false, dueMins: Number(raw), rawDue: raw };
  }
  // Pseudo-trams carry a notice such as "No trams forecast" or
  // "No Northbound Service" instead of a time; they are not services.
  return { destination, due: false, dueMins: null, rawDue: raw, notice: true };
}

/**
 * Parse the forecast XML returned by action=forecast.
 * Returns { stop, code, created, message, directions } where each direction is
 * { name, trams: [{ destination, due, dueMins, rawDue }], notices: [string] }.
 */
export function parseForecastXml(xml) {
  if (typeof xml !== "string" || !/<stopInfo\b/.test(xml)) {
    throw new Error("Unexpected response from the Luas feed");
  }
  const open = xml.match(/<stopInfo\b([^>]*)>/);
  const info = parseAttrs(open[1]);
  const messageMatch = xml.match(/<message>([\s\S]*?)<\/message>/);
  const directions = [];

  for (const match of xml.matchAll(/<direction\b([^>]*)>([\s\S]*?)<\/direction>/g)) {
    const dirAttrs = parseAttrs(match[1]);
    const trams = [];
    const notices = [];
    for (const tramMatch of match[2].matchAll(/<tram\b([^>]*?)\/?>/g)) {
      const tram = parseTram(parseAttrs(tramMatch[1]));
      if (tram.notice) {
        if (tram.destination) notices.push(tram.destination);
        continue;
      }
      if (!tram.destination) continue;
      trams.push({
        destination: tram.destination,
        due: tram.due,
        dueMins: tram.dueMins,
        rawDue: tram.rawDue,
      });
    }
    trams.sort((a, b) => Number(a.dueMins) - Number(b.dueMins));
    directions.push({ name: dirAttrs.name || "", trams, notices });
  }

  return {
    stop: info.stop || "",
    code: (info.stopAbv || "").toUpperCase(),
    created: info.created || "",
    message: messageMatch ? decodeXml(messageMatch[1]).trim() : "",
    directions,
  };
}

function etaKey(tram) {
  return tram.due ? -1 : tram.dueMins;
}

/**
 * Distinct destinations currently served from this stop, soonest first.
 * Each entry is { name, direction, due: boolean, dueMins: number } where
 * `direction` is the feed's Inbound/Outbound label.
 */
export function destinations(forecast) {
  const seen = new Map();
  for (const direction of forecast.directions) {
    for (const tram of direction.trams) {
      const key = `${direction.name}|${tram.destination}`;
      const existing = seen.get(key);
      if (!existing) {
        seen.set(key, {
          name: tram.destination,
          direction: direction.name,
          due: tram.due,
          dueMins: tram.dueMins,
        });
      } else if (etaKey(tram) < etaKey(existing)) {
        existing.due = tram.due;
        existing.dueMins = tram.dueMins;
      }
    }
  }
  return [...seen.values()].sort((a, b) => {
    const diff = (a.due ? -1 : a.dueMins) - (b.due ? -1 : b.dueMins);
    return diff !== 0 ? diff : a.name.localeCompare(b.name);
  });
}

/**
 * All upcoming trams to a particular destination, soonest first. Matching is
 * case-insensitive and the canonical destination name from the feed is kept.
 */
export function tramsTo(forecast, destination) {
  const wanted = String(destination || "").trim().toLowerCase();
  if (!wanted) return [];
  const matches = [];
  for (const direction of forecast.directions) {
    for (const tram of direction.trams) {
      if (tram.destination.toLowerCase() === wanted) {
        matches.push({ ...tram, direction: direction.name });
      }
    }
  }
  return matches.sort((a, b) => etaKey(a) - etaKey(b));
}

function tramServesStop(from, destination, tram, direction) {
  const tramStop = getStopByName(tram.destination);
  for (const path of pathsForLine(from.line)) {
    if (path.direction && path.direction !== direction) continue;
    const fromIndex = path.index.get(from.code);
    const toIndex = path.index.get(destination.code);
    if (fromIndex === undefined || toIndex === undefined) continue;
    const increasing = path.increasing === direction;
    if (increasing ? !(fromIndex < toIndex) : !(toIndex < fromIndex)) continue;
    if (tramStop) {
      const tramIndex = path.index.get(tramStop.code);
      if (tramIndex === undefined) continue;
      if (increasing ? toIndex <= tramIndex : tramIndex <= toIndex) return true;
    } else if (normalizeName(tram.destination) === normalizeName(destination.name)) {
      // A destination name missing from stops.js: trust the feed's direction
      // when the tram names the passenger's destination itself.
      return true;
    }
  }
  return false;
}

function partialProgress(from, destination, tram, direction) {
  const tramStop = getStopByName(tram.destination);
  if (!tramStop) return null;
  let best = null;
  for (const tramPath of pathsForLine(from.line)) {
    if (tramPath.direction && tramPath.direction !== direction) continue;
    const fromIndex = tramPath.index.get(from.code);
    const tramIndex = tramPath.index.get(tramStop.code);
    if (fromIndex === undefined || tramIndex === undefined) continue;
    const increasing = tramPath.increasing === direction;
    if (increasing ? !(tramIndex > fromIndex) : !(tramIndex < fromIndex)) continue;
    const step = increasing ? 1 : -1;
    const served = [];
    for (let i = fromIndex; ; i += step) {
      served.push(tramPath.codes[i]);
      if (i === tramIndex) break;
    }
    for (const destPath of pathsForLine(from.line)) {
      if (destPath.direction && destPath.direction !== direction) continue;
      const originIdx = destPath.index.get(from.code);
      const destIdx = destPath.index.get(destination.code);
      if (originIdx === undefined || destIdx === undefined) continue;
      const destIncreasing = destPath.increasing === direction;
      if (destIncreasing ? !(originIdx < destIdx) : !(destIdx < originIdx)) continue;
      for (const code of served) {
        const idx = destPath.index.get(code);
        if (idx === undefined) continue;
        if (destIncreasing) {
          if (idx <= originIdx || idx >= destIdx) continue;
          if (!best || idx > best.idx) best = { idx, code, destIdx };
        } else {
          if (idx >= originIdx || idx <= destIdx) continue;
          if (!best || idx < best.idx) best = { idx, code, destIdx };
        }
      }
    }
  }
  if (!best || best.code === from.code) return null;
  const stopsShort = Math.abs(best.destIdx - best.idx);
  if (stopsShort <= 0) return null;
  return { reach: getStop(best.code), stopsShort };
}

/**
 * Upcoming trams from `fromCode` that will actually pass through `toCode` on
 * the way to their own destination, soonest first. Filters on the direction of
 * travel (Inbound/Outbound), the one-way Green Line city loop, the Red Line
 * trunk/branches, and whether the tram's destination lies at or beyond the
 * passenger's stop.
 */
export function tramsToward(forecast, fromCode, toCode) {
  const journey = journeyDirection(fromCode, toCode);
  if (!journey) return [];
  const from = getStop(fromCode);
  const destination = getStop(toCode);
  const matches = [];
  for (const direction of forecast.directions) {
    if (direction.name.toLowerCase() !== journey.direction.toLowerCase()) continue;
    for (const tram of direction.trams) {
      if (!tramServesStop(from, destination, tram, journey.direction)) continue;
      matches.push({ ...tram, direction: direction.name, toward: destination.name });
    }
  }
  return matches.sort((a, b) => etaKey(a) - etaKey(b));
}

/**
 * Direction-matching trams that stop short of `toCode`: short turns (e.g. a
 * Sandyford tram when you want Central Park), trams that fork onto the other
 * Red branch, or Green Line trams that leave via the other side of the city
 * loop. Each entry includes `reach` — the stop nearest the destination that
 * the tram does serve — and `stopsShort`. Sorted soonest first.
 */
export function shortTurnsToward(forecast, fromCode, toCode) {
  const journey = journeyDirection(fromCode, toCode);
  if (!journey) return [];
  const from = getStop(fromCode);
  const destination = getStop(toCode);
  const partials = [];
  for (const direction of forecast.directions) {
    if (direction.name.toLowerCase() !== journey.direction.toLowerCase()) continue;
    for (const tram of direction.trams) {
      if (tramServesStop(from, destination, tram, journey.direction)) continue;
      const progress = partialProgress(from, destination, tram, journey.direction);
      if (!progress) continue;
      partials.push({
        ...tram,
        direction: direction.name,
        toward: destination.name,
        reach: progress.reach,
        stopsShort: progress.stopsShort,
      });
    }
  }
  return partials.sort((a, b) => etaKey(a) - etaKey(b));
}

/**
 * Every upcoming tram travelling in the right direction from `fromCode`,
 * including both those that reach `toCode` and short turns / other-branch
 * trams that stop short. Sorted soonest first. Each entry adds:
 *   reachesDestination — true when the tram passes through toCode
 *   reach              — the stop furthest toward the destination it serves
 *                        (the destination itself when reachesDestination)
 *   stopsShort         — number of stops from `reach` to the destination
 *                        (0 when reachesDestination)
 * Used for the full "next times" list, where unsuitable trams are faded.
 */
export function departuresToward(forecast, fromCode, toCode) {
  const journey = journeyDirection(fromCode, toCode);
  if (!journey) return [];
  const from = getStop(fromCode);
  const destination = getStop(toCode);
  const departures = [];
  for (const direction of forecast.directions) {
    if (direction.name.toLowerCase() !== journey.direction.toLowerCase()) continue;
    for (const tram of direction.trams) {
      if (tramServesStop(from, destination, tram, journey.direction)) {
        departures.push({
          ...tram,
          direction: direction.name,
          toward: destination.name,
          reachesDestination: true,
          reach: destination,
          stopsShort: 0,
        });
        continue;
      }
      const progress = partialProgress(from, destination, tram, journey.direction);
      if (!progress) continue;
      departures.push({
        ...tram,
        direction: direction.name,
        toward: destination.name,
        reachesDestination: false,
        reach: progress.reach,
        stopsShort: progress.stopsShort,
      });
    }
  }
  return departures.sort((a, b) => etaKey(a) - etaKey(b));
}

/**
 * The most useful earlier short-turn option, if any: among trams that stop
 * short of the destination and arrive before the next full tram, pick the
 * stop closest to the destination (fewest stops short) and return every
 * earlier tram that reaches it.
 * Returns { stop, stopsShort, trams } or null.
 */
export function earlierOption(forecast, fromCode, toCode) {
  const full = tramsToward(forecast, fromCode, toCode);
  const partials = shortTurnsToward(forecast, fromCode, toCode);
  if (!partials.length) return null;
  const cutoff = full.length ? etaKey(full[0]) : Infinity;
  const earlier = partials.filter((p) => etaKey(p) < cutoff);
  if (!earlier.length) return null;
  const stopsShort = Math.min(...earlier.map((p) => p.stopsShort));
  const closest = earlier.find((p) => p.stopsShort === stopsShort);
  return {
    stop: closest.reach,
    stopsShort,
    trams: earlier.filter((p) => p.reach.code === closest.reach.code),
  };
}

/**
 * Countdown for one tram after `elapsedMs` since the feed response arrived.
 * `due` is true when the feed said DUE or the quoted minutes have run out.
 */
export function tramCountdown(tram, elapsedMs) {
  if (tram.due) return { due: true, seconds: 0, minutes: 0, label: "Due" };
  const seconds = Math.max(0, tram.dueMins * 60 - Math.max(0, Math.floor(elapsedMs / 1000)));
  if (seconds <= 0) return { due: true, seconds: 0, minutes: 0, label: "Due" };
  const minutes = Math.ceil(seconds / 60);
  return { due: false, seconds, minutes, label: `${minutes} min` };
}

export function isServiceNormal(message) {
  return !message || /normal/i.test(message);
}
