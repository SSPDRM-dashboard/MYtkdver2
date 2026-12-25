import express from "express";
import path from "path";
import crypto from "crypto";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type, ThinkingLevel } from "@google/genai";

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured on the server. Please check your configuration in Settings > Secrets.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      }
    }
  });
}

// Helper to call with timeout so hung network requests fail fast and trigger the fallback
async function callWithTimeout<T>(promise: Promise<T>, timeoutMs = 90000, modelName = ""): Promise<T> {
  let timer: any;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Timeout (${timeoutMs}ms) awaiting response from ${modelName}`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timer);
  }
}

// Resilient helper to handle temporary 503 / high demand spikes / 404s / empty outputs with model fallbacks
async function generateWithRetry(
  ai: GoogleGenAI,
  primaryModel: string,
  params: any,
  timeoutMs = 75000
) {
  // Ordered fallback models: start with primary (gemini-4-hydrogen), then fast gemini-3.1-flash-lite
  const candidateModels = [
    primaryModel,
    "gemini-4-hydrogen",
    "gemini-3.1-flash-lite",
  ];
  const modelsToTry = Array.from(new Set(candidateModels));

  let lastError: any = null;

  for (const model of modelsToTry) {
    try {
      console.log(`[Gemini Server] Requesting model ${model} (timeout ${timeoutMs}ms)...`);
      
      const modelParams = JSON.parse(JSON.stringify(params));
      
      // Only use thinkingConfig on gemini-4-hydrogen/argon/carbon or gemini-3-pro; strip for flash-lite fallback for maximum speed
      if (model === "gemini-3.1-flash-lite" && modelParams.config?.thinkingConfig) {
        delete modelParams.config.thinkingConfig;
      } else if (modelParams.config?.thinkingConfig && !model.startsWith("gemini-3") && !model.startsWith("gemini-4")) {
        delete modelParams.config.thinkingConfig;
      }

      try {
        let response = await callWithTimeout(
          ai.models.generateContent({
            ...modelParams,
            model,
          }),
          timeoutMs,
          model
        );

        let txt = extractResponseText(response);

        // If high thinking caused token exhaustion without returning text/JSON, retry with LOW thinking level
        if ((!txt || !txt.trim() || (modelParams.config?.responseMimeType === "application/json" && !txt.includes("{"))) &&
            modelParams.config?.thinkingConfig?.thinkingLevel === ThinkingLevel.HIGH) {
          console.warn(`[Gemini Server] Output lacked expected JSON with HIGH thinking. Retrying ${model} with LOW thinking level...`);
          modelParams.config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          response = await callWithTimeout(
            ai.models.generateContent({
              ...modelParams,
              model,
            }),
            timeoutMs,
            model
          );
          txt = extractResponseText(response);
        }

        if (txt && txt.trim()) {
          return response;
        }

        throw new Error(`Model ${model} returned an empty analysis.`);
      } catch (innerErr: any) {
        const innerMsg = (innerErr?.message || "").toLowerCase();
        // If responseSchema or thinkingConfig caused a 400/schema/thinking error on this model, attempt fallback without those constraints
        if (
          !innerMsg.includes("404") &&
          !innerMsg.includes("not_found") &&
          !innerMsg.includes("api_key_invalid") &&
          (innerMsg.includes("schema") || innerMsg.includes("thinking") || innerMsg.includes("400") || innerMsg.includes("invalid_argument")) &&
          (modelParams.config?.responseSchema || modelParams.config?.thinkingConfig)
        ) {
          console.warn(`[Gemini Server] Retrying ${model} without strict responseSchema/thinkingConfig constraints...`);
          delete modelParams.config.responseSchema;
          delete modelParams.config.responseMimeType;
          delete modelParams.config.thinkingConfig;
          const fallbackResp = await callWithTimeout(
            ai.models.generateContent({
              ...modelParams,
              model,
            }),
            timeoutMs,
            model
          );
          const fallbackTxt = extractResponseText(fallbackResp);
          if (fallbackTxt && fallbackTxt.trim()) {
            return fallbackResp;
          }
          throw new Error(`Fallback retry on ${model} returned an empty analysis.`);
        }
        throw innerErr;
      }
    } catch (err: any) {
      lastError = err;
      const msg = (err?.message || "").toLowerCase();
      console.warn(`[Gemini Server] Issue with model ${model}: ${err?.message || 'Error'}.`);

      // If it's a fatal client error not solvable by switching models (e.g. malformed base64 image or invalid API key)
      if (
        (msg.includes("invalid_argument") && (msg.includes("image") || msg.includes("base64"))) ||
        msg.includes("api_key_invalid")
      ) {
        throw err;
      }
    }
  }

  throw lastError || new Error("All AI models failed to return a valid analysis.");
}

function extractResponseText(response: any): string {
  if (typeof response?.text === "string" && response.text.trim()) {
    return response.text;
  }

  const candidates = response?.candidates;
  if (Array.isArray(candidates)) {
    for (const candidate of candidates) {
      const parts = candidate?.content?.parts;
      if (Array.isArray(parts)) {
        // Collect all non-thought parts that contain text
        const nonThoughtText = parts
          .filter((p: any) => p && !p.thought && typeof p.text === "string" && p.text.trim())
          .map((p: any) => p.text)
          .join("");

        if (nonThoughtText) return nonThoughtText;

        // Fallback: look for parts containing JSON delimiters '{' or '['
        const jsonParts = parts
          .filter((p: any) => p && typeof p.text === "string" && (p.text.includes("{") || p.text.includes("[")))
          .map((p: any) => p.text)
          .join("");

        if (jsonParts) return jsonParts;

        // Fallback: any text part
        const anyText = parts
          .filter((p: any) => p && typeof p.text === "string" && p.text.trim())
          .map((p: any) => p.text)
          .join("");

        if (anyText) return anyText;
      }
    }
  }

  return "";
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Middleware for large payload (e.g., base64 bracket images / PDFs)
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  // Health check
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  // ============================================================================
  // WAYCHAMP OVR & HTTP MATCH ACTION API BRIDGE (Bidirectional)
  // ============================================================================
  interface WaychampLogEntry {
    id: string;
    timestamp: string;
    endpoint: 'ovr' | 'match-action' | 'schedule' | 'result' | 'events-listener';
    method: string;
    path: string;
    query: Record<string, any>;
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
    winner?: 'blue' | 'red' | 'tie' | null;
    winType?: string;
    rawPayload?: any;
  }

  interface WaychampPendingResult {
    id: string;
    receivedAt: string;
    mat: string;
    ringNumber: number;
    boutNumber: string;
    winner: 'blue' | 'red' | 'tie';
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

  const waychampState: {
    enabled: boolean;
    autoApplyWinner: boolean;
    eventName: string;
    eventDate: string;
    rings: any[];
    boutQueue: any[];
    matchHistory: any[];
    lastSyncedAt: string | null;
    incomingLogs: WaychampLogEntry[];
    liveMatStatus: Record<string, WaychampMatStatus>;
    pendingResults: WaychampPendingResult[];
    pendingPoomsaeResults: any[];
  } = {
    enabled: false,
    autoApplyWinner: true,
    eventName: "",
    eventDate: "",
    rings: [],
    boutQueue: [],
    matchHistory: [],
    lastSyncedAt: null,
    incomingLogs: [],
    liveMatStatus: {},
    pendingResults: [],
    pendingPoomsaeResults: [],
  };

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
    const firstSegment = str.split(/[-–—,/]+/)[0]?.trim() || str;
    return resolveMatAndRing(firstSegment);
  }

  function formatMatchConfigurationForWaychamp(b: any) {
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
    const subCategory = (cleanedSub || rawCategory || waychampState.eventName || "KYORUGI").slice(0, 120);

    let phase = String(b?.stage ?? "").trim();
    if (!phase) {
      if (/\bSEMI[\s-]*FINAL/i.test(rawCategory)) phase = "Semi-Final";
      else if (/\bQUARTER[\s-]*FINAL/i.test(rawCategory)) phase = "Quarter-Final";
      else if (/\bFINAL\b/i.test(rawCategory)) phase = "Final";
      else phase = "Preliminary";
    }

    const safeDate = (waychampState.eventDate || "NO_DATE").trim().replace(/\s+/g, "_");
    const safeEvent = (waychampState.eventName || "NO_EVENT").trim().replace(/\s+/g, "_");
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

  function hasExplicitMatParam(req: express.Request): boolean {
    const q = req.query || {};
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const p = req.params || {};
    return Boolean(
      p.mat ??
      q.mat ?? q.Mat ?? q.court ?? q.Court ?? q.ring ?? q.Ring ?? q.field ??
      b.mat ?? b.Mat ?? b.court ?? b.Court ?? b.ring ?? b.Ring ?? b.field ??
      b.matName ?? b.courtName
    );
  }

  function extractMatFromReq(req: express.Request): { mat: string; ringNumber: number } {
    const q = req.query || {};
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const p = req.params || {};
    const candidate =
      p.mat ??
      q.mat ?? q.Mat ?? q.court ?? q.Court ?? q.ring ?? q.Ring ?? q.field ??
      b.mat ?? b.Mat ?? b.court ?? b.Court ?? b.ring ?? b.Ring ?? b.field ??
      b.matName ?? b.courtName ?? "";
    return resolveMatAndRing(candidate);
  }

  function parseOptionalNumber(val: any): number | undefined {
    if (val === undefined || val === null || val === "") return undefined;
    const num = Number(val);
    return Number.isFinite(num) ? num : undefined;
  }

  function resolveMatFromMatchNumber(matchNumber?: string): { mat: string; ringNumber: number } | null {
    if (!matchNumber) return null;
    const normalized = String(matchNumber).trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!normalized) return null;

    // 1. Exact match against active bouts in synced rings
    for (const r of waychampState.rings) {
      const cb = r?.currentBout?.bout ? String(r.currentBout.bout).trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
      if (cb && cb === normalized) {
        const rNum = Math.max(1, Number(r.ringNumber) || 1);
        const letter = rNum >= 1 && rNum <= 26 ? String.fromCharCode(64 + rNum) : String(rNum);
        return { mat: letter, ringNumber: rNum };
      }
    }

    // 2. Exact match against bout queue
    for (const qb of waychampState.boutQueue) {
      const qBout = qb?.bout ? String(qb.bout).trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
      if (qBout && qBout === normalized && qb.ring) {
        const rNum = Math.max(1, Number(qb.ring) || 1);
        const letter = rNum >= 1 && rNum <= 26 ? String.fromCharCode(64 + rNum) : String(rNum);
        return { mat: letter, ringNumber: rNum };
      }
    }

    // 3. Alphanumeric prefix fallback (e.g., A01 -> Mat A / Ring 1, B14 -> Mat B / Ring 2)
    const prefixMatch = String(matchNumber).trim().toUpperCase().match(/^([A-L])\d+$/);
    if (prefixMatch) {
      const letter = prefixMatch[1];
      return { mat: letter, ringNumber: letter.charCodeAt(0) - 64 };
    }

    return null;
  }

  function extractMatWithFallback(req: express.Request, matchNumber?: string): { mat: string; ringNumber: number } {
    if (hasExplicitMatParam(req)) {
      return extractMatFromReq(req);
    }
    const inferred = resolveMatFromMatchNumber(matchNumber);
    if (inferred) return inferred;
    return { mat: "A", ringNumber: 1 };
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
    winner?: 'blue' | 'red' | 'tie' | null;
    winType?: string;
    action: string;
    eventName?: string;
    eventDate?: string;
  }

  function parseWaychampPayload(body: any, query?: any): ParsedWaychampPayload {
    const src = (body && typeof body === "object" && Object.keys(body).length > 0)
      ? body
      : (query && typeof query === "object" ? query : {});
    if (!src || typeof src !== "object") return { action: "update" };

    const blueScoreRaw = src.bluePoints ?? src.blueScore ?? src.chungScore ?? src.blue_score ?? src.scoreBlue ?? src.blue?.score;
    const redScoreRaw = src.redPoints ?? src.redScore ?? src.hongScore ?? src.red_score ?? src.scoreRed ?? src.red?.score;
    const blueGjRaw = src.bluePenalties ?? src.blueGamJeom ?? src.chungGamJeom ?? src.blue_gamjeom ?? src.bluePenalty ?? src.blue?.gamJeom;
    const redGjRaw = src.redPenalties ?? src.redGamJeom ?? src.hongGamJeom ?? src.red_gamjeom ?? src.redPenalty ?? src.red?.gamJeom;
    const blueRwRaw = src.blueRoundWins ?? src.blueRoundsWon ?? src.chungRoundsWon ?? src.blueRounds ?? src.blue?.roundsWon;
    const redRwRaw = src.redRoundWins ?? src.redRoundsWon ?? src.hongRoundsWon ?? src.redRounds ?? src.red?.roundsWon;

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

    let winner: 'blue' | 'red' | 'tie' | null = null;
    const winnerRaw = String(src.matchWinner ?? src.winner ?? src.winnerSide ?? src.Winner ?? "").trim().toLowerCase();
    if (winnerRaw === "blue" || winnerRaw === "chung" || winnerRaw === "b" || winnerRaw === "1") winner = "blue";
    else if (winnerRaw === "red" || winnerRaw === "hong" || winnerRaw === "r" || winnerRaw === "2") winner = "red";
    else if (winnerRaw === "tie" || winnerRaw === "draw") winner = "tie";

    return {
      boutNumber: boutRaw !== undefined && boutRaw !== null && String(boutRaw).trim() !== "" ? String(boutRaw).trim() : undefined,
      internalId: src.internalId ? String(src.internalId).trim() : undefined,
      phase: src.phase ? String(src.phase).trim() : undefined,
      round: roundRaw,
      timer: typeof timerRaw === "string" ? timerRaw.trim() : timerRaw,
      eventType: eventTypeRaw,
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

  function formatBoutForWaychamp(b: any, ringNumber: number, statusLabel: string, extra?: { winner?: string; winType?: string }) {
    const letter = ringNumber >= 1 && ringNumber <= 26 ? String.fromCharCode(64 + ringNumber) : String(ringNumber);
    return {
      matchNumber: String(b.bout ?? ""),
      boutNumber: String(b.bout ?? ""),
      mat: letter,
      ring: ringNumber,
      status: statusLabel,
      category: String(b.category ?? ""),
      stage: String(b.stage ?? ""),
      eventName: waychampState.eventName,
      eventDate: waychampState.eventDate,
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

  function buildRingBoutsList(ringNumber: number, includeQueue = true) {
    const ringObj = waychampState.rings.find((r: any) => Number(r.ringNumber) === ringNumber);
    const bouts: any[] = [];
    const seenBoutKeys = new Set<string>();

    const pushUnique = (b: any, statusLabel: string) => {
      if (!b || !b.bout) return;
      const key = `${ringNumber}_${String(b.bout).trim().toUpperCase()}`;
      if (seenBoutKeys.has(key)) return;
      seenBoutKeys.add(key);
      bouts.push(formatBoutForWaychamp(b, ringNumber, statusLabel));
    };

    if (ringObj) {
      pushUnique(ringObj.currentBout, "LIVE");
      pushUnique(ringObj.onDeck, "ON_DECK");
      pushUnique(ringObj.inTheHole, "IN_THE_HOLE");
    }

    if (includeQueue && Array.isArray(waychampState.boutQueue)) {
      for (const qb of waychampState.boutQueue) {
        if (Number(qb.ring) === ringNumber) {
          pushUnique(qb, "QUEUED");
        }
      }
    }

    return { ringObj, bouts };
  }

  function formatRingForWaychamp(ringObj: any, mat: string, ringNumber: number, includeAllMats = false) {
    const { bouts } = buildRingBoutsList(ringNumber, true);

    const payload: Record<string, any> = {
      status: "ok",
      connected: true,
      supplier: "Waychamp",
      system: "MY-TKD",
      eventName: waychampState.eventName,
      eventDate: waychampState.eventDate,
      mat,
      ringNumber,
      currentMatch: bouts[0] || null,
      matches: bouts,
      timestamp: new Date().toISOString(),
    };

    if (includeAllMats) {
      payload.mats = waychampState.rings.map((r: any) => {
        const rNum = Number(r.ringNumber) || 1;
        const rLetter = rNum >= 1 && rNum <= 26 ? String.fromCharCode(64 + rNum) : String(rNum);
        const list = buildRingBoutsList(rNum, true).bouts;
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

  function getSafeBaseUrl(req: express.Request): string {
    const rawHost = String(req.get("x-forwarded-host") || req.get("host") || "localhost:3000").split(",")[0].trim();
    const safeHost = /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost) ? rawHost : "localhost:3000";
    const rawProto = String(req.get("x-forwarded-proto") || req.protocol || "https").split(",")[0].trim().toLowerCase();
    const safeProto = rawProto === "http" ? "http" : "https";
    return `${safeProto}://${safeHost}`;
  }

  function buildWaychampOpenApiSpec(baseUrl: string) {
    const authConfigured = Boolean(process.env.WAYCHAMP_API_KEY?.trim());
    return {
      openapi: "3.0.3",
      info: {
        title: "MY-TKD ↔ Waychamp PSS / OVR Integration API",
        version: "1.1.0",
        description:
          "REST API for linking Waychamp PSS / OVR desktop software with the MY-TKD Tournament Management System. Supports pulling court/mat schedules & active bouts (GET) and pushing live match scores, actions, and final winners (POST).",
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
          get: {
            summary: "Waychamp PSS Event Listener — Ping Check",
            description: "Official Waychamp PSS health check. Returns HTTP 200 when Available (503 when disabled in Admin Settings).",
            responses: { "200": { description: "Available" }, "503": { description: "Disabled" } },
          },
        },
        "/events-listener/new-match-configured": {
          post: {
            summary: "Waychamp PSS Event Listener — New Match Configured",
            description: "Receives official MatchConfiguration JSON when a new match is configured on Waychamp PSS. Supports optional ?mat=A or path prefix /ring/1/events-listener/new-match-configured.",
            responses: { "200": { description: "Match configuration received" } },
          },
        },
        "/events-listener/new-match-event": {
          post: {
            summary: "Waychamp PSS Event Listener — New Match Event",
            description: "Receives official PSS Event JSON (bluePoints, redPoints, bluePenalties, redPenalties, blueRoundWins, redRoundWins, eventType, matchWinner, matchFinalDecision, hit levels, timestamps).",
            responses: { "200": { description: "Match event received" } },
          },
        },
        "/api/waychamp/health": {
          get: {
            summary: "Health & Connection Check",
            description: "Verify connectivity, active event metadata, and integration status.",
            responses: {
              "200": {
                description: "Connected",
              },
            },
          },
        },
        "/api/waychamp/ovr": {
          get: {
            summary: "OVR Pull — Get Active & Queued Bouts for a Mat",
            description: "Use in Waychamp Setting → Network → OVR URL. Returns LIVE, ON_DECK, IN_THE_HOLE, and QUEUED bouts for the requested mat (?mat=A or ?ring=1).",
            parameters: [
              { name: "mat", in: "query", required: false, schema: { type: "string", example: "A" }, description: "Court/Mat letter (A-Z) or Ring number (1-26)." },
              { name: "ring", in: "query", required: false, schema: { type: "integer", example: 1 }, description: "Alternative numeric ring filter." },
            ],
            responses: {
              "200": { description: "Active bout and upcoming matches for the mat" },
              "503": { description: "Waychamp integration is currently toggled OFF in Admin Settings" },
            },
          },
          post: {
            summary: "OVR Push — Post Live Match State / Result to OVR Endpoint",
            description: "Accepts match score or result payload on the OVR URL and returns the refreshed bout list for the mat.",
            responses: {
              "200": { description: "State recorded and refreshed ring payload returned" },
            },
          },
        },
        "/api/waychamp/schedule": {
          get: {
            summary: "Get Full Event Bout Schedule",
            description: "Returns all live, queued, and optionally completed bouts across all mats or filtered by ?mat=A / ?ring=1 / ?status=LIVE|QUEUED|COMPLETED|ALL.",
            parameters: [
              { name: "mat", in: "query", required: false, schema: { type: "string", example: "A" } },
              { name: "ring", in: "query", required: false, schema: { type: "integer", example: 1 } },
              { name: "status", in: "query", required: false, schema: { type: "string", enum: ["ACTIVE", "LIVE", "QUEUED", "COMPLETED", "ALL"] } },
            ],
            responses: {
              "200": { description: "Full bout schedule" },
            },
          },
        },
        "/api/waychamp/match-action": {
          post: {
            summary: "HTTP Match Action — Push Live Scores, Rounds & Match Events",
            description: "Use in Waychamp HTTP Match Action URL. Receives real-time score updates, Gam-Jeom penalties, round counters, and winner results.",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      mat: { type: "string", example: "A" },
                      boutNumber: { type: "string", example: "A01" },
                      action: { type: "string", example: "SCORE_UPDATE" },
                      round: { type: "integer", example: 2 },
                      blueScore: { type: "number", example: 12 },
                      redScore: { type: "number", example: 8 },
                      blueGamJeom: { type: "integer", example: 1 },
                      redGamJeom: { type: "integer", example: 2 },
                      blueRoundsWon: { type: "integer", example: 1 },
                      redRoundsWon: { type: "integer", example: 0 },
                      winner: { type: "string", enum: ["blue", "red"], nullable: true },
                      winType: { type: "string", example: "PTF" },
                      eventName: { type: "string" },
                      eventDate: { type: "string", example: "2026-12-15" },
                    },
                  },
                },
              },
            },
            responses: {
              "200": { description: "Action received" },
            },
          },
        },
        "/api/waychamp/result": {
          post: {
            summary: "Submit Final Match Winner Result",
            description: "Dedicated endpoint to submit a completed bout winner (Blue/Red) and win decision code (PTF, PTG, RSC, SUP, WDR, DSQ).",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["winner"],
                    properties: {
                      mat: { type: "string", example: "A" },
                      ring: { type: "integer", example: 1 },
                      boutNumber: { type: "string", example: "A01" },
                      winner: { type: "string", enum: ["blue", "red"], example: "blue" },
                      winType: { type: "string", example: "PTF" },
                      blueScore: { type: "number", example: 14 },
                      redScore: { type: "number", example: 9 },
                      eventName: { type: "string" },
                      eventDate: { type: "string" },
                    },
                  },
                },
              },
            },
            responses: {
              "200": { description: "Winner queued / applied" },
            },
          },
        },
      },
    };
  }

  // Optional API Key Guard for external Waychamp supplier endpoints (when WAYCHAMP_API_KEY env var is set)
  function verifyWaychampApiKey(req: express.Request, res: express.Response): boolean {
    const expectedKey = process.env.WAYCHAMP_API_KEY?.trim();
    if (!expectedKey) return true; // Open on local/mat LAN when no API key is configured

    const headerKey = String(req.get("x-api-key") || "").trim();
    const authHeader = String(req.get("authorization") || "").trim();
    const bearerKey = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
    const queryKey = typeof req.query?.apiKey === "string" ? req.query.apiKey.trim() : "";
    const provided = headerKey || bearerKey || queryKey;

    if (!provided) {
      res.status(401).json({
        status: "unauthorized",
        message: "Missing Waychamp API key. Provide X-API-Key or Authorization: Bearer <key>.",
      });
      return false;
    }

    const a = Buffer.from(provided);
    const b = Buffer.from(expectedKey);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(403).json({
        status: "forbidden",
        message: "Invalid Waychamp API key.",
      });
      return false;
    }
    return true;
  }

  // Permissive CORS for Waychamp desktop PSS client on mat laptops
  app.use("/api/waychamp", (req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, X-Requested-With, Accept");
    if (req.method === "OPTIONS") {
      return res.sendStatus(200);
    }
    next();
  });

  // Public API Overview / Discovery for Waychamp Supplier
  app.get(["/api/waychamp", "/api/waychamp/health"], (req, res) => {
    const baseUrl = getSafeBaseUrl(req);
    return res.json({
      status: "ok",
      connected: true,
      system: "MY-TKD",
      supplier: "Waychamp",
      enabled: waychampState.enabled,
      autoApplyWinner: waychampState.autoApplyWinner,
      authRequired: Boolean(process.env.WAYCHAMP_API_KEY?.trim()),
      eventName: waychampState.eventName,
      eventDate: waychampState.eventDate,
      syncedRingCount: waychampState.rings.length,
      queueCount: waychampState.boutQueue.length,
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
  });

  // Machine-readable OpenAPI 3.0.3 JSON Spec for Waychamp Supplier
  app.get(["/api/waychamp/openapi.json", "/api/waychamp/spec"], (req, res) => {
    const baseUrl = getSafeBaseUrl(req);
    return res.json(buildWaychampOpenApiSpec(baseUrl));
  });

  // Human-readable HTML Developer API Docs page for Waychamp Supplier
  app.get("/api/waychamp/docs", (req, res) => {
    const baseUrl = getSafeBaseUrl(req);
    const authRequired = Boolean(process.env.WAYCHAMP_API_KEY?.trim());
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>MY-TKD Waychamp PSS / OVR API Documentation</title>
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background:#0f172a; color:#e2e8f0; margin:0; padding:32px 20px; line-height:1.55; }
    .wrap { max-width:960px; margin:0 auto; }
    h1 { color:#fff; margin:0 0 6px; font-size:26px; }
    h2 { color:#38bdf8; margin-top:28px; font-size:18px; border-bottom:1px solid #1e293b; padding-bottom:6px; }
    .badge { display:inline-block; padding:3px 10px; border-radius:999px; font-size:12px; font-weight:700; background:#1e293b; color:#38bdf8; margin-right:6px; }
    .card { background:#1e293b; border:1px solid #334155; border-radius:12px; padding:16px; margin:12px 0; }
    .method { display:inline-block; padding:2px 8px; border-radius:6px; font-size:12px; font-weight:800; margin-right:8px; }
    .get { background:#0284c7; color:#fff; }
    .post { background:#059669; color:#fff; }
    code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:13px; }
    pre { background:#020617; border:1px solid #1e293b; border-radius:8px; padding:12px; overflow-x:auto; color:#a5f3fc; }
    a { color:#38bdf8; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="badge">MY-TKD Tournament System</div>
    <div class="badge">Waychamp PSS / OVR API v1.1</div>
    <div class="badge">${authRequired ? "Auth: X-API-Key / Bearer Required" : "Auth: Open (Optional X-API-Key)"}</div>
    <h1>MY-TKD &harr; Waychamp Integration API</h1>
    <p>Base URL: <code>${baseUrl}</code> &bull; OpenAPI 3.0 Spec: <a href="${baseUrl}/api/waychamp/openapi.json">${baseUrl}/api/waychamp/openapi.json</a></p>

    <h2>0. Official Waychamp PSS Event Listener Endpoints (PDF Spec)</h2>
    <div class="card">
      <div><span class="method get">GET</span><code>${baseUrl}/events-listener/ping</code></div>
      <p>Health check — returns HTTP <code>200</code> when Available.</p>
      <div style="margin-top:8px;"><span class="method post">POST</span><code>${baseUrl}/events-listener/new-match-configured</code></div>
      <p>Receives MatchConfiguration JSON (<code>internalId</code>, <code>matchNumber</code>, <code>phase</code>, <code>category</code>, <code>blueAthlete</code>, <code>redAthlete</code>, <code>roundsConfig</code>, <code>differencialScore</code>, <code>maxAllowedGamJeoms</code>, <code>paraTkdMatch</code>).</p>
      <div style="margin-top:8px;"><span class="method post">POST</span><code>${baseUrl}/events-listener/new-match-event</code></div>
      <p>Receives PSS Event JSON (<code>matchNumber</code>, <code>roundNumber</code>, <code>roundTimestampStr</code>, <code>eventType</code>, <code>bluePoints</code>, <code>redPoints</code>, <code>bluePenalties</code>, <code>redPenalties</code>, <code>blueRoundWins</code>, <code>redRoundWins</code>, <code>matchWinner</code>, <code>matchFinalDecision</code>).</p>
      <p><strong>Multi-ring tip:</strong> append <code>?mat=A</code> (or use <code>/events-listener/A/...</code> / <code>/ring/1/events-listener/...</code>). If omitted, MY-TKD auto-matches by <code>matchNumber</code>.</p>
    </div>

    <h2>1. Health &amp; Discovery</h2>
    <div class="card">
      <div><span class="method get">GET</span><code>${baseUrl}/api/waychamp/health</code></div>
      <p>Returns connection status, current active event name/date, ring count, and endpoint URLs.</p>
    </div>

    <h2>2. OVR Endpoint (Waychamp Setting &rarr; Network &rarr; OVR URL)</h2>
    <div class="card">
      <div><span class="method get">GET</span><span class="method post">POST</span><code>${baseUrl}/api/waychamp/ovr?mat=A</code></div>
      <p>Mat Mapping: <code>A</code>=Ring 1, <code>B</code>=Ring 2, <code>C</code>=Ring 3, etc. (also supports <code>?ring=1</code> or <code>/api/waychamp/ovr/A</code>).</p>
      <pre>{
  "status": "ok",
  "connected": true,
  "supplier": "Waychamp",
  "system": "MY-TKD",
  "mat": "A",
  "ringNumber": 1,
  "currentMatch": {
    "matchNumber": "A01",
    "boutNumber": "A01",
    "mat": "A",
    "ring": 1,
    "status": "LIVE",
    "category": "Junior Male -55kg",
    "blueName": "ATHLETE ONE",
    "blueClub": "CLUB A",
    "redName": "ATHLETE TWO",
    "redClub": "CLUB B"
  },
  "matches": [ ... ]
}</pre>
    </div>

    <h2>3. Full Schedule / Bout Queue</h2>
    <div class="card">
      <div><span class="method get">GET</span><code>${baseUrl}/api/waychamp/schedule?mat=A&amp;status=ACTIVE</code></div>
      <p>Returns all active and queued bouts. Filter by <code>mat</code>, <code>ring</code>, or <code>status</code> (<code>ACTIVE</code>, <code>LIVE</code>, <code>QUEUED</code>, <code>COMPLETED</code>, <code>ALL</code>). Alias: <code>/api/waychamp/bouts</code>.</p>
    </div>

    <h2>4. HTTP Match Action (Live Score &amp; Round Updates)</h2>
    <div class="card">
      <div><span class="method post">POST</span><code>${baseUrl}/api/waychamp/match-action</code></div>
      <pre>{
  "mat": "A",
  "boutNumber": "A01",
  "action": "SCORE_UPDATE",
  "round": 2,
  "blueScore": 12,
  "redScore": 8,
  "blueGamJeom": 1,
  "redGamJeom": 0,
  "blueRoundsWon": 1,
  "redRoundsWon": 0
}</pre>
    </div>

    <h2>5. Submit Final Winner Result</h2>
    <div class="card">
      <div><span class="method post">POST</span><code>${baseUrl}/api/waychamp/result</code></div>
      <pre>{
  "mat": "A",
  "boutNumber": "A01",
  "winner": "blue",
  "winType": "PTF",
  "blueScore": 14,
  "redScore": 9,
  "eventName": "Event Name",
  "eventDate": "2026-12-15"
}</pre>
      <p>Supported <code>winner</code> values: <code>blue</code> / <code>chung</code> / <code>red</code> / <code>hong</code> / <code>tie</code>. Supported <code>winType</code>: <code>RSC</code>, <code>PTF</code>, <code>PTG</code>, <code>GDP</code>, <code>SUP</code>, <code>WDR</code>, <code>DSQ</code>, <code>PUN</code>.</p>
    </div>
  </div>
</body>
</html>`;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.send(html);
  });

  // Frontend -> Server: sync current tournament rings, boutQueue & matchHistory so Waychamp can pull them
  app.post("/api/waychamp/sync-rings", (req, res) => {
    const { eventName, eventDate, rings, boutQueue, matchHistory } = req.body || {};
    waychampState.eventName = String(eventName ?? "");
    waychampState.eventDate = String(eventDate ?? "");
    waychampState.rings = Array.isArray(rings) ? rings : [];
    if (Array.isArray(boutQueue)) {
      waychampState.boutQueue = boutQueue;
    }
    if (Array.isArray(matchHistory)) {
      waychampState.matchHistory = matchHistory;
    }
    waychampState.lastSyncedAt = new Date().toISOString();
    return res.json({
      status: "ok",
      syncedRingCount: waychampState.rings.length,
      syncedQueueCount: waychampState.boutQueue.length,
      lastSyncedAt: waychampState.lastSyncedAt,
    });
  });

  // Frontend -> Server: toggle Waychamp integration ON / OFF & Auto-Apply Winner option
  app.post("/api/waychamp/toggle", (req, res) => {
    const { enabled, autoApplyWinner } = req.body || {};
    if (enabled !== undefined) {
      waychampState.enabled = Boolean(enabled);
      if (waychampState.enabled && autoApplyWinner === undefined) {
        waychampState.autoApplyWinner = true;
      }
    }
    if (autoApplyWinner !== undefined) {
      waychampState.autoApplyWinner = Boolean(autoApplyWinner);
    }
    return res.json({
      status: "ok",
      enabled: waychampState.enabled,
      autoApplyWinner: waychampState.autoApplyWinner,
    });
  });

  // Frontend -> Server: inspect Waychamp connection status, logs, and pending results
  app.get("/api/waychamp/status", (_req, res) => {
    return res.json({
      status: "ok",
      enabled: waychampState.enabled,
      autoApplyWinner: waychampState.autoApplyWinner,
      authRequired: Boolean(process.env.WAYCHAMP_API_KEY?.trim()),
      eventName: waychampState.eventName,
      eventDate: waychampState.eventDate,
      syncedRingCount: waychampState.rings.length,
      syncedQueueCount: waychampState.boutQueue.length,
      lastSyncedAt: waychampState.lastSyncedAt,
      liveMatStatus: waychampState.liveMatStatus,
      incomingLogs: waychampState.incomingLogs,
      pendingResults: waychampState.pendingResults,
      pendingPoomsaeResults: waychampState.pendingPoomsaeResults,
    });
  });

  app.post("/api/waychamp/clear-logs", (_req, res) => {
    waychampState.incomingLogs = [];
    waychampState.pendingResults = [];
    waychampState.pendingPoomsaeResults = [];
    return res.json({ status: "ok" });
  });

  app.post("/api/waychamp/ack-result", (req, res) => {
    const { id, ids } = req.body || {};
    const toRemove = new Set<string>();
    if (id) toRemove.add(String(id));
    if (Array.isArray(ids)) ids.forEach((x) => toRemove.add(String(x)));
    waychampState.pendingResults = waychampState.pendingResults.filter((r) => !toRemove.has(r.id));
    return res.json({ status: "ok" });
  });

  app.post("/api/waychamp/ack-poomsae-result", (req, res) => {
    const { id, ids } = req.body || {};
    const toRemove = new Set<string>();
    if (id) toRemove.add(String(id));
    if (Array.isArray(ids)) ids.forEach((x) => toRemove.add(String(x)));
    waychampState.pendingPoomsaeResults = waychampState.pendingPoomsaeResults.filter((r) => !toRemove.has(r.id));
    return res.json({ status: "ok" });
  });

  // Official Waychamp Poomsae V1.3 Endpoints (/venue-management/* & /api/waychamp/poomsae/*)
  app.use(["/venue-management", "/api/waychamp/poomsae"], (req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, X-Requested-With, Accept");
    if (req.method === "OPTIONS") return res.sendStatus(200);
    next();
  });

  const handleWaychampPoomsaePing = (req: express.Request, res: express.Response) => {
    if (!verifyWaychampApiKey(req, res)) return;
    if (!waychampState.enabled) {
      return res.status(503).json({ status: "Unavailable", available: false, message: "Waychamp Poomsae integration is currently turned OFF by admin." });
    }
    const nowIso = new Date().toISOString();
    waychampState.incomingLogs.unshift({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: nowIso,
      endpoint: "ovr",
      method: req.method,
      path: req.originalUrl,
      query: req.query as Record<string, any>,
      mat: "POOMSAE",
      body: {},
      summary: "Poomsae V1.3 PING → Available (200)",
    });
    if (waychampState.incomingLogs.length > 50) waychampState.incomingLogs.length = 50;
    return res.json({ status: "Available", available: true, service: "MY-TKD Waychamp Poomsae V1.3", timestamp: nowIso });
  };

  const collectPoomsaeBoutsForRing = (ringNumber: number) => {
    const ringObj = waychampState.rings.find((r: any) => Number(r.ringNumber) === ringNumber);
    const list: any[] = [];
    const seen = new Set<string>();
    const push = (b: any) => {
      if (!b || !b.bout) return;
      const key = `${ringNumber}_${String(b.bout).trim().toUpperCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push(b);
    };
    if (ringObj) {
      push(ringObj.currentBout);
      push(ringObj.onDeck);
      push(ringObj.inTheHole);
    }
    for (const qb of waychampState.boutQueue) {
      if (Number(qb.ring) === ringNumber) push(qb);
    }
    return list;
  };

  const inferPoomsaePhase = (stageStr: string, catStr: string) => {
    const s = stageStr.trim();
    if (s) return s;
    if (/\bSEMI[\s-]*FINAL/i.test(catStr)) return "Semi-Final";
    if (/\bQUARTER[\s-]*FINAL/i.test(catStr)) return "Quarter-Final";
    if (/\bFINAL\b/i.test(catStr)) return "Final";
    return "Preliminary";
  };
  const inferPoomsaeGender = (catStr: string) =>
    /\b(FEMALE|GIRL|GIRLS|WOMAN|WOMEN|LADIES)\b/i.test(catStr) ? "FEMALE" : "MALE";

  app.get(
    [
      "/venue-management",
      "/venue-management/ping",
      "/venue-management/Ping",
      "/api/waychamp/poomsae",
      "/api/waychamp/poomsae/ping",
      "/api/waychamp/poomsae/Ping",
      "/api/waychamp/poomsae/venue-management",
      "/api/waychamp/poomsae/venue-management/ping",
      "/api/waychamp/poomsae/venue-management/Ping",
    ],
    handleWaychampPoomsaePing
  );

  app.get(
    [
      "/venue-management/:ring/match-dp",
      "/api/waychamp/poomsae/:ring/match-dp",
      "/api/waychamp/poomsae/venue-management/:ring/match-dp",
    ],
    (req, res) => {
      if (!verifyWaychampApiKey(req, res)) return;
      if (!waychampState.enabled) return res.status(503).json({ status: "Unavailable", available: false });
      const { mat, ringNumber } = resolveVenueMatAndRing(req.params.ring);
      const soloBouts = collectPoomsaeBoutsForRing(ringNumber).filter((b) => {
        const cat = String(b.category || "");
        const hasRed = Boolean(String(b.red_name || "").trim());
        return Boolean(b.is_poomsae_solo) || (!hasRed && /POOMSAE/i.test(cat)) || (!hasRed && !/KYORUGI|SPARRING/i.test(cat));
      });
      return res.json(
        soloBouts.map((b, idx) => {
          const cat = String(b.category || "").trim();
          return {
            Arena: mat,
            ArenaNumber: String(b.bout || "").trim(),
            Phase: inferPoomsaePhase(String(b.stage || ""), cat),
            OrderOfEntry: idx + 1,
            Status: "Waiting",
            AthleteId: "",
            IdCard: "",
            AthleteName: String(b.blue_name || "").trim(),
            Gender: inferPoomsaeGender(cat),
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
        })
      );
    }
  );

  app.get(
    [
      "/venue-management/:ring/match-sp",
      "/api/waychamp/poomsae/:ring/match-sp",
      "/api/waychamp/poomsae/venue-management/:ring/match-sp",
    ],
    (req, res) => {
      if (!verifyWaychampApiKey(req, res)) return;
      if (!waychampState.enabled) return res.status(503).json({ status: "Unavailable", available: false });
      const { mat, ringNumber } = resolveVenueMatAndRing(req.params.ring);
      const pairBouts = collectPoomsaeBoutsForRing(ringNumber).filter((b) => {
        const cat = String(b.category || "");
        return !b.is_poomsae_solo && Boolean(String(b.blue_name || "").trim()) && Boolean(String(b.red_name || "").trim()) && /POOMSAE/i.test(cat);
      });
      return res.json(
        pairBouts.map((b, idx) => {
          const cat = String(b.category || "").trim();
          return {
            Arena: mat,
            ArenaNumber: String(b.bout || "").trim(),
            Phase: inferPoomsaePhase(String(b.stage || ""), cat),
            OrderOfEntry: idx + 1,
            Status: "Waiting",
            BlueAthleteId: "",
            BlueIdCard: "",
            BlueAthleteName: String(b.blue_name || "").trim(),
            BlueGender: inferPoomsaeGender(cat),
            BlueCompany: String(b.blue_club || "").trim(),
            BlueNationality: "",
            BlueLevelOrGroup: cat,
            BlueProjectName: String(b.poomsae1 || b.projectName || "").trim(),
            BlueTotalGrade: "",
            BlueRank: "",
            RedAthleteId: "",
            RedIdCard: "",
            RedAthleteName: String(b.red_name || "").trim(),
            RedGender: inferPoomsaeGender(cat),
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
        })
      );
    }
  );

  const handlePoomsaeResultPost = (mode: "dp" | "sp") => (req: express.Request, res: express.Response) => {
    if (!verifyWaychampApiKey(req, res)) return;
    if (!waychampState.enabled) return res.status(503).json({ status: "Unavailable", available: false });
    const { mat, ringNumber } = resolveVenueMatAndRing(req.params.ring);
    const rawItems = Array.isArray(req.body) ? req.body : (req.body && typeof req.body === "object" && Object.keys(req.body).length > 0 ? [req.body] : []);
    const boundedItems = rawItems.slice(0, 50);
    const nowIso = new Date().toISOString();
    const s = (v: any, max = 120) => (v === undefined || v === null ? "" : String(v).trim().slice(0, max));

    for (const item of boundedItems) {
      if (!item || typeof item !== "object") continue;
      const boutNumber = s(item.ArenaNumber || item.matchNumber || item.boutNumber, 40);
      if (!boutNumber) continue;
      const winnerRaw = s(item.WinnerColor || item.winnerColor || item.winner, 16).toUpperCase();
      const entry =
        mode === "sp"
          ? {
              id: `pm_sp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              receivedAt: nowIso,
              mode: "sp",
              mat,
              ringNumber,
              boutNumber,
              phase: s(item.Phase, 40),
              status: s(item.Status, 40),
              category: s(item.BlueLevelOrGroup || item.RedLevelOrGroup || item.LevelOrGroup, 140),
              blueName: s(item.BlueAthleteName, 100),
              blueCompany: s(item.BlueCompany, 80),
              blueRank: s(item.BlueRank, 20),
              blueTotalGrade: s(item.BlueTotalGrade, 20),
              blueAccuracy: s(item.BlueAccuracy, 20),
              blueExpressive: s(item.BlueExpressive, 20),
              blueAccuracyList: s(item.BlueAccuracyList, 100),
              blueExpressiveList: s(item.BlueExpressiveList, 100),
              blueProjectName: s(item.BlueProjectName, 80),
              redName: s(item.RedAthleteName, 100),
              redCompany: s(item.RedCompany, 80),
              redRank: s(item.RedRank, 20),
              redTotalGrade: s(item.RedTotalGrade, 20),
              redAccuracy: s(item.RedAccuracy, 20),
              redExpressive: s(item.RedExpressive, 20),
              redAccuracyList: s(item.RedAccuracyList, 100),
              redExpressiveList: s(item.RedExpressiveList, 100),
              redProjectName: s(item.RedProjectName, 80),
              winnerColor: winnerRaw === "BLUE" || winnerRaw === "RED" ? winnerRaw : "",
              eventName: waychampState.eventName,
              eventDate: waychampState.eventDate,
            }
          : {
              id: `pm_dp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              receivedAt: nowIso,
              mode: "dp",
              mat,
              ringNumber,
              boutNumber,
              phase: s(item.Phase, 40),
              status: s(item.Status, 40),
              category: s(item.LevelOrGroup, 140),
              projectName: s(item.ProjectName, 80),
              athleteName: s(item.AthleteName, 100),
              company: s(item.Company, 80),
              rank: s(item.Rank, 20),
              totalGrade: s(item.TotalGrade, 20),
              accuracy: s(item.Accuracy, 20),
              expressive: s(item.Expressive, 20),
              accuracyList: s(item.AccuracyList, 100),
              expressiveList: s(item.ExpressiveList, 100),
              eventName: waychampState.eventName,
              eventDate: waychampState.eventDate,
            };
      waychampState.pendingPoomsaeResults = waychampState.pendingPoomsaeResults.filter(
        (r) => !(r.mode === entry.mode && r.mat === entry.mat && r.boutNumber === entry.boutNumber)
      );
      waychampState.pendingPoomsaeResults.unshift(entry);
    }
    if (waychampState.pendingPoomsaeResults.length > 30) waychampState.pendingPoomsaeResults.length = 30;
    waychampState.incomingLogs.unshift({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: nowIso,
      endpoint: "ovr",
      method: req.method,
      path: req.originalUrl,
      query: req.query as Record<string, any>,
      mat,
      body: boundedItems,
      summary: `Poomsae ${mode.toUpperCase()} Results Mat ${mat} (Ring ${ringNumber}) → ${boundedItems.length} item(s)`,
    });
    if (waychampState.incomingLogs.length > 50) waychampState.incomingLogs.length = 50;
    return res.json({ status: "ok", received: true, mode, count: boundedItems.length, mat, ringNumber, timestamp: nowIso });
  };

  app.post(
    [
      "/venue-management/:ring/match-result-dp",
      "/api/waychamp/poomsae/:ring/match-result-dp",
      "/api/waychamp/poomsae/venue-management/:ring/match-result-dp",
    ],
    handlePoomsaeResultPost("dp")
  );
  app.post(
    [
      "/venue-management/:ring/match-result-sp",
      "/api/waychamp/poomsae/:ring/match-result-sp",
      "/api/waychamp/poomsae/venue-management/:ring/match-result-sp",
    ],
    handlePoomsaeResultPost("sp")
  );

  function recordIncomingWaychampUpdate(
    req: express.Request,
    endpoint: 'ovr' | 'match-action' | 'result' | 'events-listener',
    mat: string,
    ringNumber: number,
    parsed: ParsedWaychampPayload
  ) {
    const nowIso = new Date().toISOString();
    const prev = waychampState.liveMatStatus[mat];
    const ringObj = waychampState.rings.find((r: any) => Number(r.ringNumber) === ringNumber);
    const resolvedBout = parsed.boutNumber ?? prev?.boutNumber ?? (ringObj?.currentBout?.bout ? String(ringObj.currentBout.bout) : undefined);

    waychampState.liveMatStatus[mat] = {
      mat,
      ringNumber,
      connected: true,
      lastSeenAt: nowIso,
      lastAction:
        endpoint === "ovr" && req.method === "GET"
          ? "OVR Poll / Connection Check"
          : (parsed.action || (endpoint === "result" ? "Match Result" : `HTTP Match Action (${req.method})`)),
      eventType: parsed.eventType ?? prev?.eventType,
      boutNumber: resolvedBout,
      internalId: parsed.internalId ?? prev?.internalId,
      phase: parsed.phase ?? prev?.phase,
      round: parsed.round ?? prev?.round,
      timer: parsed.timer ?? prev?.timer,
      blueName: parsed.blueName ?? prev?.blueName,
      redName: parsed.redName ?? prev?.redName,
      blueScore: parsed.blueScore ?? prev?.blueScore,
      redScore: parsed.redScore ?? prev?.redScore,
      blueGamJeom: parsed.blueGamJeom ?? prev?.blueGamJeom,
      redGamJeom: parsed.redGamJeom ?? prev?.redGamJeom,
      blueRoundsWon: parsed.blueRoundsWon ?? prev?.blueRoundsWon,
      redRoundsWon: parsed.redRoundsWon ?? prev?.redRoundsWon,
      blueBodyLevel: parsed.blueBodyLevel ?? prev?.blueBodyLevel,
      blueHeadLevel: parsed.blueHeadLevel ?? prev?.blueHeadLevel,
      bluePunchLevel: parsed.bluePunchLevel ?? prev?.bluePunchLevel,
      redBodyLevel: parsed.redBodyLevel ?? prev?.redBodyLevel,
      redHeadLevel: parsed.redHeadLevel ?? prev?.redHeadLevel,
      redPunchLevel: parsed.redPunchLevel ?? prev?.redPunchLevel,
      winner: parsed.winner ?? (req.method !== "GET" ? null : prev?.winner) ?? null,
      winType: parsed.winType ?? prev?.winType,
      rawPayload: req.method === "GET" ? req.query : req.body,
    };

    const isMatchResult = Boolean(parsed.winner && resolvedBout);
    if (isMatchResult) {
      const alreadyPending = waychampState.pendingResults.some(
        (r) => r.mat === mat && r.boutNumber === resolvedBout && r.winner === parsed.winner
      );
      if (!alreadyPending) {
        waychampState.pendingResults.unshift({
          id: `wc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          receivedAt: nowIso,
          mat,
          ringNumber,
          boutNumber: resolvedBout!,
          winner: parsed.winner!,
          winType: parsed.winType,
          blueScore: parsed.blueScore,
          redScore: parsed.redScore,
          blueGamJeom: parsed.blueGamJeom,
          redGamJeom: parsed.redGamJeom,
          blueRoundsWon: parsed.blueRoundsWon,
          redRoundsWon: parsed.redRoundsWon,
          round: parsed.round,
          eventName: parsed.eventName || waychampState.eventName,
          eventDate: parsed.eventDate || waychampState.eventDate,
          rawPayload: req.method === "GET" ? req.query : req.body,
        });
        if (waychampState.pendingResults.length > 30) {
          waychampState.pendingResults.length = 30;
        }
      }
    }

    waychampState.incomingLogs.unshift({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: nowIso,
      endpoint,
      method: req.method,
      path: req.originalUrl,
      query: req.query as Record<string, any>,
      mat,
      body: req.body,
      summary:
        endpoint === "ovr" && req.method === "GET"
          ? `Mat ${mat} (Ring ${ringNumber}) OVR GET / Connection`
          : `Mat ${mat} (Ring ${ringNumber}) ${parsed.action || endpoint}${resolvedBout ? ` #${resolvedBout}` : ""}${parsed.round !== undefined ? ` R${parsed.round}` : ""}${parsed.winner ? ` — Winner: ${parsed.winner.toUpperCase()}${parsed.winType ? ` (${parsed.winType})` : ""}` : ""}`,
    });
    if (waychampState.incomingLogs.length > 50) {
      waychampState.incomingLogs.length = 50;
    }

    return { nowIso, ringObj, resolvedBout };
  }

  // Waychamp OVR Venue Management endpoints (ping, next-match, matches, result)
  app.all(["/api/waychamp/ovr/ping", "/api/waychamp/ovr/venue-management/ping"], (req, res) => {
    if (!verifyWaychampApiKey(req, res)) return;
    if (!waychampState.enabled) {
      return res.status(503).json({
        status: "Unavailable",
        available: false,
        connected: false,
        message: "Waychamp OVR integration is currently turned OFF by admin.",
      });
    }
    const nowIso = new Date().toISOString();
    waychampState.incomingLogs.unshift({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: nowIso,
      endpoint: "ovr",
      method: req.method,
      path: req.originalUrl,
      query: req.query as Record<string, any>,
      mat: "OVR",
      body: {},
      summary: "OVR Venue Mgmt PING → Available (200)",
    });
    if (waychampState.incomingLogs.length > 50) waychampState.incomingLogs.length = 50;
    return res.json({
      status: "Available",
      available: true,
      connected: true,
      service: "MY-TKD Waychamp OVR Venue Management",
      eventName: waychampState.eventName,
      eventDate: waychampState.eventDate,
      timestamp: nowIso,
    });
  });

  app.all(["/api/waychamp/ovr/venue-management/:mat", "/api/waychamp/ovr/venue-management/:mat/*"], (req, res) => {
    if (!verifyWaychampApiKey(req, res)) return;
    if (!waychampState.enabled) {
      return res.status(503).json({
        status: "disabled",
        connected: false,
        message: "Waychamp OVR integration is currently turned OFF by admin.",
      });
    }
    const rawVenueMat = decodeURIComponent(String(req.params.mat || ""));
    const extraPath = String((req.params as any)[0] || "").replace(/^\/+|\/+$/g, "").toLowerCase();
    const { mat, ringNumber } = resolveVenueMatAndRing(rawVenueMat);

    if (extraPath === "matches" || extraPath === "list" || extraPath === "competition-list" || extraPath === "schedule") {
      const { bouts } = buildRingBoutsList(ringNumber, true);
      const configs = bouts.map((b) =>
        formatMatchConfigurationForWaychamp({
          bout: b.boutNumber,
          category: b.category,
          stage: b.stage,
          blue_name: b.blueName,
          blue_club: b.blueClub,
          red_name: b.redName,
          red_club: b.redClub,
        })
      );
      return res.json(configs);
    }

    if (req.method === "POST" || req.method === "PUT" || extraPath.includes("result")) {
      const parsed = parseWaychampPayload(req.body, req.query);
      const { nowIso, resolvedBout } = recordIncomingWaychampUpdate(req, parsed.winner ? "result" : "ovr", mat, ringNumber, {
        ...parsed,
        action: parsed.winner ? "OVR_MATCH_RESULT" : (extraPath || "OVR_POST"),
      });
      return res.json({
        status: "ok",
        received: true,
        mat,
        ringNumber,
        boutNumber: resolvedBout || null,
        winnerRecorded: Boolean(parsed.winner && resolvedBout),
        timestamp: nowIso,
      });
    }

    const { ringObj, bouts } = buildRingBoutsList(ringNumber, true);
    const selectedSummary = bouts[0] || null;
    const sourceBout =
      (selectedSummary && ringObj?.currentBout && String(ringObj.currentBout.bout) === selectedSummary.boutNumber && ringObj.currentBout) ||
      (selectedSummary && ringObj?.onDeck && String(ringObj.onDeck.bout) === selectedSummary.boutNumber && ringObj.onDeck) ||
      (selectedSummary && ringObj?.inTheHole && String(ringObj.inTheHole.bout) === selectedSummary.boutNumber && ringObj.inTheHole) ||
      (selectedSummary && waychampState.boutQueue.find((q: any) => Number(q.ring) === ringNumber && String(q.bout) === selectedSummary.boutNumber)) ||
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
    waychampState.incomingLogs.unshift({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: nowIso,
      endpoint: "ovr",
      method: req.method,
      path: req.originalUrl,
      query: req.query as Record<string, any>,
      mat,
      body: req.body,
      summary: sourceBout
        ? `OVR Load Match Mat ${mat} (Ring ${ringNumber}, raw "${rawVenueMat}") → #${sourceBout.bout}`
        : `OVR Load Match Mat ${mat} (Ring ${ringNumber}, raw "${rawVenueMat}") → No bout available`,
    });
    if (waychampState.incomingLogs.length > 50) waychampState.incomingLogs.length = 50;

    if (!sourceBout) {
      return res.status(404).json({
        status: "no_match",
        mat,
        ringNumber,
        message: `No active or queued bout found for Mat ${mat} (Ring ${ringNumber}).`,
      });
    }
    waychampState.liveMatStatus[mat] = {
      ...(waychampState.liveMatStatus[mat] || {}),
      mat,
      ringNumber,
      connected: true,
      lastSeenAt: nowIso,
      lastAction: `Loaded Match #${sourceBout.bout} into Waychamp`,
      boutNumber: String(sourceBout.bout),
      blueName: String(sourceBout.blue_name || ""),
      redName: String(sourceBout.red_name || ""),
      winner: waychampState.liveMatStatus[mat]?.winner ?? null,
    };
    return res.json(formatMatchConfigurationForWaychamp(sourceBout));
  });

  // Waychamp OVR Endpoint (handles GET/POST on /api/waychamp/ovr, /ovr/:mat, and sub-paths)
  const handleWaychampOvr = (req: express.Request, res: express.Response) => {
    if (!verifyWaychampApiKey(req, res)) return;
    if (!waychampState.enabled) {
      return res.status(503).json({
        status: "disabled",
        connected: false,
        message: "Waychamp OVR integration is currently turned OFF by admin.",
      });
    }
    const explicitMat = hasExplicitMatParam(req);
    const { mat, ringNumber } = extractMatFromReq(req);
    const parsed = parseWaychampPayload(req.body, req.query);
    const { ringObj } = recordIncomingWaychampUpdate(req, "ovr", mat, ringNumber, parsed);
    if (String(req.query?.format || "").toLowerCase() === "waychamp") {
      const rawBout =
        ringObj?.currentBout ||
        ringObj?.onDeck ||
        ringObj?.inTheHole ||
        waychampState.boutQueue.find((q: any) => Number(q.ring) === ringNumber);
      if (!rawBout) {
        return res.status(404).json({ status: "no_match", mat, ringNumber, message: `No active or queued bout found for Mat ${mat}.` });
      }
      return res.json(formatMatchConfigurationForWaychamp(rawBout));
    }
    return res.json(formatRingForWaychamp(ringObj, mat, ringNumber, !explicitMat));
  };

  app.all("/api/waychamp/ovr", handleWaychampOvr);
  app.all("/api/waychamp/ovr/:mat", handleWaychampOvr);
  app.all("/api/waychamp/ovr/:mat/*", handleWaychampOvr);

  // Full Schedule / Bouts Pull Endpoint for Waychamp Supplier
  const handleWaychampSchedule = (req: express.Request, res: express.Response) => {
    if (!verifyWaychampApiKey(req, res)) return;
    if (!waychampState.enabled) {
      return res.status(503).json({
        status: "disabled",
        connected: false,
        message: "Waychamp OVR integration is currently turned OFF by admin.",
      });
    }
    const explicitMat = hasExplicitMatParam(req);
    const { mat, ringNumber } = extractMatFromReq(req);
    const statusFilter = String(req.query?.status || "ACTIVE").trim().toUpperCase();
    const nowIso = new Date().toISOString();

    let bouts: any[] = [];
    const targetRings = explicitMat
      ? [ringNumber]
      : waychampState.rings.map((r: any) => Number(r.ringNumber)).filter(Boolean);

    if (statusFilter !== "COMPLETED") {
      for (const rNum of targetRings) {
        const list = buildRingBoutsList(rNum, true).bouts;
        bouts.push(...list);
      }
      if (statusFilter !== "ACTIVE" && statusFilter !== "ALL") {
        bouts = bouts.filter((b) => b.status === statusFilter);
      }
    }

    if (statusFilter === "COMPLETED" || statusFilter === "ALL") {
      for (const h of waychampState.matchHistory) {
        const hRing = Number(h.ring) || 1;
        if (explicitMat && hRing !== ringNumber) continue;
        bouts.push(
          formatBoutForWaychamp(h, hRing, "COMPLETED", {
            winner: h.winnerSide || h.winner,
            winType: h.winType,
          })
        );
      }
    }

    waychampState.incomingLogs.unshift({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: nowIso,
      endpoint: "schedule",
      method: req.method,
      path: req.originalUrl,
      query: req.query as Record<string, any>,
      mat: explicitMat ? mat : "ALL",
      body: {},
      summary: `Schedule GET (${explicitMat ? `Mat ${mat}` : "All Mats"}, ${statusFilter}) → ${bouts.length} bouts`,
    });
    if (waychampState.incomingLogs.length > 50) {
      waychampState.incomingLogs.length = 50;
    }

    return res.json({
      status: "ok",
      connected: true,
      supplier: "Waychamp",
      system: "MY-TKD",
      eventName: waychampState.eventName,
      eventDate: waychampState.eventDate,
      mat: explicitMat ? mat : "ALL",
      totalBouts: bouts.length,
      bouts,
      timestamp: nowIso,
    });
  };

  app.get(["/api/waychamp/schedule", "/api/waychamp/bouts"], handleWaychampSchedule);

  // Waychamp HTTP Match Action Endpoint
  const handleWaychampMatchAction = (req: express.Request, res: express.Response) => {
    if (!verifyWaychampApiKey(req, res)) return;
    if (!waychampState.enabled) {
      return res.status(503).json({
        status: "disabled",
        received: false,
        message: "Waychamp HTTP Match Action integration is currently turned OFF by admin.",
      });
    }
    const { mat, ringNumber } = extractMatFromReq(req);
    const parsed = parseWaychampPayload(req.body, req.query);
    const { nowIso, resolvedBout } = recordIncomingWaychampUpdate(req, "match-action", mat, ringNumber, parsed);

    return res.json({
      status: "ok",
      received: true,
      mat,
      ringNumber,
      boutNumber: resolvedBout || null,
      winnerRecorded: Boolean(parsed.winner && resolvedBout),
      timestamp: nowIso,
    });
  };

  app.all("/api/waychamp/match-action", handleWaychampMatchAction);
  app.all("/api/waychamp/match-action/*", handleWaychampMatchAction);

  // Dedicated Match Result Submission Endpoint for Waychamp Supplier
  const handleWaychampResult = (req: express.Request, res: express.Response) => {
    if (!verifyWaychampApiKey(req, res)) return;
    if (!waychampState.enabled) {
      return res.status(503).json({
        status: "disabled",
        received: false,
        message: "Waychamp integration is currently turned OFF by admin.",
      });
    }
    const { mat, ringNumber } = extractMatFromReq(req);
    const parsed = parseWaychampPayload(req.body, req.query);
    if (!parsed.winner) {
      return res.status(400).json({
        status: "error",
        message: "Missing or invalid 'winner'. Expected 'blue' (or 'chung') / 'red' (or 'hong').",
      });
    }
    const { nowIso, resolvedBout } = recordIncomingWaychampUpdate(req, "result", mat, ringNumber, {
      ...parsed,
      action: parsed.action === "update" ? "MATCH_RESULT" : parsed.action,
    });

    return res.json({
      status: "ok",
      received: true,
      mat,
      ringNumber,
      boutNumber: resolvedBout || null,
      winner: parsed.winner,
      winType: parsed.winType || "PTF",
      timestamp: nowIso,
    });
  };

  app.all("/api/waychamp/result", handleWaychampResult);

  // ============================================================================
  // OFFICIAL WAYCHAMP PSS EVENT LISTENER (/events-listener/*)
  // Per "Implementation of Waychamp PSS for Event Listener System Integration"
  // Supports optional multi-ring routing via ?mat=A, /events-listener/A/..., or /ring/1/events-listener/...
  // ============================================================================
  const waychampCorsMiddleware: express.RequestHandler = (req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, X-Requested-With, Accept");
    if (req.method === "OPTIONS") {
      return res.sendStatus(200);
    }
    next();
  };

  app.use(["/events-listener", "/ring/:mat/events-listener"], waychampCorsMiddleware);

  const handleEventsListenerPing = (req: express.Request, res: express.Response) => {
    if (!verifyWaychampApiKey(req, res)) return;
    const nowIso = new Date().toISOString();
    const { mat, ringNumber } = extractMatWithFallback(req);
    if (!waychampState.enabled) {
      return res.status(503).json({
        status: "Unavailable",
        available: false,
        message: "Waychamp Event Listener is currently turned OFF by admin.",
      });
    }
    waychampState.incomingLogs.unshift({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: nowIso,
      endpoint: "events-listener",
      method: req.method,
      path: req.originalUrl,
      query: req.query as Record<string, any>,
      mat,
      body: {},
      summary: `Events Listener PING (Mat ${mat} / Ring ${ringNumber}) → Available (200)`,
    });
    if (waychampState.incomingLogs.length > 50) {
      waychampState.incomingLogs.length = 50;
    }
    return res.status(200).json({
      status: "Available",
      available: true,
      service: "MY-TKD Waychamp PSS Event Listener",
      mat,
      ringNumber,
      timestamp: nowIso,
    });
  };

  const handleEventsListenerNewMatchConfigured = (req: express.Request, res: express.Response) => {
    if (!verifyWaychampApiKey(req, res)) return;
    if (!waychampState.enabled) {
      return res.status(503).json({
        status: "disabled",
        received: false,
        message: "Waychamp Event Listener is currently turned OFF by admin.",
      });
    }
    const parsed = parseWaychampPayload(req.body, req.query);
    const { mat, ringNumber } = extractMatWithFallback(req, parsed.boutNumber);
    const { nowIso, resolvedBout } = recordIncomingWaychampUpdate(req, "events-listener", mat, ringNumber, {
      ...parsed,
      action: "NEW_MATCH_CONFIGURED",
      eventType: "NEW_MATCH_CONFIGURED",
    });
    return res.status(200).json({
      status: "ok",
      received: true,
      event: "new-match-configured",
      mat,
      ringNumber,
      matchNumber: resolvedBout || null,
      internalId: parsed.internalId || null,
      timestamp: nowIso,
    });
  };

  const handleEventsListenerNewMatchEvent = (req: express.Request, res: express.Response) => {
    if (!verifyWaychampApiKey(req, res)) return;
    if (!waychampState.enabled) {
      return res.status(503).json({
        status: "disabled",
        received: false,
        message: "Waychamp Event Listener is currently turned OFF by admin.",
      });
    }
    const parsed = parseWaychampPayload(req.body, req.query);
    const { mat, ringNumber } = extractMatWithFallback(req, parsed.boutNumber);
    const { nowIso, resolvedBout } = recordIncomingWaychampUpdate(req, "events-listener", mat, ringNumber, {
      ...parsed,
      action: parsed.eventType || parsed.action || "MATCH_EVENT",
    });
    return res.status(200).json({
      status: "ok",
      received: true,
      event: "new-match-event",
      mat,
      ringNumber,
      matchNumber: resolvedBout || null,
      roundNumber: parsed.round ?? null,
      eventType: parsed.eventType || parsed.action || null,
      winnerRecorded: Boolean(parsed.winner && resolvedBout),
      timestamp: nowIso,
    });
  };

  // Standard paths required by Waychamp PDF + /api/waychamp/match-action/events-listener/* aliases
  app.all(
    [
      "/events-listener/ping",
      "/events-listener/:mat/ping",
      "/ring/:mat/events-listener/ping",
      "/api/waychamp/match-action/events-listener",
      "/api/waychamp/match-action/events-listener/ping",
      "/api/waychamp/match-action/:mat/events-listener/ping",
    ],
    handleEventsListenerPing
  );
  app.post(
    [
      "/events-listener/new-match-configured",
      "/events-listener/:mat/new-match-configured",
      "/ring/:mat/events-listener/new-match-configured",
      "/api/waychamp/match-action/events-listener/new-match-configured",
      "/api/waychamp/match-action/:mat/events-listener/new-match-configured",
    ],
    handleEventsListenerNewMatchConfigured
  );
  app.post(
    [
      "/events-listener/new-match-event",
      "/events-listener/:mat/new-match-event",
      "/ring/:mat/events-listener/new-match-event",
      "/api/waychamp/match-action/events-listener/new-match-event",
      "/api/waychamp/match-action/:mat/events-listener/new-match-event",
    ],
    handleEventsListenerNewMatchEvent
  );

  // Analyze Bracket Endpoint
  app.post("/api/gemini/analyze-bracket", async (req, res) => {
    try {
      const { base64Data, mimeType, isPoomsaeMode, isThinkingMode, adminNote } = req.body;

      if (!base64Data) {
        return res.status(400).json({ error: "Missing base64Data in request payload." });
      }

      // Auto-detect PDF via magic bytes (%PDF = JVBERi in base64)
      let effectiveMimeType = mimeType || "image/png";
      if (base64Data.startsWith("JVBERi") || (mimeType && mimeType.includes("pdf"))) {
        effectiveMimeType = "application/pdf";
      }

      const ai = getGeminiClient();
      const prompt = `
        You are an expert tournament bracket analyzer. Extract all bracket structures and match data from this document/image.
        
        CRITICAL RULES:
        - Vertical Hierarchy: Flow is LEFT to RIGHT.
        - Match IDs: Rectangular boxes with alphanumeric codes (e.g., A01, A05, 2001) are Bout IDs.
        - Color Assignment: Upper line = Blue Side (Chung), Lower line = Red Side (Hong).
        - Advancement & Next-Round Progression (CRITICAL):
          - For EVERY match in the bracket tree that feeds a winner into a later bout (Round of 16 -> QF -> SF -> Final, etc.), you MUST include a mapping object in "mappings": {"sourceBout": "A01", "nextBout": "A24", "slot": "Chung" or "Hong", "categoryName": "..."}.
          - Upper/top feeder line into a next match box is ALWAYS "Chung" (Blue). Lower/bottom feeder line into a next match box is ALWAYS "Hong" (Red).
          - For later-round matches visible in the bracket (QF, SF, Final, or matches where one player has a bye and waits for a feeder match): include that later match in "matches" ONCE (no duplicate bouts), putting "WINNER OF <sourceBout>" (e.g. "WINNER OF A01") in the waiting corner's name and "" (empty string) in that waiting corner's club (never put generic placeholders like "BLUE CLUB" or "RED CLUB").
          - Every "WINNER OF <bout>" placeholder in "matches" MUST have a matching entry in "mappings".
          - Never output duplicate match entries for the same bout number in the same category/ring.
        - Player Names: Often start with "090 - ". Extract only the name.
        - Club Names: Located directly BELOW or beside the player's name. CRITICAL: Always extract both blue_club (Chung) AND red_club (Hong) for real players. Leave club empty "" for "WINNER OF ..." or "BYE" slots.
        - Ring Mapping: 
          - 1000s=Ring 1, 2000s=Ring 2, 3000s=Ring 3, 4000s=Ring 4, 5000s=Ring 5, 6000s=Ring 6, 
          - 7000s=Ring 7, 8000s=Ring 8, 9000s=Ring 9, 10000s=Ring 10, 11000s=Ring 11, 12000s=Ring 12.
          - If alphanumeric (e.g. A01), A=1, B=2, C=3, D=4, E=5, F=6, G=7, H=8, I=9, J=10, K=11, L=12.

        ${isPoomsaeMode ? `
        INDIVIDUAL POOMSAE MODE ACTIVE:
        - This document contains Poomsae performances that should be treated as individual solo entries.
        - Map EACH player as their own separate SOLO entry (put player in "blue_name", leave "red_name" and "red_club" EMPTY).
        - Use sequential bout numbers (e.g., 1, 2, 3, 4, 5...) based on the performance order in the document.
        - Every single participant in the category must get an individual match record.
        - The category name MUST include the suffix "INDIVIDUAL POOMSAE" (e.g., "Junior Female INDIVIDUAL POOMSAE").
        - If the document is a bracket, treat every individual player slot in that bracket as a unique solo bout.
        ` : 'STRICT RULE: Do NOT treat as Individual Poomsae. Every match MUST have a Blue and Red corner if data is available.'}

        ${adminNote ? `ADMIN NOTE: ${adminNote}` : ''}

        Return JSON matching this schema:
        {
          "matches": [{"bout": "A01", "ring": 1, "category": "...", "blue_name": "...", "blue_club": "...", "red_name": "...", "red_club": "..."}],
          "mappings": [{"sourceBout": "A01", "nextBout": "A05", "slot": "Chung", "categoryName": "..."}]
        }

        CRITICAL FORMATTING RULES:
        - Start your output directly with { and return ONLY the JSON object.
        - Do not output any conversational remarks, notes, or explanations like 'The page contains...'.
        - Do not include unescaped double quotes inside string values under any circumstances.
      `;

      const requestedModel = "gemini-4-hydrogen";

      const response = await generateWithRetry(
        ai,
        requestedModel,
        {
          contents: [
            {
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType: effectiveMimeType,
                    data: base64Data,
                  },
                },
              ],
            },
          ],
          config: {
            systemInstruction: "You are an automated tournament bracket data extractor. Extract match bouts, solo poomsae entries, and complete bout advancement trees from documents and images. You strictly output valid JSON matching the schema with no conversational filler, notes, or explanations.",
            responseMimeType: "application/json",
            thinkingConfig: isThinkingMode 
              ? { thinkingLevel: ThinkingLevel.HIGH } 
              : { thinkingLevel: ThinkingLevel.LOW },
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                matches: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      ring: { type: Type.NUMBER },
                      bout: { type: Type.STRING },
                      category: { type: Type.STRING },
                      blue_name: { type: Type.STRING },
                      blue_club: { type: Type.STRING },
                      red_name: { type: Type.STRING },
                      red_club: { type: Type.STRING },
                    },
                    required: ["bout", "category", "blue_name", "blue_club", "red_name", "red_club"],
                  },
                },
                mappings: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      sourceBout: { type: Type.STRING },
                      nextBout: { type: Type.STRING },
                      slot: { type: Type.STRING, enum: ["Chung", "Hong"] },
                      categoryName: { type: Type.STRING },
                    },
                    required: ["sourceBout", "nextBout", "slot"],
                  },
                },
              },
            },
          },
        },
        55000 // 55s timeout per model attempt so fallback completes cleanly before proxy timeouts
      );

      const rawText = extractResponseText(response);
      if (!rawText || !rawText.trim()) {
        return res.status(502).json({ error: "The AI service returned an empty analysis result. Please retry." });
      }

      return res.json({ rawText });
    } catch (err: any) {
      console.error("Server Bracket Analysis Error:", err);
      const msg = err?.message || "";
      const lower = msg.toLowerCase();
      const is503 = msg.includes("503") || lower.includes("high demand") || msg.includes("UNAVAILABLE");
      const isTimeout = lower.includes("timeout");
      const is403 = msg.includes("403") || msg.includes("PERMISSION_DENIED") || msg.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT") || msg.includes("API_KEY_INVALID");
      const is429 = msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || lower.includes("quota");
      const isModel404 = msg.includes("404") || msg.includes("NOT_FOUND");

      let userMsg = msg || "Failed to analyze bracket file.";
      let status = 500;
      if (is503) {
        status = 503;
        userMsg = "The AI service is currently experiencing high demand. Please wait a moment and try again.";
      } else if (isTimeout) {
        status = 504;
        userMsg = "Bracket analysis timed out while processing the document. If uploading a large or multi-page PDF, try splitting it into 1-2 pages at a time or turn off 'Deep Thinking Mode' for faster extraction.";
      } else if (is403) {
        status = 403;
        userMsg = "Gemini API Key Permission Denied. Please check your API key configuration in the Settings > Secrets panel.";
      } else if (is429) {
        status = 429;
        userMsg = "API quota exceeded. Please wait a minute and retry.";
      } else if (isModel404) {
        status = 502;
        userMsg = `Upstream AI model error: ${msg}`;
      }
      return res.status(status).json({ error: userMsg });
    }
  });

  // Refine Bracket Endpoint
  app.post("/api/gemini/refine-bracket", async (req, res) => {
    try {
      const { previewData, isPoomsaeMode } = req.body;

      if (!previewData) {
        return res.status(400).json({ error: "Missing previewData in request payload." });
      }

      const ai = getGeminiClient();
      const prompt = `
        You are an expert tournament bracket auditor. I have extracted match data and advancement mappings from a bracket.
        Please review the following JSON and fix any logical inconsistencies.
        
        COMMON ISSUES TO FIX:
        1. Bout numbers that don't match the ring (e.g. Bout 101 should be Ring 1).
        2. Mappings where the sourceBout doesn't exist in the matches list.
        3. Mappings where sourceBout and nextBout are the same.
        4. Inconsistent capitalization (everything should be UPPERCASE).
        5. Missing categories or club names if they can be inferred from context (clear generic placeholder clubs like "BLUE CLUB" or "RED CLUB" on "WINNER OF ..." slots).
        6. Missing red_club: If red_name is present (and NOT a "WINNER OF ..." or "BYE" placeholder) but red_club is empty, infer red_club from red_name or team context in the same category.
        7. Duplicate match rows for the same bout number in the same ring/category (merge them into a single clean row).
        8. Missing advancement mappings: Every "WINNER OF <bout>" in matches MUST have a matching entry in mappings with slot "Chung" (blue) or "Hong" (red) and categoryName.
        
        ${isPoomsaeMode ? `
        POOMSAE MODE ACTIVE:
        - This event is Poomsae/Freestyle.
        - Ensure solo performers are correctly placed (Blue slot active, Red slot empty).
        - Explicitly include "POOMSAE" in categories.
        ` : ''}

        Current Data:
        ${JSON.stringify(previewData, null, 2)}
        
        Return ONLY the corrected JSON in the same format.

        CRITICAL FORMATTING RULES:
        - Start directly with { and return ONLY the JSON.
        - Do not include unescaped double quotes inside string values under any circumstances.
      `;

      const response = await generateWithRetry(
        ai,
        "gemini-4-hydrogen",
        {
          contents: prompt,
          config: {
            systemInstruction: "You are an automated tournament bracket auditor. Return strictly valid JSON conforming to the schema.",
            responseMimeType: "application/json",
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                matches: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      ring: { type: Type.NUMBER },
                      bout: { type: Type.STRING },
                      category: { type: Type.STRING },
                      blue_name: { type: Type.STRING },
                      blue_club: { type: Type.STRING },
                      red_name: { type: Type.STRING },
                      red_club: { type: Type.STRING },
                    }
                  }
                },
                mappings: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      sourceBout: { type: Type.STRING },
                      nextBout: { type: Type.STRING },
                      slot: { type: Type.STRING, enum: ["Chung", "Hong"] },
                      categoryName: { type: Type.STRING }
                    }
                  }
                }
              }
            }
          }
        },
        90000
      );

      const rawText = extractResponseText(response);
      if (!rawText || !rawText.trim()) {
        return res.status(502).json({ error: "The AI service returned an empty refinement result. Please retry." });
      }

      return res.json({ rawText });
    } catch (err: any) {
      console.error("Server Bracket Refinement Error:", err);
      const is503 = (err?.message || "").includes("503") || (err?.message || "").includes("high demand") || (err?.message || "").includes("UNAVAILABLE");
      const isTimeout = (err?.message || "").toLowerCase().includes("timeout");
      let userMsg = err?.message || "Failed to refine bracket data.";
      if (is503) {
        userMsg = "The AI service is currently experiencing high demand. Please wait a moment and try again.";
      } else if (isTimeout) {
        userMsg = "Bracket audit timed out. Please try refining with a smaller batch of bouts.";
      }
      return res.status(is503 ? 503 : (isTimeout ? 504 : 500)).json({ error: userMsg });
    }
  });

  // Tournament Assistant Chat Endpoint
  app.post("/api/gemini/chat", async (req, res) => {
    try {
      const { context, messages, input } = req.body;

      if (!input && (!messages || messages.length === 0)) {
        return res.status(400).json({ error: "Missing message input in request." });
      }

      const ai = getGeminiClient();

      const formattedContents: any[] = [];
      if (context) {
        formattedContents.push({ role: "user", parts: [{ text: context }] });
      }

      if (Array.isArray(messages)) {
        messages.forEach((m: any) => {
          formattedContents.push({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content || "" }],
          });
        });
      }

      if (input) {
        formattedContents.push({ role: "user", parts: [{ text: input }] });
      }

      const response = await generateWithRetry(
        ai,
        "gemini-4-hydrogen",
        {
          contents: formattedContents,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        },
        45000
      );

      const text = extractResponseText(response);
      return res.json({ text });
    } catch (err: any) {
      console.error("Server Chat Error:", err);
      const is503 = (err?.message || "").includes("503") || (err?.message || "").includes("high demand") || (err?.message || "").includes("UNAVAILABLE");
      const userMsg = is503 
        ? "The AI service is currently experiencing high demand. Please wait a moment and try again."
        : (err.message || "Failed to generate assistant response.");
      return res.status(is503 ? 503 : 500).json({ error: userMsg });
    }
  });

  // Vite middleware in dev; static file serving in production
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`MY-TKD Full-Stack Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
