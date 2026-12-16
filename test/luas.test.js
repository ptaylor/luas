import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LINES, STOPS } from "../js/stops.js";
import {
  FORECAST_ENDPOINT,
  REFRESH_MS,
  getStop,
  stopsForLine,
  lineName,
  forecastUrl,
  parseForecastXml,
  destinations,
  tramsTo,
  tramsToward,
  shortTurnsToward,
  departuresToward,
  earlierOption,
  journeyDirection,
  originsFor,
  nearestOrigins,
  journeyPlan,
  journeyOrigins,
  nearestJourneyOrigins,
  distanceMeters,
  formatDistance,
  getStopByName,
  searchStops,
  tramCountdown,
  isServiceNormal,
} from "../js/luas.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (name) => fs.readFileSync(path.join(ROOT, "test/fixtures", name), "utf8");

test("vendored stop list covers both Luas lines with unique codes", () => {
  assert.equal(STOPS.length, 67);
  assert.deepEqual(LINES.map((l) => l.id), ["red", "green"]);
  assert.equal(new Set(STOPS.map((s) => s.code)).size, 67);
  assert.equal(stopsForLine("red").length, 32);
  assert.equal(stopsForLine("green").length, 35);
  assert.deepEqual(getStop("ran"), {
    code: "RAN",
    name: "Ranelagh",
    line: "green",
    order: 16,
    parkRide: false,
    cyclePark: true,
    lat: 53.326433,
    lon: -6.256203,
  });
  assert.equal(getStop("heu").name, "Heuston");
  assert.equal(getStop("nope"), null);
  assert.equal(getStop(null), null);
  assert.equal(lineName("green"), "Green Line");
  assert.equal(lineName("red"), "Red Line");
});

test("forecast URL points at the Worker relay with a lowercase stop code", () => {
  assert.equal(FORECAST_ENDPOINT, "https://luas-forcast.pftylr.workers.dev/forcast");
  assert.equal(
    forecastUrl("RAN"),
    "https://luas-forcast.pftylr.workers.dev/forcast?action=forecast&stop=ran&encrypt=false",
  );
  assert.equal(forecastUrl("heu", "https://relay.example/luas"), "https://relay.example/luas?action=forecast&stop=heu&encrypt=false");
  assert.throws(() => forecastUrl("ZZZ"), /Unknown Luas stop code/);
  assert.equal(REFRESH_MS, 30_000);
});

test("parses a Green Line forecast snapshot", () => {
  const forecast = parseForecastXml(fixture("forecast-ran.xml"));
  assert.equal(forecast.stop, "Ranelagh");
  assert.equal(forecast.code, "RAN");
  assert.equal(forecast.created, "2026-12-15T20:06:08");
  assert.equal(forecast.message, "Green Line services operating normally");
  assert.deepEqual(forecast.directions.map((d) => d.name), ["Inbound", "Outbound"]);

  const inbound = forecast.directions[0];
  assert.equal(inbound.trams.length, 7);
  assert.deepEqual(inbound.trams[0], {
    destination: "Broombridge",
    due: true,
    dueMins: 0,
    rawDue: "DUE",
  });
  assert.deepEqual(inbound.notices, []);

  const outbound = forecast.directions[1];
  assert.equal(outbound.trams[0].destination, "Sandyford");
  assert.equal(outbound.trams[0].dueMins, 5);
});

test("destinations are deduplicated and ordered by soonest tram", () => {
  const forecast = parseForecastXml(fixture("forecast-ran.xml"));
  assert.deepEqual(
    destinations(forecast).map((d) => [d.name, d.direction, d.due, d.dueMins]),
    [
      ["Broombridge", "Inbound", true, 0],
      ["Sandyford", "Outbound", false, 5],
      ["Parnell", "Inbound", false, 6],
      ["Brides Glen", "Outbound", false, 8],
    ],
  );
});

test("tramsTo selects one destination soonest first, case-insensitively", () => {
  const ran = parseForecastXml(fixture("forecast-ran.xml"));
  const broom = tramsTo(ran, "broombridge");
  assert.deepEqual(broom.map((t) => t.dueMins), [0, 11, 27]);
  assert.ok(broom.every((t) => t.destination === "Broombridge" && t.direction === "Inbound"));
  assert.equal(broom[0].due, true);

  const heu = parseForecastXml(fixture("forecast-heuston.xml"));
  const tallaght = tramsTo(heu, "Tallaght");
  assert.deepEqual(tallaght.map((t) => [t.dueMins, t.direction]), [
    [3, "Outbound"],
    [14, "Outbound"],
    [27, "Outbound"],
  ]);
  assert.deepEqual(tramsTo(heu, "The Point").map((t) => t.dueMins), [12, 13, 25, 33, 43]);
  assert.deepEqual(tramsTo(heu, "Nowhere"), []);
  assert.deepEqual(tramsTo(heu, ""), []);
});

