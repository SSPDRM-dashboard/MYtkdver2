import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { IncomingMessage, ServerResponse } from "http";

interface WaychampLogEntry {
  id: string;
  timestamp: string;
  endpoint: "ovr" | "match-action" | "schedule" | "result" | "events-listener" | "poomsae";
  method: string;
  path: string;
  query: Record<string, string>;
  mat: string;
  body: any;
  summary: string;
}

interface WaychampMatStatus {
  mat: string;
  ringNumber: number;
  connected: boolean;
  lastSeenAt: string;
  lastAction: string;
  eventType?: string;
  boutNumber?: string;
  internalId?: string;
  phase?: string;
  round?: number | string;
  timer?: string | number;
  blueName?: string;
  redName?: string;
  blueScore?: number;
  redScore?: number;
  blueGamJeom?: number;
  redGamJeom?: number;
  blueRoundsWon?: number;
  redRoundsWon?: number;
  blueBodyLevel?: number;
  blueHeadLevel?: number;
  bluePunchLevel?: number;
  redBodyLevel?: number;
  redHeadLevel?: number;
  redPunchLevel?: number;
  winner?: "blue" | "red" | "tie" | null;
  winType?: string;
  roundScores?: Record<string, {
    blue?: number;
    red?: number;
    winner?: "Blue" | "Red" | "";
    ended?: boolean;
  }>;
  rawPayload?: any;
}

interface WaychampPendingResult {
  id: string;
  receivedAt: string;
  mat: string;
  ringNumber: number;
  boutNumber: string;
  winner: "blue" | "red" | "tie";
  winType?: string;
  blueScore?: number;
  redScore?: number;
  blueGamJeom?: number;
  redGamJeom?: number;
  blueRoundsWon?: number;
  redRoundsWon?: number;
  round?: number | string;
  eventName?: string;
  eventDate?: string;
  rawPayload?: any;
}

interface WaychampPoomsaePendingResult {
  id: string;
  receivedAt: string;
  mode: "dp" | "sp";
  mat: string;
  ringNumber: number;
  boutNumber: string;
  phase?: string;
  status?: string;
  category?: string;
  projectName?: string;
  // Single Poomsae (DP)
  athleteName?: string;
  company?: string;
  rank?: string;
  totalGrade?: string;
  accuracy?: string;
  expressive?: string;
  accuracyList?: string;
  expressiveList?: string;
  // Pair / Head-to-Head Poomsae (SP)
  blueName?: string;
  blueCompany?: string;
  blueRank?: string;
  blueTotalGrade?: string;
  blueAccuracy?: string;
  blueExpressive?: string;
  blueAccuracyList?: string;
  blueExpressiveList?: string;
  blueProjectName?: string;
  redName?: string;
  redCompany?: string;
  redRank?: string;
  redTotalGrade?: string;
  redAccuracy?: string;
  redExpressive?: string;
  redAccuracyList?: string;
  redExpressiveList?: string;
  redProjectName?: string;
  winnerColor?: "BLUE" | "RED" | "";
  eventName?: string;
  eventDate?: string;
}

interface WaychampPersistedState {
  enabled: boolean;
  autoApplyWinner: boolean;
  eventName: string;
  eventDate: string;
  lastSyncedAt: string | null;
  liveMatStatus: Record<string, WaychampMatStatus>;
  incomingLogs: WaychampLogEntry[];
  pendingResults: WaychampPendingResult[];
  pendingPoomsaeResults: WaychampPoomsaePendingResult[];
}

interface ParsedWaychampPayload {
  boutNumber?: string;
  internalId?: string;
  phase?: string;
  round?: any;
  timer?: any;
  eventType?: string;
  blueName?: string;
  redName?: string;
  blueScore?: number;
  redScore?: number;
  blueGamJeom?: number;
  redGamJeom?: number;
  blueRoundsWon?: number;
  redRoundsWon?: number;
  blueBodyLevel?: number;
  blueHeadLevel?: number;
  bluePunchLevel?: number;
  redBodyLevel?: number;
  redHeadLevel?: number;
  redPunchLevel?: number;
  winner?: "blue" | "red" | "tie" | null;
  winType?: string;
  action: string;
  eventName?: string;
  eventDate?: string;
}

interface FirebaseRuntimeConfig {
  projectId: string;
  databaseId: string;
  apiKey?: string;
}

const DEFAULT_WAYCHAMP_STATE: WaychampPersistedState = {
  enabled: false,
  autoApplyWinner: true,
  eventName: "",
  eventDate: "",
  lastSyncedAt: null,
  liveMatStatus: {},
  incomingLogs: [],
  pendingResults: [],
  pendingPoomsaeResults: [],
};

const MAX_BODY_BYTES = 256 * 1024;
const MAX_LOGS = 30;
const MAX_PENDING_RESULTS = 10;
const MAX_RAW_PAYLOAD_CHARS = 1200;
const MEMORY_LOGS: WaychampLogEntry[] = [];

function pushMemoryLog(entry: WaychampLogEntry) {
  MEMORY_LOGS.unshift(entry);
  if (MEMORY_LOGS.length > MAX_LOGS) {
    MEMORY_LOGS.length = MAX_LOGS;
  }
}

let cachedFbConfig: FirebaseRuntimeConfig | null = null;

function getFirebaseConfig(): FirebaseRuntimeConfig {
  if (cachedFbConfig) return cachedFbConfig;
  let fileCfg: Partial<Record<string, string>> = {};
  const candidates = [
    path.join(process.cwd(), "firebase-applet-config.json"),
    path.join(process.cwd(), "..", "firebase-applet-config.json"),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        fileCfg = JSON.parse(fs.readFileSync(p, "utf8"));
        break;
      }
    } catch {
      // ignore and fall back to env vars
    }
  }
  const projectId = (process.env.FIREBASE_PROJECT_ID || fileCfg.projectId || "").trim();
  const databaseId = (process.env.FIREBASE_DATABASE_ID || fileCfg.firestoreDatabaseId || "(default)").trim();
  const apiKey = (process.env.FIREBASE_API_KEY || fileCfg.apiKey || "").trim() || undefined;
  if (!projectId) {
    throw new Error("Missing Firebase projectId for Waychamp API bridge.");
  }
  cachedFbConfig = { projectId, databaseId, apiKey };
  return cachedFbConfig;
}

function getFirestoreBaseUrl(): { base: string; keyQuery: string; docPrefix: string } {
  const cfg = getFirebaseConfig();
  const docPrefix = `projects/${cfg.projectId}/databases/${cfg.databaseId}/documents`;
  const base = `https://firestore.googleapis.com/v1/${docPrefix}`;
  const keyQuery = cfg.apiKey ? `?key=${encodeURIComponent(cfg.apiKey)}` : "";
  return { base, keyQuery, docPrefix };
}

// Firestore REST value conversion helpers
function fromFirestoreValue(v: any): any {
  if (!v || typeof v !== "object") return undefined;
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return Boolean(v.booleanValue);
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("stringValue" in v) return String(v.stringValue);
  if ("timestampValue" in v) return String(v.timestampValue);
  if ("arrayValue" in v) {
    const values = Array.isArray(v.arrayValue?.values) ? v.arrayValue.values : [];
    return values.map(fromFirestoreValue);
  }
  if ("mapValue" in v) {
    const out: Record<string, any> = {};
    const fields = v.mapValue?.fields || {};
    for (const [k, fv] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(fv);
    }
    return out;
  }
  return undefined;
}

function encodeFirestoreMap(obj: any): any {
  if (obj === null || obj === undefined) return { nullValue: null };
  if (typeof obj === "boolean") return { booleanValue: obj };
  if (typeof obj === "number") {
    if (!Number.isFinite(obj)) return { nullValue: null };
    return Number.isInteger(obj) ? { integerValue: String(obj) } : { doubleValue: obj };
  }
  if (typeof obj === "string") return { stringValue: obj };
  if (Array.isArray(obj)) {
    return {
      arrayValue: {
        values: obj.filter((x) => x !== undefined).map(encodeFirestoreMap),
      },
    };
  }
  if (typeof obj === "object") {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      fields[k] = encodeFirestoreMap(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(obj) };
}

function decodeDocFields(doc: any): Record<string, any> | null {
  if (!doc || !doc.fields || typeof doc.fields !== "object") return null;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(doc.fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

// In-memory warm-instance cache to drastically reduce Firestore reads on 10+ hour tournament days
const SYNC_DOC_CACHE = new Map<string, { value: any; expiresAt: number }>();
const MATCH_HISTORY_CACHE = new Map<string, { value: any[]; expiresAt: number }>();
const LAST_THROTTLED_WRITE_AT = new Map<string, number>();
const LAST_EVENT_DEDUPE_BY_MAT = new Map<string, { sig: string; at: number }>();
const LIVE_TIMER_BY_MAT = new Map<string, { timer: string | number; boutNumber?: string; round?: number | string; lastSeenAt: string }>();

const WAYCHAMP_STATE_TTL_MS = 10_000;
const STATIC_SYNC_DOC_TTL_MS = 60_000;
const MATCH_HISTORY_TTL_MS = 60_000;
const PING_WRITE_THROTTLE_MS = 60_000;
const LIST_WRITE_THROTTLE_MS = 15_000;

function getSyncDocTtl(key: string): number {
  if (key === "tkd_waychamp_state" || key === "tkd_rings" || key === "tkd_bout_queue") {
    return WAYCHAMP_STATE_TTL_MS;
  }
  return STATIC_SYNC_DOC_TTL_MS;
}

function shouldAllowThrottledWrite(bucketKey: string, intervalMs: number): boolean {
  const now = Date.now();
  const prev = LAST_THROTTLED_WRITE_AT.get(bucketKey) || 0;
  if (now - prev < intervalMs) return false;
  LAST_THROTTLED_WRITE_AT.set(bucketKey, now);
  return true;
}

function isDuplicateEventWrite(mat: string, body: any, parsed: ParsedWaychampPayload): boolean {
  // Always keep the latest live countdown clock in memory with ZERO Firestore write cost
  if (parsed.timer !== undefined && parsed.timer !== null && parsed.timer !== "") {
    LIVE_TIMER_BY_MAT.set(mat, {
      timer: parsed.timer,
      boutNumber: parsed.boutNumber,
      round: parsed.round,
      lastSeenAt: new Date().toISOString(),
    });
  }

  const ev = String(parsed.eventType || parsed.action || "").trim().toUpperCase();
  const roundWinRaw = String(body?.RoundWin ?? body?.roundWin ?? body?.roundWinner ?? "").trim().toUpperCase();
  const sig = [
    parsed.boutNumber ?? "",
    parsed.round ?? "",
    ev,
    parsed.blueScore ?? "",
    parsed.redScore ?? "",
    parsed.blueGamJeom ?? "",
    parsed.redGamJeom ?? "",
    parsed.blueRoundsWon ?? "",
    parsed.redRoundsWon ?? "",
    roundWinRaw,
  ].join("|");
  const now = Date.now();

  // Never skip lifecycle, round-transition, or winner-bearing events
  if (
    parsed.winner ||
    ev === "START_ROUND" ||
    ev === "END_ROUND" ||
    ev === "ROUND_END" ||
    ev === "ROUND_FINISHED" ||
    ev === "NEXT_ROUND" ||
    ev === "START_MATCH" ||
    ev === "MATCH_FINISHED" ||
    ev === "MATCH_END" ||
    ev === "END_MATCH" ||
    ev === "MATCH_RESULT" ||
    ev === "OVR_MATCH_RESULT" ||
    ev === "NEW_MATCH_CONFIGURED" ||
    ev === "MATCH_CONFIGURED" ||
    ev === "RESET_MATCH"
  ) {
    LAST_EVENT_DEDUPE_BY_MAT.set(mat, { sig, at: now });
    return false;
  }

  // Waychamp can fire eventType:null ticks every ~50ms with new tkStrikeSystemTimestamp values.
  // Dedupe strictly by actual match state (score/penalties/round/bout/eventType/RoundWin) so we never burn Firestore writes on unchanged ticks.
  const prev = LAST_EVENT_DEDUPE_BY_MAT.get(mat);
  if (prev && prev.sig === sig) {
    return true;
  }
  LAST_EVENT_DEDUPE_BY_MAT.set(mat, { sig, at: now });
  return false;
}

async function batchGetSyncDocs(keys: string[], bypassCache = false): Promise<Record<string, any>> {
  const now = Date.now();
  const out: Record<string, any> = {};
  const missingKeys: string[] = [];

  for (const k of keys) {
    if (!bypassCache) {
      const cached = SYNC_DOC_CACHE.get(k);
      if (cached && cached.expiresAt > now) {
        if (cached.value !== undefined) out[k] = cached.value;
        continue;
      }
    }
    missingKeys.push(k);
  }

  if (missingKeys.length === 0) return out;

  const { base, keyQuery, docPrefix } = getFirestoreBaseUrl();
  const documents = missingKeys.map((k) => `${docPrefix}/sync/${k}`);
  const resp = await fetch(`${base}:batchGet${keyQuery}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ documents }),
  });
  if (!resp.ok) {
    throw new Error(`Firestore batchGet failed (${resp.status})`);
  }
  const rows: any[] = await resp.json();
  const foundKeys = new Set<string>();
  const fetchedAt = Date.now();
  for (const row of rows) {
    if (!row?.found?.name) continue;
    const parts = String(row.found.name).split("/");
    const docKey = parts[parts.length - 1];
    const decoded = decodeDocFields(row.found);
    const val = decoded && "value" in decoded ? decoded.value : decoded;
    out[docKey] = val;
    foundKeys.add(docKey);
    SYNC_DOC_CACHE.set(docKey, { value: val, expiresAt: fetchedAt + getSyncDocTtl(docKey) });
  }
  for (const k of missingKeys) {
    if (!foundKeys.has(k)) {
      SYNC_DOC_CACHE.set(k, { value: undefined, expiresAt: fetchedAt + getSyncDocTtl(k) });
    }
  }
  return out;
}

function compactMatStatusForStorage(map: Record<string, WaychampMatStatus>): Record<string, WaychampMatStatus> {
  const out: Record<string, WaychampMatStatus> = {};
  if (!map || typeof map !== "object") return out;
  for (const [k, s] of Object.entries(map)) {
    if (!s || typeof s !== "object") continue;
    const { rawPayload: _drop, ...compact } = s;
    out[k] = compact;
  }
  return out;
}

function compactPendingResultsForStorage(items: WaychampPendingResult[]): WaychampPendingResult[] {
  if (!Array.isArray(items)) return [];
  return items.slice(0, MAX_PENDING_RESULTS).map(({ rawPayload: _drop, ...rest }) => rest);
}

async function saveWaychampState(state: WaychampPersistedState): Promise<void> {
  const { base, keyQuery } = getFirestoreBaseUrl();
  // Keep Firestore doc ultra-compact (~1-2 KiB) for Enterprise 1 KiB write units:
  // debug logs live in MEMORY_LOGS and rawPayload blobs are never persisted to Firestore.
  const sanitized: WaychampPersistedState = {
    enabled: Boolean(state.enabled),
    autoApplyWinner: Boolean(state.autoApplyWinner),
    eventName: String(state.eventName || "").slice(0, 200),
    eventDate: String(state.eventDate || "").slice(0, 50),
    lastSyncedAt: state.lastSyncedAt || null,
    liveMatStatus: compactMatStatusForStorage(state.liveMatStatus),
    incomingLogs: [],
    pendingResults: compactPendingResultsForStorage(state.pendingResults),
    pendingPoomsaeResults: Array.isArray(state.pendingPoomsaeResults)
      ? state.pendingPoomsaeResults.slice(0, MAX_PENDING_RESULTS)
      : [],
  };
  const sep = keyQuery ? "&" : "?";
  const resp = await fetch(`${base}/sync/tkd_waychamp_state${keyQuery}${sep}updateMask.fieldPaths=value`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fields: {
        value: encodeFirestoreMap(sanitized),
      },
    }),
  });
  if (!resp.ok) {
    throw new Error(`Firestore saveWaychampState failed (${resp.status})`);
  }
  SYNC_DOC_CACHE.set("tkd_waychamp_state", { value: sanitized, expiresAt: Date.now() + WAYCHAMP_STATE_TTL_MS });
}

async function fetchMatchHistoryForEvent(eventId: string | null): Promise<any[]> {
  const cacheKey = eventId || "__ALL__";
  const cached = MATCH_HISTORY_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  const { base, keyQuery } = getFirestoreBaseUrl();
  const structuredQuery: any = {
    from: [{ collectionId: "matchHistory" }],
    limit: 500,
  };
  if (eventId) {
    structuredQuery.where = {
      fieldFilter: {
        field: { fieldPath: "eventId" },
        op: "EQUAL",
        value: { stringValue: eventId },
      },
    };
  }
  const resp = await fetch(`${base}:runQuery${keyQuery}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ structuredQuery }),
  });
  if (!resp.ok) return [];
  const rows: any[] = await resp.json();
  const items: any[] = [];
  for (const r of rows) {
    if (!r?.document) continue;
    const fields = decodeDocFields(r.document);
    if (fields) items.push(fields);
  }
  MATCH_HISTORY_CACHE.set(cacheKey, { value: items, expiresAt: Date.now() + MATCH_HISTORY_TTL_MS });
  return items;
}

