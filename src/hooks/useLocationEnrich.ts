import { useState, useEffect, useRef, useCallback } from "react";
import { apiFetch } from "../lib/apiClient";
import { auth } from "../firebase";

export interface SourceData {
  source: string;
  items: any[];
  meta?: Record<string, any>;
  error?: string;
}

export interface EnrichState {
  sources: Record<string, SourceData>;
  completedCount: number;
  totalCount: number;
  isLoading: boolean;
  error: string | null;
}

const TOTAL_SOURCES = 8;

const INITIAL_STATE: EnrichState = {
  sources: {},
  completedCount: 0,
  totalCount: TOTAL_SOURCES,
  isLoading: false,
  error: null,
};

const SOURCE_EVENTS = [
  "places", "nominatim", "wikidata",
  "distances", "buildings", "nearby_plans", "demographics", "infrastructure",
];

const DRIP_INTERVAL_MS = 800;

export function useLocationEnrich(
  planNumber: string | null,
  locationName: string | null,
  lat: number | null,
  lng: number | null,
  geometry?: GeoJSON.Geometry | null,
) {
  const [state, setState] = useState<EnrichState>(INITIAL_STATE);
  const cacheRef = useRef<Map<string, Record<string, SourceData>>>(new Map());
  const eventSourceRef = useRef<EventSource | null>(null);
  const dripTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dripQueueRef = useRef<SourceData[]>([]);
  const dripBusyRef = useRef(false);
  const accumulatedRef = useRef<Record<string, SourceData>>({});
  const doneRef = useRef(false);

  const clearDripTimer = useCallback(() => {
    if (dripTimerRef.current) {
      clearTimeout(dripTimerRef.current);
      dripTimerRef.current = null;
    }
  }, []);

  const cleanup = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    clearDripTimer();
    dripQueueRef.current = [];
    dripBusyRef.current = false;
    accumulatedRef.current = {};
    doneRef.current = false;
  }, [clearDripTimer]);

  const flushNext = useCallback(() => {
    const queue = dripQueueRef.current;
    if (queue.length === 0) {
      dripBusyRef.current = false;
      if (doneRef.current) {
        const cacheKey = `${planNumber}|${locationName}`;
        cacheRef.current.set(cacheKey, { ...accumulatedRef.current });
        setState((prev) => ({ ...prev, isLoading: false }));
      }
      return;
    }

    dripBusyRef.current = true;
    const item = queue.shift()!;
    accumulatedRef.current[item.source] = item;
    const count = Object.keys(accumulatedRef.current).length;

    setState((prev) => ({
      ...prev,
      sources: { ...prev.sources, [item.source]: item },
      completedCount: count,
    }));

    dripTimerRef.current = setTimeout(flushNext, DRIP_INTERVAL_MS);
  }, [planNumber, locationName]);

  const enqueue = useCallback((data: SourceData) => {
    dripQueueRef.current.push(data);
    if (!dripBusyRef.current) {
      flushNext();
    }
  }, [flushNext]);

  useEffect(() => {
    if (!planNumber || !locationName) {
      cleanup();
      setState(INITIAL_STATE);
      return;
    }

    const cacheKey = `${planNumber}|${locationName}`;
    const cached = cacheRef.current.get(cacheKey);
    if (cached) {
      setState({
        sources: cached,
        completedCount: Object.keys(cached).length,
        totalCount: TOTAL_SOURCES,
        isLoading: false,
        error: null,
      });
      return;
    }

    cleanup();
    setState({ ...INITIAL_STATE, isLoading: true });

    const params = new URLSearchParams({ location: locationName });
    if (lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng)) {
      params.set("lat", String(lat));
      params.set("lng", String(lng));
    }

    // Two-step flow: POST geometry first (too large for query params),
    // then open EventSource GET with the returned token.
    const openSSE = async (geomToken?: string) => {
      if (geomToken) params.set("geomToken", geomToken);
      const user = auth.currentUser;
      if (user) {
        const idToken = await user.getIdToken();
        params.set("token", idToken);
      }
      const url = `/api/enrich/${encodeURIComponent(planNumber)}?${params.toString()}`;
      const es = new EventSource(url);
      eventSourceRef.current = es;

      for (const eventName of SOURCE_EVENTS) {
        es.addEventListener(eventName, (event: MessageEvent) => {
          try {
            const data: SourceData = JSON.parse(event.data);
            enqueue(data);
          } catch {
            // malformed JSON, skip
          }
        });
      }

      es.addEventListener("done", () => {
        doneRef.current = true;
        es.close();
        eventSourceRef.current = null;
        if (!dripBusyRef.current && dripQueueRef.current.length === 0) {
          cacheRef.current.set(cacheKey, { ...accumulatedRef.current });
          setState((prev) => ({ ...prev, isLoading: false }));
        }
      });

      es.addEventListener("error", () => {
        if (es.readyState === EventSource.CLOSED) {
          doneRef.current = true;
          if (!dripBusyRef.current && dripQueueRef.current.length === 0) {
            setState((prev) => ({ ...prev, isLoading: false }));
          }
        }
      });
    };

    if (geometry) {
      apiFetch("/api/enrich-geometry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ geometry }),
      })
        .then((r) => r.json())
        .then((data) => openSSE(data.token))
        .catch(() => openSSE());
    } else {
      openSSE();
    }

    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      clearDripTimer();
    };
  }, [planNumber, locationName, lat, lng, geometry, cleanup, enqueue, clearDripTimer]);

  return state;
}