test("notice pseudo-trams are kept out of destinations and trams", () => {
  const conn = parseForecastXml(fixture("forecast-connolly.xml"));
  assert.equal(conn.directions[0].trams.length, 0);
  assert.deepEqual(conn.directions[0].notices, ["No trams forecast"]);
  assert.deepEqual(destinations(conn).map((d) => d.name), ["Saggart"]);
  assert.deepEqual(tramsTo(conn, "Saggart").map((t) => t.dueMins), [5]);
  assert.deepEqual(tramsTo(conn, "No trams forecast"), []);
});

test("network topology: one-way Green Line city loop and forked Red Line", () => {
  assert.deepEqual(journeyDirection("RAN", "OGP"), { line: "green", direction: "Inbound", from: "RAN", to: "OGP" });
  assert.equal(journeyDirection("RAN", "WES").direction, "Inbound");
  assert.deepEqual(journeyDirection("RAN", "BRI"), { line: "green", direction: "Outbound", from: "RAN", to: "BRI" });
  // Parnell-terminating inbound trams reach Parnell from the south.
  assert.equal(journeyDirection("RAN", "PAR").direction, "Inbound");
  // One-way loop: from the south, northbound trams use O'Connell - GPO /
  // Westmoreland and do not serve Marlborough or Trinity.
  assert.equal(journeyDirection("RAN", "MAR"), null);
  assert.equal(journeyDirection("RAN", "TRY"), null);
  // From the north, southbound trams use Parnell/Marlborough/Trinity and do
  // not serve O'Connell - GPO or Westmoreland.
  assert.equal(journeyDirection("DOM", "MAR").direction, "Outbound");
  assert.equal(journeyDirection("DOM", "PAR").direction, "Outbound");
  assert.equal(journeyDirection("DOM", "OGP"), null);
  assert.equal(journeyDirection("BRO", "STS").direction, "Outbound");
  assert.equal(journeyDirection("STS", "BRO").direction, "Inbound");
  assert.equal(journeyDirection("HEU", "TAL").direction, "Outbound");
  assert.equal(journeyDirection("TAL", "HEU").direction, "Inbound");
  assert.equal(journeyDirection("FET", "HEU").direction, "Inbound");
  assert.equal(journeyDirection("FET", "SAG").direction, "Outbound");
  assert.equal(journeyDirection("SAG", "BEL").direction, "Inbound");
  assert.equal(journeyDirection("COO", "HEU").direction, "Inbound");
  // Different lines, the two Red Line branches, same stop and unknown stops.
  assert.equal(journeyDirection("RAN", "HEU"), null);
  assert.equal(journeyDirection("COO", "SAG"), null);
  assert.equal(journeyDirection("HEU", "HEU"), null);
  assert.equal(journeyDirection("RAN", "ZZZ"), null);
});

test("originsFor only offers stops with a single-tram route to the destination", () => {
  assert.equal(originsFor("TAL").length, 26);
  assert.equal(originsFor("TAL").some((s) => s.code === "FET"), false, "Saggart branch cannot reach Tallaght");
  assert.equal(originsFor("TAL").some((s) => s.code === "TAL"), false, "destination is not an origin");
  assert.equal(originsFor("SAG").length, 28);
  assert.equal(originsFor("SAG").some((s) => s.code === "COO"), false);
  assert.equal(originsFor("HEU").length, 31);
  assert.ok(originsFor("HEU").some((s) => s.code === "TAL"));
  assert.ok(originsFor("HEU").some((s) => s.code === "SAG"));
  // Green outbound path excludes the northbound-only city stops.
  assert.equal(originsFor("BRI").length, 31);
  assert.ok(originsFor("BRI").every((s) => s.line === "green"));
  assert.equal(originsFor("BRI").some((s) => ["OGP", "OUP", "WES"].includes(s.code)), false);
  assert.equal(originsFor("MAR").length, 7);
  assert.ok(originsFor("MAR").every((s) => ["BRO", "CAB", "PHI", "GRA", "BRD", "DOM", "PAR"].includes(s.code)));
  assert.equal(originsFor("OGP").length, 24);
  assert.equal(originsFor("PAR").length, 32);
  assert.deepEqual(originsFor("ZZZ"), []);
});