function hydrateState(raw: any): WaychampPersistedState {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_WAYCHAMP_STATE, liveMatStatus: {}, incomingLogs: [], pendingResults: [], pendingPoomsaeResults: [] };
  }
  return {
    enabled: Boolean(raw.enabled),
    autoApplyWinner: Boolean(raw.autoApplyWinner),
    eventName: typeof raw.eventName === "string" ? raw.eventName : "",
    eventDate: typeof raw.eventDate === "string" ? raw.eventDate : "",
    lastSyncedAt: typeof raw.lastSyncedAt === "string" ? raw.lastSyncedAt : null,
    liveMatStatus: raw.liveMatStatus && typeof raw.liveMatStatus === "object" && !Array.isArray(raw.liveMatStatus)
      ? raw.liveMatStatus
      : {},
    incomingLogs: Array.isArray(raw.incomingLogs) ? raw.incomingLogs.slice(0, MAX_LOGS) : [],
    pendingResults: Array.isArray(raw.pendingResults) ? raw.pendingResults.slice(0, MAX_PENDING_RESULTS) : [],
    pendingPoomsaeResults: Array.isArray(raw.pendingPoomsaeResults)
      ? raw.pendingPoomsaeResults.slice(0, MAX_PENDING_RESULTS)
      : [],
  };
}

function loadContextFromDocs(docs: Record<string, any>) {
  const wc = hydrateState(docs.tkd_waychamp_state);
  const allRings: any[] = Array.isArray(docs.tkd_rings) ? docs.tkd_rings : [];
  const visibleRingsCount = Number(docs.tkd_visible_rings_count) > 0 ? Number(docs.tkd_visible_rings_count) : 12;
  const rings = allRings.filter((r) => r && !r.isDeleted && Number(r.ringNumber) <= visibleRingsCount);
  const events: any[] = Array.isArray(docs.tkd_events_v3) ? docs.tkd_events_v3 : [];
  const currentEventId: string | null = typeof docs.tkd_current_event_v3 === "string" ? docs.tkd_current_event_v3 : null;
  const currentEvent = currentEventId ? events.find((e) => e && e.id === currentEventId) : null;
  const displayEventName = typeof docs.tkd_display_event_name === "string" ? docs.tkd_display_event_name : "";
  const rawQueue: any[] = Array.isArray(docs.tkd_bout_queue) ? docs.tkd_bout_queue : [];
  const boutQueue = rawQueue
    .filter((q) => q && q.data && (!currentEventId || !q.data.eventId || q.data.eventId === currentEventId))
    .map((q) => q.data);

  const eventName = String(currentEvent?.name || displayEventName || wc.eventName || "");
  const eventDate = String(currentEvent?.eventDate || wc.eventDate || "");

  return { wc, rings, boutQueue, currentEventId, eventName, eventDate };
}

function clampRawPayload(val: any): any {
  if (val === null || val === undefined) return {};
  try {
    const s = JSON.stringify(val);
    if (s.length <= MAX_RAW_PAYLOAD_CHARS) return val;
    return { _truncated: true, preview: s.slice(0, MAX_RAW_PAYLOAD_CHARS) };
  } catch {
    return { _unserializable: true };
  }
}

function escapeHtml(input: string): string {
  return String(input || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getHeader(req: IncomingMessage, name: string): string {
  const raw = req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] || "";
  return typeof raw === "string" ? raw : "";
}

function getSafeBaseUrl(req: IncomingMessage): string {
  const rawHost = String(getHeader(req, "x-forwarded-host") || getHeader(req, "host") || "localhost:3000")
    .split(",")[0]
    .trim();
  const safeHost = /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost) ? rawHost : "localhost:3000";
  const rawProto = String(getHeader(req, "x-forwarded-proto") || "https").split(",")[0].trim().toLowerCase();
  const safeProto = rawProto === "http" ? "http" : "https";
  return `${safeProto}://${safeHost}`;
}

function setCorsHeaders(res: ServerResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, X-Requested-With, Accept");
  res.setHeader("Cache-Control", "no-store, max-age=0");
}

function sendJson(res: ServerResponse, statusCode: number, data: any) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(data));
}

function sendHtml(res: ServerResponse, statusCode: number, html: string) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(html);
}

async function readRequestBody(req: any): Promise<any> {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return {};
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
    const str = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : String(req.body);
    const trimmed = str.trim();
    if (!trimmed) return {};
    try {
      return JSON.parse(trimmed);
    } catch {
      return { rawText: trimmed.slice(0, MAX_RAW_PAYLOAD_CHARS) };
    }
  }
  return await new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total <= MAX_BODY_BYTES) chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve({ rawText: text.slice(0, MAX_RAW_PAYLOAD_CHARS) });
      }
    });
    req.on("error", () => resolve({}));
  });
}

function parseRouteAndQuery(req: IncomingMessage): { pathname: string; query: Record<string, string>; originalUrl: string } {
  const rawUrl = req.url || "/api/waychamp";
  const parsed = new URL(rawUrl, "http://localhost");
  const query: Record<string, string> = {};
  parsed.searchParams.forEach((v, k) => {
    if (k !== "__path") query[k] = v;
  });
  const rewrittenPath = parsed.searchParams.get("__path");
  let pathname = (rewrittenPath || parsed.pathname || "/api/waychamp").trim();
  if (!pathname.startsWith("/")) pathname = `/${pathname}`;
  // Collapse trailing slashes except root
  if (pathname.length > 1) pathname = pathname.replace(/\/+$/, "");
  const qs = new URLSearchParams(query).toString();
  const originalUrl = qs ? `${pathname}?${qs}` : pathname;
  return { pathname, query, originalUrl };
}

function verifyWaychampApiKey(req: IncomingMessage, res: ServerResponse, query: Record<string, string>): boolean {
  const expectedKey = process.env.WAYCHAMP_API_KEY?.trim();
  if (!expectedKey) return true;

  const headerKey = getHeader(req, "x-api-key").trim();
  const authHeader = getHeader(req, "authorization").trim();
  const bearerKey = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  const queryKey = (query.apiKey || "").trim();
  const provided = headerKey || bearerKey || queryKey;

  if (!provided) {
    sendJson(res, 401, {
      status: "unauthorized",
      message: "Missing Waychamp API key. Provide X-API-Key, Authorization: Bearer <key>, or ?apiKey=<key>.",
    });
    return false;
  }

  const a = Buffer.from(provided);
  const b = Buffer.from(expectedKey);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    sendJson(res, 403, {
      status: "forbidden",
      message: "Invalid Waychamp API key.",
    });
    return false;
  }
  return true;
}

function resolveMatAndRing(rawMat: any): { mat: string; ringNumber: number } {
  const str = String(rawMat ?? "").trim().toUpperCase();
  if (!str) return { mat: "A", ringNumber: 1 };
  const cleaned = str.replace(/^(MAT|COURT|RING)\s*/i, "").trim();
  if (/^[A-Z]$/.test(cleaned)) {
    return { mat: cleaned, ringNumber: cleaned.charCodeAt(0) - 64 };
  }
  const numMatch = cleaned.match(/\d+/);
  if (numMatch) {
    const n = Math.max(1, parseInt(numMatch[0], 10));
    const letter = n >= 1 && n <= 26 ? String.fromCharCode(64 + n) : String(n);
    return { mat: letter, ringNumber: n };
  }
  return { mat: cleaned || "A", ringNumber: 1 };
}

function resolveVenueMatAndRing(rawMat: any): { mat: string; ringNumber: number } {
  const str = String(rawMat ?? "").trim().toUpperCase();
  if (!str) return { mat: "A", ringNumber: 1 };
  // Waychamp can send ranges like "A-E" or single mats like "B" / "1" / "RING 2"
  const firstSegment = str.split(/[-–—,/]+/)[0]?.trim() || str;
  return resolveMatAndRing(firstSegment);
}

function formatMatchConfigurationForWaychamp(
  b: any,
  ringNumber: number,
  eventName: string,
  eventDate: string
) {
  const boutNumber = String(b?.bout ?? "").trim();
  const rawCategory = String(b?.category ?? "").trim();
  const weightMatch = rawCategory.match(/([+-]?\s*\d+(?:\.\d+)?\s*KG)/i);
  const weightName = weightMatch
    ? weightMatch[1].replace(/\s+/g, "").toUpperCase()
    : (rawCategory || "OPEN").slice(0, 40);
  const gender = /\b(FEMALE|GIRL|GIRLS|WOMAN|WOMEN|LADIES)\b/i.test(rawCategory) ? "FEMALE" : "MALE";
  const cleanedSub = weightMatch
    ? rawCategory.replace(weightMatch[0], " ").replace(/\s+/g, " ").trim()
    : rawCategory;
  const subCategory = (cleanedSub || rawCategory || eventName || "KYORUGI").slice(0, 120);

  const rawStage = String(b?.stage ?? "").trim();
  let phase = rawStage;
  if (!phase) {
    if (/\bSEMI[\s-]*FINAL/i.test(rawCategory)) phase = "Semi-Final";
    else if (/\bQUARTER[\s-]*FINAL/i.test(rawCategory)) phase = "Quarter-Final";
    else if (/\bFINAL\b/i.test(rawCategory)) phase = "Final";
    else phase = "Preliminary";
  }

  const safeDate = (eventDate || "NO_DATE").trim().replace(/\s+/g, "_");
  const safeEvent = (eventName || "NO_EVENT").trim().replace(/\s+/g, "_");
  const internalId = `${safeDate}_${safeEvent}_${boutNumber}`.slice(0, 120);

  return {
    internalId,
    matchNumber: boutNumber,
    phase,
    category: {
      name: weightName,
      gender,
      subCategory,
      bodyLevel: 20,
      headLevel: 2,
      punchLevel: 10,
    },
    blueAthlete: {
      name: String(b?.blue_name ?? "").trim(),
      wtfId: "",
      flagAbbreviation: String(b?.blue_flag || b?.blue_club || "").trim().slice(0, 12),
    },
    blueAthleteVideoQuota: 1,
    redAthlete: {
      name: String(b?.red_name ?? "").trim(),
      wtfId: "",
      flagAbbreviation: String(b?.red_flag || b?.red_club || "").trim().slice(0, 12),
    },
    redAthleteVideoQuota: 1,
    roundsConfig: {
      rounds: 3,
      roundTimeMinutes: 2,
      roundTimeSeconds: 0,
      kyeShiTimeMinutes: 1,
      kyeShiTimeSeconds: 0,
      restTimeMinutes: 1,
      restTimeSeconds: 0,
      goldenPointEnabled: true,
      goldenPointTimeMinutes: 2,
      goldenPointTimeSeconds: 0,
    },
    differencialScore: 12,
    maxAllowedGamJeoms: 5,
    paraTkdMatch: /\bPARA\b/i.test(rawCategory),
  };
}

function hasExplicitMat(pathMat: string | undefined, query: Record<string, string>, body: any): boolean {
  const b = body && typeof body === "object" ? body : {};
  return Boolean(
    pathMat ??
      query.mat ?? query.Mat ?? query.court ?? query.Court ?? query.ring ?? query.Ring ?? query.field ??
      b.mat ?? b.Mat ?? b.court ?? b.Court ?? b.ring ?? b.Ring ?? b.field ?? b.matName ?? b.courtName
  );
}

function extractMat(pathMat: string | undefined, query: Record<string, string>, body: any): { mat: string; ringNumber: number } {
  const b = body && typeof body === "object" ? body : {};
  const candidate =
    pathMat ??
    query.mat ?? query.Mat ?? query.court ?? query.Court ?? query.ring ?? query.Ring ?? query.field ??
    b.mat ?? b.Mat ?? b.court ?? b.Court ?? b.ring ?? b.Ring ?? b.field ?? b.matName ?? b.courtName ?? "";
  return resolveMatAndRing(candidate);
}

function resolveMatFromMatchNumber(rings: any[], boutQueue: any[], matchNumber?: string): { mat: string; ringNumber: number } | null {
  if (!matchNumber) return null;
  const normalized = String(matchNumber).trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!normalized) return null;

  for (const r of rings) {
    const cb = r?.currentBout?.bout ? String(r.currentBout.bout).trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
    if (cb && cb === normalized) {
      const rNum = Math.max(1, Number(r.ringNumber) || 1);
      return { mat: rNum >= 1 && rNum <= 26 ? String.fromCharCode(64 + rNum) : String(rNum), ringNumber: rNum };
    }
  }
  for (const r of rings) {
    const od = r?.onDeck?.bout ? String(r.onDeck.bout).trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
    const ih = r?.inTheHole?.bout ? String(r.inTheHole.bout).trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
    if ((od && od === normalized) || (ih && ih === normalized)) {
      const rNum = Math.max(1, Number(r.ringNumber) || 1);
      return { mat: rNum >= 1 && rNum <= 26 ? String.fromCharCode(64 + rNum) : String(rNum), ringNumber: rNum };
    }
  }
  for (const qb of boutQueue) {
    const qBout = qb?.bout ? String(qb.bout).trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
    if (qBout && qBout === normalized && qb.ring) {
      const rNum = Math.max(1, Number(qb.ring) || 1);
      return { mat: rNum >= 1 && rNum <= 26 ? String.fromCharCode(64 + rNum) : String(rNum), ringNumber: rNum };
    }
  }
  const prefixMatch = String(matchNumber).trim().toUpperCase().match(/^([A-L])\d+$/);
  if (prefixMatch) {
    const letter = prefixMatch[1];
    return { mat: letter, ringNumber: letter.charCodeAt(0) - 64 };
  }
  return null;
}

