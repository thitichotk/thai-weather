import localStationsRaw from "../stations.json";
import meteostatCatalogRaw from "../meteostat_stations.json";
import { fetchOniData } from "./oni";
import {
  fetchTmdStations,
  mergeStationCatalogs,
  normalizeLocalStations,
  type MeteostatCatalogEntry,
  type StationsApiPayload,
} from "./stations";

export interface Env {
  TMD_API_UID?: string;
  TMD_API_UKEY?: string;
}

export interface WaitUntilContext {
  waitUntil(promise: Promise<unknown>): void;
}

const CACHE_TTL_SECONDS = 86_400;
const BASE_HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

const LOCAL_STATIONS = normalizeLocalStations(localStationsRaw as Record<string, unknown>);
const METEOSTAT_CATALOG = meteostatCatalogRaw as MeteostatCatalogEntry[];

function getDefaultCache(): Cache | null {
  if (typeof caches === "undefined") return null;
  const candidate = caches as unknown as { default?: Cache };
  return candidate.default ?? null;
}

async function withEdgeCache(
  request: Request,
  ctx: WaitUntilContext | undefined,
  producer: () => Promise<Response>,
): Promise<Response> {
  const cache = getDefaultCache();
  const cacheKey = new Request(request.url, { method: "GET" });
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  const response = await producer();
  if (cache && response.ok) {
    const write = cache.put(cacheKey, response.clone());
    if (ctx) {
      ctx.waitUntil(write);
    } else {
      await write;
    }
  }
  return response;
}

export async function handleApiRequest(
  request: Request,
  env: Env = {},
  ctx?: WaitUntilContext,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: BASE_HEADERS,
    });
  }

  const url = new URL(request.url);

  if (url.pathname === "/api/stations") {
    return withEdgeCache(request, ctx, async () => {
      const sources = ["stations.json"];
      let tmdStations = {};
      try {
        tmdStations = await fetchTmdStations({
          uid: env.TMD_API_UID,
          ukey: env.TMD_API_UKEY,
          fetcher,
        });
        if (Object.keys(tmdStations).length > 0) {
          sources.push("TMD API");
        }
      } catch {
        // Offline fallback: proceed with local + Meteostat catalog.
      }

      if (METEOSTAT_CATALOG.length > 0) {
        sources.push("Meteostat");
      }

      const payload: StationsApiPayload = {
        stations: mergeStationCatalogs(LOCAL_STATIONS, tmdStations, METEOSTAT_CATALOG),
        sources,
        fallbackCatalog: METEOSTAT_CATALOG,
      };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: {
          ...BASE_HEADERS,
          "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}`,
        },
      });
    });
  }

  if (url.pathname === "/api/oni") {
    return withEdgeCache(request, ctx, async () => {
      try {
        const rows = await fetchOniData(fetcher);
        return new Response(JSON.stringify(rows), {
          status: 200,
          headers: {
            ...BASE_HEADERS,
            "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}`,
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return new Response(JSON.stringify({ error: msg }), {
          status: 502,
          headers: { ...BASE_HEADERS, "Cache-Control": "no-store" },
        });
      }
    });
  }

  return new Response(JSON.stringify({ error: "Not found" }), {
    status: 404,
    headers: BASE_HEADERS,
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: WaitUntilContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return handleApiRequest(request, env, ctx);
    }
    return new Response("Not found", { status: 404 });
  },
};