test("nearestOrigins ranks valid stops by distance from a position", () => {
  assert.deepEqual(nearestOrigins(null, "TAL"), []);
  const heuston = getStop("HEU");
  const ranked = nearestOrigins({ latitude: heuston.lat, longitude: heuston.lon }, "TAL");
  assert.equal(ranked[0].code, "HEU");
  assert.ok(ranked[0].distanceMeters < 1);
  assert.equal(ranked.length, originsFor("TAL").length);

  // Standing at Saggart: Saggart itself is not a valid origin for Tallaght,
  // so the nearest valid stop is on the shared trunk or Tallaght branch.
  const saggart = getStop("SAG");
  const rankedFromSaggart = nearestOrigins({ latitude: saggart.lat, longitude: saggart.lon }, "TAL");
  assert.notEqual(rankedFromSaggart[0].code, "SAG");
  assert.equal(rankedFromSaggart[0].line, "red");
  assert.ok(rankedFromSaggart[0].distanceMeters > 0);
  assert.ok(rankedFromSaggart.every((s, i) => i === 0 || s.distanceMeters >= rankedFromSaggart[i - 1].distanceMeters));

  // Green Line destination from Ranelagh picks Ranelagh itself.
  const ranelagh = getStop("RAN");
  assert.equal(nearestOrigins({ latitude: ranelagh.lat, longitude: ranelagh.lon }, "BRI")[0].code, "RAN");
});

test("cross-line journeys use direction-aware Green Line interchanges", () => {
  // From the south (Green Inbound), the crossover is O'Connell - GPO
  // (about 120 m from Abbey Street). Example: Balally -> Smithfield.
  const fromSouth = journeyPlan("BAL", "SMI");
  assert.equal(fromSouth.mode, "interchange");
  assert.equal(fromSouth.destination.code, "SMI");
  assert.equal(fromSouth.tramDestination.code, "OGP");
  assert.equal(fromSouth.direction, "Inbound");
  assert.equal(fromSouth.changeTo.code, "ABB");
  assert.equal(fromSouth.onwardDirection, "Outbound");
  assert.ok(fromSouth.walkMeters > 100 && fromSouth.walkMeters < 140);
  assert.equal(formatDistance(fromSouth.walkMeters), "120 m");

  // From the north (Green Outbound), the crossover is Marlborough
  // (about 80 m from Abbey Street). Example: Dominick -> Smithfield.
  const fromNorth = journeyPlan("DOM", "SMI");
  assert.equal(fromNorth.mode, "interchange");
  assert.equal(fromNorth.tramDestination.code, "MAR");
  assert.equal(fromNorth.direction, "Outbound");
  assert.equal(fromNorth.changeTo.code, "ABB");
  assert.equal(fromNorth.onwardDirection, "Outbound");
  assert.ok(fromNorth.walkMeters > 50 && fromNorth.walkMeters < 100);
  assert.equal(formatDistance(fromNorth.walkMeters), "80 m");

  // Red Line start to a southern Green Line destination: walk from Abbey
  // Street to Marlborough and take Outbound Green.
  const toSouthGreen = journeyPlan("HEU", "CPK");
  assert.equal(toSouthGreen.mode, "interchange");
  assert.equal(toSouthGreen.tramDestination.code, "ABB");
  assert.equal(toSouthGreen.direction, "Inbound");
  assert.equal(toSouthGreen.changeTo.code, "MAR");
  assert.equal(toSouthGreen.onwardDirection, "Outbound");

  // Red Line start to a northern Green Line destination: walk to O'Connell - GPO
  // and take Inbound Green.
  const toNorthGreen = journeyPlan("HEU", "BRO");
  assert.equal(toNorthGreen.mode, "interchange");
  assert.equal(toNorthGreen.tramDestination.code, "ABB");
  assert.equal(toNorthGreen.changeTo.code, "OGP");
  assert.ok(toNorthGreen.walkMeters > 100 && toNorthGreen.walkMeters < 140);
  assert.equal(toNorthGreen.onwardDirection, "Inbound");

  // Destination is the interchange stop itself: no second tram leg needed.
  const atInterchangeDest = journeyPlan("BAL", "ABB");
  assert.equal(atInterchangeDest.mode, "interchange");
  assert.equal(atInterchangeDest.tramDestination.code, "OGP");
  assert.equal(atInterchangeDest.changeTo.code, "ABB");
  assert.equal(atInterchangeDest.onwardDirection, null);

  // Direct journeys stay direct, including one-way city-loop destinations.
  const direct = journeyPlan("RAN", "BRI");
  assert.equal(direct.mode, "direct");
  assert.equal(direct.tramDestination.code, "BRI");
  assert.equal(direct.changeTo, null);
  assert.equal(direct.walkMeters, 0);
  assert.equal(journeyPlan("BAL", "OGP").mode, "direct");
  assert.equal(journeyPlan("BAL", "MAR"), null, "Marlborough is southbound-only");
  assert.equal(journeyPlan("BAL", "TRY"), null, "Trinity is southbound-only");

  // Invalid pairs.
  assert.equal(journeyPlan("BAL", "BAL"), null);
  assert.equal(journeyPlan("MAR", "SMI"), null, "already at the Green interchange stop");
  assert.equal(journeyPlan("OGP", "SMI"), null, "no tram from O'Connell - GPO to itself");
  assert.equal(journeyPlan("COO", "SAG"), null, "Red branches need the direct-line model");
  assert.equal(journeyPlan("ZZZ", "SMI"), null);
});