function extractMatWithFallback(
  pathMat: string | undefined,
  query: Record<string, string>,
  body: any,
  rings: any[],
  boutQueue: any[],
  matchNumber?: string
): { mat: string; ringNumber: number } {
  if (hasExplicitMat(pathMat, query, body)) {
    return extractMat(pathMat, query, body);
  }
  return resolveMatFromMatchNumber(rings, boutQueue, matchNumber) || { mat: "A", ringNumber: 1 };
}

function parseOptionalNumber(val: any): number | undefined {
  if (val === undefined || val === null || val === "") return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

function parseWaychampPayload(body: any, query: Record<string, string>, isMatchResult = false): ParsedWaychampPayload {
  const src = body && typeof body === "object" && Object.keys(body).length > 0 ? body : query;
  if (!src || typeof src !== "object") return { action: "update" };

  const hasResultShape =
    isMatchResult ||
    src.matchWinnerColor !== undefined ||
    (src.matchWinner && typeof src.matchWinner === "object") ||
    src.matchFinalDecision !== undefined;

  const blueScoreRaw =
    hasResultShape && src.roundNumber === undefined && src.roundnumber === undefined && src.round === undefined
      ? undefined
      : (src.bluePoints ?? src.blueScore ?? src.chungScore ?? src.blue_score ?? src.scoreBlue ?? src.blue?.score);
  const redScoreRaw =
    hasResultShape && src.roundNumber === undefined && src.roundnumber === undefined && src.round === undefined
      ? undefined
      : (src.redPoints ?? src.redScore ?? src.hongScore ?? src.red_score ?? src.scoreRed ?? src.red?.score);
  const blueGjRaw = src.bluePenalties ?? src.blueGamJeom ?? src.chungGamJeom ?? src.blue_gamjeom ?? src.bluePenalty ?? src.blue?.gamJeom;
  const redGjRaw = src.redPenalties ?? src.redGamJeom ?? src.hongGamJeom ?? src.red_gamjeom ?? src.redPenalty ?? src.red?.gamJeom;
  const blueRwRaw =
    src.blueRoundWins ??
    src.blueRoundsWon ??
    src.chungRoundsWon ??
    src.blueRounds ??
    src.blue?.roundsWon ??
    (hasResultShape && src.roundNumber === undefined ? src.bluePoints : undefined);
  const redRwRaw =
    src.redRoundWins ??
    src.redRoundsWon ??
    src.hongRoundsWon ??
    src.redRounds ??
    src.red?.roundsWon ??
    (hasResultShape && src.roundNumber === undefined ? src.redPoints : undefined);

  const blueBodyLvlRaw = src.blueBodyLevel ?? src.category?.bodyLevel;
  const blueHeadLvlRaw = src.blueHeadLevel ?? src.category?.headLevel;
  const bluePunchLvlRaw = src.bluePunchLevel ?? src.category?.punchLevel;
  const redBodyLvlRaw = src.redBodyLevel ?? src.category?.bodyLevel;
  const redHeadLvlRaw = src.redHeadLevel ?? src.category?.headLevel;
  const redPunchLvlRaw = src.redPunchLevel ?? src.category?.punchLevel;

  const roundRaw = src.roundNumber ?? src.roundnumber ?? src.round ?? src.currentRound;
  const timerRaw = src.roundTimestampStr ?? src.timer ?? src.timeRemaining ?? src.clock ?? src.remainingSeconds;
  const boutRaw = src.matchNumber ?? src.machnumber ?? src.boutNumber ?? src.bout ?? src.matchNo ?? src.matchId ?? src.MatchNumber;
  const eventTypeRaw = typeof src.eventType === "string" ? src.eventType.trim() : undefined;
  const actionRaw = eventTypeRaw ?? src.action ?? src.event ?? src.type ?? src.status ?? src.Action ?? "update";
  const winTypeRaw = src.matchFinalDecision ?? src.winType ?? src.win_type ?? src.decision ?? src.resultType ?? src.winReason;

  let winner: "blue" | "red" | "tie" | null = null;
  const winnerObjColor =
    src.matchWinner && typeof src.matchWinner === "object"
      ? (src.matchWinner.color ?? src.matchWinner.side ?? src.matchWinner.corner ?? "")
      : "";
  const winnerString =
    src.matchWinnerColor ??
    winnerObjColor ??
    (typeof src.matchWinner === "string" || typeof src.matchWinner === "number" ? src.matchWinner : "") ??
    "";
  const winnerCandidate =
    String(winnerString).trim() !== ""
      ? winnerString
      : (src.winnerColor ?? src.winner ?? src.winnerSide ?? src.Winner ?? "");
  const winnerRaw = typeof winnerCandidate === "object" ? "" : String(winnerCandidate).trim().toLowerCase();
  if (
    winnerRaw === "blue" ||
    winnerRaw === "chung" ||
    winnerRaw === "b" ||
    winnerRaw === "1" ||
    winnerRaw.includes("青") ||
    winnerRaw.includes("蓝")
  ) {
    winner = "blue";
  } else if (
    winnerRaw === "red" ||
    winnerRaw === "hong" ||
    winnerRaw === "r" ||
    winnerRaw === "2" ||
    winnerRaw.includes("红")
  ) {
    winner = "red";
  } else if (winnerRaw === "tie" || winnerRaw === "draw" || winnerRaw.includes("平")) {
    winner = "tie";
  }

  return {
    boutNumber: boutRaw !== undefined && boutRaw !== null && String(boutRaw).trim() !== "" ? String(boutRaw).trim() : undefined,
    internalId: src.internalId ? String(src.internalId).trim() : src.vmMatchInternalId ? String(src.vmMatchInternalId).trim() : undefined,
    phase: src.phase ? String(src.phase).trim() : undefined,
    round: roundRaw,
    timer: typeof timerRaw === "string" ? timerRaw.trim() : timerRaw,
    eventType: eventTypeRaw || (isMatchResult && winner ? "MATCH_FINISHED" : undefined),
    blueName: typeof src.blueAthlete?.name === "string" ? src.blueAthlete.name.trim() : undefined,
    redName: typeof src.redAthlete?.name === "string" ? src.redAthlete.name.trim() : undefined,
    blueScore: parseOptionalNumber(blueScoreRaw),
    redScore: parseOptionalNumber(redScoreRaw),
    blueGamJeom: parseOptionalNumber(blueGjRaw),
    redGamJeom: parseOptionalNumber(redGjRaw),
    blueRoundsWon: parseOptionalNumber(blueRwRaw),
    redRoundsWon: parseOptionalNumber(redRwRaw),
    blueBodyLevel: parseOptionalNumber(blueBodyLvlRaw),
    blueHeadLevel: parseOptionalNumber(blueHeadLvlRaw),
    bluePunchLevel: parseOptionalNumber(bluePunchLvlRaw),
    redBodyLevel: parseOptionalNumber(redBodyLvlRaw),
    redHeadLevel: parseOptionalNumber(redHeadLvlRaw),
    redPunchLevel: parseOptionalNumber(redPunchLvlRaw),
    winner,
    winType: winTypeRaw ? String(winTypeRaw).trim().toUpperCase() : undefined,
    action: String(actionRaw).trim() || "update",
    eventName: src.eventName ? String(src.eventName) : undefined,
    eventDate: src.eventDate ? String(src.eventDate) : undefined,
  };
}

function formatBoutForWaychamp(
  b: any,
  ringNumber: number,
  statusLabel: string,
  eventName: string,
  eventDate: string,
  extra?: { winner?: string; winType?: string }
) {
  const letter = ringNumber >= 1 && ringNumber <= 26 ? String.fromCharCode(64 + ringNumber) : String(ringNumber);
  return {
    matchNumber: String(b.bout ?? ""),
    boutNumber: String(b.bout ?? ""),
    mat: letter,
    ring: ringNumber,
    status: statusLabel,
    category: String(b.category ?? ""),
    stage: String(b.stage ?? ""),
    eventName,
    eventDate,
    blue: {
      name: String(b.blue_name ?? ""),
      club: String(b.blue_club ?? ""),
      country: String(b.blue_club ?? ""),
    },
    red: {
      name: String(b.red_name ?? ""),
      club: String(b.red_club ?? ""),
      country: String(b.red_club ?? ""),
    },
    blueName: String(b.blue_name ?? ""),
    blueClub: String(b.blue_club ?? ""),
    redName: String(b.red_name ?? ""),
    redClub: String(b.red_club ?? ""),
    ...(extra?.winner ? { winner: extra.winner } : {}),
    ...(extra?.winType ? { winType: extra.winType } : {}),
  };
}

function buildRingBoutsList(rings: any[], boutQueue: any[], ringNumber: number, eventName: string, eventDate: string) {
  const ringObj = rings.find((r: any) => Number(r.ringNumber) === ringNumber);
  const bouts: any[] = [];
  const seen = new Set<string>();

  const pushUnique = (b: any, statusLabel: string) => {
    if (!b || !b.bout) return;
    const key = `${ringNumber}_${String(b.bout).trim().toUpperCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    bouts.push(formatBoutForWaychamp(b, ringNumber, statusLabel, eventName, eventDate));
  };

  if (ringObj) {
    pushUnique(ringObj.currentBout, "LIVE");
    pushUnique(ringObj.onDeck, "ON_DECK");
    pushUnique(ringObj.inTheHole, "IN_THE_HOLE");
  }
  for (const qb of boutQueue) {
    if (Number(qb.ring) === ringNumber) pushUnique(qb, "QUEUED");
  }
  return { ringObj, bouts };
}

function formatRingForWaychamp(
  rings: any[],
  boutQueue: any[],
  mat: string,
  ringNumber: number,
  eventName: string,
  eventDate: string,
  includeAllMats: boolean
) {
  const { bouts } = buildRingBoutsList(rings, boutQueue, ringNumber, eventName, eventDate);
  const payload: Record<string, any> = {
    status: "ok",
    connected: true,
    supplier: "Waychamp",
    system: "MY-TKD",
    eventName,
    eventDate,
    mat,
    ringNumber,
    currentMatch: bouts[0] || null,
    matches: bouts,
    timestamp: new Date().toISOString(),
  };

  if (includeAllMats) {
    payload.mats = rings.map((r: any) => {
      const rNum = Number(r.ringNumber) || 1;
      const rLetter = rNum >= 1 && rNum <= 26 ? String.fromCharCode(64 + rNum) : String(rNum);
      const list = buildRingBoutsList(rings, boutQueue, rNum, eventName, eventDate).bouts;
      return {
        mat: rLetter,
        ringNumber: rNum,
        currentMatch: list[0] || null,
        matches: list,
      };
    });
  }

  return payload;
}

function applyIncomingUpdateToState(
  state: WaychampPersistedState,
  rings: any[],
  method: string,
  originalUrl: string,
  query: Record<string, string>,
  body: any,
  endpoint: WaychampLogEntry["endpoint"],
  mat: string,
  ringNumber: number,
  parsed: ParsedWaychampPayload,
  eventName: string,
  eventDate: string
) {
  const nowIso = new Date().toISOString();
  const prev = state.liveMatStatus[mat];
  const ringObj = rings.find((r: any) => Number(r.ringNumber) === ringNumber);
  const resolvedBout =
    parsed.boutNumber ?? prev?.boutNumber ?? (ringObj?.currentBout?.bout ? String(ringObj.currentBout.bout) : undefined);

  const sameBoutAsPrev = Boolean(
    prev?.boutNumber &&
    resolvedBout &&
    String(prev.boutNumber).trim().toUpperCase() === String(resolvedBout).trim().toUpperCase()
  );
  const roundNumRaw = Number(parsed.round ?? body?.roundNumber ?? body?.RoundNumber);
  const eventTypeUpper = String(parsed.eventType || body?.eventType || body?.EventType || "").trim().toUpperCase();
  const isNewMatchEvent =
    eventTypeUpper === "NEW_MATCH_CONFIGURED" ||
    eventTypeUpper === "START_MATCH" ||
    eventTypeUpper === "MATCH_CONFIGURED" ||
    eventTypeUpper === "RESET_MATCH";
  const prevRoundNum = Number(prev?.round);
  const isMatchRestartedAtR1 =
    sameBoutAsPrev &&
    method !== "GET" &&
    Number.isFinite(roundNumRaw) &&
    roundNumRaw === 1 &&
    Number.isFinite(prevRoundNum) &&
    prevRoundNum >= 2 &&
    (eventTypeUpper === "START_ROUND" ||
      eventTypeUpper === "NEXT_ROUND" ||
      (parsed.blueScore === 0 && parsed.redScore === 0));
  const shouldResetMatchRounds = !sameBoutAsPrev || isNewMatchEvent || isMatchRestartedAtR1;

  const roundScores: Record<string, { blue?: number; red?: number; winner?: "Blue" | "Red" | ""; ended?: boolean }> =
    !shouldResetMatchRounds && prev?.roundScores ? JSON.parse(JSON.stringify(prev.roundScores)) : {};

  const explicitRoundWinRaw = String(body?.RoundWin ?? body?.roundWin ?? body?.roundWinner ?? "").trim().toUpperCase();
  const explicitRoundWinner: "Blue" | "Red" | "" =
    explicitRoundWinRaw.includes("BLUE") || explicitRoundWinRaw.includes("CHUNG")
      ? "Blue"
      : explicitRoundWinRaw.includes("RED") || explicitRoundWinRaw.includes("HONG")
        ? "Red"
        : "";

  const prevBlueRw = shouldResetMatchRounds ? 0 : Number(prev?.blueRoundsWon ?? 0);
  const prevRedRw = shouldResetMatchRounds ? 0 : Number(prev?.redRoundsWon ?? 0);
  const nextBlueRw = parsed.blueRoundsWon !== undefined ? Number(parsed.blueRoundsWon) : prevBlueRw;
  const nextRedRw = parsed.redRoundsWon !== undefined ? Number(parsed.redRoundsWon) : prevRedRw;
  const rwDeltaWinner: "Blue" | "Red" | "" =
    nextBlueRw > prevBlueRw ? "Blue" : nextRedRw > prevRedRw ? "Red" : "";

  if (Number.isFinite(roundNumRaw) && roundNumRaw >= 1 && roundNumRaw <= 3 && method !== "GET") {
    const rKey = String(Math.floor(roundNumRaw));
    const cur = roundScores[rKey] || {};
    const isEndEvent =
      eventTypeUpper === "END_ROUND" ||
      eventTypeUpper === "ROUND_END" ||
      eventTypeUpper === "ROUND_FINISHED" ||
      eventTypeUpper === "MATCH_FINISHED" ||
      eventTypeUpper === "MATCH_END";
    const isResetEvent = eventTypeUpper === "NEXT_ROUND" || eventTypeUpper === "START_ROUND" || isNewMatchEvent;

    if (parsed.blueScore !== undefined && (!cur.ended || !isResetEvent || parsed.blueScore > 0)) {
      cur.blue = parsed.blueScore;
    }
    if (parsed.redScore !== undefined && (!cur.ended || !isResetEvent || parsed.redScore > 0)) {
      cur.red = parsed.redScore;
    }
    if (isEndEvent) {
      cur.ended = true;
    }
    if (explicitRoundWinner) {
      cur.winner = explicitRoundWinner;
    } else if (rwDeltaWinner && !isResetEvent) {
      cur.winner = rwDeltaWinner;
    } else if (isEndEvent && !cur.winner && cur.blue !== undefined && cur.red !== undefined) {
      if (cur.blue > cur.red) cur.winner = "Blue";
      else if (cur.red > cur.blue) cur.winner = "Red";
    }
    roundScores[rKey] = cur;

    // If roundWins increased on NEXT_ROUND/START_ROUND, credit the previous round
    if (isResetEvent && rwDeltaWinner && roundNumRaw >= 2) {
      const prevRKey = String(Math.floor(roundNumRaw) - 1);
      roundScores[prevRKey] = { ...(roundScores[prevRKey] || {}), ended: true, winner: rwDeltaWinner };
    }
    // Also backfill previous round winner from score if missing when moving to next round
    if (roundNumRaw >= 2) {
      const prevRKey = String(Math.floor(roundNumRaw) - 1);
      const prevRec = roundScores[prevRKey];
      if (prevRec && !prevRec.winner && prevRec.blue !== undefined && prevRec.red !== undefined && prevRec.blue !== prevRec.red) {
        prevRec.winner = prevRec.blue > prevRec.red ? "Blue" : "Red";
        prevRec.ended = true;
        roundScores[prevRKey] = prevRec;
      }
    }
  }

  // If currently in an active round before match end, strip any impossible future rounds from stale state
  const isMatchEndOrWinner =
    Boolean(parsed.winner) ||
    eventTypeUpper === "MATCH_FINISHED" ||
    eventTypeUpper === "MATCH_END" ||
    eventTypeUpper === "END_MATCH";
  if (!isMatchEndOrWinner && Number.isFinite(roundNumRaw) && roundNumRaw >= 1 && roundNumRaw < 3) {
    for (let r = Math.floor(roundNumRaw) + 1; r <= 3; r++) {
      delete roundScores[String(r)];
    }
  }

  state.liveMatStatus[mat] = {
    mat,
    ringNumber,
    connected: true,
    lastSeenAt: nowIso,
    lastAction:
      endpoint === "ovr" && method === "GET"
        ? "OVR Poll / Connection Check"
        : parsed.action || (endpoint === "result" ? "Match Result" : `HTTP Match Action (${method})`),
    eventType: parsed.eventType ?? (shouldResetMatchRounds ? undefined : prev?.eventType),
    boutNumber: resolvedBout,
    internalId: parsed.internalId ?? (shouldResetMatchRounds ? undefined : prev?.internalId),
    phase: parsed.phase ?? (shouldResetMatchRounds ? undefined : prev?.phase),
    round: parsed.round ?? (shouldResetMatchRounds ? undefined : prev?.round),
    timer: parsed.timer ?? (shouldResetMatchRounds ? undefined : prev?.timer),
    blueName: parsed.blueName ?? (shouldResetMatchRounds ? undefined : prev?.blueName),
    redName: parsed.redName ?? (shouldResetMatchRounds ? undefined : prev?.redName),
    blueScore: parsed.blueScore ?? (shouldResetMatchRounds ? undefined : prev?.blueScore),
    redScore: parsed.redScore ?? (shouldResetMatchRounds ? undefined : prev?.redScore),
    blueGamJeom: parsed.blueGamJeom ?? (shouldResetMatchRounds ? undefined : prev?.blueGamJeom),
    redGamJeom: parsed.redGamJeom ?? (shouldResetMatchRounds ? undefined : prev?.redGamJeom),
    blueRoundsWon: parsed.blueRoundsWon ?? (shouldResetMatchRounds ? undefined : prev?.blueRoundsWon),
    redRoundsWon: parsed.redRoundsWon ?? (shouldResetMatchRounds ? undefined : prev?.redRoundsWon),
    blueBodyLevel: parsed.blueBodyLevel ?? (shouldResetMatchRounds ? undefined : prev?.blueBodyLevel),
    blueHeadLevel: parsed.blueHeadLevel ?? (shouldResetMatchRounds ? undefined : prev?.blueHeadLevel),
    bluePunchLevel: parsed.bluePunchLevel ?? (shouldResetMatchRounds ? undefined : prev?.bluePunchLevel),
    redBodyLevel: parsed.redBodyLevel ?? (shouldResetMatchRounds ? undefined : prev?.redBodyLevel),
    redHeadLevel: parsed.redHeadLevel ?? (shouldResetMatchRounds ? undefined : prev?.redHeadLevel),
    redPunchLevel: parsed.redPunchLevel ?? (shouldResetMatchRounds ? undefined : prev?.redPunchLevel),
    winner: parsed.winner ?? (shouldResetMatchRounds ? null : prev?.winner) ?? null,
    winType: parsed.winType ?? (shouldResetMatchRounds ? undefined : prev?.winType),
    roundScores,
    rawPayload: clampRawPayload(method === "GET" ? query : body),
  };

  if (parsed.winner && resolvedBout) {
    const alreadyPending = state.pendingResults.some(
      (r) => r.mat === mat && r.boutNumber === resolvedBout && r.winner === parsed.winner
    );
    if (!alreadyPending) {
      state.pendingResults.unshift({
        id: `wc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        receivedAt: nowIso,
        mat,
        ringNumber,
        boutNumber: resolvedBout,
        winner: parsed.winner,
        winType: parsed.winType,
        blueScore: parsed.blueScore,
        redScore: parsed.redScore,
        blueGamJeom: parsed.blueGamJeom,
        redGamJeom: parsed.redGamJeom,
        blueRoundsWon: parsed.blueRoundsWon,
        redRoundsWon: parsed.redRoundsWon,
        round: parsed.round,
        eventName: parsed.eventName || eventName,
        eventDate: parsed.eventDate || eventDate,
        rawPayload: clampRawPayload(method === "GET" ? query : body),
      });
      if (state.pendingResults.length > MAX_PENDING_RESULTS) {
        state.pendingResults.length = MAX_PENDING_RESULTS;
      }
    }
  }

  pushMemoryLog({
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: nowIso,
    endpoint,
    method,
    path: originalUrl,
    query,
    mat,
    body: clampRawPayload(body),
    summary:
      endpoint === "ovr" && method === "GET"
        ? `Mat ${mat} (Ring ${ringNumber}) OVR GET / Connection`
        : `Mat ${mat} (Ring ${ringNumber}) ${parsed.action || endpoint}${resolvedBout ? ` #${resolvedBout}` : ""}${
            parsed.round !== undefined ? ` R${parsed.round}` : ""
          }${parsed.winner ? ` — Winner: ${parsed.winner.toUpperCase()}${parsed.winType ? ` (${parsed.winType})` : ""}` : ""}`,
  });

  return { nowIso, resolvedBout };
}

function buildOpenApiSpec(baseUrl: string) {
  const authConfigured = Boolean(process.env.WAYCHAMP_API_KEY?.trim());
  return {
    openapi: "3.0.3",
    info: {
      title: "MY-TKD ↔ Waychamp PSS / OVR Integration API",
      version: "1.1.0",
      description:
        "REST API linking Waychamp PSS / OVR desktop software with the MY-TKD Tournament Management System (Firestore-backed serverless endpoints).",
    },
    servers: [{ url: baseUrl }],
    ...(authConfigured
      ? {
          components: {
            securitySchemes: {
              ApiKeyHeader: { type: "apiKey", in: "header", name: "X-API-Key" },
              BearerAuth: { type: "http", scheme: "bearer" },
            },
          },
          security: [{ ApiKeyHeader: [] }, { BearerAuth: [] }],
        }
      : {}),
    paths: {
      "/events-listener/ping": {
        get: { summary: "Waychamp PSS Event Listener — Ping", responses: { "200": { description: "Available" }, "503": { description: "Disabled" } } },
      },
      "/events-listener/new-match-configured": {
        post: { summary: "Waychamp PSS Event Listener — New Match Configured", responses: { "200": { description: "Received" } } },
      },
      "/events-listener/new-match-event": {
        post: { summary: "Waychamp PSS Event Listener — New Match Event", responses: { "200": { description: "Received" } } },
      },
      "/api/waychamp/health": {
        get: { summary: "Health & Discovery", responses: { "200": { description: "Connected" } } },
      },
      "/api/waychamp/ovr": {
        get: { summary: "OVR Pull — Active & Queued Bouts", responses: { "200": { description: "OK" }, "503": { description: "Disabled" } } },
        post: { summary: "OVR Push — Record State & Refresh Bouts", responses: { "200": { description: "OK" } } },
      },
      "/api/waychamp/schedule": {
        get: { summary: "Full Bout Schedule", responses: { "200": { description: "OK" } } },
      },
      "/api/waychamp/match-action": {
        post: { summary: "HTTP Match Action — Live Score & Events", responses: { "200": { description: "OK" } } },
      },
      "/api/waychamp/result": {
        post: { summary: "Submit Final Match Winner", responses: { "200": { description: "OK" } } },
      },
    },
  };
}

function buildDocsHtml(baseUrl: string, authRequired: boolean): string {
  const safeBase = escapeHtml(baseUrl);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>MY-TKD Waychamp PSS / OVR API Docs</title>
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background:#0f172a; color:#e2e8f0; margin:0; padding:32px 20px; line-height:1.55; }
    .wrap { max-width:920px; margin:0 auto; }
    h1 { color:#fff; margin:0 0 8px; }
    h2 { color:#38bdf8; margin-top:24px; font-size:18px; border-bottom:1px solid #1e293b; padding-bottom:6px; }
    .badge { display:inline-block; padding:3px 10px; border-radius:999px; font-size:12px; font-weight:700; background:#1e293b; color:#38bdf8; margin-right:6px; }
    .card { background:#1e293b; border:1px solid #334155; border-radius:12px; padding:16px; margin:12px 0; }
    .method { display:inline-block; padding:2px 8px; border-radius:6px; font-size:12px; font-weight:800; margin-right:8px; }
    .get { background:#0284c7; color:#fff; }
    .post { background:#059669; color:#fff; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:13px; }
    a { color:#38bdf8; }
  </style>
</head>
<body>
  <div class="wrap">
    <span class="badge">MY-TKD</span>
    <span class="badge">Waychamp PSS / OVR API v1.1</span>
    <span class="badge">${authRequired ? "Auth: X-API-Key Required" : "Auth: Open"}</span>
    <h1>MY-TKD &harr; Waychamp Integration API</h1>
    <p>Base URL: <code>${safeBase}</code> &bull; OpenAPI Spec: <a href="${safeBase}/api/waychamp/openapi.json">${safeBase}/api/waychamp/openapi.json</a></p>
    <h2>Official Waychamp PSS Event Listener</h2>
    <div class="card">
      <div><span class="method get">GET</span><code>${safeBase}/events-listener/ping</code></div>
      <div style="margin-top:8px;"><span class="method post">POST</span><code>${safeBase}/events-listener/new-match-configured</code></div>
      <div style="margin-top:8px;"><span class="method post">POST</span><code>${safeBase}/events-listener/new-match-event</code></div>
    </div>
    <h2>OVR, Schedule, Action &amp; Result</h2>
    <div class="card">
      <div><span class="method get">GET</span><span class="method post">POST</span><code>${safeBase}/api/waychamp/ovr?mat=A</code></div>
      <div style="margin-top:8px;"><span class="method get">GET</span><code>${safeBase}/api/waychamp/schedule?mat=A&amp;status=ACTIVE</code></div>
      <div style="margin-top:8px;"><span class="method post">POST</span><code>${safeBase}/api/waychamp/match-action</code></div>
      <div style="margin-top:8px;"><span class="method post">POST</span><code>${safeBase}/api/waychamp/result</code></div>
    </div>
  </div>
</body>
</html>`;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  setCorsHeaders(res);
  const method = (req.method || "GET").toUpperCase();
  if (method === "OPTIONS") {
    res.statusCode = 200;
    return res.end();
  }

  try {
    const { pathname: rawPathname, query, originalUrl } = parseRouteAndQuery(req);
    const pathname = rawPathname.replace(/\/{2,}/g, "/");
    const body = await readRequestBody(req);
    const baseUrl = getSafeBaseUrl(req);
    const authRequired = Boolean(process.env.WAYCHAMP_API_KEY?.trim());

    // Public discovery / docs routes
    if (pathname === "/api/waychamp/openapi.json" || pathname === "/api/waychamp/spec") {
      return sendJson(res, 200, buildOpenApiSpec(baseUrl));
    }
    if (pathname === "/api/waychamp/docs") {
      return sendHtml(res, 200, buildDocsHtml(baseUrl, authRequired));
    }

    // Fast single-doc path for internal Admin UI routes (avoids reading large tkd_rings/tkd_bout_queue on every poll!)
    if (
      pathname === "/api/waychamp/status" ||
      pathname === "/api/waychamp/toggle" ||
      pathname === "/api/waychamp/sync-rings" ||
      pathname === "/api/waychamp/clear-logs" ||
      pathname === "/api/waychamp/ack-result" ||
      pathname === "/api/waychamp/ack-poomsae-result"
    ) {
      const stateDocs = await batchGetSyncDocs(["tkd_waychamp_state"]);
      const wc = hydrateState(stateDocs.tkd_waychamp_state);

      if (pathname === "/api/waychamp/status" && method === "GET") {
        // Backfill missing per-round scores/winners from recent incomingLogs (recovers rounds completed between polls)
        const enrichedLiveMatStatus: Record<string, WaychampMatStatus> = {};
        for (const [mKey, stat] of Object.entries(wc.liveMatStatus || {})) {
          const copy: WaychampMatStatus = {
            ...stat,
            roundScores: stat.roundScores ? JSON.parse(JSON.stringify(stat.roundScores)) : {},
          };
          const boutKey = String(stat.boutNumber || "").trim().toUpperCase();
          if (boutKey && MEMORY_LOGS.length > 0) {
            const logsOldestFirst = [...MEMORY_LOGS]
              .filter(
                (l) =>
                  l.mat === mKey &&
                  l.method === "POST" &&
                  l.body &&
                  String(l.body.matchNumber ?? l.body.boutNumber ?? "").trim().toUpperCase() === boutKey
              )
              .reverse();
            let prevBRw = 0;
            let prevRRw = 0;
            for (const entry of logsOldestFirst) {
              const b = entry.body;
              const ev = String(b.eventType ?? b.EventType ?? "").trim().toUpperCase();
              const isNewMatch =
                ev === "NEW_MATCH_CONFIGURED" ||
                ev === "START_MATCH" ||
                ev === "MATCH_CONFIGURED" ||
                ev === "RESET_MATCH";
              if (isNewMatch) {
                copy.roundScores = {};
                prevBRw = 0;
                prevRRw = 0;
                continue;
              }
              const rNum = Number(b.roundNumber ?? b.RoundNumber ?? b.round);
              if (!Number.isFinite(rNum) || rNum < 1 || rNum > 3) continue;
              const rKey = String(Math.floor(rNum));
              const isEnd =
                ev === "END_ROUND" || ev === "ROUND_END" || ev === "ROUND_FINISHED" || ev === "MATCH_FINISHED" || ev === "MATCH_END";
              const isReset = ev === "NEXT_ROUND" || ev === "START_ROUND";
              const bp = b.bluePoints !== undefined ? Number(b.bluePoints) : b.blueScore !== undefined ? Number(b.blueScore) : undefined;
              const rp = b.redPoints !== undefined ? Number(b.redPoints) : b.redScore !== undefined ? Number(b.redScore) : undefined;
              const brw = b.blueRoundWins !== undefined ? Number(b.blueRoundWins) : prevBRw;
              const rrw = b.redRoundWins !== undefined ? Number(b.redRoundWins) : prevRRw;
              const rwRaw = String(b.RoundWin ?? b.roundWin ?? b.roundWinner ?? "").trim().toUpperCase();
              const explicitW: "Blue" | "Red" | "" =
                rwRaw.includes("BLUE") || rwRaw.includes("CHUNG") ? "Blue" : rwRaw.includes("RED") || rwRaw.includes("HONG") ? "Red" : "";
              const deltaW: "Blue" | "Red" | "" = brw > prevBRw ? "Blue" : rrw > prevRRw ? "Red" : "";
              prevBRw = brw;
              prevRRw = rrw;

              const cur = copy.roundScores![rKey] || {};
              if (bp !== undefined && Number.isFinite(bp) && (!cur.ended || !isReset || bp > 0)) {
                cur.blue = bp;
              }
              if (rp !== undefined && Number.isFinite(rp) && (!cur.ended || !isReset || rp > 0)) {
                cur.red = rp;
              }
              if (isEnd) cur.ended = true;
              if (explicitW) cur.winner = explicitW;
              else if (deltaW && !isReset) cur.winner = deltaW;
              else if (isEnd && !cur.winner && cur.blue !== undefined && cur.red !== undefined && cur.blue !== cur.red) {
                cur.winner = cur.blue > cur.red ? "Blue" : "Red";
              }
              copy.roundScores![rKey] = cur;
              if (isReset && deltaW && rNum >= 2) {
                const pKey = String(Math.floor(rNum) - 1);
                copy.roundScores![pKey] = { ...(copy.roundScores![pKey] || {}), ended: true, winner: deltaW };
              }
              if (rNum >= 2) {
                const pKey = String(Math.floor(rNum) - 1);
                const pRec = copy.roundScores![pKey];
                if (pRec && !pRec.winner && pRec.blue !== undefined && pRec.red !== undefined && pRec.blue !== pRec.red) {
                  pRec.winner = pRec.blue > pRec.red ? "Blue" : "Red";
                  pRec.ended = true;
                  copy.roundScores![pKey] = pRec;
                }
              }
            }
          }
          // Self-heal stale future rounds/winners left over from a previous match (e.g. Match in R1 still carrying old R2/R3 or R1 winner)
          const activeRoundNum = Number(copy.round);
          const statEvUpper = String(copy.eventType || "").trim().toUpperCase();
          const isStatMatchFinished =
            Boolean(copy.winner) ||
            statEvUpper === "MATCH_FINISHED" ||
            statEvUpper === "MATCH_END" ||
            statEvUpper === "END_MATCH";
          const isStatRoundEnded =
            statEvUpper === "END_ROUND" ||
            statEvUpper === "ROUND_END" ||
            statEvUpper === "ROUND_FINISHED";
          if (!isStatMatchFinished && Number.isFinite(activeRoundNum) && activeRoundNum >= 1 && activeRoundNum <= 3 && copy.roundScores) {
            const aKey = String(Math.floor(activeRoundNum));
            for (let r = Math.floor(activeRoundNum) + 1; r <= 3; r++) {
              delete copy.roundScores[String(r)];
            }
            if (!isStatRoundEnded && copy.roundScores[aKey] && !copy.roundScores[aKey].ended) {
              delete copy.roundScores[aKey].winner;
            }
          }
          const liveTimer = LIVE_TIMER_BY_MAT.get(mKey);
          if (
            liveTimer &&
            (!liveTimer.boutNumber || String(liveTimer.boutNumber).trim().toUpperCase() === boutKey)
          ) {
            copy.timer = liveTimer.timer;
            if (liveTimer.lastSeenAt > (copy.lastSeenAt || "")) {
              copy.lastSeenAt = liveTimer.lastSeenAt;
            }
          }
          enrichedLiveMatStatus[mKey] = copy;
        }
        return sendJson(res, 200, {
          status: "ok",
          enabled: wc.enabled,
          autoApplyWinner: wc.autoApplyWinner,
          authRequired,
          eventName: wc.eventName,
          eventDate: wc.eventDate,
          syncedRingCount: Object.keys(enrichedLiveMatStatus).length,
          syncedQueueCount: 0,
          lastSyncedAt: wc.lastSyncedAt || new Date().toISOString(),
          liveMatStatus: enrichedLiveMatStatus,
          incomingLogs: MEMORY_LOGS,
          pendingResults: wc.pendingResults,
          pendingPoomsaeResults: wc.pendingPoomsaeResults,
        });
      }

      if (pathname === "/api/waychamp/toggle" && method === "POST") {
        if (body?.enabled !== undefined) {
          wc.enabled = Boolean(body.enabled);
          if (wc.enabled && body?.autoApplyWinner === undefined) {
            wc.autoApplyWinner = true;
          }
        }
        if (body?.autoApplyWinner !== undefined) wc.autoApplyWinner = Boolean(body.autoApplyWinner);
        await saveWaychampState(wc);
        return sendJson(res, 200, {
          status: "ok",
          enabled: wc.enabled,
          autoApplyWinner: wc.autoApplyWinner,
        });
      }

      if (pathname === "/api/waychamp/sync-rings" && method === "POST") {
        // Evict cached ring/queue docs so Waychamp Poomsae/OVR immediately sees newly pulled MY-TKD matches (0 extra Firestore writes)
        SYNC_DOC_CACHE.delete("tkd_rings");
        SYNC_DOC_CACHE.delete("tkd_bout_queue");
        const nextName = typeof body?.eventName === "string" ? body.eventName : wc.eventName;
        const nextDate = typeof body?.eventDate === "string" ? body.eventDate : wc.eventDate;
        const shouldWrite = nextName !== wc.eventName || nextDate !== wc.eventDate;
        if (shouldWrite) {
          wc.eventName = nextName;
          wc.eventDate = nextDate;
          wc.lastSyncedAt = new Date().toISOString();
          await saveWaychampState(wc);
        }
        return sendJson(res, 200, {
          status: "ok",
          syncedRingCount: Array.isArray(body?.rings) ? body.rings.length : 0,
          syncedQueueCount: Array.isArray(body?.boutQueue) ? body.boutQueue.length : 0,
          lastSyncedAt: wc.lastSyncedAt || new Date().toISOString(),
        });
      }

      if (pathname === "/api/waychamp/clear-logs" && method === "POST") {
        MEMORY_LOGS.length = 0;
        wc.incomingLogs = [];
        wc.pendingResults = [];
        wc.pendingPoomsaeResults = [];
        await saveWaychampState(wc);
        return sendJson(res, 200, { status: "ok" });
      }

      if (pathname === "/api/waychamp/ack-result" && method === "POST") {
        const toRemove = new Set<string>();
        if (body?.id) toRemove.add(String(body.id));
        if (Array.isArray(body?.ids)) body.ids.forEach((x: any) => toRemove.add(String(x)));
        wc.pendingResults = wc.pendingResults.filter((r) => !toRemove.has(r.id));
        await saveWaychampState(wc);
        return sendJson(res, 200, { status: "ok" });
      }

      if (pathname === "/api/waychamp/ack-poomsae-result" && method === "POST") {
        const toRemove = new Set<string>();
        if (body?.id) toRemove.add(String(body.id));
        if (Array.isArray(body?.ids)) body.ids.forEach((x: any) => toRemove.add(String(x)));
        wc.pendingPoomsaeResults = wc.pendingPoomsaeResults.filter((r) => !toRemove.has(r.id));
        await saveWaychampState(wc);
        return sendJson(res, 200, { status: "ok" });
      }
    }

    const isHighFreqPing =
      /^\/api\/waychamp\/ovr(?:\/venue-management)?\/ping$/i.test(pathname) ||
      /^\/api\/waychamp\/match-action(?:\/[^/]+)?\/events-listener(?:\/ping)?$/i.test(pathname) ||
      /^\/events-listener(?:\/[^/]+)?\/ping$/i.test(pathname) ||
      /^\/ring\/[^/]+\/events-listener(?:\/ping)?$/i.test(pathname) ||
      /^(?:\/api\/waychamp\/poomsae)?(?:\/venue-management)+(?:\/ping)?$/i.test(pathname) ||
      /^\/api\/waychamp\/poomsae(?:\/ping)?$/i.test(pathname);
    const isFastEventWrite =
      pathname === "/api/waychamp/match-action" ||
      pathname === "/api/waychamp/result" ||
      /^\/api\/waychamp\/match-action(?:\/[^/]+)?\/events-listener\/.+$/i.test(pathname) ||
      /^\/events-listener\/.+$/i.test(pathname) ||
      /^\/ring\/[^/]+\/events-listener\/.+$/i.test(pathname);

    const isPoomsaePull =
      /^(?:\/api\/waychamp\/poomsae)?(?:\/venue-management)+\/[^/]+\/(?:match-dp|match-sp|next-match|current-match|load-match|matches|list|match-list|competition-list|schedule)\/?$/i.test(pathname) ||
      /^\/api\/waychamp\/poomsae\/[^/]+\/(?:match-dp|match-sp|next-match|current-match|load-match|matches|list|match-list|competition-list|schedule)\/?$/i.test(pathname);
    const isPoomsaeResult =
      /^(?:\/api\/waychamp\/poomsae)?(?:\/venue-management)+\/[^/]+\/(?:match-result-dp|match-result-sp|match-result)\/?$/i.test(pathname) ||
      /^\/api\/waychamp\/poomsae\/[^/]+\/(?:match-result-dp|match-result-sp|match-result)\/?$/i.test(pathname);

    const docs = isHighFreqPing || isPoomsaeResult
      ? await batchGetSyncDocs(["tkd_waychamp_state"])
      : isFastEventWrite
        ? await batchGetSyncDocs(["tkd_waychamp_state", "tkd_rings"])
        : isPoomsaePull
          ? await batchGetSyncDocs(["tkd_waychamp_state", "tkd_rings", "tkd_bout_queue", "tkd_current_event_v3"])
          : await batchGetSyncDocs([
              "tkd_waychamp_state",
              "tkd_rings",
              "tkd_bout_queue",
              "tkd_events_v3",
              "tkd_current_event_v3",
              "tkd_display_event_name",
              "tkd_visible_rings_count",
            ]);
    const { wc, rings, boutQueue, currentEventId, eventName, eventDate } = loadContextFromDocs(docs);

    // Public health/discovery
    if (pathname === "/api/waychamp" || pathname === "/api/waychamp/health") {
      return sendJson(res, 200, {
        status: "ok",
        connected: true,
        system: "MY-TKD",
        supplier: "Waychamp",
        enabled: wc.enabled,
        autoApplyWinner: wc.autoApplyWinner,
        authRequired,
        eventName,
        eventDate,
        syncedRingCount: rings.length,
        queueCount: boutQueue.length,
        endpoints: {
          eventsListenerBase: `${baseUrl}/events-listener`,
          eventsListenerPing: `${baseUrl}/events-listener/ping`,
          eventsListenerNewMatchEvent: `${baseUrl}/events-listener/new-match-event`,
          eventsListenerNewMatchConfigured: `${baseUrl}/events-listener/new-match-configured`,
          ovr: `${baseUrl}/api/waychamp/ovr`,
          schedule: `${baseUrl}/api/waychamp/schedule`,
          matchAction: `${baseUrl}/api/waychamp/match-action`,
          result: `${baseUrl}/api/waychamp/result`,
          docs: `${baseUrl}/api/waychamp/docs`,
          openApiSpec: `${baseUrl}/api/waychamp/openapi.json`,
        },
        timestamp: new Date().toISOString(),
      });
    }

    // External Waychamp routes require optional API key check
    if (!verifyWaychampApiKey(req, res, query)) return;

    // 1. OVR Endpoint: /api/waychamp/ovr, /api/waychamp/ovr/venue-management/*, /api/waychamp/ovr/:mat/*
    const ovrVenuePing = pathname.match(/^\/api\/waychamp\/ovr(?:\/venue-management)?\/ping$/i);
    if (ovrVenuePing) {
      if (!wc.enabled) {
        return sendJson(res, 503, {
          status: "Unavailable",
          available: false,
          connected: false,
          message: "Waychamp OVR integration is currently turned OFF by admin.",
        });
      }
      const nowIso = new Date().toISOString();
      if (shouldAllowThrottledWrite("ping_ovr_venue", PING_WRITE_THROTTLE_MS)) {
        pushMemoryLog({
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          timestamp: nowIso,
          endpoint: "ovr",
          method,
          path: originalUrl,
          query,
          mat: "OVR",
          body: {},
          summary: "OVR Venue Mgmt PING → Available (200)",
        });
      }
      return sendJson(res, 200, {
        status: "Available",
        available: true,
        connected: true,
        service: "MY-TKD Waychamp OVR Venue Management",
        eventName,
        eventDate,
        timestamp: nowIso,
      });
    }

    const ovrVenueAction = pathname.match(/^\/api\/waychamp\/ovr\/venue-management\/([^/]+)(?:\/(.*))?$/i);
    if (ovrVenueAction) {
      if (!wc.enabled) {
        return sendJson(res, 503, {
          status: "disabled",
          connected: false,
          message: "Waychamp OVR integration is currently turned OFF by admin.",
        });
      }
      const rawVenueMat = decodeURIComponent(ovrVenueAction[1]);
      const actionPath = (ovrVenueAction[2] || "").replace(/\/+$/, "").toLowerCase();
      const { mat, ringNumber } = resolveVenueMatAndRing(rawVenueMat);

      if (actionPath === "matches" || actionPath === "list" || actionPath === "competition-list" || actionPath === "schedule") {
        const { bouts } = buildRingBoutsList(rings, boutQueue, ringNumber, eventName, eventDate);
        const configs = bouts.map((b) =>
          formatMatchConfigurationForWaychamp(
            {
              bout: b.boutNumber,
              category: b.category,
              stage: b.stage,
              blue_name: b.blueName,
              blue_club: b.blueClub,
              red_name: b.redName,
              red_club: b.redClub,
            },
            ringNumber,
            eventName,
            eventDate
          )
        );
        const nowIso = new Date().toISOString();
        if (shouldAllowThrottledWrite(`ovr_list_${mat}`, LIST_WRITE_THROTTLE_MS)) {
          pushMemoryLog({
            id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: nowIso,
            endpoint: "ovr",
            method,
            path: originalUrl,
            query,
            mat,
            body: {},
            summary: `OVR List Mat ${mat} (Ring ${ringNumber}, raw "${rawVenueMat}") → ${configs.length} matches`,
          });
        }
        return sendJson(res, 200, configs);
      }

      if (method === "POST" || method === "PUT" || actionPath.includes("result")) {
        const isResultAction = actionPath.includes("result");
        const parsed = parseWaychampPayload(body, query, isResultAction);
        const { nowIso, resolvedBout } = applyIncomingUpdateToState(
          wc,
          rings,
          method,
          originalUrl,
          query,
          body,
          parsed.winner ? "result" : "ovr",
          mat,
          ringNumber,
          {
            ...parsed,
            action: parsed.winner ? "OVR_MATCH_RESULT" : (actionPath || "OVR_POST"),
            eventType: parsed.winner ? "MATCH_FINISHED" : parsed.eventType,
          },
          eventName,
          eventDate
        );
        await saveWaychampState(wc);
        return sendJson(res, 200, {
          status: "ok",
          received: true,
          mat,
          ringNumber,
          boutNumber: resolvedBout || null,
          winner: parsed.winner || null,
          winType: parsed.winType || null,
          winnerRecorded: Boolean(parsed.winner && resolvedBout),
          timestamp: nowIso,
        });
      }

      // Default for next-match / current-match / load-match: return exact top-level Waychamp MatchConfiguration JSON
      const ringObj = rings.find((r: any) => Number(r.ringNumber) === ringNumber);
      const { bouts } = buildRingBoutsList(rings, boutQueue, ringNumber, eventName, eventDate);
      const selectedSummary = bouts[0] || null;
      const sourceBout =
        (selectedSummary && ringObj?.currentBout && String(ringObj.currentBout.bout) === selectedSummary.boutNumber && ringObj.currentBout) ||
        (selectedSummary && ringObj?.onDeck && String(ringObj.onDeck.bout) === selectedSummary.boutNumber && ringObj.onDeck) ||
        (selectedSummary && ringObj?.inTheHole && String(ringObj.inTheHole.bout) === selectedSummary.boutNumber && ringObj.inTheHole) ||
        (selectedSummary && boutQueue.find((q: any) => Number(q.ring) === ringNumber && String(q.bout) === selectedSummary.boutNumber)) ||
        (selectedSummary
          ? {
              bout: selectedSummary.boutNumber,
              category: selectedSummary.category,
              stage: selectedSummary.stage,
              blue_name: selectedSummary.blueName,
              blue_club: selectedSummary.blueClub,
              red_name: selectedSummary.redName,
              red_club: selectedSummary.redClub,
            }
          : null);

      const nowIso = new Date().toISOString();
      pushMemoryLog({
        id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: nowIso,
        endpoint: "ovr",
        method,
        path: originalUrl,
        query,
        mat,
        body: clampRawPayload(body),
        summary: sourceBout
          ? `OVR Load Match Mat ${mat} (Ring ${ringNumber}, raw "${rawVenueMat}") → #${sourceBout.bout}`
          : `OVR Load Match Mat ${mat} (Ring ${ringNumber}, raw "${rawVenueMat}") → No bout available`,
      });
      if (sourceBout) {
        const nextBoutStr = String(sourceBout.bout);
        const prevMat = wc.liveMatStatus[mat];
        const isSameBout = Boolean(
          prevMat?.boutNumber &&
          String(prevMat.boutNumber).trim().toUpperCase() === nextBoutStr.trim().toUpperCase()
        );
        if (isSameBout) {
          LIVE_TIMER_BY_MAT.set(mat, {
            timer: prevMat?.timer ?? "",
            boutNumber: nextBoutStr,
            round: prevMat?.round,
            lastSeenAt: nowIso,
          });
        } else {
          LIVE_TIMER_BY_MAT.set(mat, {
            timer: "",
            boutNumber: nextBoutStr,
            round: 1,
            lastSeenAt: nowIso,
          });
          wc.liveMatStatus[mat] = {
            mat,
            ringNumber,
            connected: true,
            lastSeenAt: nowIso,
            lastAction: `Loaded Match #${nextBoutStr} into Waychamp`,
            boutNumber: nextBoutStr,
            blueName: String(sourceBout.blue_name || ""),
            redName: String(sourceBout.red_name || ""),
            round: 1,
            blueScore: 0,
            redScore: 0,
            blueGamJeom: 0,
            redGamJeom: 0,
            blueRoundsWon: 0,
            redRoundsWon: 0,
            winner: null,
            roundScores: {},
          };
          await saveWaychampState(wc);
        }
      }

      if (!sourceBout) {
        return sendJson(res, 404, {
          status: "no_match",
          mat,
          ringNumber,
          message: `No active or queued bout found for Mat ${mat} (Ring ${ringNumber}).`,
        });
      }

      return sendJson(res, 200, formatMatchConfigurationForWaychamp(sourceBout, ringNumber, eventName, eventDate));
    }

    const ovrMatch = pathname.match(/^\/api\/waychamp\/ovr(?:\/([^/]+))?(?:\/.*)?$/);
    if (ovrMatch) {
      if (!wc.enabled) {
        return sendJson(res, 503, {
          status: "disabled",
          connected: false,
          message: "Waychamp OVR integration is currently turned OFF by admin.",
        });
      }
      const pathMat = ovrMatch[1];
      const explicitMat = hasExplicitMat(pathMat, query, body);
      const { mat, ringNumber } = extractMat(pathMat, query, body);
      const parsed = parseWaychampPayload(body, query);
      applyIncomingUpdateToState(wc, rings, method, originalUrl, query, body, "ovr", mat, ringNumber, parsed, eventName, eventDate);
      await saveWaychampState(wc);
      if (String(query.format || "").toLowerCase() === "waychamp") {
        const ringObj = rings.find((r: any) => Number(r.ringNumber) === ringNumber);
        const rawBout = ringObj?.currentBout || ringObj?.onDeck || ringObj?.inTheHole || boutQueue.find((q: any) => Number(q.ring) === ringNumber);
        if (!rawBout) {
          return sendJson(res, 404, { status: "no_match", mat, ringNumber, message: `No active or queued bout found for Mat ${mat}.` });
        }
        return sendJson(res, 200, formatMatchConfigurationForWaychamp(rawBout, ringNumber, eventName, eventDate));
      }
      return sendJson(res, 200, formatRingForWaychamp(rings, boutQueue, mat, ringNumber, eventName, eventDate, !explicitMat));
    }

    // 2. Schedule Endpoint: /api/waychamp/schedule or /api/waychamp/bouts
    if (pathname === "/api/waychamp/schedule" || pathname === "/api/waychamp/bouts") {
      if (!wc.enabled) {
        return sendJson(res, 503, {
          status: "disabled",
          connected: false,
          message: "Waychamp OVR integration is currently turned OFF by admin.",
        });
      }
      const explicitMat = hasExplicitMat(undefined, query, body);
      const { mat, ringNumber } = extractMat(undefined, query, body);
      const statusFilter = String(query.status || "ACTIVE").trim().toUpperCase();
      const nowIso = new Date().toISOString();
      let bouts: any[] = [];
      const targetRings = explicitMat ? [ringNumber] : rings.map((r: any) => Number(r.ringNumber)).filter(Boolean);

      if (statusFilter !== "COMPLETED") {
        for (const rNum of targetRings) {
          bouts.push(...buildRingBoutsList(rings, boutQueue, rNum, eventName, eventDate).bouts);
        }
        if (statusFilter !== "ACTIVE" && statusFilter !== "ALL") {
          bouts = bouts.filter((b) => b.status === statusFilter);
        }
      }
      if (statusFilter === "COMPLETED" || statusFilter === "ALL") {
        const history = await fetchMatchHistoryForEvent(currentEventId);
        for (const h of history) {
          const hRing = Number(h.ring) || 1;
          if (explicitMat && hRing !== ringNumber) continue;
          bouts.push(
            formatBoutForWaychamp(h, hRing, "COMPLETED", eventName, eventDate, {
              winner: h.winnerSide || h.winner,
              winType: h.winType,
            })
          );
        }
      }

      if (shouldAllowThrottledWrite(`schedule_${explicitMat ? mat : "ALL"}`, LIST_WRITE_THROTTLE_MS)) {
        pushMemoryLog({
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          timestamp: nowIso,
          endpoint: "schedule",
          method,
          path: originalUrl,
          query,
          mat: explicitMat ? mat : "ALL",
          body: {},
          summary: `Schedule GET (${explicitMat ? `Mat ${mat}` : "All Mats"}, ${statusFilter}) → ${bouts.length} bouts`,
        });
      }

      return sendJson(res, 200, {
        status: "ok",
        connected: true,
        supplier: "Waychamp",
        system: "MY-TKD",
        eventName,
        eventDate,
        mat: explicitMat ? mat : "ALL",
        totalBouts: bouts.length,
        bouts,
        timestamp: nowIso,
      });
    }

    // 3. HTTP Match Action: /api/waychamp/match-action (and /events-listener/* appended by Waychamp!)
    const matchActionListener = pathname.match(/^\/api\/waychamp\/match-action(?:\/([^/]+))?\/events-listener(?:\/(.*))?$/i);
    if (matchActionListener) {
      if (!wc.enabled) {
        return sendJson(res, 503, {
          status: "Unavailable",
          available: false,
          received: false,
          message: "Waychamp Event Listener is currently turned OFF by admin.",
        });
      }
      const pathMat = matchActionListener[1];
      const rest = (matchActionListener[2] || "").replace(/\/+$/, "").toLowerCase();
      if (rest === "" || rest === "ping") {
        const nowIso = new Date().toISOString();
        const { mat, ringNumber } = extractMatWithFallback(pathMat, query, body, rings, boutQueue);
        if (shouldAllowThrottledWrite(`ping_ma_listener_${mat}`, PING_WRITE_THROTTLE_MS)) {
          pushMemoryLog({
            id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: nowIso,
            endpoint: "events-listener",
            method,
            path: originalUrl,
            query,
            mat,
            body: clampRawPayload(body),
            summary: `HTTP Match Action Events Listener PING (Mat ${mat} / Ring ${ringNumber}) → Available (200)`,
          });
        }
        return sendJson(res, 200, {
          status: "Available",
          available: true,
          service: "MY-TKD Waychamp PSS Event Listener",
          mat,
          ringNumber,
          timestamp: nowIso,
        });
      }
      const parsed = parseWaychampPayload(body, query);
      const { mat, ringNumber } = extractMatWithFallback(pathMat, query, body, rings, boutQueue, parsed.boutNumber);
      const actionLabel =
        rest === "new-match-configured"
          ? "NEW_MATCH_CONFIGURED"
          : (parsed.eventType || parsed.action || rest || "MATCH_EVENT");
      const skipWrite = rest !== "new-match-configured" && isDuplicateEventWrite(mat, body, { ...parsed, action: actionLabel });
      const { nowIso, resolvedBout } = skipWrite
        ? { nowIso: new Date().toISOString(), resolvedBout: parsed.boutNumber || wc.liveMatStatus[mat]?.boutNumber }
        : applyIncomingUpdateToState(
            wc,
            rings,
            method,
            originalUrl,
            query,
            body,
            "events-listener",
            mat,
            ringNumber,
            { ...parsed, action: actionLabel, eventType: rest === "new-match-configured" ? "NEW_MATCH_CONFIGURED" : parsed.eventType },
            eventName,
            eventDate
          );
      if (!skipWrite) {
        await saveWaychampState(wc);
      }
      return sendJson(res, 200, {
        status: "ok",
        received: true,
        event: rest || "new-match-event",
        mat,
        ringNumber,
        matchNumber: resolvedBout || null,
        roundNumber: parsed.round ?? null,
        eventType: actionLabel,
        winnerRecorded: Boolean(parsed.winner && resolvedBout),
        timestamp: nowIso,
      });
    }

    if (pathname === "/api/waychamp/match-action" || pathname.startsWith("/api/waychamp/match-action/")) {
      if (!wc.enabled) {
        return sendJson(res, 503, {
          status: "disabled",
          received: false,
          message: "Waychamp HTTP Match Action integration is currently turned OFF by admin.",
        });
      }
      const { mat, ringNumber } = extractMat(undefined, query, body);
      const parsed = parseWaychampPayload(body, query);
      const skipWrite = isDuplicateEventWrite(mat, body, parsed);
      const { nowIso, resolvedBout } = skipWrite
        ? { nowIso: new Date().toISOString(), resolvedBout: parsed.boutNumber || wc.liveMatStatus[mat]?.boutNumber }
        : applyIncomingUpdateToState(
            wc, rings, method, originalUrl, query, body, "match-action", mat, ringNumber, parsed, eventName, eventDate
          );
      if (!skipWrite) {
        await saveWaychampState(wc);
      }
      return sendJson(res, 200, {
        status: "ok",
        received: true,
        mat,
        ringNumber,
        boutNumber: resolvedBout || null,
        winnerRecorded: Boolean(parsed.winner && resolvedBout),
        timestamp: nowIso,
      });
    }

    // 4. Dedicated Match Result: /api/waychamp/result
    if (pathname === "/api/waychamp/result") {
      if (!wc.enabled) {
        return sendJson(res, 503, {
          status: "disabled",
          received: false,
          message: "Waychamp integration is currently turned OFF by admin.",
        });
      }
      const { mat, ringNumber } = extractMat(undefined, query, body);
      const parsed = parseWaychampPayload(body, query, true);
      if (!parsed.winner) {
        return sendJson(res, 400, {
          status: "error",
          message: "Missing or invalid 'winner'. Expected 'blue' (or 'chung') / 'red' (or 'hong').",
        });
      }
      const { nowIso, resolvedBout } = applyIncomingUpdateToState(
        wc,
        rings,
        method,
        originalUrl,
        query,
        body,
        "result",
        mat,
        ringNumber,
        { ...parsed, action: parsed.action === "update" ? "MATCH_RESULT" : parsed.action },
        eventName,
        eventDate
      );
      await saveWaychampState(wc);
      return sendJson(res, 200, {
        status: "ok",
        received: true,
        mat,
        ringNumber,
        boutNumber: resolvedBout || null,
        winner: parsed.winner,
        winType: parsed.winType || "PTF",
        timestamp: nowIso,
      });
    }

    // 5. Official Waychamp PSS Event Listener:
    //    /events-listener, /events-listener/ping, /events-listener/:mat/ping,
    //    /events-listener/new-match-configured, /events-listener/new-match-event,
    //    and /ring/:mat/events-listener/...
    const ringListenerMatch = pathname.match(/^\/ring\/([^/]+)\/events-listener(?:\/(.*))?$/);
    const baseListenerMatch = pathname.match(/^\/events-listener(?:\/(.*))?$/);
    if (ringListenerMatch || baseListenerMatch) {
      let pathMat: string | undefined;
      let rest = "";
      if (ringListenerMatch) {
        pathMat = ringListenerMatch[1];
        rest = ringListenerMatch[2] || "";
      } else if (baseListenerMatch) {
        rest = baseListenerMatch[1] || "";
        const segs = rest.split("/").filter(Boolean);
        if (segs.length >= 2 && ["ping", "new-match-configured", "new-match-event"].includes(segs[1])) {
          pathMat = segs[0];
          rest = segs.slice(1).join("/");
        }
      }

      if (!wc.enabled) {
        return sendJson(res, 503, {
          status: "Unavailable",
          available: false,
          received: false,
          message: "Waychamp Event Listener is currently turned OFF by admin.",
        });
      }

      // Ping or base path health check
      if (rest === "" || rest === "ping") {
        const nowIso = new Date().toISOString();
        const { mat, ringNumber } = extractMatWithFallback(pathMat, query, body, rings, boutQueue);
        if (shouldAllowThrottledWrite(`ping_listener_${mat}`, PING_WRITE_THROTTLE_MS)) {
          pushMemoryLog({
            id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: nowIso,
            endpoint: "events-listener",
            method,
            path: originalUrl,
            query,
            mat,
            body: clampRawPayload(body),
            summary: `Events Listener ${rest === "ping" ? "PING" : "CONNECT"} (Mat ${mat} / Ring ${ringNumber}) → Available (200)`,
          });
        }
        return sendJson(res, 200, {
          status: "Available",
          available: true,
          service: "MY-TKD Waychamp PSS Event Listener",
          mat,
          ringNumber,
          timestamp: nowIso,
        });
      }

      if (rest === "new-match-configured") {
        const parsed = parseWaychampPayload(body, query);
        const { mat, ringNumber } = extractMatWithFallback(pathMat, query, body, rings, boutQueue, parsed.boutNumber);
        const { nowIso, resolvedBout } = applyIncomingUpdateToState(
          wc,
          rings,
          method,
          originalUrl,
          query,
          body,
          "events-listener",
          mat,
          ringNumber,
          { ...parsed, action: "NEW_MATCH_CONFIGURED", eventType: "NEW_MATCH_CONFIGURED" },
          eventName,
          eventDate
        );
        await saveWaychampState(wc);
        return sendJson(res, 200, {
          status: "ok",
          received: true,
          event: "new-match-configured",
          mat,
          ringNumber,
          matchNumber: resolvedBout || null,
          internalId: parsed.internalId || null,
          timestamp: nowIso,
        });
      }

      // new-match-event or any other event subpath sent by Waychamp
      const parsed = parseWaychampPayload(body, query);
      const { mat, ringNumber } = extractMatWithFallback(pathMat, query, body, rings, boutQueue, parsed.boutNumber);
      const skipWrite = isDuplicateEventWrite(mat, body, parsed);
      const { nowIso, resolvedBout } = skipWrite
        ? { nowIso: new Date().toISOString(), resolvedBout: parsed.boutNumber || wc.liveMatStatus[mat]?.boutNumber }
        : applyIncomingUpdateToState(
            wc,
            rings,
            method,
            originalUrl,
            query,
            body,
            "events-listener",
            mat,
            ringNumber,
            { ...parsed, action: parsed.eventType || parsed.action || rest || "MATCH_EVENT" },
            eventName,
            eventDate
          );
      if (!skipWrite) {
        await saveWaychampState(wc);
      }
      return sendJson(res, 200, {
        status: "ok",
        received: true,
        event: rest || "new-match-event",
        mat,
        ringNumber,
        matchNumber: resolvedBout || null,
        roundNumber: parsed.round ?? null,
        eventType: parsed.eventType || parsed.action || null,
        winnerRecorded: Boolean(parsed.winner && resolvedBout),
        timestamp: nowIso,
      });
    }

    // 6. Official Waychamp Poomsae V1.3 Endpoints:
    //    Base: /venue-management (also aliased at /api/waychamp/poomsae/venue-management & /api/waychamp/poomsae)
    //    GET  /Ping
    //    GET  /{ringNumber}/match-dp
    //    GET  /{ringNumber}/match-sp
    //    POST /{ringNumber}/match-result-dp
    //    POST /{ringNumber}/match-result-sp
    const poomsaeBaseMatch = pathname.match(/^(?:\/api\/waychamp\/poomsae)?(?:\/venue-management)+(?:\/(.*))?$/i)
      || pathname.match(/^\/api\/waychamp\/poomsae(?:\/(.*))?$/i);
    if (poomsaeBaseMatch) {
      const rest = (poomsaeBaseMatch[1] || "").replace(/^\/+|\/+$/g, "");
      if (!wc.enabled) {
        return sendJson(res, 503, {
          status: "Unavailable",
          available: false,
          message: "Waychamp Poomsae integration is currently turned OFF by admin.",
        });
      }

      // Ping health check
      if (rest === "" || rest.toLowerCase() === "ping") {
        const nowIso = new Date().toISOString();
        if (shouldAllowThrottledWrite("ping_poomsae", PING_WRITE_THROTTLE_MS)) {
          pushMemoryLog({
            id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: nowIso,
            endpoint: "poomsae",
            method,
            path: originalUrl,
            query,
            mat: "POOMSAE",
            body: {},
            summary: "Poomsae V1.3 PING → Available (200)",
          });
        }
        return sendJson(res, 200, {
          status: "Available",
          available: true,
          service: "MY-TKD Waychamp Poomsae V1.3",
          eventName,
          eventDate,
          timestamp: nowIso,
        });
      }

      const poomsaeActionMatch = rest.match(
        /^([^/]+)\/(match-dp|match-sp|match-result-dp|match-result-sp|next-match|current-match|load-match|matches|list|match-list|competition-list|schedule|match-result)$/i
      );
      if (poomsaeActionMatch) {
        const rawRing = decodeURIComponent(poomsaeActionMatch[1]);
        const action = poomsaeActionMatch[2].toLowerCase();
        const { mat, ringNumber } = resolveVenueMatAndRing(rawRing);

        if (action === "matches" || action === "list" || action === "match-list" || action === "competition-list" || action === "schedule") {
          const { bouts } = buildRingBoutsList(rings, boutQueue, ringNumber, eventName, eventDate);
          const configs = bouts.map((b) =>
            formatMatchConfigurationForWaychamp(
              {
                bout: b.boutNumber,
                category: b.category,
                stage: b.stage,
                blue_name: b.blueName,
                blue_club: b.blueClub,
                red_name: b.redName,
                red_club: b.redClub,
              },
              ringNumber,
              eventName,
              eventDate
            )
          );
          pushMemoryLog({
            id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: new Date().toISOString(),
            endpoint: "poomsae",
            method,
            path: originalUrl,
            query,
            mat,
            body: {},
            summary: `Poomsae MatchList Mat ${mat} (Ring ${ringNumber}) → ${configs.length} match(es)`,
          });
          return sendJson(res, 200, configs);
        }

        if (action === "next-match" || action === "current-match" || action === "load-match") {
          const ringObj = rings.find((r: any) => Number(r.ringNumber) === ringNumber);
          const { bouts } = buildRingBoutsList(rings, boutQueue, ringNumber, eventName, eventDate);
          const selectedSummary = bouts[0] || null;
          const sourceBout =
            (selectedSummary && ringObj?.currentBout && String(ringObj.currentBout.bout) === selectedSummary.boutNumber && ringObj.currentBout) ||
            (selectedSummary && ringObj?.onDeck && String(ringObj.onDeck.bout) === selectedSummary.boutNumber && ringObj.onDeck) ||
            (selectedSummary && ringObj?.inTheHole && String(ringObj.inTheHole.bout) === selectedSummary.boutNumber && ringObj.inTheHole) ||
            (selectedSummary && boutQueue.find((q: any) => Number(q.ring) === ringNumber && String(q.bout) === selectedSummary.boutNumber)) ||
            (selectedSummary
              ? {
                  bout: selectedSummary.boutNumber,
                  category: selectedSummary.category,
                  stage: selectedSummary.stage,
                  blue_name: selectedSummary.blueName,
                  blue_club: selectedSummary.blueClub,
                  red_name: selectedSummary.redName,
                  red_club: selectedSummary.redClub,
                }
              : null);
          const nowIso = new Date().toISOString();
          pushMemoryLog({
            id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: nowIso,
            endpoint: "poomsae",
            method,
            path: originalUrl,
            query,
            mat,
            body: {},
            summary: sourceBout
              ? `Poomsae NextMatch Mat ${mat} (Ring ${ringNumber}) → #${sourceBout.bout}`
              : `Poomsae NextMatch Mat ${mat} (Ring ${ringNumber}) → No bout available`,
          });
          if (sourceBout) {
            const nextBoutStr = String(sourceBout.bout);
            const prevMat = wc.liveMatStatus[mat];
            const isSameBout = Boolean(
              prevMat?.boutNumber &&
              String(prevMat.boutNumber).trim().toUpperCase() === nextBoutStr.trim().toUpperCase()
            );
            if (isSameBout) {
              LIVE_TIMER_BY_MAT.set(mat, {
                timer: prevMat?.timer ?? "",
                boutNumber: nextBoutStr,
                round: prevMat?.round,
                lastSeenAt: nowIso,
              });
            } else {
              LIVE_TIMER_BY_MAT.set(mat, {
                timer: "",
                boutNumber: nextBoutStr,
                round: 1,
                lastSeenAt: nowIso,
              });
              wc.liveMatStatus[mat] = {
                mat,
                ringNumber,
                connected: true,
                lastSeenAt: nowIso,
                lastAction: `Poomsae Loaded Match #${nextBoutStr}`,
                boutNumber: nextBoutStr,
                blueName: String(sourceBout.blue_name || ""),
                redName: String(sourceBout.red_name || ""),
                round: 1,
                blueScore: 0,
                redScore: 0,
                blueGamJeom: 0,
                redGamJeom: 0,
                blueRoundsWon: 0,
                redRoundsWon: 0,
                winner: null,
                roundScores: {},
              };
              await saveWaychampState(wc);
            }
          }
          if (!sourceBout) {
            return sendJson(res, 404, {
              status: "no_match",
              mat,
              ringNumber,
              message: `No active or queued bout found for Mat ${mat} (Ring ${ringNumber}).`,
            });
          }
          return sendJson(res, 200, formatMatchConfigurationForWaychamp(sourceBout, ringNumber, eventName, eventDate));
        }

        if (action === "match-result") {
          const parsed = parseWaychampPayload(body, query, true);
          const nowIso = new Date().toISOString();
          const str = (v: any, max = 120) => (v === undefined || v === null ? "" : String(v).trim().slice(0, max));
          const resolvedBout =
            parsed.boutNumber ||
            wc.liveMatStatus[mat]?.boutNumber ||
            "";
          const winnerColor: "BLUE" | "RED" | "" =
            parsed.winner === "blue" ? "BLUE" : parsed.winner === "red" ? "RED" : "";
          const blueScoreStr =
            body?.bluePoints !== undefined && body?.bluePoints !== null && body?.bluePoints !== ""
              ? str(body.bluePoints, 20)
              : body?.blueScore !== undefined && body?.blueScore !== null && body?.blueScore !== ""
                ? str(body.blueScore, 20)
                : "";
          const redScoreStr =
            body?.redPoints !== undefined && body?.redPoints !== null && body?.redPoints !== ""
              ? str(body.redPoints, 20)
              : body?.redScore !== undefined && body?.redScore !== null && body?.redScore !== ""
                ? str(body.redScore, 20)
                : "";
          const winnerName =
            body?.matchWinner && typeof body.matchWinner === "object"
              ? str(body.matchWinner.name, 100)
              : "";
          const winnerClub =
            body?.matchWinner && typeof body.matchWinner === "object"
              ? str(body.matchWinner.flagAbbreviation, 80)
              : "";

          let hasResultChange = false;
          if (resolvedBout) {
            const entry: WaychampPoomsaePendingResult = {
              id: `pm_sp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              receivedAt: nowIso,
              mode: "sp",
              mat,
              ringNumber,
              boutNumber: resolvedBout,
              phase: str(body?.phase, 40),
              status: str(parsed.winType || "PTF", 40),
              category: "",
              blueName: winnerColor === "BLUE" ? winnerName : "",
              blueCompany: winnerColor === "BLUE" ? winnerClub : "",
              blueTotalGrade: blueScoreStr,
              redName: winnerColor === "RED" ? winnerName : "",
              redCompany: winnerColor === "RED" ? winnerClub : "",
              redTotalGrade: redScoreStr,
              winnerColor,
              eventName,
              eventDate,
            };
            const prevSame = wc.pendingPoomsaeResults.find(
              (r) => r.mode === "sp" && r.mat === mat && r.boutNumber === resolvedBout
            );
            const sig = (r: WaychampPoomsaePendingResult) =>
              `${r.winnerColor || ""}|${r.blueTotalGrade || ""}|${r.redTotalGrade || ""}|${r.status || ""}`;
            if (!prevSame || sig(prevSame) !== sig(entry)) {
              hasResultChange = true;
              wc.pendingPoomsaeResults = wc.pendingPoomsaeResults.filter(
                (r) => !(r.mode === "sp" && r.mat === mat && r.boutNumber === resolvedBout)
              );
              wc.pendingPoomsaeResults.unshift(entry);
              if (wc.pendingPoomsaeResults.length > MAX_PENDING_RESULTS) {
                wc.pendingPoomsaeResults.length = MAX_PENDING_RESULTS;
              }
            }
          }

          pushMemoryLog({
            id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: nowIso,
            endpoint: "poomsae",
            method,
            path: originalUrl,
            query,
            mat,
            body: clampRawPayload(body),
            summary: `Poomsae Match Result Mat ${mat} (Ring ${ringNumber}) #${resolvedBout || "?"} → ${winnerColor || "NO WINNER"} (${blueScoreStr || "-"}-${redScoreStr || "-"})${hasResultChange ? "" : " (unchanged)"}`,
          });

          if (hasResultChange) {
            const bNum = blueScoreStr !== "" && Number.isFinite(Number(blueScoreStr)) ? Number(blueScoreStr) : undefined;
            const rNum = redScoreStr !== "" && Number.isFinite(Number(redScoreStr)) ? Number(redScoreStr) : undefined;
            const prevRoundScores = wc.liveMatStatus[mat]?.roundScores ? { ...wc.liveMatStatus[mat].roundScores } : {};
            if (bNum !== undefined || rNum !== undefined || parsed.winner) {
              prevRoundScores["1"] = {
                ...(prevRoundScores["1"] || {}),
                ...(bNum !== undefined ? { blue: bNum } : {}),
                ...(rNum !== undefined ? { red: rNum } : {}),
                ...(parsed.winner === "blue" ? { winner: "Blue" as const } : parsed.winner === "red" ? { winner: "Red" as const } : {}),
                ended: Boolean(parsed.winner),
              };
            }
            wc.liveMatStatus[mat] = {
              ...(wc.liveMatStatus[mat] || {}),
              mat,
              ringNumber,
              connected: true,
              lastSeenAt: nowIso,
              lastAction: `Poomsae Result #${resolvedBout} (${blueScoreStr || "0"}-${redScoreStr || "0"})`,
              eventType: parsed.winner ? "MATCH_FINISHED" : wc.liveMatStatus[mat]?.eventType,
              boutNumber: resolvedBout || wc.liveMatStatus[mat]?.boutNumber,
              internalId: parsed.internalId ?? wc.liveMatStatus[mat]?.internalId,
              round: 1,
              blueScore: bNum ?? wc.liveMatStatus[mat]?.blueScore,
              redScore: rNum ?? wc.liveMatStatus[mat]?.redScore,
              winner: parsed.winner ?? wc.liveMatStatus[mat]?.winner ?? null,
              winType: parsed.winType ?? wc.liveMatStatus[mat]?.winType,
              roundScores: prevRoundScores,
            };
            await saveWaychampState(wc);
          }

          return sendJson(res, 200, {
            status: "ok",
            received: true,
            mat,
            ringNumber,
            boutNumber: resolvedBout || null,
            winner: parsed.winner || null,
            winType: parsed.winType || null,
            blueTotalGrade: blueScoreStr || null,
            redTotalGrade: redScoreStr || null,
            winnerRecorded: Boolean(parsed.winner && resolvedBout),
            timestamp: nowIso,
          });
        }

        const inferPhase = (stageStr: string, catStr: string) => {
          const s = stageStr.trim();
          if (s) return s;
          if (/\bSEMI[\s-]*FINAL/i.test(catStr)) return "Semi-Final";
          if (/\bQUARTER[\s-]*FINAL/i.test(catStr)) return "Quarter-Final";
          if (/\bFINAL\b/i.test(catStr)) return "Final";
          return "Preliminary";
        };
        const inferGender = (catStr: string) =>
          /\b(FEMALE|GIRL|GIRLS|WOMAN|WOMEN|LADIES)\b/i.test(catStr) ? "FEMALE" : "MALE";

        const collectRingRawBouts = () => {
          const ringObj = rings.find((r: any) => Number(r.ringNumber) === ringNumber);
          const list: any[] = [];
          const seen = new Set<string>();
          const push = (b: any, statusLabel: string) => {
            if (!b || !b.bout) return;
            const key = `${ringNumber}_${String(b.bout).trim().toUpperCase()}`;
            if (seen.has(key)) return;
            seen.add(key);
            list.push({ ...b, _statusLabel: statusLabel });
          };
          if (ringObj) {
            push(ringObj.currentBout, "Waiting");
            push(ringObj.onDeck, "Waiting");
            push(ringObj.inTheHole, "Waiting");
          }
          for (const qb of boutQueue) {
            if (Number(qb.ring) === ringNumber) push(qb, "Waiting");
          }
          return list;
        };

        if (action === "match-dp") {
          const allBouts = collectRingRawBouts();
          const soloBouts = allBouts.filter((b) => {
            const cat = String(b.category || "");
            const hasRed = Boolean(String(b.red_name || "").trim());
            return Boolean(b.is_poomsae_solo) || (!hasRed && /POOMSAE/i.test(cat)) || (!hasRed && !/KYORUGI|SPARRING/i.test(cat));
          });
          const payload = soloBouts.map((b, idx) => {
            const cat = String(b.category || "").trim();
            return {
              Arena: mat,
              ArenaNumber: String(b.bout || "").trim(),
              Phase: inferPhase(String(b.stage || ""), cat),
              OrderOfEntry: idx + 1,
              Status: String(b._statusLabel || "Waiting"),
              AthleteId: "",
              IdCard: "",
              AthleteName: String(b.blue_name || "").trim(),
              Gender: inferGender(cat),
              Company: String(b.blue_club || "").trim(),
              Nationality: "",
              LevelOrGroup: cat,
              ProjectName: String(b.poomsae1 || b.projectName || "").trim(),
              Rank: "",
              TotalGrade: "",
              Accuracy: "",
              Expressive: "",
              AccuracyList: "",
              ExpressiveList: "",
            };
          });
          const nowIso = new Date().toISOString();
          pushMemoryLog({
            id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: nowIso,
            endpoint: "poomsae",
            method,
            path: originalUrl,
            query,
            mat,
            body: {},
            summary: `Poomsae DP Pull Mat ${mat} (Ring ${ringNumber}) → ${payload.length} solo bouts`,
          });
          return sendJson(res, 200, payload);
        }

        if (action === "match-sp") {
          const allBouts = collectRingRawBouts();
          const pairBouts = allBouts.filter((b) => {
            const cat = String(b.category || "");
            const hasBlue = Boolean(String(b.blue_name || "").trim());
            const hasRed = Boolean(String(b.red_name || "").trim());
            return !b.is_poomsae_solo && hasBlue && hasRed && /POOMSAE/i.test(cat);
          });
          const payload = pairBouts.map((b, idx) => {
            const cat = String(b.category || "").trim();
            return {
              Arena: mat,
              ArenaNumber: String(b.bout || "").trim(),
              Phase: inferPhase(String(b.stage || ""), cat),
              OrderOfEntry: idx + 1,
              Status: String(b._statusLabel || "Waiting"),
              BlueAthleteId: "",
              BlueIdCard: "",
              BlueAthleteName: String(b.blue_name || "").trim(),
              BlueGender: inferGender(cat),
              BlueCompany: String(b.blue_club || "").trim(),
              BlueNationality: "",
              BlueLevelOrGroup: cat,
              BlueProjectName: String(b.poomsae1 || b.projectName || "").trim(),
              BlueTotalGrade: "",
              BlueRank: "",
              RedAthleteId: "",
              RedIdCard: "",
              RedAthleteName: String(b.red_name || "").trim(),
              RedGender: inferGender(cat),
              RedCompany: String(b.red_club || "").trim(),
              RedNationality: "",
              RedLevelOrGroup: cat,
              RedProjectName: String(b.poomsae1 || b.projectName || "").trim(),
              RedTotalGrade: "",
              RedRank: "",
              BlueAccuracy: "",
              BlueExpressive: "",
              BlueAccuracyList: "",
              BlueExpressiveList: "",
              RedAccuracy: "",
              RedExpressive: "",
              RedAccuracyList: "",
              RedExpressiveList: "",
              WinnerColor: "",
            };
          });
          const nowIso = new Date().toISOString();
          pushMemoryLog({
            id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: nowIso,
            endpoint: "poomsae",
            method,
            path: originalUrl,
            query,
            mat,
            body: {},
            summary: `Poomsae SP Pull Mat ${mat} (Ring ${ringNumber}) → ${payload.length} pair bouts`,
          });
          return sendJson(res, 200, payload);
        }

        // POST match-result-dp or match-result-sp (Option A: queue for 1-click admin confirmation)
        const rawItems = Array.isArray(body) ? body : (body && typeof body === "object" && Object.keys(body).length > 0 ? [body] : []);
        const boundedItems = rawItems.slice(0, 50);
        const nowIso = new Date().toISOString();
        const isSp = action === "match-result-sp";
        const str = (v: any, max = 120) => (v === undefined || v === null ? "" : String(v).trim().slice(0, max));

        let hasResultChange = false;
        const resultSig = (r: WaychampPoomsaePendingResult) =>
          JSON.stringify({
            mode: r.mode,
            mat: r.mat,
            boutNumber: r.boutNumber,
            status: r.status,
            winnerColor: r.winnerColor,
            rank: r.rank,
            totalGrade: r.totalGrade,
            accuracy: r.accuracy,
            expressive: r.expressive,
            blueRank: r.blueRank,
            blueTotalGrade: r.blueTotalGrade,
            blueAccuracy: r.blueAccuracy,
            blueExpressive: r.blueExpressive,
            redRank: r.redRank,
            redTotalGrade: r.redTotalGrade,
            redAccuracy: r.redAccuracy,
            redExpressive: r.redExpressive,
          });
        for (const item of boundedItems) {
          if (!item || typeof item !== "object") continue;
          const boutNumber = str(item.ArenaNumber || item.matchNumber || item.boutNumber, 40);
          if (!boutNumber) continue;
          const winnerRaw = str(item.WinnerColor || item.winnerColor || item.winner, 16).toUpperCase();
          const winnerColor: "BLUE" | "RED" | "" =
            winnerRaw === "BLUE" || winnerRaw === "CHUNG" || winnerRaw.includes("青") || winnerRaw.includes("蓝")
              ? "BLUE"
              : winnerRaw === "RED" || winnerRaw === "HONG" || winnerRaw.includes("红")
                ? "RED"
                : "";
          const entry: WaychampPoomsaePendingResult = isSp
            ? {
                id: `pm_sp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                receivedAt: nowIso,
                mode: "sp",
                mat,
                ringNumber,
                boutNumber,
                phase: str(item.Phase, 40),
                status: str(item.Status, 40),
                category: str(item.BlueLevelOrGroup || item.RedLevelOrGroup || item.LevelOrGroup, 140),
                blueName: str(item.BlueAthleteName, 100),
                blueCompany: str(item.BlueCompany, 80),
                blueRank: str(item.BlueRank, 20),
                blueTotalGrade: str(item.BlueTotalGrade, 20),
                blueAccuracy: str(item.BlueAccuracy, 20),
                blueExpressive: str(item.BlueExpressive, 20),
                blueAccuracyList: str(item.BlueAccuracyList, 100),
                blueExpressiveList: str(item.BlueExpressiveList, 100),
                blueProjectName: str(item.BlueProjectName, 80),
                redName: str(item.RedAthleteName, 100),
                redCompany: str(item.RedCompany, 80),
                redRank: str(item.RedRank, 20),
                redTotalGrade: str(item.RedTotalGrade, 20),
                redAccuracy: str(item.RedAccuracy, 20),
                redExpressive: str(item.RedExpressive, 20),
                redAccuracyList: str(item.RedAccuracyList, 100),
                redExpressiveList: str(item.RedExpressiveList, 100),
                redProjectName: str(item.RedProjectName, 80),
                winnerColor,
                eventName,
                eventDate,
              }
            : {
                id: `pm_dp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                receivedAt: nowIso,
                mode: "dp",
                mat,
                ringNumber,
                boutNumber,
                phase: str(item.Phase, 40),
                status: str(item.Status, 40),
                category: str(item.LevelOrGroup, 140),
                projectName: str(item.ProjectName, 80),
                athleteName: str(item.AthleteName, 100),
                company: str(item.Company, 80),
                rank: str(item.Rank, 20),
                totalGrade: str(item.TotalGrade, 20),
                accuracy: str(item.Accuracy, 20),
                expressive: str(item.Expressive, 20),
                accuracyList: str(item.AccuracyList, 100),
                expressiveList: str(item.ExpressiveList, 100),
                eventName,
                eventDate,
              };
          const prevSame = wc.pendingPoomsaeResults.find(
            (r) => r.mode === entry.mode && r.mat === entry.mat && r.boutNumber === entry.boutNumber
          );
          if (prevSame && resultSig(prevSame) === resultSig(entry)) {
            continue;
          }
          hasResultChange = true;
          // Replace duplicate entry for same mode/mat/boutNumber
          wc.pendingPoomsaeResults = wc.pendingPoomsaeResults.filter(
            (r) => !(r.mode === entry.mode && r.mat === entry.mat && r.boutNumber === entry.boutNumber)
          );
          wc.pendingPoomsaeResults.unshift(entry);
        }
        if (wc.pendingPoomsaeResults.length > MAX_PENDING_RESULTS) {
          wc.pendingPoomsaeResults.length = MAX_PENDING_RESULTS;
        }
        pushMemoryLog({
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          timestamp: nowIso,
          endpoint: "poomsae",
          method,
          path: originalUrl,
          query,
          mat,
          body: clampRawPayload(boundedItems),
          summary: `Poomsae ${isSp ? "SP" : "DP"} Results Mat ${mat} (Ring ${ringNumber}) → ${boundedItems.length} item(s)${hasResultChange ? "" : " (unchanged)"}`,
        });
        if (hasResultChange) {
          const latestSp = isSp ? wc.pendingPoomsaeResults.find((r) => r.mode === "sp" && r.mat === mat) : undefined;
          const bSp = latestSp?.blueTotalGrade !== undefined && latestSp.blueTotalGrade !== "" && Number.isFinite(Number(latestSp.blueTotalGrade))
            ? Number(latestSp.blueTotalGrade)
            : undefined;
          const rSp = latestSp?.redTotalGrade !== undefined && latestSp.redTotalGrade !== "" && Number.isFinite(Number(latestSp.redTotalGrade))
            ? Number(latestSp.redTotalGrade)
            : undefined;
          const spWinner = latestSp?.winnerColor === "BLUE" ? "blue" : latestSp?.winnerColor === "RED" ? "red" : null;
          const prevSpBout = wc.liveMatStatus[mat]?.boutNumber;
          const sameSpBout = Boolean(latestSp?.boutNumber && prevSpBout && String(prevSpBout).trim().toUpperCase() === String(latestSp.boutNumber).trim().toUpperCase());
          const nextRoundScores = sameSpBout && wc.liveMatStatus[mat]?.roundScores ? { ...wc.liveMatStatus[mat].roundScores } : {};
          if (latestSp && (bSp !== undefined || rSp !== undefined || spWinner)) {
            nextRoundScores["1"] = {
              ...(nextRoundScores["1"] || {}),
              ...(bSp !== undefined ? { blue: bSp } : {}),
              ...(rSp !== undefined ? { red: rSp } : {}),
              ...(spWinner === "blue" ? { winner: "Blue" as const } : spWinner === "red" ? { winner: "Red" as const } : {}),
              ended: Boolean(spWinner),
            };
          }
          wc.liveMatStatus[mat] = {
            ...(wc.liveMatStatus[mat] || {}),
            mat,
            ringNumber,
            connected: true,
            lastSeenAt: nowIso,
            lastAction: `Poomsae ${isSp ? "SP" : "DP"} Result (${boundedItems.length})`,
            ...(latestSp
              ? {
                  boutNumber: latestSp.boutNumber,
                  round: 1,
                  blueScore: bSp ?? wc.liveMatStatus[mat]?.blueScore,
                  redScore: rSp ?? wc.liveMatStatus[mat]?.redScore,
                  roundScores: nextRoundScores,
                  eventType: spWinner ? "MATCH_FINISHED" : wc.liveMatStatus[mat]?.eventType,
                  winner: spWinner ?? (sameSpBout ? wc.liveMatStatus[mat]?.winner : null) ?? null,
                }
              : { winner: wc.liveMatStatus[mat]?.winner ?? null }),
          };
          await saveWaychampState(wc);
        }
        return sendJson(res, 200, {
          status: "ok",
          received: true,
          mode: isSp ? "sp" : "dp",
          count: boundedItems.length,
          mat,
          ringNumber,
          timestamp: nowIso,
        });
      }
    }

    // Log unmatched routes in memory (zero Firestore writes) so unknown Waychamp Poomsae/OVR paths are immediately visible
    pushMemoryLog({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      endpoint: /venue-management|poomsae|match-[ds]p/i.test(pathname) ? "poomsae" : "ovr",
      method,
      path: originalUrl,
      query,
      mat: "UNKNOWN",
      body: clampRawPayload(body),
      summary: `UNMATCHED 404: ${method} ${pathname}`,
    });
    // Never return HTML for unknown API/listener paths
    return sendJson(res, 404, {
      status: "not_found",
      path: pathname,
      message: "Unknown Waychamp API route.",
    });
  } catch (err: any) {
    const msg = String(err?.message || "");
    const isQuota = msg.includes("(429)") || msg.toLowerCase().includes("quota") || msg.toLowerCase().includes("resource_exhausted");
    console.error("[Waychamp Vercel API Error]", err);
    return sendJson(res, isQuota ? 429 : 500, {
      status: isQuota ? "quota_exceeded" : "error",
      message: isQuota
        ? "Firestore daily quota limit exceeded. It resets at midnight Pacific."
        : (msg || "Internal Waychamp API error."),
    });
  }
}
