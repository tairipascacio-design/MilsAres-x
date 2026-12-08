// Redundant Hyperliquid L1 & Arbitrum One Transport Layer
// Automatic failover across Primary REST, Backup REST, and Persistent WebSocket `post` RPC.

export interface EndpointHealth {
  id: string;
  url: string;
  kind: 'HL_INFO' | 'HL_EXCHANGE' | 'HL_WS' | 'ARB_RPC';
  ok: boolean;
  latencyMs: number;
  failures: number;
  lastSuccessAt: number | null;
  lastError?: string;
}

const dedupeUrls = (urls: Array<string | undefined>): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of urls) {
    const clean = (u || '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
};

export type HyperliquidEnv = 'mainnet' | 'testnet';

export interface EnvStatusSnapshot {
  env: HyperliquidEnv;
  feedEnv: HyperliquidEnv;
  execEnv: HyperliquidEnv;
  match: boolean;
  mainNetLocked: boolean;
  endpoints: {
    info: string[];
    exchange: string[];
    ws: string[];
  };
  candlesCacheSize: number;
}

const MAINNET_INFO_URLS = [
  'https://api.hyperliquid.xyz/info',
  'https://api-ui.hyperliquid.xyz/info',
];
const MAINNET_EXCHANGE_URLS = [
  'https://api.hyperliquid.xyz/exchange',
  'https://api-ui.hyperliquid.xyz/exchange',
];
const MAINNET_WS_URLS = ['wss://api.hyperliquid.xyz/ws'];

export let HL_ENV: HyperliquidEnv = 'mainnet';
let feedEnv: HyperliquidEnv = 'mainnet';
let execEnv: HyperliquidEnv = 'mainnet';

export const HL_INFO_ENDPOINTS = dedupeUrls(MAINNET_INFO_URLS);
export const HL_EXCHANGE_ENDPOINTS = dedupeUrls(MAINNET_EXCHANGE_URLS);
export const HL_WS_ENDPOINTS = dedupeUrls(MAINNET_WS_URLS);

export const ARB_RPC_ENDPOINTS = dedupeUrls([
  'https://arb1.arbitrum.io/rpc',
  'https://arbitrum-one-rpc.publicnode.com',
  'https://1rpc.io/arb',
]);

// Bounded candlesCache keyed strictly by `${env}:${coin}:${interval}` with 12s TTL (no memory leak)
export const CANDLES_CACHE_TTL_MS = 12_000;
const MAX_CANDLES_CACHE_ENTRIES = 300;
const candlesCache = new Map<string, { candles: any[]; fetchedAt: number }>();

function pruneCandlesCache(now = Date.now()) {
  for (const [k, v] of candlesCache.entries()) {
    if (now - v.fetchedAt > CANDLES_CACHE_TTL_MS * 3) {
      candlesCache.delete(k);
    }
  }
  while (candlesCache.size > MAX_CANDLES_CACHE_ENTRIES) {
    const oldestKey = candlesCache.keys().next().value;
    if (!oldestKey) break;
    candlesCache.delete(oldestKey);
  }
}

export function clearTransportCaches(): void {
  candlesCache.clear();
  healthRegistry.clear();
  failoverCount = 0;
  lastFailoverReason = null;
}

export function getEnvStatus(): EnvStatusSnapshot {
  return {
    env: HL_ENV,
    feedEnv,
    execEnv,
    match: feedEnv === execEnv,
    mainNetLocked: true,
    endpoints: {
      info: [...HL_INFO_ENDPOINTS],
      exchange: [...HL_EXCHANGE_ENDPOINTS],
      ws: [...HL_WS_ENDPOINTS],
    },
    candlesCacheSize: candlesCache.size,
  };
}

export function assertEnvMatch(): void {
  if (feedEnv !== execEnv || HL_ENV !== 'mainnet') {
    const err: any = new Error(
      `503 ENV MISMATCH: feedEnv=${feedEnv} !== execEnv=${execEnv} (HL_ENV=${HL_ENV})`
    );
    err.statusCode = 503;
    throw err;
  }
}

export async function setSynchronizedEnv(
  requestedEnv: string,
  hooks?: {
    disconnect?: () => Promise<void> | void;
    clearCache?: () => void;
    connectAndReloadMeta?: () => Promise<void> | void;
  }
): Promise<EnvStatusSnapshot> {
  const normalized = String(requestedEnv || '').trim().toLowerCase();
  if (normalized !== 'mainnet') {
    const err: any = new Error(
      'NO TESTNET / NO SIMULACIÓN / NO PAPER: Solo Mainnet L1 real (api.hyperliquid.xyz) está habilitado.'
    );
    err.statusCode = 400;
    throw err;
  }

  // Strict ordered switch lifecycle: 1. disconnect -> 2. clearCache -> 3. update env/endpoints -> 4. connect & getMeta
  if (hooks?.disconnect) {
    await hooks.disconnect();
  }

  clearTransportCaches();
  if (hooks?.clearCache) {
    hooks.clearCache();
  }

  HL_ENV = 'mainnet';
  feedEnv = 'mainnet';
  execEnv = 'mainnet';

  HL_INFO_ENDPOINTS.splice(0, HL_INFO_ENDPOINTS.length, ...dedupeUrls(MAINNET_INFO_URLS));
  HL_EXCHANGE_ENDPOINTS.splice(0, HL_EXCHANGE_ENDPOINTS.length, ...dedupeUrls(MAINNET_EXCHANGE_URLS));
  HL_WS_ENDPOINTS.splice(0, HL_WS_ENDPOINTS.length, ...dedupeUrls(MAINNET_WS_URLS));

  if (hooks?.connectAndReloadMeta) {
    await hooks.connectAndReloadMeta();
  }

  return getEnvStatus();
}

const DEFAULT_LOOKBACK_MS: Record<string, number> = {
  '1m': 1000 * 60 * 60 * 3,
  '5m': 1000 * 60 * 60 * 8,
  '15m': 1000 * 60 * 60 * 24,
  '1h': 1000 * 60 * 60 * 72,
  '4h': 1000 * 60 * 60 * 24 * 12, // ~72 velas de 4H para EMA50 estable
};

export async function getCachedCandles(
  rawCoin: string,
  rawInterval: string = '15m',
  lookbackMs?: number
): Promise<Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }>> {
  const coin = String(rawCoin || 'BTC')
    .trim()
    .toUpperCase()
    .replace('/USDC', '')
    .replace('-PERP', '');
  const allowedIntervals = new Set(['1m', '5m', '15m', '1h', '4h']);
  const interval = allowedIntervals.has(rawInterval) ? rawInterval : '15m';
  const cacheKey = `${HL_ENV}:${coin}:${interval}`;
  const now = Date.now();

  const cached = candlesCache.get(cacheKey);
  if (cached && now - cached.fetchedAt < CANDLES_CACHE_TTL_MS && cached.candles.length > 0) {
    return cached.candles;
  }

  const windowMs =
    typeof lookbackMs === 'number' && Number.isFinite(lookbackMs) && lookbackMs > 0
      ? lookbackMs
      : DEFAULT_LOOKBACK_MS[interval] || DEFAULT_LOOKBACK_MS['15m'];

  const raw = await postHyperliquidInfo({
    type: 'candleSnapshot',
    req: { coin, interval, startTime: now - windowMs },
  });

  const normalized = Array.isArray(raw)
    ? raw
        .map((c: any) => ({
          time: Number(c.t),
          open: parseFloat(c.o),
          high: parseFloat(c.h),
          low: parseFloat(c.l),
          close: parseFloat(c.c),
          volume: parseFloat(c.v),
        }))
        .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
    : [];

  if (normalized.length > 0) {
    candlesCache.set(cacheKey, { candles: normalized, fetchedAt: now });
    pruneCandlesCache(now);
  }

  return normalized;
}