test("journeyOrigins and nearestJourneyOrigins include the alternative line", () => {
  const origins = journeyOrigins("SMI");
  assert.equal(origins.length, 62);
  assert.ok(origins.some((s) => s.code === "BAL"));
  assert.ok(origins.some((s) => s.code === "DOM"));
  assert.ok(origins.some((s) => s.code === "HEU"));
  assert.ok(!origins.some((s) => s.code === "SMI"), "destination is not an origin");
  assert.ok(!origins.some((s) => s.code === "OGP"), "inbound interchange stop is not a tram origin");
  assert.ok(!origins.some((s) => s.code === "MAR"), "outbound interchange stop is not a tram origin");
  assert.ok(!origins.some((s) => s.code === "OUP"), "northbound-only stop cannot reach the inbound crossover");
  assert.ok(!origins.some((s) => s.code === "TRY"), "southbound-only stop cannot reach the outbound crossover");
  assert.deepEqual(journeyOrigins("ZZZ"), []);

  // Standing at Balally with Smithfield as destination: Green stop wins.
  const balally = getStop("BAL");
  const fromBalally = nearestJourneyOrigins({ latitude: balally.lat, longitude: balally.lon }, "SMI");
  assert.equal(fromBalally[0].code, "BAL");
  assert.equal(fromBalally[0].line, "green");
  assert.ok(fromBalally[0].distanceMeters < 1);
  assert.ok(fromBalally.some((s) => s.line === "red"));

  // Standing at Heuston heading to Central Park: Red stop wins via interchange.
  const heuston = getStop("HEU");
  const fromHeuston = nearestJourneyOrigins({ latitude: heuston.lat, longitude: heuston.lon }, "CPK");
  assert.equal(fromHeuston[0].code, "HEU");
  assert.equal(fromHeuston[0].line, "red");
  assert.equal(journeyPlan(fromHeuston[0].code, "CPK").mode, "interchange");

  // Same-line nearest still chooses the direct stop.
  const balallyToCentralPark = nearestJourneyOrigins({ latitude: balally.lat, longitude: balally.lon }, "CPK");
  assert.equal(balallyToCentralPark[0].code, "BAL");

  assert.deepEqual(nearestJourneyOrigins(null, "SMI"), []);
  assert.ok(nearestJourneyOrigins({ latitude: balally.lat, longitude: balally.lon }, "SMI")
    .every((s, i, arr) => i === 0 || s.distanceMeters >= arr[i - 1].distanceMeters));
});

test("distance and distance formatting", () => {
  const ran = getStop("RAN");
  const heu = getStop("HEU");
  assert.equal(distanceMeters(ran.lat, ran.lon, ran.lat, ran.lon), 0);
  const d1 = distanceMeters(ran.lat, ran.lon, heu.lat, heu.lon);
  const d2 = distanceMeters(heu.lat, heu.lon, ran.lat, ran.lon);
  assert.ok(d1 > 2500 && d1 < 4000, `expected ~3km, got ${d1}`);
  assert.ok(Math.abs(d1 - d2) < 0.001);
  assert.equal(formatDistance(420), "420 m");
  assert.equal(formatDistance(4), "10 m");
  assert.equal(formatDistance(1249), "1.2 km");
  assert.equal(formatDistance(999), "1.0 km");
  assert.equal(formatDistance(NaN), "");
});

