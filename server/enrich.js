import { Router } from 'express';

import { getLayerByBox } from './govmap.js';

const router = Router();

const TOTAL_SOURCES = 8;
const NOMINATIM_USER_AGENT = 'Topotel/1.0 (urban-planning-tool)';

const enrichCache = new Map();
const ENRICH_CACHE_TTL_MS = 30 * 60 * 1000; // 30 min

function getPlacesApiKey() {
  return (
    process.env.GOOGLE_PLACES_API_KEY ||
    process.env.GOOGLE_GEOCODING_API_KEY ||
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    ''
  );
}

// ─── Geometry helpers ───────────────────────────────────────────────────────

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6_371_000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function geomBBox(geometry) {
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  function walk(c) {
    if (typeof c[0] === 'number') {
      if (c[0] < minLng) minLng = c[0];
      if (c[1] < minLat) minLat = c[1];
      if (c[0] > maxLng) maxLng = c[0];
      if (c[1] > maxLat) maxLat = c[1];
    } else {
      c.forEach(walk);
    }
  }
  if (geometry?.coordinates) walk(geometry.coordinates);
  return [minLng, minLat, maxLng, maxLat];
}

function formatDistance(meters) {
  if (meters < 1000) return `${Math.round(meters)} מ׳`;
  return `${(meters / 1000).toFixed(1)} ק״מ`;
}

// ─── Fetchers ────────────────────────────────────────────────────────────────

async function fetchNearbyPlaces(lat, lng, apiKey) {
  if (!apiKey) {
    return { source: 'places', items: [], meta: { skipped: true, reason: 'no API key' } };
  }

  try {
    const url = new URL('https://maps.googleapis.com/maps/api/place/nearbysearch/json');
    url.searchParams.set('location', `${lat},${lng}`);
    url.searchParams.set('radius', '1000');
    url.searchParams.set('language', 'iw');
    url.searchParams.set('key', apiKey);

    const res = await fetch(url.toString());
    if (!res.ok) {
      return { source: 'places', items: [], error: `Places ${res.status}` };
    }

    const data = await res.json();
    if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
      return { source: 'places', items: [], error: data.status };
    }

    const items = (data.results ?? []).slice(0, 12).map((place) => ({
      name: place.name,
      vicinity: place.vicinity,
      rating: place.rating ?? null,
      userRatingsTotal: place.user_ratings_total ?? 0,
      types: place.types ?? [],
      location: place.geometry?.location ?? null,
      icon: place.icon ?? null,
      photoRef: place.photos?.[0]?.photo_reference ?? null,
      placeId: place.place_id,
    }));

    return { source: 'places', items, meta: { lat, lng } };
  } catch (err) {
    console.error('[enrich] Places fetch failed:', err.message);
    return { source: 'places', items: [], error: err.message };
  }
}

async function fetchNominatim(lat, lng) {
  try {
    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lng));
    url.searchParams.set('zoom', '16');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('extratags', '1');
    url.searchParams.set('namedetails', '1');
    url.searchParams.set('accept-language', 'he,en');

    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': NOMINATIM_USER_AGENT },
    });
    if (!res.ok) {
      return { source: 'nominatim', items: [], error: `Nominatim ${res.status}` };
    }

    const data = await res.json();
    const item = {
      displayName: data.display_name ?? '',
      address: data.address ?? {},
      type: data.type ?? '',
      category: data.category ?? '',
      extratags: data.extratags ?? {},
      namedetails: data.namedetails ?? {},
      lat: data.lat,
      lon: data.lon,
    };

    return { source: 'nominatim', items: [item], meta: { lat, lng } };
  } catch (err) {
    console.error('[enrich] Nominatim failed:', err.message);
    return { source: 'nominatim', items: [], error: err.message };
  }
}