type WsPostSender = (
  requestType: 'info' | 'action',
  payload: Record<string, any>
) => Promise<any>;

let registeredWsPostSender: WsPostSender | null = null;
let failoverCount = 0;
let lastFailoverReason: string | null = null;
let activeRouteLabel = 'REST_PRIMARY';

const healthRegistry = new Map<string, EndpointHealth>();

function recordHealth(
  id: string,
  url: string,
  kind: EndpointHealth['kind'],
  ok: boolean,
  latencyMs: number,
  error?: string
) {
  const prev = healthRegistry.get(id);
  healthRegistry.set(id, {
    id,
    url,
    kind,
    ok,
    latencyMs,
    failures: ok ? 0 : (prev?.failures || 0) + 1,
    lastSuccessAt: ok ? Date.now() : prev?.lastSuccessAt || null,
    lastError: ok ? undefined : error,
  });
}

export function registerWsPostSender(sender: WsPostSender | null) {
  registeredWsPostSender = sender;
}

export function recordWsHealth(url: string, ok: boolean, latencyMs: number, error?: string) {
  recordHealth(`ws:${url}`, url, 'HL_WS', ok, latencyMs, error);
}

async function fetchJsonWithTimeout(url: string, body: any, timeoutMs = 4500): Promise<{ status: number; ok: boolean; data: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    const trimmed = text.trim();
    if (trimmed.startsWith('<') || trimmed.toLowerCase().startsWith('<!doctype')) {
      throw new Error(`Endpoint ${url} devolvió HTML (HTTP ${res.status})`);
    }
    const data = trimmed ? JSON.parse(trimmed) : {};
    return { status: res.status, ok: res.ok, data };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Redundant Hyperliquid /info query:
 * Tries WS `post` (if available & fast) or cycles through HL_INFO_ENDPOINTS with automatic failover.
 */
export async function postHyperliquidInfo(body: Record<string, any>): Promise<any> {
  let lastError: Error | null = null;

  // Prefer REST primary -> WS post -> Backup REST for deterministic info snapshots
  const isLargeQuery = body?.type === 'metaAndAssetCtxs' || body?.type === 'meta';
  const timeoutMs = isLargeQuery ? 9500 : 4500;

  for (let i = 0; i < HL_INFO_ENDPOINTS.length; i++) {
    const url = HL_INFO_ENDPOINTS[i];
    const t0 = Date.now();
    try {
      const { ok, status, data } = await fetchJsonWithTimeout(url, body, timeoutMs);
      const latency = Date.now() - t0;
      if (!ok) {
        throw new Error(`HTTP ${status}: ${JSON.stringify(data)}`);
      }
      recordHealth(`info:${i}:${url}`, url, 'HL_INFO', true, latency);
      if (i > 0) {
        failoverCount++;
        lastFailoverReason = `Failover Info -> ${url}`;
        activeRouteLabel = `INFO_BACKUP_${i}`;
      } else {
        activeRouteLabel = 'INFO_PRIMARY';
      }
      return data;
    } catch (err: any) {
      recordHealth(`info:${i}:${url}`, url, 'HL_INFO', false, Date.now() - t0, err?.message);
      lastError = err;
    }
  }

  // Emergency failover to persistent Hyperliquid WebSocket RPC `method: "post"` (skip for heavy 70KB meta queries)
  if (registeredWsPostSender && !isLargeQuery) {
    const t0 = Date.now();
    try {
      const data = await registeredWsPostSender('info', body);
      failoverCount++;
      lastFailoverReason = 'Info failover vía WebSocket persistente';
      activeRouteLabel = 'WS_POST_INFO';
      recordWsHealth('ws://post-info', true, Date.now() - t0);
      return data;
    } catch (wsErr: any) {
      lastError = wsErr;
    }
  }

  throw lastError || new Error('Todos los endpoints /info de Hyperliquid fallaron.');
}

/**
 * Redundant Hyperliquid /exchange execution:
 * Fail-Closed: blocks execution with 503 ENV MISMATCH if feedEnv !== execEnv.
 * Sends the EXACT same signed payload (same nonce & cloid) across WS `post` and REST backup pool
 * so transient network drops never cause missed or duplicate orders.
 */
export async function postHyperliquidExchange(payload: Record<string, any>): Promise<{
  statusCode: number;
  data: any;
  routeUsed: string;
  latencyMs: number;
}> {
  assertEnvMatch();

  let lastError: Error | null = null;

  // 1. Try persistent WebSocket `method: "post"` first when connected for lowest latency
  if (registeredWsPostSender) {
    const t0 = Date.now();
    try {
      const wsResp = await registeredWsPostSender('action', payload);
      const latencyMs = Date.now() - t0;
      activeRouteLabel = 'WS_PERSISTENT_EXCHANGE';
      recordWsHealth('ws://post-exchange', true, latencyMs);
      if (wsResp && wsResp.status === 'err') {
        return {
          statusCode: 400,
          data: wsResp,
          routeUsed: 'WS_PERSISTENT_EXCHANGE',
          latencyMs,
        };
      }
      return {
        statusCode: 200,
        data: wsResp,
        routeUsed: 'WS_PERSISTENT_EXCHANGE',
        latencyMs,
      };
    } catch (wsErr: any) {
      recordWsHealth('ws://post-exchange', false, Date.now() - t0, wsErr?.message);
      failoverCount++;
      lastFailoverReason = `WS Exchange fallback -> REST (${wsErr?.message || 'disconnect'})`;
      lastError = wsErr;
    }
  }

  // 2. Failover across Primary + Backup Hyperliquid REST Exchange endpoints
  for (let i = 0; i < HL_EXCHANGE_ENDPOINTS.length; i++) {
    const url = HL_EXCHANGE_ENDPOINTS[i];
    const t0 = Date.now();
    try {
      const { ok, status, data } = await fetchJsonWithTimeout(url, payload, 5000);
      const latencyMs = Date.now() - t0;

      // Exchange business rejection (4xx / status==='err') should NOT retry other nodes; only network/5xx fails over
      if (status >= 500 || status === 429) {
        throw new Error(`HTTP ${status} en ${url}`);
      }

      recordHealth(`exchange:${i}:${url}`, url, 'HL_EXCHANGE', true, latencyMs);
      if (i > 0) {
        failoverCount++;
        lastFailoverReason = `Exchange Failover -> Backup REST ${i}`;
      }
      activeRouteLabel = i === 0 ? 'REST_PRIMARY_EXCHANGE' : `REST_BACKUP_${i}_EXCHANGE`;

      return {
        statusCode: ok && data?.status !== 'err' ? 200 : ok ? 400 : status,
        data,
        routeUsed: activeRouteLabel,
        latencyMs,
      };
    } catch (err: any) {
      recordHealth(`exchange:${i}:${url}`, url, 'HL_EXCHANGE', false, Date.now() - t0, err?.message);
      lastError = err;
    }
  }

  throw lastError || new Error('Fallo total en pool redundante de Hyperliquid Exchange.');
}

/**
 * Redundant Arbitrum One JSON-RPC query across multiple independent nodes.
 */
export async function postArbitrumRpc(rpcBody: Record<string, any>): Promise<any> {
  let lastError: Error | null = null;
  for (let i = 0; i < ARB_RPC_ENDPOINTS.length; i++) {
    const url = ARB_RPC_ENDPOINTS[i];
    const t0 = Date.now();
    try {
      const { ok, status, data } = await fetchJsonWithTimeout(url, rpcBody, 4000);
      const latency = Date.now() - t0;
      if (!ok || data?.error) {
        throw new Error(data?.error?.message || `Arbitrum RPC HTTP ${status}`);
      }
      recordHealth(`arb:${i}:${url}`, url, 'ARB_RPC', true, latency);
      return data;
    } catch (err: any) {
      recordHealth(`arb:${i}:${url}`, url, 'ARB_RPC', false, Date.now() - t0, err?.message);
      lastError = err;
    }
  }
  throw lastError || new Error('Todos los endpoints RPC de Arbitrum One fallaron.');
}

export function getTransportRedundancyTelemetry() {
  return {
    env: HL_ENV,
    feedEnv,
    execEnv,
    envMatch: feedEnv === execEnv,
    activeRoute: activeRouteLabel,
    failoverCount,
    lastFailoverReason,
    infoEndpointsCount: HL_INFO_ENDPOINTS.length,
    exchangeEndpointsCount: HL_EXCHANGE_ENDPOINTS.length,
    wsEndpointsCount: HL_WS_ENDPOINTS.length,
    arbitrumRpcCount: ARB_RPC_ENDPOINTS.length,
    candlesCacheSize: candlesCache.size,
    endpoints: Array.from(healthRegistry.values()),
  };
}