test("stop names resolve despite punctuation and accents", () => {
  assert.equal(getStopByName("Ranelagh").code, "RAN");
  assert.equal(getStopByName("brides glen").code, "BRI");
  assert.equal(getStopByName("Bride's Glen").code, "BRI");
  assert.equal(getStopByName("St Stephens Green").code, "STS");
  assert.equal(getStopByName("St. Stephen's Green").code, "STS");
  assert.equal(getStopByName("Busáras").code, "BUS");
  assert.equal(getStopByName("Nowhere"), null);
});

test("searchStops matches names and codes without case, accent or punctuation", () => {
  assert.equal(searchStops("").length, 67);
  assert.deepEqual(searchStops("central").map((s) => s.code), ["CPK"]);
  assert.deepEqual(searchStops("Ran").map((s) => s.code), ["RAN", "GRA"]);
  assert.deepEqual(searchStops("ST. STEPHEN'S").map((s) => s.code), ["STS"]);
  assert.deepEqual(searchStops("busaras").map((s) => s.code), ["BUS"]);
  assert.deepEqual(searchStops("brides").map((s) => s.code), ["BRI"]);
  assert.deepEqual(searchStops("heu").map((s) => s.code), ["HEU"]);
  // Prefix matches rank ahead of mid-name matches.
  const tallaght = searchStops("tal").map((s) => s.code);
  assert.equal(tallaght[0], "TAL");
  assert.ok(tallaght.includes("TAL"));
  assert.ok(!searchStops("tal").some((s) => s.code === "TPT"));
  assert.deepEqual(searchStops("zzzz"), []);
});

test("tramsToward keeps only trams that pass the destination in the right direction", () => {
  const ran = parseForecastXml(fixture("forecast-ran.xml"));
  // Outbound to Brides Glen: the Sandyford short turns do not get there.
  assert.deepEqual(tramsToward(ran, "RAN", "BRI").map((t) => t.dueMins), [8, 23, 36]);
  // Sandyford is passed by both Sandyford and Brides Glen trams.
  assert.deepEqual(tramsToward(ran, "RAN", "SAN").map((t) => t.dueMins), [5, 8, 17, 23, 36, 40]);
  // Inbound to Broombridge: only Broombridge trams, not Parnell short turns.
  assert.deepEqual(tramsToward(ran, "RAN", "BRO").map((t) => t.dueMins), [0, 11, 27]);
  // Inbound to Parnell: northbound Parnell short turns terminate there; the
  // Broombridge trams use the other side of the one-way loop and skip Parnell.
  assert.deepEqual(tramsToward(ran, "RAN", "PAR").map((t) => t.dueMins), [6, 17, 30, 43]);
  // Inbound to O'Connell - GPO: both Broombridge and Parnell trams pass it.
  assert.deepEqual(tramsToward(ran, "RAN", "OGP").map((t) => t.dueMins), [0, 6, 11, 17, 27, 30, 43]);
  assert.deepEqual(tramsToward(ran, "RAN", "WES").map((t) => t.dueMins), [0, 6, 11, 17, 27, 30, 43]);
  // One-way loop: south of the city, inbound trams cannot reach the
  // southbound-only Marlborough or Trinity stops.
  assert.deepEqual(tramsToward(ran, "RAN", "MAR"), []);
  assert.deepEqual(tramsToward(ran, "RAN", "TRY"), []);

  const heu = parseForecastXml(fixture("forecast-heuston.xml"));
  assert.deepEqual(tramsToward(heu, "HEU", "TAL").map((t) => t.dueMins), [3, 14, 27]);
  assert.deepEqual(tramsToward(heu, "HEU", "SAG").map((t) => t.dueMins), [10, 21, 32]);
  // Belgard is on the shared trunk: both branches pass it.
  assert.deepEqual(tramsToward(heu, "HEU", "BEL").map((t) => t.dueMins), [3, 10, 14, 21, 27, 32]);
  // Connolly short turns and The Point trams both serve Connolly.
  assert.deepEqual(tramsToward(heu, "HEU", "CON").map((t) => t.dueMins), [2, 12, 13, 20, 25, 33, 43]);
  // But only The Point trams reach The Point itself.
  assert.deepEqual(tramsToward(heu, "HEU", "TPT").map((t) => t.dueMins), [12, 13, 25, 33, 43]);

  assert.deepEqual(tramsToward(ran, "RAN", "HEU"), [], "wrong line has no direct tram");
});