async function fetchWikidata(locationName) {
  try {
    const sparql = `
      SELECT ?item ?itemLabel ?itemDescription ?population ?area ?elevation ?inception ?image ?coord WHERE {
        ?item rdfs:label "${locationName}"@he .
        ?item wdt:P17 wd:Q801 .
        OPTIONAL { ?item wdt:P1082 ?population }
        OPTIONAL { ?item wdt:P2046 ?area }
        OPTIONAL { ?item wdt:P2044 ?elevation }
        OPTIONAL { ?item wdt:P571 ?inception }
        OPTIONAL { ?item wdt:P18 ?image }
        OPTIONAL { ?item wdt:P625 ?coord }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "he,en". }
      }
      LIMIT 1
    `;

    const url = new URL('https://query.wikidata.org/sparql');
    url.searchParams.set('query', sparql);
    url.searchParams.set('format', 'json');

    const res = await fetch(url.toString(), {
      headers: {
        'User-Agent': NOMINATIM_USER_AGENT,
        'Accept': 'application/sparql-results+json',
      },
    });

    if (!res.ok) {
      return { source: 'wikidata', items: [], error: `Wikidata ${res.status}` };
    }

    const data = await res.json();
    const bindings = data.results?.bindings ?? [];
    if (bindings.length === 0) {
      return { source: 'wikidata', items: [], meta: { locationName } };
    }

    const b = bindings[0];
    const facts = {
      label: b.itemLabel?.value ?? locationName,
      description: b.itemDescription?.value ?? null,
      population: b.population?.value ? Number(b.population.value) : null,
      areaSqKm: b.area?.value ? Number(b.area.value) : null,
      elevation: b.elevation?.value ? Number(b.elevation.value) : null,
      inception: b.inception?.value ?? null,
      image: b.image?.value ?? null,
      wikidataId: b.item?.value?.replace('http://www.wikidata.org/entity/', '') ?? null,
    };

    return { source: 'wikidata', items: [facts], meta: { locationName } };
  } catch (err) {
    console.error('[enrich] Wikidata fetch failed:', err.message);
    return { source: 'wikidata', items: [], error: err.message };
  }
}

// ─── New Fetchers ───────────────────────────────────────────────────────────

const DISTANCE_CATEGORIES = {
  train_station:    'transport',
  transit_station:  'transport',
  subway_station:   'transport',
  bus_station:      'transport',
  school:           'education',
  university:       'education',
  hospital:         'health',
  doctor:           'health',
  pharmacy:         'health',
  supermarket:      'shopping',
  shopping_mall:    'shopping',
  park:             'nature',
  restaurant:       'dining',
  cafe:             'dining',
};

async function fetchDistances(lat, lng, apiKey) {
  if (!apiKey) {
    return { source: 'distances', items: [], meta: { skipped: true, reason: 'no API key' } };
  }

  try {
    const categoryTypes = {
      transport:  'transit_station',
      education:  'school',
      health:     'hospital',
      shopping:   'supermarket',
      nature:     'park',
    };

    const searches = Object.entries(categoryTypes).map(async ([category, type]) => {
      try {
        const url = new URL('https://maps.googleapis.com/maps/api/place/nearbysearch/json');
        url.searchParams.set('location', `${lat},${lng}`);
        url.searchParams.set('rankby', 'distance');
        url.searchParams.set('type', type);
        url.searchParams.set('language', 'iw');
        url.searchParams.set('key', apiKey);

        const res = await fetch(url.toString());
        if (!res.ok) return null;
        const data = await res.json();
        if (data.status !== 'OK' || !data.results?.length) return null;

        const nearest = data.results[0];
        const placeLat = nearest.geometry?.location?.lat;
        const placeLng = nearest.geometry?.location?.lng;
        if (placeLat == null || placeLng == null) return null;

        const dist = haversineMeters(lat, lng, placeLat, placeLng);
        return {
          category,
          type,
          name: nearest.name,
          distance: Math.round(dist),
          distanceFormatted: formatDistance(dist),
          location: nearest.geometry.location,
          placeId: nearest.place_id,
          types: nearest.types ?? [],
        };
      } catch {
        return null;
      }
    });

    const results = (await Promise.all(searches)).filter(Boolean);
    return { source: 'distances', items: results, meta: { lat, lng } };
  } catch (err) {
    console.error('[enrich] Distances fetch failed:', err.message);
    return { source: 'distances', items: [], error: err.message };
  }
}

const OVERPASS_SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
];

