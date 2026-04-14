import express from "express";
import fetch from "node-fetch";
import cors from "cors";
import fs from "fs";
import compression from "compression";

const app = express();

// ─── CORS : autorise ton frontend Vercel + localhost en dev ──────────────────
const ALLOWED_ORIGINS = [
  "http://localhost:5173",
  "http://localhost:3000",
  process.env.FRONTEND_URL, // ex: https://flight-tracker.vercel.app
].filter(Boolean);

app.use(cors({
  origin: (origin, cb) => {
    // Autorise les requêtes sans origin (Postman, curl) et les origines connues
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    cb(new Error(`CORS bloqué : ${origin}`));
  },
}));
app.use(compression());
app.use(express.json());

// ─── Port Railway (variable d'env) ou 3001 en local ──────────────────────────
const PORT = process.env.PORT || 3001;

// ─── Chargement airports.json ─────────────────────────────────────────────────
let airports = [];
let airportsByICAO = new Map();

try {
  if (fs.existsSync("airports.json")) {
    airports = JSON.parse(fs.readFileSync("airports.json", "utf8")) || [];
    airports.forEach(a => { if (a.icao) airportsByICAO.set(a.icao.toUpperCase(), a); });
    console.log(`✈  ${airports.length} aéroports chargés`);
  } else {
    console.warn("airports.json introuvable — routes /airports désactivées");
  }
} catch (e) {
  console.error("Erreur chargement airports.json :", e.message);
}

// ─── Historique des traces (en mémoire sur Railway) ──────────────────────────
// Sur Railway le filesystem est éphémère — on garde l'historique en RAM
// et on charge depuis flightHistory.json si présent (utile en dev local)
let flightHistory = {};
try {
  if (fs.existsSync("flightHistory.json")) {
    flightHistory = JSON.parse(fs.readFileSync("flightHistory.json", "utf8")) || {};
    console.log("Historique chargé depuis flightHistory.json");
  }
} catch (e) {
  console.warn("Pas d'historique précédent :", e.message);
}

function addToHistory(callsign, lat, lon) {
  if (!callsign || typeof lat !== "number" || typeof lon !== "number") return;
  if (!flightHistory[callsign]) flightHistory[callsign] = [];
  const last = flightHistory[callsign].at(-1);
  if (last && last[0] === lat && last[1] === lon) return;
  flightHistory[callsign].push([lat, lon]);
  if (flightHistory[callsign].length > 300) flightHistory[callsign].shift();
}

function pruneHistory(activeCallsigns) {
  const active = new Set(activeCallsigns);
  for (const cs of Object.keys(flightHistory)) {
    if (!active.has(cs)) delete flightHistory[cs];
  }
}

// ─── Cache vols ───────────────────────────────────────────────────────────────
let cachedFlights = [];
let cacheTimestamp = 0;
const CACHE_TTL = 30_000; // 30 secondes

// ─── VATSIM ───────────────────────────────────────────────────────────────────
async function getVatsim() {
  try {
    const res = await fetch("https://data.vatsim.net/v3/vatsim-data.json");
    const data = await res.json();
    if (!data?.pilots) return [];
    return data.pilots.map(p => {
      addToHistory(p.callsign, p.latitude, p.longitude);
      return {
        network:     "VATSIM",
        callsign:    p.callsign,
        lat:         p.latitude,
        lon:         p.longitude,
        altitude:    p.altitude,
        heading:     p.heading,
        groundspeed: p.groundspeed,
        aircraft:    p.flight_plan?.aircraft_faa || "",
        departure:   p.flight_plan?.departure,
        arrival:     p.flight_plan?.arrival,
        route:       p.flight_plan?.route,
        name:        p.name,
        cid:         p.cid,
      };
    });
  } catch (e) {
    console.error("VATSIM fetch error :", e.message);
    return [];
  }
}