test("tramsToward handles branch short turns and unreachable pairs", () => {
  const xml =
    '<stopInfo created="2026-01-01T00:00:00" stop="Fettercairn" stopAbv="FET">' +
    "<message>Red Line services operating normally</message>" +
    '<direction name="Inbound">' +
    '<tram dueMins="1" destination="Belgard" />' +
    '<tram dueMins="6" destination="The Point" />' +
    "</direction>" +
    '<direction name="Outbound"><tram dueMins="2" destination="Saggart" /></direction>' +
    "</stopInfo>";
  const fet = parseForecastXml(xml);
  // Belgard short turn reaches Belgard but not Heuston; The Point reaches both.
  assert.deepEqual(tramsToward(fet, "FET", "BEL").map((t) => t.dueMins), [1, 6]);
  assert.deepEqual(tramsToward(fet, "FET", "HEU").map((t) => t.dueMins), [6]);
  assert.deepEqual(tramsToward(fet, "FET", "SAG").map((t) => t.dueMins), [2]);
  // Fettercairn -> Tallaght crosses branches: no single tram.
  assert.deepEqual(tramsToward(fet, "FET", "TAL"), []);

  const inbound = parseForecastXml(
    '<stopInfo created="2026-01-01T00:00:00" stop="Brides Glen" stopAbv="BRI">' +
      '<direction name="Inbound"><tram dueMins="5" destination="Parnell" /></direction>' +
      "</stopInfo>",
  );
  // Brides Glen -> Ranelagh inbound: Parnell trams pass Ranelagh on the way.
  assert.deepEqual(tramsToward(inbound, "BRI", "RAN").map((t) => t.dueMins), [5]);
  // Brides Glen -> Ranelagh must ignore an outbound direction mislabelled tram.
  const wrongDir = parseForecastXml(
    '<stopInfo created="2026-01-01T00:00:00" stop="Brides Glen" stopAbv="BRI">' +
      '<direction name="Outbound"><tram dueMins="5" destination="Parnell" /></direction>' +
      "</stopInfo>",
  );
  assert.deepEqual(tramsToward(wrongDir, "BRI", "RAN"), []);
});

test("short turns and branch forks: earlierOption finds the closest stop served earlier", () => {
  const balally = parseForecastXml(
    '<stopInfo created="2026-01-01T00:00:00" stop="Balally" stopAbv="BAL">' +
      '<message>Green Line services operating normally</message>' +
      '<direction name="Inbound"><tram dueMins="6" destination="Broombridge" /></direction>' +
      '<direction name="Outbound">' +
      '<tram dueMins="2" destination="Sandyford" />' +
      '<tram dueMins="4" destination="Sandyford" />' +
      '<tram dueMins="7" destination="Brides Glen" />' +
      '<tram dueMins="12" destination="Sandyford" />' +
      '<tram dueMins="20" destination="Brides Glen" />' +
      "</direction></stopInfo>",
  );
  // Only Brides Glen trams actually reach Central Park.
  assert.deepEqual(tramsToward(balally, "BAL", "CPK").map((t) => t.dueMins), [7, 20]);
  // Sandyford short turns reach one stop before Central Park.
  const short = shortTurnsToward(balally, "BAL", "CPK");
  assert.deepEqual(short.map((t) => t.dueMins), [2, 4, 12]);
  assert.ok(short.every((t) => t.reach.code === "SAN" && t.stopsShort === 1));
  // Only the short turns earlier than the 7-min Central Park tram are offered.
  const earlier = earlierOption(balally, "BAL", "CPK");
  assert.equal(earlier.stop.code, "SAN");
  assert.equal(earlier.stopsShort, 1);
  assert.deepEqual(earlier.trams.map((t) => t.dueMins), [2, 4]);

  // When the first Central Park tram is due, no partial tram can be earlier.
  const dueFull = parseForecastXml(
    '<stopInfo created="2026-01-01T00:00:00" stop="Balally" stopAbv="BAL">' +
      '<direction name="Outbound">' +
      '<tram dueMins="DUE" destination="Brides Glen" />' +
      '<tram dueMins="2" destination="Sandyford" />' +
      "</direction></stopInfo>",
  );
  assert.equal(earlierOption(dueFull, "BAL", "CPK"), null);

  // If every Sandyford tram is after the next Central Park tram, no option.
  const laterShort = parseForecastXml(
    '<stopInfo created="2026-01-01T00:00:00" stop="Balally" stopAbv="BAL">' +
      '<direction name="Outbound">' +
      '<tram dueMins="3" destination="Brides Glen" />' +
      '<tram dueMins="9" destination="Sandyford" />' +
      "</direction></stopInfo>",
  );
  assert.equal(earlierOption(laterShort, "BAL", "CPK"), null);

  // No full tram at all: the closest partial option is still offered.
  const onlyShort = parseForecastXml(
    '<stopInfo created="2026-01-01T00:00:00" stop="Balally" stopAbv="BAL">' +
      '<direction name="Outbound"><tram dueMins="5" destination="Sandyford" /></direction>' +
      "</stopInfo>",
  );
  assert.deepEqual(tramsToward(onlyShort, "BAL", "CPK"), []);
  const closest = earlierOption(onlyShort, "BAL", "CPK");
  assert.equal(closest.stop.code, "SAN");
  assert.deepEqual(closest.trams.map((t) => t.dueMins), [5]);
});