async function queryOverpass(query) {
  let lastError;

  for (const server of OVERPASS_SERVERS) {
    for (let retry = 0; retry < 3; retry++) {
      try {
        if (retry > 0) {
          const delay = 2000 * 2 ** (retry - 1); // 2s, 4s
          await new Promise((r) => setTimeout(r, delay));
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 25_000);

        const hostname = new URL(server).hostname;
        const res = await fetch(server, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': NOMINATIM_USER_AGENT,
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (res.ok) return await res.json();

        lastError = `${res.status} from ${hostname}`;
        console.error(`[enrich] Overpass ${hostname} returned ${res.status} (attempt ${retry + 1})`);
        if (res.status === 429 || res.status === 406) continue;
        break;
      } catch (err) {
        const hostname = new URL(server).hostname;
        lastError = `${err.message} (${hostname})`;
        console.error(`[enrich] Overpass ${hostname} error: ${err.message} (attempt ${retry + 1})`);
        if (err.name === 'AbortError') continue; // timeout — retry
        break;
      }
    }
  }

  throw new Error(`Overpass: all servers failed — ${lastError}`);
}

async function fetchBuildings(geometry, lat, lng) {
  try {
    const bbox = geometry ? geomBBox(geometry) : null;
    const south = bbox ? bbox[1] : lat - 0.003;
    const west  = bbox ? bbox[0] : lng - 0.003;
    const north = bbox ? bbox[3] : lat + 0.003;
    const east  = bbox ? bbox[2] : lng + 0.003;

    const query = `
      [out:json][timeout:15];
      (
        way["building"](${south},${west},${north},${east});
        relation["building"](${south},${west},${north},${east});
      );
      out center tags;
    `;

    const data = await queryOverpass(query);
    const elements = data.elements ?? [];

    const typeCounts = {};
    const namedBuildings = [];

    for (const el of elements) {
      const tags = el.tags ?? {};
      const buildingType = tags.building || 'yes';
      typeCounts[buildingType] = (typeCounts[buildingType] || 0) + 1;

      if (tags.name || tags['name:he'] || tags['name:en']) {
        namedBuildings.push({
          name: tags['name:he'] || tags.name || tags['name:en'],
          type: buildingType,
          floors: tags['building:levels'] ? Number(tags['building:levels']) : null,
          address: [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(' ') || null,
          lat: el.center?.lat ?? el.lat,
          lng: el.center?.lon ?? el.lon,
        });
      }
    }

    return {
      source: 'buildings',
      items: [{
        totalCount: elements.length,
        typeCounts,
        namedBuildings: namedBuildings.slice(0, 15),
      }],
      meta: { bbox: [south, west, north, east] },
    };
  } catch (err) {
    console.error('[enrich] Buildings fetch failed:', err.message);
    return { source: 'buildings', items: [], error: err.message };
  }
}

const ARCGIS_BASE = 'https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/xplan_without_77_78/MapServer';
const ARCGIS_WAF_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Referer': 'https://ags.iplan.gov.il/xplan/',
  'Origin': 'https://ags.iplan.gov.il',
  'Accept': 'application/json, text/plain, */*',
};

async function fetchNearbyPlans(geometry, lat, lng, currentPlanNumber) {
  try {
    const bbox = geometry ? geomBBox(geometry) : null;
    const pad = 0.015;
    const minLng = bbox ? bbox[0] - pad : lng - pad;
    const minLat = bbox ? bbox[1] - pad : lat - pad;
    const maxLng = bbox ? bbox[2] + pad : lng + pad;
    const maxLat = bbox ? bbox[3] + pad : lat + pad;

    const round6 = (v) => parseFloat(v.toFixed(6));
    const body = new URLSearchParams({
      where: '1=1',
      geometry: JSON.stringify({
        xmin: round6(minLng), ymin: round6(minLat), xmax: round6(maxLng), ymax: round6(maxLat),
        spatialReference: { wkid: 4326 },
      }),
      geometryType: 'esriGeometryEnvelope',
      spatialRel: 'esriSpatialRelIntersects',
      f: 'json',
      outSR: '4326',
      outFields: 'pl_number,pl_name,station_desc,pl_landuse_string,pl_area_dunam',
      returnGeometry: 'false',
      resultRecordCount: '50',
    });

    const res = await fetch(`${ARCGIS_BASE}/1/query`, {
      method: 'POST',
      headers: { ...ARCGIS_WAF_HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) {
      return { source: 'nearby_plans', items: [], error: `ArcGIS ${res.status}` };
    }
    const data = await res.json();
    if (data.error) {
      return { source: 'nearby_plans', items: [], error: `ArcGIS: ${data.error.message}` };
    }

    const features = data?.features ?? [];
    const plans = features
      .map((f) => f.attributes ?? {})
      .filter((p) => p.pl_number && p.pl_number !== currentPlanNumber)
      .reduce((acc, p) => {
        if (!acc.find((x) => x.pl_number === p.pl_number)) acc.push(p);
        return acc;
      }, [])
      .slice(0, 20)
      .map((p) => ({
        pl_number: p.pl_number,
        pl_name: p.pl_name ?? '',
        station_desc: p.station_desc ?? '',
        pl_landuse_string: p.pl_landuse_string ?? '',
        pl_area_dunam: p.pl_area_dunam ?? null,
      }));

    return { source: 'nearby_plans', items: plans, meta: { count: plans.length } };
  } catch (err) {
    console.error('[enrich] Nearby plans fetch failed:', err.message);
    return { source: 'nearby_plans', items: [], error: err.message };
  }
}

async function fetchDemographics(lat, lng, locationName) {
  try {
    // Use Wikidata SPARQL for demographic data — more reliable than CBS API
    const sparql = `
      SELECT ?item ?itemLabel ?population ?area ?households ?socioEcon ?district ?districtLabel WHERE {
        ?item rdfs:label "${locationName}"@he .
        ?item wdt:P17 wd:Q801 .
        OPTIONAL { ?item wdt:P1082 ?population }
        OPTIONAL { ?item wdt:P2046 ?area }
        OPTIONAL { ?item wdt:P1538 ?households }
        OPTIONAL { ?item wdt:P131 ?district }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "he,en". }
      }
      LIMIT 1
    `;

    const url = new URL('https://query.wikidata.org/sparql');
    url.searchParams.set('query', sparql);
    url.searchParams.set('format', 'json');

    const res = await fetch(url.toString(), {
      headers: {
        'User-Agent': NOMINATIM_USER_AGENT,
        'Accept': 'application/sparql-results+json',
      },
    });

    if (!res.ok) {
      return { source: 'demographics', items: [], error: `Wikidata ${res.status}` };
    }

    const data = await res.json();
    const bindings = data.results?.bindings ?? [];
    if (bindings.length === 0) {
      return { source: 'demographics', items: [], meta: { locationName } };
    }

    const b = bindings[0];
    const population = b.population?.value ? Number(b.population.value) : null;
    const areaSqKm = b.area?.value ? Number(b.area.value) : null;

    const item = {
      cityName: b.itemLabel?.value ?? locationName,
      population,
      populationDensity: population && areaSqKm ? Math.round(population / areaSqKm) : null,
      area_km2: areaSqKm,
      households: b.households?.value ? Number(b.households.value) : null,
      district: b.districtLabel?.value ?? null,
    };

    // Only return if we have meaningful data beyond just the city name
    if (!population && !areaSqKm) {
      return { source: 'demographics', items: [], meta: { locationName } };
    }

    return { source: 'demographics', items: [item], meta: { locationName } };
  } catch (err) {
    console.error('[enrich] Demographics fetch failed:', err.message);
    return { source: 'demographics', items: [], error: err.message };
  }
}

async function fetchInfrastructure(geometry, lat, lng) {
  try {
    const bbox = geometry ? geomBBox(geometry) : null;
    const pad = 0.001;
    const bboxWgs84 = bbox
      ? [bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad]
      : [lng - 0.003, lat - 0.003, lng + 0.003, lat + 0.003];

    const results = { cadastre: null, rmi: null };

    const layerQueries = [
      { key: 'cadastre', layer: 'cadastre-gush' },
      { key: 'rmi', layer: 'rmi-lands' },
    ];

    const settled = await Promise.allSettled(
      layerQueries.map(async ({ key, layer }) => {
        try {
          const fc = await getLayerByBox(layer, bboxWgs84);
          return { key, features: fc?.features ?? [] };
        } catch {
          return { key, features: [] };
        }
      }),
    );

    for (const result of settled) {
      if (result.status === 'fulfilled') {
        const { key, features } = result.value;
        if (key === 'cadastre' && features.length > 0) {
          const gushNumbers = [...new Set(
            features.map((f) => f.properties?.gush).filter(Boolean),
          )];
          results.cadastre = {
            count: features.length,
            gushNumbers: gushNumbers.slice(0, 10),
          };
        } else if (key === 'rmi' && features.length > 0) {
          results.rmi = {
            overlaps: true,
            count: features.length,
            designations: [...new Set(
              features.map((f) => f.properties?.designation).filter(Boolean),
            )],
          };
        }
      }
    }

    const items = [];
    if (results.cadastre || results.rmi) {
      items.push(results);
    }

    return { source: 'infrastructure', items, meta: { bboxWgs84 } };
  } catch (err) {
    console.error('[enrich] Infrastructure fetch failed:', err.message);
    return { source: 'infrastructure', items: [], error: err.message };
  }
}

// ─── Geometry store (short-lived, for the POST→GET two-step flow) ───────────
// The frontend POSTs geometry (too large for query params), gets back a token,
// then opens an EventSource GET with that token. Entries expire after 2 minutes.
const geomStore = new Map();
const GEOM_STORE_TTL_MS = 2 * 60 * 1000;
let geomCounter = 0;

router.post('/api/enrich-geometry', (req, res) => {
  const { geometry } = req.body;
  const token = `g${++geomCounter}_${Date.now()}`;
  geomStore.set(token, { geometry, ts: Date.now() });

  // Prune expired entries
  for (const [k, v] of geomStore) {
    if (Date.now() - v.ts > GEOM_STORE_TTL_MS) geomStore.delete(k);
  }

  res.json({ token });
});

// ─── SSE Endpoint ───────────────────────────────────────────────────────────

router.get('/api/enrich/:planNumber', async (req, res) => {
  const { planNumber } = req.params;
  const locationStr = String(req.query.location ?? '').trim();
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const geomToken = String(req.query.geomToken ?? '');

  // Retrieve geometry from the store if a token was provided
  let geometry = null;
  if (geomToken && geomStore.has(geomToken)) {
    geometry = geomStore.get(geomToken).geometry;
    geomStore.delete(geomToken);
  }

  if (!locationStr) {
    return res.status(400).json({ error: 'location query param is required' });
  }

  const cacheKey = `${locationStr}|${lat.toFixed(4)}|${lng.toFixed(4)}`;
  const cached = enrichCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < ENRICH_CACHE_TTL_MS) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    for (const result of cached.results) {
      res.write(`event: ${result.source}\ndata: ${JSON.stringify(result)}\n\n`);
    }
    res.write(`event: done\ndata: ${JSON.stringify({ total: TOTAL_SOURCES })}\n\n`);
    res.end();
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  res.write(`event: start\ndata: ${JSON.stringify({ total: TOTAL_SOURCES, planNumber })}\n\n`);

  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
  const placesKey = getPlacesApiKey();

  const fetchers = [
    hasCoords
      ? fetchNearbyPlaces(lat, lng, placesKey)
      : Promise.resolve({ source: 'places', items: [], meta: { skipped: true, reason: 'no coordinates' } }),
    hasCoords
      ? fetchNominatim(lat, lng)
      : Promise.resolve({ source: 'nominatim', items: [], meta: { skipped: true, reason: 'no coordinates' } }),
    fetchWikidata(locationStr),
    hasCoords
      ? fetchDistances(lat, lng, placesKey)
      : Promise.resolve({ source: 'distances', items: [], meta: { skipped: true, reason: 'no coordinates' } }),
    hasCoords
      ? fetchBuildings(geometry, lat, lng)
      : Promise.resolve({ source: 'buildings', items: [], meta: { skipped: true, reason: 'no coordinates' } }),
    hasCoords
      ? fetchNearbyPlans(geometry, lat, lng, planNumber)
      : Promise.resolve({ source: 'nearby_plans', items: [], meta: { skipped: true, reason: 'no coordinates' } }),
    fetchDemographics(lat, lng, locationStr),
    hasCoords
      ? fetchInfrastructure(geometry, lat, lng)
      : Promise.resolve({ source: 'infrastructure', items: [], meta: { skipped: true, reason: 'no coordinates' } }),
  ];

  const cachedResults = [];
  let closed = false;

  req.on('close', () => { closed = true; });

  const promises = fetchers.map(async (fetcherPromise) => {
    try {
      const result = await fetcherPromise;
      cachedResults.push(result);
      if (!closed) {
        res.write(`event: ${result.source}\ndata: ${JSON.stringify(result)}\n\n`);
      }
    } catch (err) {
      const fallback = { source: 'unknown', items: [], error: err.message };
      cachedResults.push(fallback);
      if (!closed) {
        res.write(`event: error\ndata: ${JSON.stringify(fallback)}\n\n`);
      }
    }
  });

  await Promise.allSettled(promises);

  enrichCache.set(cacheKey, { results: cachedResults, timestamp: Date.now() });
  if (enrichCache.size > 200) {
    const firstKey = enrichCache.keys().next().value;
    if (firstKey !== undefined) enrichCache.delete(firstKey);
  }

  if (!closed) {
    res.write(`event: done\ndata: ${JSON.stringify({ total: TOTAL_SOURCES })}\n\n`);
    res.end();
  }

  console.log(`[enrich] ${planNumber} (${locationStr}) — ${cachedResults.length}/${TOTAL_SOURCES} sources completed`);
});

export default router;