// ─── IVAO ─────────────────────────────────────────────────────────────────────
async function getIvao() {
  try {
    const res  = await fetch("https://api.ivao.aero/v2/tracker/whazzup");
    const text = await res.text();
    if (!text || text.length < 1000) return [];
    const data = JSON.parse(text);
    if (!data?.clients?.pilots) return [];
    return data.clients.pilots.map(p => {
      const lat = Number(p.lastTrack?.latitude);
      const lon = Number(p.lastTrack?.longitude);
      if (isNaN(lat) || isNaN(lon)) return null;
      addToHistory(p.callsign, lat, lon);
      return {
        network:     "IVAO",
        callsign:    p.callsign,
        lat, lon,
        altitude:    p.lastTrack?.altitude,
        heading:     p.lastTrack?.heading,
        groundspeed: p.lastTrack?.groundSpeed,
        aircraft:    p.flightPlan?.aircraftId || "",
        departure:   p.flightPlan?.departureId,
        arrival:     p.flightPlan?.arrivalId,
        route:       p.flightPlan?.route,
        name:        p.userId,
        cid:         p.userId,
      };
    }).filter(Boolean);
  } catch (e) {
    console.error("IVAO fetch error :", e.message);
    return [];
  }
}

// ─── Cache manager ────────────────────────────────────────────────────────────
async function getFlightsCached() {
  const now = Date.now();
  if (now - cacheTimestamp < CACHE_TTL && cachedFlights.length > 0) {
    return cachedFlights;
  }
  console.log("🔄 Refresh vols VATSIM + IVAO...");
  const [vatsim, ivao] = await Promise.all([getVatsim(), getIvao()]);
  cachedFlights  = [...vatsim, ...ivao];
  cacheTimestamp = now;
  console.log(`✅ ${cachedFlights.length} vols en cache`);
  return cachedFlights;
}

// ─── Routes ───────────────────────────────────────────────────────────────────

// Health check (Railway l'utilise pour savoir si le service est up)
app.get("/health", (_req, res) => res.json({ status: "ok", flights: cachedFlights.length }));

app.get("/flights", async (_req, res) => {
  try {
    res.json(await getFlightsCached());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/flight/:callsign", async (req, res) => {
  const callsign = req.params.callsign.toUpperCase();
  const flights  = await getFlightsCached();
  const flight   = flights.find(f => f.callsign === callsign);
  if (!flight) return res.status(404).json({ error: "Vol introuvable" });
  res.json({ ...flight, history: flightHistory[callsign] || [] });
});

app.get("/airports", (_req, res) => res.json(airports));

app.get("/airport/:icao", async (req, res) => {
  const icao    = req.params.icao.toUpperCase();
  const airport = airportsByICAO.get(icao);
  if (!airport) return res.status(404).json({ error: "Aéroport introuvable" });

  const flights    = await getFlightsCached();
  const departures = flights.filter(f => f.departure === icao);
  const arrivals   = flights.filter(f => f.arrival   === icao);

  // METAR — token via variable d'environnement (plus de token hardcodé)
  let metar = "METAR indisponible";
  if (process.env.AVWX_TOKEN) {
    try {
      const r = await fetch(`https://avwx.rest/api/metar/${icao}?token=${process.env.AVWX_TOKEN}`);
      if (r.ok) metar = (await r.json()).raw;
    } catch {}
  }

  res.json({
    airport, metar,
    stats: { departures: departures.length, arrivals: arrivals.length },
    flights_departing: departures,
    flights_arriving:  arrivals,
  });
});

// ─── Sauvegarde historique (local uniquement, ignoré sur Railway) ─────────────
if (process.env.NODE_ENV !== "production") {
  setInterval(async () => {
    try {
      pruneHistory(cachedFlights.map(f => f.callsign));
      await fs.promises.writeFile("flightHistory.json", JSON.stringify(flightHistory));
    } catch (e) {
      console.error("Erreur sauvegarde historique :", e.message);
    }
  }, 30_000);
}

// ─── Démarrage ────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`🚀 Backend démarré sur le port ${PORT}`);
  console.log(`   Mode : ${process.env.NODE_ENV || "development"}`);
  console.log(`   FRONTEND_URL : ${process.env.FRONTEND_URL || "(non défini, tous origines autorisés en dev)"}`);
  // Préchauffer le cache au démarrage
  getFlightsCached().catch(console.error);
});