test("departuresToward lists all direction trams, marking which reach the destination", () => {
  const balally = parseForecastXml(
    '<stopInfo created="2026-01-01T00:00:00" stop="Balally" stopAbv="BAL">' +
      '<direction name="Inbound"><tram dueMins="6" destination="Broombridge" /></direction>' +
      '<direction name="Outbound">' +
      '<tram dueMins="2" destination="Sandyford" />' +
      '<tram dueMins="4" destination="Sandyford" />' +
      '<tram dueMins="7" destination="Brides Glen" />' +
      '<tram dueMins="12" destination="Sandyford" />' +
      '<tram dueMins="20" destination="Brides Glen" />' +
      "</direction></stopInfo>",
  );
  const deps = departuresToward(balally, "BAL", "CPK");
  assert.deepEqual(deps.map((d) => d.dueMins), [2, 4, 7, 12, 20]);
  assert.deepEqual(deps.map((d) => d.reachesDestination), [false, false, true, false, true]);
  assert.deepEqual(deps.map((d) => d.stopsShort), [1, 1, 0, 1, 0]);
  assert.ok(deps.slice(0, 2).every((d) => d.destination === "Sandyford" && d.reach.code === "SAN"));
  assert.ok(deps[2].destination === "Brides Glen" && deps[2].reach.code === "CPK");

  // Heuston -> The Point: Connolly short turns interleave with The Point trams.
  const heu = parseForecastXml(fixture("forecast-heuston.xml"));
  const toPoint = departuresToward(heu, "HEU", "TPT");
  assert.deepEqual(toPoint.map((d) => d.dueMins), [2, 12, 13, 20, 25, 33, 43]);
  assert.deepEqual(toPoint.map((d) => d.reachesDestination), [false, true, true, false, true, true, true]);
  assert.deepEqual(toPoint.map((d) => d.stopsShort), [4, 0, 0, 4, 0, 0, 0]);

  // Branch fork: Tallaght trams reach Belgard on the way toward Saggart.
  const fork = parseForecastXml(
    '<stopInfo created="2026-01-01T00:00:00" stop="Heuston" stopAbv="HEU">' +
      '<direction name="Outbound">' +
      '<tram dueMins="1" destination="Tallaght" />' +
      '<tram dueMins="6" destination="Saggart" />' +
      "</direction></stopInfo>",
  );
  const toSaggart = departuresToward(fork, "HEU", "SAG");
  assert.deepEqual(toSaggart.map((d) => [d.dueMins, d.reachesDestination, d.reach.code, d.stopsShort]), [
    [1, false, "BEL", 5],
    [6, true, "SAG", 0],
  ]);

  // Wrong line or unreachable pairs return nothing.
  assert.deepEqual(departuresToward(balally, "BAL", "HEU"), []);
  // Wrong-direction labels are not included even if the destination matches.
  const wrongDir = parseForecastXml(
    '<stopInfo created="2026-01-01T00:00:00" stop="Balally" stopAbv="BAL">' +
      '<direction name="Inbound"><tram dueMins="3" destination="Sandyford" /></direction>' +
      "</stopInfo>",
  );
  assert.deepEqual(departuresToward(wrongDir, "BAL", "CPK"), []);
});

test("short turns on the Red Line and across the branch fork", () => {
  // Heuston -> The Point: Connolly short turns are 4 stops short; the 20-min
  // Connolly is not earlier than the 12-min The Point tram.
  const heu = parseForecastXml(fixture("forecast-heuston.xml"));
  const earlier = earlierOption(heu, "HEU", "TPT");
  assert.equal(earlier.stop.code, "CON");
  assert.equal(earlier.stopsShort, 4);
  assert.deepEqual(earlier.trams.map((t) => t.dueMins), [2]);

  // Heuston -> Saggart: a Tallaght tram shares the trunk as far as Belgard,
  // which is 5 stops short of Saggart on that branch.
  const fork = parseForecastXml(
    '<stopInfo created="2026-01-01T00:00:00" stop="Heuston" stopAbv="HEU">' +
      '<direction name="Outbound">' +
      '<tram dueMins="1" destination="Tallaght" />' +
      '<tram dueMins="6" destination="Saggart" />' +
      '<tram dueMins="14" destination="Tallaght" />' +
      "</direction></stopInfo>",
  );
  assert.deepEqual(tramsToward(fork, "HEU", "SAG").map((t) => t.dueMins), [6]);
  const branch = earlierOption(fork, "HEU", "SAG");
  assert.equal(branch.stop.code, "BEL");
  assert.equal(branch.stopsShort, 5);
  assert.deepEqual(branch.trams.map((t) => t.dueMins), [1]);

  // Real Heuston fixture: Saggart trams are not earlier than the 3-min
  // Tallaght, so no branch alternative is offered for Tallaght.
  assert.equal(earlierOption(heu, "HEU", "TAL"), null);
  // Real Ranelagh fixture: the 5-min Sandyford is 9 stops short of Brides Glen
  // and arrives before the 8-min Brides Glen tram.
  const ran = parseForecastXml(fixture("forecast-ran.xml"));
  const ranEarlier = earlierOption(ran, "RAN", "BRI");
  assert.equal(ranEarlier.stop.code, "SAN");
  assert.equal(ranEarlier.stopsShort, 9);
  assert.deepEqual(ranEarlier.trams.map((t) => t.dueMins), [5]);
});

test("countdown ticks down honestly from the moment the forecast arrives", () => {
  const due = { destination: "Broombridge", due: true, dueMins: 0 };
  assert.deepEqual(tramCountdown(due, 0), { due: true, seconds: 0, minutes: 0, label: "Due" });

  const seven = { destination: "Broombridge", due: false, dueMins: 7 };
  assert.equal(tramCountdown(seven, 0).label, "7 min");
  assert.equal(tramCountdown(seven, -5_000).label, "7 min");
  assert.equal(tramCountdown(seven, 1_000).label, "7 min");
  assert.equal(tramCountdown(seven, 60_000).label, "6 min");
  assert.equal(tramCountdown(seven, 199_000).label, "4 min");
  assert.equal(tramCountdown(seven, 419_000).label, "1 min");
  assert.deepEqual(tramCountdown(seven, 420_000), { due: true, seconds: 0, minutes: 0, label: "Due" });
  assert.equal(tramCountdown(seven, 900_000).label, "Due");

  const one = { destination: "Parnell", due: false, dueMins: 1 };
  assert.equal(tramCountdown(one, 59_999).label, "1 min");
  assert.equal(tramCountdown(one, 60_000).label, "Due");
});

test("XML entities are decoded and malformed responses rejected", () => {
  const xml = '<stopInfo created="2026-01-01T00:00:00" stop="Test" stopAbv="TST">' +
    '<message>Line &amp; services normal</message>' +
    '<direction name="Inbound"><tram dueMins="4" destination="O&apos;Connell &amp; GPO" /></direction>' +
    "</stopInfo>";
  const parsed = parseForecastXml(xml);
  assert.equal(parsed.message, "Line & services normal");
  assert.equal(parseForecastXml(xml).directions[0].trams[0].destination, "O'Connell & GPO");
  assert.throws(() => parseForecastXml("<html>not a forecast</html>"), /Unexpected response/);
  assert.throws(() => parseForecastXml(""), /Unexpected response/);
});

test("service status recognises normal messages", () => {
  assert.equal(isServiceNormal("Green Line services operating normally"), true);
  assert.equal(isServiceNormal(""), true);
  assert.equal(isServiceNormal("Red Line services suspended"), false);
});
