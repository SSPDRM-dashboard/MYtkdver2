import React, { useState, useRef } from 'react';
import { 
  Upload, 
  FileText, 
  Table, 
  GitBranch, 
  CheckCircle2, 
  AlertCircle, 
  RefreshCw, 
  Save,
  ChevronRight,
  Trophy,
  FileSpreadsheet,
  File as FileIcon,
  X,
  Send,
  Sparkles,
  Zap,
  LayoutGrid
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { MatchData, BoutMapping, EventData, RingStatus } from '../types';
import { cn, normalizeBoutNumber, formatBoutNumber, isBoutMatch, normalizeBoutWithRing, getBoutNumber, extractWinnerOfBout } from '../lib/utils';
import { collection, addDoc, serverTimestamp, setDoc, doc, getDocs, query, where, deleteDoc } from 'firebase/firestore';
import { handleGlobalQuotaTrigger, isFirestoreQuotaExceeded } from '../App';
import { db } from '../firebase';
import { syncToGoogleSheets } from '../services/googleSheets';
import Papa from 'papaparse';
import { 
  analyzeBracketWithGemini, 
  refineBracketWithGemini
} from '../services/geminiService';

function sanitizeForFirestore(obj: any): any {
  if (obj === undefined || obj === null) return null;
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore);
  if (typeof obj === 'object') {
    const sanitized: any = {};
    Object.keys(obj).forEach(key => {
      sanitized[key] = sanitizeForFirestore(obj[key]);
    });
    return sanitized;
  }
  return obj;
}

function cleanAndParseJSON(rawText: string | undefined): any {
  if (!rawText) {
    throw new Error("No response content was received from the AI.");
  }

  let cleaned = rawText.trim();

  // 1. Strip or extract markdown code blocks anywhere in text
  const codeBlockMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (codeBlockMatch && codeBlockMatch[1]) {
    cleaned = codeBlockMatch[1].trim();
  }

  // 2. Locate JSON bounds to eliminate conversational intro/outro (e.g. "The page contains...")
  const firstBrace = cleaned.indexOf('{');
  const firstBracket = cleaned.indexOf('[');
  let startIdx = -1;
  if (firstBrace !== -1 && firstBracket !== -1) {
    startIdx = Math.min(firstBrace, firstBracket);
  } else {
    startIdx = Math.max(firstBrace, firstBracket);
  }

  const lastBrace = cleaned.lastIndexOf('}');
  const lastBracket = cleaned.lastIndexOf(']');
  const endIdx = Math.max(lastBrace, lastBracket);

  if (startIdx === -1 || endIdx <= startIdx) {
    // No JSON structure detected at all - return the model's message
    throw new Error(cleaned);
  }

  cleaned = cleaned.substring(startIdx, endIdx + 1).trim();

  // 3. Try direct JSON.parse first
  try {
    return JSON.parse(cleaned);
  } catch (initialError: any) {
    console.warn("Initial JSON parse failed. Running deep repair...", initialError.message);
  }

  // State-machine based parsing and repair to handle:
  // - Unescaped double quotes inside values
  // - Truncated JSON (closes open braces/brackets/quotes)
  // - Trailing commas
  let repaired = "";
  let inString = false;
  let escapeNext = false;
  let bracketStack: string[] = [];
  const chars = Array.from(cleaned);
  
  for (let i = 0; i < chars.length; i++) {
    const char = chars[i];
    
    if (escapeNext) {
      repaired += char;
      escapeNext = false;
      continue;
    }
    
    if (char === '\\') {
      repaired += char;
      escapeNext = true;
      continue;
    }
    
    if (char === '"') {
      if (inString) {
        // We are currently inside a string. Determine if this double quote
        // is genuinely the end of the string or if it's an unescaped raw quote inside the string.
        let peekIdx = i + 1;
        while (peekIdx < chars.length && /\s/.test(chars[peekIdx])) {
          peekIdx++;
        }
        
        const nextChar = chars[peekIdx];
        const isGenuineEnd = 
          peekIdx >= chars.length || // End of text
          nextChar === ',' || 
          nextChar === ':' || 
          nextChar === '}' || 
          nextChar === ']';
          
        if (isGenuineEnd) {
          inString = false;
          repaired += '"';
        } else {
          // Nested unescaped quote! Escape it.
          repaired += '\\"';
        }
      } else {
        inString = true;
        repaired += '"';
      }
      continue;
    }
    
    if (inString) {
      // Inside a string, just append the character
      repaired += char;
    } else {
      // Outside a string, track braces and brackets
      if (char === '{' || char === '[') {
        bracketStack.push(char);
      } else if (char === '}') {
        if (bracketStack[bracketStack.length - 1] === '{') {
          bracketStack.pop();
        }
      } else if (char === ']') {
        if (bracketStack[bracketStack.length - 1] === '[') {
          bracketStack.pop();
        }
      }
      repaired += char;
    }
  }

  // Handle truncation (unterminated strings or open brackets)
  if (inString) {
    repaired += '"';
  }

  // Remove trailing commas before closing braces/brackets
  repaired = repaired.replace(/,\s*([}\]])/g, "$1");

  // Close any unclosed brackets
  while (bracketStack.length > 0) {
    const last = bracketStack.pop();
    if (last === '{') {
      repaired += '}';
    } else if (last === '[') {
      repaired += ']';
    }
  }

  try {
    return JSON.parse(repaired);
  } catch (finalError: any) {
    console.error("Deep repair failed. Raw text:", rawText);
    console.log("Repaired attempt:", repaired);
    throw new Error(`JSON parsing failed: ${finalError.message}.`);
  }
}

interface AIBracketSetupProps {
  currentEventId: string | null;
  events: EventData[];
  onSelectEvent?: (id: string) => void;
  onSuccess?: () => void;
  rings: RingStatus[];
  setRings: (rings: RingStatus[]) => void;
  setBoutQueue: React.Dispatch<React.SetStateAction<{id: string, data: MatchData}[]>>;
  boutNumberingMode: 'numeric' | 'alphanumeric';
  setBackupData: React.Dispatch<React.SetStateAction<Record<string, { mappings: BoutMapping[], matches: MatchData[] }>>>;
  backupToLoad?: { mappings: Partial<BoutMapping>[], matches: MatchData[] } | null;
  clearBackupToLoad?: () => void;
  setMappings?: React.Dispatch<React.SetStateAction<BoutMapping[]>>;
  onSelectRing?: (ringNum: number) => void;
  namingMode?: 'number' | 'alphabet';
}

function extractNameAndClub(fullName?: string, existingClub?: string) {
  if (!fullName) return { cleanName: '', cleanClub: (existingClub || '').trim() };
  
  let str = fullName.trim();
  let cleanName = str;
  let cleanClub = (existingClub || '').trim();

  // 1. Parentheses: "HELOISE SEOYOO REA (ZEN ACADEMY)"
  const parenMatch = str.match(/^(.*?)\s*[\(\[\{](.*?)[\)\]\}]\s*$/);
  if (parenMatch && parenMatch[1]) {
    cleanName = parenMatch[1].trim();
    if (!cleanClub || cleanClub === 'RED CLUB' || cleanClub === 'BLUE CLUB') {
      cleanClub = parenMatch[2].trim();
    }
  } else if (str.includes(" - ")) {
    // 2. Dash separation: "090 - HELOISE SEOYOO REA - ZEN ACADEMY"
    const parts = str.split(" - ").map(p => p.trim());
    if (parts.length === 2) {
      cleanName = parts[0];
      if (!cleanClub || cleanClub === 'RED CLUB' || cleanClub === 'BLUE CLUB') {
        cleanClub = parts[1];
      }
    } else if (parts.length >= 3) {
      if (/^\d+$/.test(parts[0])) { // e.g. "090 - HELOISE SEOYOO REA - ZEN ACADEMY"
        cleanName = parts[1];
        if (!cleanClub || cleanClub === 'RED CLUB' || cleanClub === 'BLUE CLUB') {
          cleanClub = parts.slice(2).join(" - ");
        }
      } else {
        cleanName = parts[0];
        if (!cleanClub || cleanClub === 'RED CLUB' || cleanClub === 'BLUE CLUB') {
          cleanClub = parts.slice(1).join(" - ");
        }
      }
    }
  }

  return { cleanName, cleanClub };
}

export function AIBracketSetup({ 
  currentEventId, 
  events, 
  onSelectEvent,
  onSuccess, 
  rings, 
  setRings, 
  setBoutQueue,
  boutNumberingMode,
  setBackupData,
  backupToLoad,
  clearBackupToLoad,
  setMappings,
  onSelectRing,
  namingMode = 'number'
}: AIBracketSetupProps) {
  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [bulkTargetRing, setBulkTargetRing] = useState<number | 'auto'>('auto');
  const availableRings = rings.filter(r => !r.isDeleted && r.ringNumber <= 12);

  const resolveRingFromBout = (bout: string | number, targetRingOverride?: number | 'auto'): number => {
    const activeBulk = targetRingOverride !== undefined ? targetRingOverride : bulkTargetRing;
    if (activeBulk !== 'auto') return Number(activeBulk);
    const boutStr = (bout || '').toString().trim().toUpperCase();
    const boutNum = parseInt(boutStr.replace(/[^0-9]/g, ''));
    if (!isNaN(boutNum) && boutNum >= 1000) {
      const calcRing = Math.floor(boutNum / 1000);
      if (calcRing >= 1 && calcRing <= 12) return calcRing;
    }
    const prefix = boutStr.charAt(0);
    if (prefix >= 'A' && prefix <= 'L') {
      return prefix.charCodeAt(0) - 'A'.charCodeAt(0) + 1;
    }
    return 1;
  };

  const isPlaceholderPlayer = (name?: string | null): boolean => {
    if (!name) return true;
    const u = name.trim().toUpperCase();
    if (!u || u === '-' || u === '---' || u === 'TBD' || u === 'WINNER' || u === 'NEW COMPETITOR') return true;
    if (extractWinnerOfBout(u)) return true;
    if (/^(?:WINNER|WINN|WINNR)\b/i.test(u)) return true;
    if (/^[A-L]?\d+[A-Z]*$/.test(u)) return true;
    return false;
  };

  const isPlaceholderClubName = (club?: string | null): boolean => {
    if (!club) return true;
    const u = club.trim().toUpperCase();
    return (
      !u ||
      u === '-' ||
      u === '---' ||
      u === 'CLUB A' ||
      u === 'CLUB B' ||
      /^(?:BLUE|RED)\s*CLUB[A-Z0-9]*$/i.test(u)
    );
  };

  const sortByBoutCode = (aVal: string | number, bVal: string | number) => {
    const parseBout = (bout: string | number) => {
      let s = (bout || '').toString().replace(/\s+/g, '').toUpperCase();
      s = s.replace(/^([A-L])O+(\d+)([A-Z]*)$/, '$10$2$3');
      if (/^[A-Z]/.test(s)) return s;
      const parsed = parseInt(s.replace(/[^0-9]/g, ''));
      return isNaN(parsed) ? s : parsed;
    };
    const valA = parseBout(aVal || '');
    const valB = parseBout(bVal || '');
    if (typeof valA === 'number' && typeof valB === 'number') {
      if (valA !== valB) return valA - valB;
    } else if (typeof valA === 'string' && typeof valB === 'string') {
      if (valA !== valB) return valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' });
    } else if (typeof valA === 'number') return -1;
    else return 1;
    return 0;
  };

  const reconcileBracketPreview = (
    rawResult: { matches?: any[]; mappings?: any[] },
    targetRingOverride?: number | 'auto',
    poomsaeOverride?: boolean
  ) => {
    const activePoomsae = poomsaeOverride !== undefined ? poomsaeOverride : isPoomsaeMode;
    const rawMatches = Array.isArray(rawResult?.matches) ? rawResult.matches : [];
    const rawMappings = Array.isArray(rawResult?.mappings) ? rawResult.mappings : [];

    const normalizedMatchesRaw: MatchData[] = rawMatches
      .map((m: any) => {
        const rawBout = (m.bout || '').toString().replace(/\s+/g, '').toUpperCase().replace(/^([A-L])O+(\d+)([A-Z]*)$/, '$10$2$3');
        if (!rawBout) return null;

        const inferredRing = (targetRingOverride !== undefined ? targetRingOverride : bulkTargetRing) !== 'auto'
          ? Number(targetRingOverride !== undefined ? targetRingOverride : bulkTargetRing)
          : (m.ring && Number(m.ring) >= 1 && Number(m.ring) <= 12
              ? Number(m.ring)
              : resolveRingFromBout(rawBout, 'auto'));

        let finalCategory = (m.category || '').toString().toUpperCase().trim();
        if (activePoomsae && !finalCategory.includes('INDIVIDUAL POOMSAE')) {
          finalCategory = finalCategory ? `${finalCategory} (INDIVIDUAL POOMSAE)` : 'INDIVIDUAL POOMSAE';
        }

        const rawBlueName = (m.blue_name || '').toString().toUpperCase();
        const rawBlueClub = (m.blue_club || '').toString().toUpperCase();
        const rawRedName = activePoomsae ? '' : (m.red_name || '').toString().toUpperCase();
        const rawRedClub = activePoomsae ? '' : (m.red_club || '').toString().toUpperCase();

        const blueParsed = extractNameAndClub(rawBlueName, rawBlueClub);
        const redParsed = extractNameAndClub(rawRedName, rawRedClub);

        const blueWinnerRef = extractWinnerOfBout(blueParsed.cleanName);
        const redWinnerRef = extractWinnerOfBout(redParsed.cleanName);

        const finalBlueName = blueWinnerRef
          ? `WINNER OF ${formatBoutNumber(inferredRing, blueWinnerRef, boutNumberingMode)}`
          : blueParsed.cleanName;
        const finalRedName = activePoomsae
          ? ''
          : (redWinnerRef
              ? `WINNER OF ${formatBoutNumber(inferredRing, redWinnerRef, boutNumberingMode)}`
              : redParsed.cleanName);

        const finalBlueClub = (blueWinnerRef || isPlaceholderPlayer(finalBlueName)) && isPlaceholderClubName(blueParsed.cleanClub)
          ? ''
          : (isPlaceholderClubName(blueParsed.cleanClub) ? '' : blueParsed.cleanClub);
        const finalRedClub = activePoomsae
          ? ''
          : ((redWinnerRef || isPlaceholderPlayer(finalRedName)) && isPlaceholderClubName(redParsed.cleanClub)
              ? ''
              : (isPlaceholderClubName(redParsed.cleanClub) ? '' : redParsed.cleanClub));

        return {
          ...m,
          ring: inferredRing,
          blue_name: finalBlueName,
          blue_club: finalBlueClub,
          red_name: finalRedName,
          red_club: finalRedClub,
          category: finalCategory,
          bout: rawBout,
          privacy_mode: Boolean(m.privacy_mode),
          is_poomsae_solo: activePoomsae,
          eventId: currentEventId || m.eventId
        } as MatchData;
      })
      .filter((m): m is MatchData => Boolean(m && m.bout));

    // Deduplicate matches by (ring, normalizedBout, category) merging strongest player/club data
    const dedupedMatches: MatchData[] = [];
    const normCat = (c?: string) => (c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim();

    normalizedMatchesRaw.forEach((m) => {
      const mNormBout = normalizeBoutWithRing(m.bout, m.ring || 1, m.originalRing);
      const mCatKey = normCat(m.category);
      const existingIdx = dedupedMatches.findIndex((em) => {
        const emNormBout = normalizeBoutWithRing(em.bout, em.ring || 1, em.originalRing);
        if (em.ring !== m.ring || emNormBout !== mNormBout) return false;
        const emCatKey = normCat(em.category);
        return !emCatKey || !mCatKey || emCatKey === mCatKey;
      });

      if (existingIdx === -1) {
        dedupedMatches.push(m);
      } else {
        const existing = dedupedMatches[existingIdx];
        const pickName = (a: string, b: string) => {
          if (!isPlaceholderPlayer(a)) return a;
          if (!isPlaceholderPlayer(b)) return b;
          if (extractWinnerOfBout(a)) return a;
          if (extractWinnerOfBout(b)) return b;
          return a || b;
        };
        const pickClub = (a: string, b: string) => {
          if (!isPlaceholderClubName(a)) return a;
          if (!isPlaceholderClubName(b)) return b;
          return '';
        };
        dedupedMatches[existingIdx] = {
          ...existing,
          category: existing.category || m.category,
          blue_name: pickName(existing.blue_name, m.blue_name),
          blue_club: pickClub(existing.blue_club, m.blue_club),
          red_name: pickName(existing.red_name, m.red_name),
          red_club: pickClub(existing.red_club, m.red_club),
        };
      }
    });

    if (activePoomsae) {
      dedupedMatches.sort((a, b) => sortByBoutCode(a.bout, b.bout));
      return { matches: dedupedMatches, mappings: [] as Partial<BoutMapping>[] };
    }

    // Build and reconcile mappings bidirectionally with matches
    const normalizedMappings: Partial<BoutMapping>[] = [];
    const upsertMapping = (candidate: Partial<BoutMapping>) => {
      const src = (candidate.sourceBout || '').toString().replace(/\s+/g, '').toUpperCase().replace(/^([A-L])O+(\d+)([A-Z]*)$/, '$10$2$3');
      const nxt = (candidate.nextBout || '').toString().replace(/\s+/g, '').toUpperCase().replace(/^([A-L])O+(\d+)([A-Z]*)$/, '$10$2$3');
      if (!src || !nxt || isBoutMatch(src, nxt)) return;

      const rawSlot = (candidate.slot || '').toString().toLowerCase().trim();
      const slotNormalized: 'Chung' | 'Hong' = (rawSlot.includes('red') || rawSlot.includes('hong')) ? 'Hong' : 'Chung';

      const srcMatch = dedupedMatches.find(m => isBoutMatch(m.bout, src));
      const nxtMatch = dedupedMatches.find(m => isBoutMatch(m.bout, nxt));
      const ringNum = nxtMatch?.ring || srcMatch?.ring || resolveRingFromBout(src, targetRingOverride);

      let resolvedCat = (candidate.categoryName || '').toString().toUpperCase().trim();
      if (!resolvedCat || resolvedCat === 'AUTO-EXTRACTED' || resolvedCat === 'AUTO-EXTRACTED FROM FILE') {
        resolvedCat = (nxtMatch?.category || srcMatch?.category || '').toUpperCase().trim();
      }

      const srcNorm = normalizeBoutWithRing(src, ringNum);
      const nxtNorm = normalizeBoutWithRing(nxt, ringNum);

      const existingIdx = normalizedMappings.findIndex(existing => {
        const exSrcNorm = normalizeBoutWithRing(existing.sourceBout || '', ringNum);
        const exNxtNorm = normalizeBoutWithRing(existing.nextBout || '', ringNum);
        const exCat = normCat(existing.categoryName);
        const newCat = normCat(resolvedCat);
        const catCompatible = !exCat || !newCat || exCat === newCat;
        return exSrcNorm === srcNorm && exNxtNorm === nxtNorm && existing.slot === slotNormalized && catCompatible;
      });

      const formattedSrc = formatBoutNumber(ringNum, src, boutNumberingMode);
      const formattedNxt = formatBoutNumber(ringNum, nxt, boutNumberingMode);

      if (existingIdx === -1) {
        normalizedMappings.push({
          ...candidate,
          sourceBout: formattedSrc,
          nextBout: formattedNxt,
          slot: slotNormalized,
          categoryName: resolvedCat
        });
      } else if (!normalizedMappings[existingIdx].categoryName && resolvedCat) {
        normalizedMappings[existingIdx] = {
          ...normalizedMappings[existingIdx],
          categoryName: resolvedCat
        };
      }
    };

    rawMappings.forEach(m => upsertMapping(m));

    // Direction 1: Discover missing mappings from "WINNER OF <src>" placeholders inside matches
    dedupedMatches.forEach(m => {
      const blueSrc = extractWinnerOfBout(m.blue_name);
      if (blueSrc) {
        upsertMapping({
          sourceBout: blueSrc,
          nextBout: m.bout.toString(),
          slot: 'Chung',
          categoryName: m.category
        });
      }
      const redSrc = extractWinnerOfBout(m.red_name);
      if (redSrc) {
        upsertMapping({
          sourceBout: redSrc,
          nextBout: m.bout.toString(),
          slot: 'Hong',
          categoryName: m.category
        });
      }
    });

    // Direction 2: Ensure every mapping's nextBout exists in matches with clean "WINNER OF <source>" placeholders
    normalizedMappings.forEach(mapping => {
      const src = mapping.sourceBout || '';
      const nxt = mapping.nextBout || '';
      if (!src || !nxt) return;

      const srcMatch = dedupedMatches.find(m => isBoutMatch(m.bout, src));
      const ringNum = srcMatch?.ring || resolveRingFromBout(nxt, targetRingOverride);
      const placeholderStr = `WINNER OF ${formatBoutNumber(ringNum, src, boutNumberingMode)}`;

      let nxtMatch = dedupedMatches.find(m => {
        if (!isBoutMatch(m.bout, nxt)) return false;
        const mCat = normCat(m.category);
        const mapCat = normCat(mapping.categoryName);
        return !mCat || !mapCat || mCat === mapCat;
      });

      if (!nxtMatch) {
        nxtMatch = {
          ring: ringNum,
          bout: formatBoutNumber(ringNum, nxt, boutNumberingMode),
          category: (mapping.categoryName || srcMatch?.category || '').toUpperCase().trim(),
          blue_name: '',
          blue_club: '',
          red_name: '',
          red_club: '',
          privacy_mode: false,
          is_poomsae_solo: false,
          eventId: currentEventId || undefined
        };
        dedupedMatches.push(nxtMatch);
      }

      if (mapping.slot === 'Chung') {
        if (isPlaceholderPlayer(nxtMatch.blue_name)) {
          nxtMatch.blue_name = placeholderStr;
          if (isPlaceholderClubName(nxtMatch.blue_club)) nxtMatch.blue_club = '';
        }
      } else {
        if (isPlaceholderPlayer(nxtMatch.red_name)) {
          nxtMatch.red_name = placeholderStr;
          if (isPlaceholderClubName(nxtMatch.red_club)) nxtMatch.red_club = '';
        }
      }

      if (!nxtMatch.category && mapping.categoryName) {
        nxtMatch.category = mapping.categoryName;
      }
    });

    normalizedMappings.sort((a, b) => sortByBoutCode(a.sourceBout || '', b.sourceBout || ''));
    dedupedMatches.sort((a, b) => sortByBoutCode(a.bout, b.bout));

    return {
      matches: dedupedMatches,
      mappings: normalizedMappings
    };
  };

  const handleBulkRingChange = (targetRing: number | 'auto') => {
    setBulkTargetRing(targetRing);
    if (!previewData) return;

    if (targetRing === 'auto') {
      const reconciled = reconcileBracketPreview(previewData, 'auto');
      setPreviewData({ ...previewData, ...reconciled });
      return;
    }

    const newMatches = previewData.matches.map(m => ({
      ...m,
      ring: targetRing
    }));
    const reconciled = reconcileBracketPreview({ matches: newMatches, mappings: previewData.mappings }, targetRing);
    setPreviewData({ ...previewData, ...reconciled });
  };
  const [previewData, setPreviewData] = useState<{
    matches: MatchData[];
    mappings: Partial<BoutMapping>[];
    fileName?: string;
    fileType?: string;
  } | null>(() => {
    if (backupToLoad && (backupToLoad.mappings.length > 0 || backupToLoad.matches.length > 0)) {
      return {
        matches: backupToLoad.matches || [],
        mappings: backupToLoad.mappings || [],
        fileName: 'Recovered Bracket Logic',
        fileType: 'backup'
      };
    }
    const key = currentEventId ? `tkd_ai_preview_data_${currentEventId}` : 'tkd_ai_preview_data';
    const saved = localStorage.getItem(key);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        return null;
      }
    }
    return null;
  });
  const [activePreviewTab, setActivePreviewTab] = useState<'matches' | 'mappings'>('matches');
  const [adminNote, setAdminNote] = useState(() => {
    const key = currentEventId ? `tkd_ai_admin_note_${currentEventId}` : 'tkd_ai_admin_note';
    return localStorage.getItem(key) || '';
  });
  const [isDragging, setIsDragging] = useState(false);
  const [isThinkingMode, setIsThinkingMode] = useState(false);
  const [isPoomsaeMode, setIsPoomsaeMode] = useState(() => {
    const key = currentEventId ? `tkd_ai_poomsae_mode_${currentEventId}` : 'tkd_ai_poomsae_mode';
    return localStorage.getItem(key) === 'true';
  });
  const [processedFiles, setProcessedFiles] = useState<Set<string>>(() => {
    const saved = localStorage.getItem('tkd_ai_processed_files');
    if (saved) {
      try {
        return new Set(JSON.parse(saved));
      } catch (e) {
        return new Set();
      }
    }
    return new Set();
  });

  // Handle backup file loading
  React.useEffect(() => {
    if (backupToLoad && ((backupToLoad.mappings && backupToLoad.mappings.length > 0) || (backupToLoad.matches && backupToLoad.matches.length > 0))) {
      setPreviewData({
        matches: backupToLoad.matches || [],
        mappings: backupToLoad.mappings || [],
        fileName: 'Recovered Bracket Logic',
        fileType: 'backup'
      });
      setActivePreviewTab(backupToLoad.mappings && backupToLoad.mappings.length > 0 ? 'mappings' : 'matches');
      
      const recoveredRing = backupToLoad.matches?.[0]?.ring;
      if (recoveredRing && recoveredRing >= 1 && recoveredRing <= 12) {
        setBulkTargetRing(recoveredRing);
      }

      if (clearBackupToLoad) {
        // Clear it on a slight delay so it doesn't trigger immediate parent re-renders that clash
        setTimeout(() => clearBackupToLoad(), 100);
      }
    }
  }, [backupToLoad, clearBackupToLoad]);

  // Persist state changes
  React.useEffect(() => {
    if (currentEventId) {
      const key = `tkd_ai_preview_data_${currentEventId}`;
      if (previewData) {
        localStorage.setItem(key, JSON.stringify(previewData));
      } else {
        localStorage.removeItem(key);
      }
    }
  }, [previewData, currentEventId]);

  React.useEffect(() => {
    if (currentEventId) {
      localStorage.setItem(`tkd_ai_admin_note_${currentEventId}`, adminNote);
      localStorage.setItem(`tkd_ai_poomsae_mode_${currentEventId}`, String(isPoomsaeMode));
    }
  }, [adminNote, isPoomsaeMode, currentEventId]);

  // Load data when event changes
  React.useEffect(() => {
    if (currentEventId && !backupToLoad) {
      const savedData = localStorage.getItem(`tkd_ai_preview_data_${currentEventId}`);
      if (savedData) {
        try {
          setPreviewData(JSON.parse(savedData));
        } catch (e) {
          setPreviewData(null);
        }
      } else {
        setPreviewData(null);
      }

      const savedNote = localStorage.getItem(`tkd_ai_admin_note_${currentEventId}`);
      setAdminNote(savedNote || '');

      const savedPoomsae = localStorage.getItem(`tkd_ai_poomsae_mode_${currentEventId}`);
      setIsPoomsaeMode(savedPoomsae === 'true');
    } else if (currentEventId && backupToLoad) {
      // Just load the note and poomsae mode
      const savedNote = localStorage.getItem(`tkd_ai_admin_note_${currentEventId}`);
      setAdminNote(savedNote || '');

      const savedPoomsae = localStorage.getItem(`tkd_ai_poomsae_mode_${currentEventId}`);
      setIsPoomsaeMode(savedPoomsae === 'true');
    }
  }, [currentEventId]);

  React.useEffect(() => {
    localStorage.setItem('tkd_ai_processed_files', JSON.stringify(Array.from(processedFiles)));
  }, [processedFiles]);

  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [showDuplicateModal, setShowDuplicateModal] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const currentEvent = events.find(e => e.id === currentEventId);

  const clearResults = () => {
    setPreviewData(null);
    setFile(null);
    setError(null);
  };

  const refineWithAI = async () => {
    if (!previewData) return;
    setIsProcessing(true);
    setError(null);
    setStatusMessage(null);

    try {
      const rawText = await refineBracketWithGemini({
        previewData,
        isPoomsaeMode
      });

      const result = cleanAndParseJSON(rawText);
      const reconciled = reconcileBracketPreview(result);
      setPreviewData({
        ...reconciled,
        fileName: previewData.fileName,
        fileType: previewData.fileType
      });
    } catch (err: any) {
      console.error("Refinement Error:", err);
      setError(err.message || "Failed to refine data. Please try again.");
    } finally {
      setIsProcessing(false);
    }
  };

  const acceptFile = (selectedFile: File) => {
    setFile(selectedFile);
    setError(null);
    setPreviewData(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const checkAndAcceptFile = (selectedFile: File) => {
    const fileSig = `${selectedFile.name}-${selectedFile.size}`;
    if (processedFiles.has(fileSig)) {
      setPendingFile(selectedFile);
      setShowDuplicateModal(true);
    } else {
      acceptFile(selectedFile);
    }
  };

  const handleMatchEdit = (index: number, field: keyof MatchData, value: any) => {
    if (!previewData) return;
    const newMatches = [...previewData.matches];
    newMatches[index] = { ...newMatches[index], [field]: value };
    setPreviewData({ ...previewData, matches: newMatches });
  };

  const handleMappingEdit = (index: number, field: keyof BoutMapping, value: string) => {
    if (!previewData) return;
    const newMappings = [...previewData.mappings];
    newMappings[index] = { ...newMappings[index], [field]: value };
    setPreviewData({ ...previewData, mappings: newMappings });
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    
    const droppedFile = e.dataTransfer.files?.[0];
    if (droppedFile) {
      checkAndAcceptFile(droppedFile);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      checkAndAcceptFile(selectedFile);
    }
    // Clear the input value so the same file can be selected again
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => {
        const base64String = (reader.result as string).split(',')[1];
        resolve(base64String);
      };
      reader.onerror = error => reject(error);
    });
  };

  const processFile = async () => {
    if (!file || !currentEventId) {
      setError("Please select a file and ensure an event is selected.");
      return;
    }

    setIsProcessing(true);
    setError(null);
    setPreviewData(null);

    // Handle CSV files locally (No API Key required)
    if (file.name.toLowerCase().endsWith('.csv')) {
      try {
        const text = await file.text();
        Papa.parse(text, {
          header: false,
          skipEmptyLines: true,
          complete: (results) => {
            const rows = results.data as string[][];
            if (rows.length < 2) {
              setError("CSV is empty or too short.");
              setIsProcessing(false);
              return;
            }

            const rawHeaders = rows[0];
            const cleanHeaders = rawHeaders.map(h => (h || '').toLowerCase().trim().replace(/[^a-z0-9]/g, ''));

            // Index detection
            let boutIdx = cleanHeaders.findIndex(h => h.includes('bout') || h.includes('match') || h.includes('no'));
            if (boutIdx === -1) {
              boutIdx = cleanHeaders.findIndex(h => h.includes('bt') || h.includes('#'));
              if (boutIdx === -1) boutIdx = 0;
            }

            let ringIdx = cleanHeaders.findIndex(h => h.includes('ring') || h.includes('court'));
            
            let catIdx = cleanHeaders.findIndex(h => h.includes('category') || h.includes('class') || h.includes('division') || h.includes('event'));
            if (catIdx === -1) catIdx = 1;

            let blueNameIdx = cleanHeaders.findIndex(h => h.includes('blue') || h.includes('chung') || h.includes('performer'));
            if (blueNameIdx === -1) {
              blueNameIdx = cleanHeaders.findIndex(h => h.includes('player') || h.includes('name') || h === 'competitor');
              if (blueNameIdx === -1) blueNameIdx = 2; // fallback
            }

            let redNameIdx = cleanHeaders.findIndex((h, idx) => (h.includes('red') || h.includes('hong')) && idx !== blueNameIdx);
            if (redNameIdx === -1) {
              redNameIdx = cleanHeaders.findIndex((h, idx) => (h.includes('player') || h.includes('name') || h === 'competitor') && idx !== blueNameIdx);
              if (redNameIdx === -1) redNameIdx = 4; // fallback
            }

            // 3. Blue Club (Chung)
            let blueClubIdx = cleanHeaders.findIndex(h => (h.includes('blue') || h.includes('chung')) && (h.includes('club') || h.includes('team') || h.includes('state') || h.includes('assoc') || h.includes('org')));
            if (blueClubIdx === -1) {
              blueClubIdx = cleanHeaders.findIndex((h, idx) => (h.includes('club') || h.includes('team') || h.includes('state') || h.includes('assoc')) && idx !== redNameIdx && idx !== blueNameIdx && (idx < redNameIdx || redNameIdx === -1));
              if (blueClubIdx === -1) {
                blueClubIdx = blueNameIdx + 1;
              }
            }

            // 4. Red Club (Hong)
            let redClubIdx = cleanHeaders.findIndex(h => (h.includes('red') || h.includes('hong')) && (h.includes('club') || h.includes('team') || h.includes('state') || h.includes('assoc') || h.includes('org')));
            if (redClubIdx === -1) {
              redClubIdx = cleanHeaders.findIndex((h, idx) => (h.includes('club') || h.includes('team') || h.includes('state') || h.includes('assoc')) && idx !== blueNameIdx && idx !== blueClubIdx && idx !== redNameIdx);
              if (redClubIdx === -1) {
                redClubIdx = redNameIdx + 1;
              }
            }

            const dataRows = rows.slice(1);
            const matches: MatchData[] = dataRows.map((row: string[]) => {
              const b = (row[boutIdx] || '').toString().toUpperCase();
              const r = ringIdx !== -1 && row[ringIdx] ? parseInt(row[ringIdx]) : 1;
              const cat = (row[catIdx] || '').toString().toUpperCase();
              const blue = (row[blueNameIdx] || '').toString().toUpperCase();
              const bClub = (row[blueClubIdx] || '').toString().toUpperCase();
              const red = (row[redNameIdx] || '').toString().toUpperCase();
              const rClub = (row[redClubIdx] || '').toString().toUpperCase();

              return {
                bout: b,
                ring: isNaN(r) ? 1 : r,
                category: cat,
                blue_name: blue,
                blue_club: bClub,
                red_name: isPoomsaeMode ? '' : red,
                red_club: isPoomsaeMode ? '' : rClub,
                privacy_mode: false,
                eventId: currentEventId,
                is_poomsae_solo: isPoomsaeMode
              } as MatchData;
            }).filter(m => m.bout && m.category);

            if (matches.length === 0) {
              setError("No valid match data found in CSV. Ensure headers match: Bout, Category, Blue Player, Red Player.");
              setIsProcessing(false);
              return;
            }

            setPreviewData({ matches, mappings: [] });
            setIsProcessing(false);
            setProcessedFiles(prev => {
              const newSet = new Set(prev);
              newSet.add(`${file.name}-${file.size}`);
              return newSet;
            });
          },
          error: (err) => {
            setError(`Failed to parse CSV: ${err.message}`);
            setIsProcessing(false);
          }
        });
        return;
      } catch (err: any) {
        setError(`Error reading file: ${err.message}`);
        setIsProcessing(false);
        return;
      }
    }

    // Check file size (max 15MB to stay safe with base64 encoding)
    const MAX_FILE_SIZE = 15 * 1024 * 1024;
    if (file.size > MAX_FILE_SIZE) {
      setError(`File is too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Please use a file smaller than 15MB.`);
      setIsProcessing(false);
      return;
    }

    try {
      const base64Data = await fileToBase64(file);

      const detectedMimeType = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png');

      const rawText = await analyzeBracketWithGemini({
        base64Data,
        mimeType: detectedMimeType,
        isPoomsaeMode,
        isThinkingMode,
        adminNote
      });

      const result = cleanAndParseJSON(rawText);
      const normalizedResult = reconcileBracketPreview(result);

      setPreviewData({
        ...normalizedResult,
        fileName: file.name,
        fileType: file.type
      });
      setProcessedFiles(prev => {
        const newSet = new Set(prev);
        newSet.add(`${file.name}-${file.size}`);
        return newSet;
      });
    } catch (err: any) {
      console.error("AI Processing Error:", err);
      
      let errorMessage = "Failed to process the file. Please try again with a smaller file or a clearer image.";
      
      if (err instanceof Error) {
        const msg = err.message.toLowerCase();
        if (msg.includes("api endpoint not found")) {
          errorMessage = err.message;
        } else if (msg.includes("503") || msg.includes("high demand") || msg.includes("unavailable")) {
          errorMessage = "The AI service is currently experiencing high demand. Please wait a moment and click Process File Again.";
        } else if (msg.includes("timed out") || msg.includes("timeout")) {
          errorMessage = "The request timed out. If uploading a multi-page PDF, consider processing 1-2 pages at a time or turn off Deep Thinking Mode.";
        } else if (
          msg.includes("api_key_invalid") ||
          msg.includes("api key") ||
          msg.includes("not configured") ||
          msg.includes("permission_denied") ||
          msg.includes("403") ||
          msg.includes("scope")
        ) {
          errorMessage = "Gemini API Key authorization error. Please verify your server API key in the Settings > Secrets panel.";
        } else if (msg.includes("quota") || msg.includes("rate limit") || msg.includes("resource_exhausted") || msg.includes("429")) {
          errorMessage = "API quota exceeded. Please wait a minute and retry.";
        } else if (msg.includes("upstream ai model error") || msg.includes("model not found")) {
          errorMessage = `${err.message}. Click Process File Again to retry.`;
        } else if (msg.includes("safety")) {
          errorMessage = "The file was flagged by safety filters. Please ensure it contains only tournament data.";
        } else {
          errorMessage = err.message.startsWith("Error:") ? err.message : `Error: ${err.message}`;
        }
      }
      
      setError(errorMessage);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleApply = async () => {
    if (!previewData || !currentEventId || !currentEvent) return;

    setIsProcessing(true);
    setError(null);
    setStatusMessage(null);
    try {
      const reconciled = reconcileBracketPreview(previewData);
      const getRingFromBout = (bout: string | number) => resolveRingFromBout(bout);

      // 0. Pre-process & deduplicate matches (Uppercase, EventId, Ring Number, Normalized Bouts)
      const processedMatchesMap = new Map<string, MatchData>();
      reconciled.matches.forEach((m: MatchData) => {
        const rNum = Number(m.ring || getRingFromBout(m.bout));
        const normalizedBout = normalizeBoutWithRing(m.bout, rNum, m.originalRing);
        const cleanCat = m.category?.toUpperCase().trim() || '';
        const dedupKey = `${rNum}_${normalizedBout}`;
        const candidate: MatchData = {
          ...m,
          ring: rNum,
          eventId: currentEventId,
          blue_name: m.blue_name?.toUpperCase().trim() || '',
          blue_club: isPlaceholderClubName(m.blue_club) ? '' : (m.blue_club?.toUpperCase().trim() || ''),
          red_name: m.red_name?.toUpperCase().trim() || '',
          red_club: isPlaceholderClubName(m.red_club) ? '' : (m.red_club?.toUpperCase().trim() || ''),
          category: cleanCat,
          bout: normalizedBout,
          privacy_mode: m.privacy_mode || false
        };
        if (!processedMatchesMap.has(dedupKey)) {
          processedMatchesMap.set(dedupKey, candidate);
        }
      });
      const processedMatches = Array.from(processedMatchesMap.values());

      // Build normalized mappings anchored to the resolved ring so numeric & alphanumeric bouts align
      const normalizedAppliedMappings: BoutMapping[] = reconciled.mappings.map((m, idx) => {
        const matchingSource = processedMatches.find((match: MatchData) => isBoutMatch(match.bout, m.sourceBout));
        const matchingNext = processedMatches.find((match: MatchData) => isBoutMatch(match.bout, m.nextBout));
        const matchingMatch = matchingNext || matchingSource;
        const ringNum = matchingMatch
          ? Number(matchingMatch.ring)
          : (bulkTargetRing !== 'auto' ? Number(bulkTargetRing) : getRingFromBout(m.sourceBout || ''));
        const normSource = normalizeBoutWithRing(m.sourceBout || '', ringNum, matchingSource?.originalRing);
        const normNext = normalizeBoutWithRing(m.nextBout || '', matchingNext?.ring || ringNum, matchingNext?.originalRing);
        const resolvedCategory = (m.categoryName || matchingMatch?.category || "AUTO-EXTRACTED FROM FILE").toUpperCase().trim();
        const slotVal: 'Chung' | 'Hong' = (m.slot || '').toLowerCase().includes('red') || (m.slot || '').toLowerCase().includes('hong') ? 'Hong' : 'Chung';

        return {
          id: `local_${Date.now()}_${idx}`,
          ...m,
          ring: ringNum,
          sourceBout: normSource,
          nextBout: normNext,
          slot: slotVal,
          eventId: currentEventId,
          eventName: currentEvent.name,
          categoryName: resolvedCategory
        } as BoutMapping;
      });

      // Align placeholder names in processedMatches with the advancement mappings
      normalizedAppliedMappings.forEach((m) => {
        const targetBout = m.nextBout;
        const sourceBout = m.sourceBout;
        const ringNum = (m as any).ring || getRingFromBout(sourceBout);
        const slot = (m.slot || '').toLowerCase().trim();
        
        const matchToUpdate = processedMatches.find((match: MatchData) => 
          match.ring === ringNum && isBoutMatch(match.bout, targetBout)
        ) || processedMatches.find((match: MatchData) => 
          isBoutMatch(match.bout, targetBout)
        );
        
        if (matchToUpdate) {
          const placeholderStr = `WINNER OF ${formatBoutNumber(matchToUpdate.ring || ringNum, sourceBout, boutNumberingMode)}`;
          if (slot.includes('blue') || slot.includes('chung')) {
            if (isPlaceholderPlayer(matchToUpdate.blue_name)) {
              matchToUpdate.blue_name = placeholderStr;
              if (isPlaceholderClubName(matchToUpdate.blue_club)) matchToUpdate.blue_club = '';
            }
          } else if (slot.includes('red') || slot.includes('hong')) {
            if (isPlaceholderPlayer(matchToUpdate.red_name)) {
              matchToUpdate.red_name = placeholderStr;
              if (isPlaceholderClubName(matchToUpdate.red_club)) matchToUpdate.red_club = '';
            }
          }
        }
      });

      // Save local backup mapping per ring
      const mappingsByRing: Record<string, BoutMapping[]> = {};
      const matchesByRing: Record<string, MatchData[]> = {};

      processedMatches.forEach(m => {
        const ringNum = m.ring || (bulkTargetRing !== 'auto' ? Number(bulkTargetRing) : 1);
        const sRing = ringNum.toString();
        if (!matchesByRing[sRing]) matchesByRing[sRing] = [];
        matchesByRing[sRing].push(m);
      });

      normalizedAppliedMappings.forEach(m => {
        const ringNum = (m as any).ring || (bulkTargetRing !== 'auto' ? Number(bulkTargetRing) : getRingFromBout(m.sourceBout));
        const sRing = ringNum.toString();
        if (!mappingsByRing[sRing]) mappingsByRing[sRing] = [];
        mappingsByRing[sRing].push(m);
      });

      const allRings = new Set([...Object.keys(mappingsByRing), ...Object.keys(matchesByRing)]);
      
      setBackupData(prev => {
        const next: Record<string, any> = { ...(prev || {}) };

        allRings.forEach(sRing => {
          const key = `${currentEventId}_${sRing}`;
          next[key] = {
            mappings: mappingsByRing[sRing] || [],
            matches: matchesByRing[sRing] || []
          };
        });

        try {
          localStorage.setItem('tkd_backup_data_v3', JSON.stringify(next));
        } catch (e) {
          console.warn("Could not write tkd_backup_data_v3 to localStorage:", e);
        }

        return next;
      });

      // Also persist backup data per ring to Firestore backup_data collection
      if (!isFirestoreQuotaExceeded) {
        const backupPromises = Array.from(allRings).map(sRing => {
          const key = `${currentEventId}_${sRing}`;
          const cleanMappings = JSON.parse(JSON.stringify(mappingsByRing[sRing] || []));
          const cleanMatches = JSON.parse(JSON.stringify(matchesByRing[sRing] || []));
          return setDoc(doc(db, 'backup_data', key), {
            eventId: currentEventId,
            ringNum: Number(sRing),
            mappings: sanitizeForFirestore(cleanMappings),
            matches: sanitizeForFirestore(cleanMatches),
            updatedAt: serverTimestamp()
          }).catch(err => console.error(`Error saving backup_data for key ${key}:`, err));
        });
        await Promise.all(backupPromises);
      }

      // 1. Clean up colliding stale event_logic docs for this event & save deduplicated mappings to Firestore
      if (!isFirestoreQuotaExceeded && normalizedAppliedMappings.length > 0) {
        try {
          const existingSnap = await getDocs(query(collection(db, 'event_logic'), where('eventId', '==', currentEventId)));
          const deletePromises: Promise<void>[] = [];
          existingSnap.docs.forEach(docSnap => {
            const ex = docSnap.data() as any;
            const collides = normalizedAppliedMappings.some(nm =>
              (isBoutMatch(ex.nextBout, nm.nextBout) && ex.slot === nm.slot) ||
              (isBoutMatch(ex.sourceBout, nm.sourceBout) && isBoutMatch(ex.nextBout, nm.nextBout))
            );
            if (collides) {
              deletePromises.push(deleteDoc(doc(db, 'event_logic', docSnap.id)));
            }
          });
          if (deletePromises.length > 0) {
            await Promise.all(deletePromises).catch(err => console.error("Error cleaning stale mappings:", err));
          }
        } catch (cleanupErr) {
          console.error("Error querying stale event_logic docs:", cleanupErr);
        }
      }

      const mappingPromises = normalizedAppliedMappings.map(m => {
        if (isFirestoreQuotaExceeded) return Promise.resolve();
        const { id: _localId, ...payload } = m as any;
        return addDoc(collection(db, 'event_logic'), {
          ...payload,
          createdAt: serverTimestamp()
        }).catch((err) => console.error("Error saving mapping document:", err));
      });

      // Also persist bracket matches + mappings to the "tournaments" doc to fully support the "Auto-fill from bracket data" button
      if (!isFirestoreQuotaExceeded) {
        await setDoc(doc(db, 'tournaments', currentEventId, 'bracket', 'data'), {
          matches: processedMatches,
          mappings: normalizedAppliedMappings,
          updatedAt: serverTimestamp()
        }).catch(err => console.error("Error saving tournaments bracket data:", err));
      }
      
      // Calculate ring totals
      const ringTotals = new Map<number, number>();
      processedMatches.forEach(m => {
        const boutNum = parseInt(m.bout.toString().replace(/[^0-9]/g, ''));
        if (!isNaN(boutNum)) {
          const currentMax = ringTotals.get(m.ring) || 0;
          if (boutNum > currentMax) ringTotals.set(m.ring, boutNum);
        }
      });

      normalizedAppliedMappings.forEach(m => {
        const sourceNum = parseInt((m.sourceBout || '').toString().replace(/[^0-9]/g, '') || '0');
        const nextNum = parseInt((m.nextBout || '').toString().replace(/[^0-9]/g, '') || '0');
        const rNum = (m as any).ring || getRingFromBout(m.sourceBout || '');
        if (sourceNum > (ringTotals.get(rNum) || 0)) ringTotals.set(rNum, sourceNum);
        if (nextNum > (ringTotals.get(rNum) || 0)) ringTotals.set(rNum, nextNum);
      });

      // 2. Update Rings: Load first matches directly to active rings slots (onDeck, inTheHole)
      const assignedMatchKeys = new Set<string>();
      const makeMatchKey = (ringNum: number, boutVal: string | number) =>
        `${ringNum}_${normalizeBoutWithRing(boutVal, ringNum)}`;

      const updatedRings = rings.map(r => {
        const ringMatches = processedMatches.filter(m => m.ring === r.ringNumber);
        
        let currentBout = r.currentBout;
        let onDeck = r.onDeck;
        let inTheHole = r.inTheHole;
        
        const total = ringTotals.get(r.ringNumber);
        const nextMaxTotal = total !== undefined ? total : r.totalBouts;

        const isCurrentBoutEmpty = !currentBout || !currentBout.blue_name || currentBout.eventId !== currentEventId;
        const isOnDeckEmpty = !onDeck || !onDeck.blue_name || onDeck.eventId !== currentEventId;
        const isInTheHoleEmpty = !inTheHole || !inTheHole.blue_name || inTheHole.eventId !== currentEventId;

        let availableMatchIndex = 0;

        if (isCurrentBoutEmpty) {
          currentBout = null;
        } else {
          const match = ringMatches.find(m => isBoutMatch(m.bout, currentBout!.bout));
          if (match) {
            currentBout = { ...currentBout, ...match };
            assignedMatchKeys.add(makeMatchKey(r.ringNumber, match.bout));
          }
        }

        if (isOnDeckEmpty) {
          if (availableMatchIndex < ringMatches.length) {
            onDeck = ringMatches[availableMatchIndex];
            assignedMatchKeys.add(makeMatchKey(r.ringNumber, onDeck.bout));
            availableMatchIndex++;
          } else {
            onDeck = null;
          }
        } else {
          const match = ringMatches.find(m => isBoutMatch(m.bout, onDeck!.bout));
          if (match) {
            onDeck = { ...onDeck, ...match };
            assignedMatchKeys.add(makeMatchKey(r.ringNumber, match.bout));
          }
        }

        if (isInTheHoleEmpty) {
          if (availableMatchIndex < ringMatches.length) {
            inTheHole = ringMatches[availableMatchIndex];
            assignedMatchKeys.add(makeMatchKey(r.ringNumber, inTheHole.bout));
            availableMatchIndex++;
          } else {
            inTheHole = null;
          }
        } else {
          const match = ringMatches.find(m => isBoutMatch(m.bout, inTheHole!.bout));
          if (match) {
            inTheHole = { ...inTheHole, ...match };
            assignedMatchKeys.add(makeMatchKey(r.ringNumber, match.bout));
          }
        }

        let nextBoutNo = r.nextBoutNumber || 1;
        if (currentBout) {
          nextBoutNo = getBoutNumber(currentBout.bout) + 1;
        }

        return {
          ...r,
          totalBouts: nextMaxTotal,
          currentBout,
          onDeck,
          inTheHole,
          nextBoutNumber: nextBoutNo,
          isFinalBouts: r.isFinalBouts || false,
          version: (r.version || 0) + 1,
          updatedAt: Date.now()
        };
      });

      localStorage.setItem('tkd_rings', JSON.stringify(updatedRings));
      setRings(updatedRings);
      
      // 3. Update Bout Queue (add only unassigned standby matches and deduplicate against existing queue)
      setBoutQueue(prev => {
        const unassignedMatches = processedMatches.filter(
          m => !assignedMatchKeys.has(makeMatchKey(m.ring, m.bout))
        );

        const newBouts = unassignedMatches.map(m => ({
          id: Math.random().toString(36).substr(2, 9),
          data: m
        }));
        
        const updatedQueue = [...prev];
        
        newBouts.forEach(nb => {
          const existingIndex = updatedQueue.findIndex(pb => 
            pb.data.ring === nb.data.ring && 
            pb.data.eventId === currentEventId &&
            isBoutMatch(pb.data.bout, nb.data.bout)
          );
          
          if (existingIndex !== -1) {
            const existingBout = updatedQueue[existingIndex];
            updatedQueue[existingIndex] = {
              ...existingBout,
              data: {
                ...existingBout.data,
                ...nb.data,
                bout: typeof existingBout.data.bout === 'number' || /^\d+$/.test(existingBout.data.bout.toString())
                  ? normalizeBoutWithRing(nb.data.bout, nb.data.ring)
                  : nb.data.bout
              }
            };
          } else {
            updatedQueue.push(nb);
          }
        });
        
        localStorage.setItem('tkd_bout_queue', JSON.stringify(updatedQueue));
        return updatedQueue;
      });

      await Promise.all(mappingPromises).catch(err => console.error("Error with mapping promises:", err));

      if (setMappings) {
        setMappings(prev => {
          const filtered = prev.filter(pm => {
            if (pm.eventId !== currentEventId) return true;
            const collides = normalizedAppliedMappings.some(nm =>
              (isBoutMatch(pm.nextBout, nm.nextBout) && pm.slot === nm.slot) ||
              (isBoutMatch(pm.sourceBout, nm.sourceBout) && isBoutMatch(pm.nextBout, nm.nextBout))
            );
            return !collides;
          });
          return [...filtered, ...normalizedAppliedMappings];
        });
      }

      const assignedRingNumber = bulkTargetRing !== 'auto' 
        ? Number(bulkTargetRing) 
        : (processedMatches[0]?.ring || 1);

      if (onSelectRing) {
        onSelectRing(assignedRingNumber);
      }

      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('tkd_force_propagate_winners'));
      }, 150);

      setStatusMessage(`Applied ${processedMatches.length} matches and ${normalizedAppliedMappings.length} advancement mappings to Ring ${assignedRingNumber}.`);
      if (onSuccess) onSuccess();
      setPreviewData(null);
      setFile(null);
    } catch (err: any) {
      console.error("Apply Error:", err);
      setError("Failed to save mappings to the system.");
      if (err.code === 'resource-exhausted' || err.message?.toLowerCase().includes('quota')) {
        handleGlobalQuotaTrigger();
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const syncToSheet = async () => {
    if (!previewData || !currentEvent) return;
    
    const sheetUrl = currentEvent.sheetUrl;
    if (!sheetUrl) {
      setError("No Google Sheet URL configured for this event. Please set it in Settings.");
      return;
    }

    setIsSyncing(true);
    setError(null);
    setStatusMessage(null);
    try {
      let successCount = 0;
      for (const match of previewData.matches) {
        const success = await syncToGoogleSheets(sheetUrl, match, currentEvent.name);
        if (success) successCount++;
      }
      setStatusMessage(`Synced ${successCount} matches to Google Sheets.`);
    } catch (err) {
      console.error("Sync Error:", err);
      setError("Failed to sync matches to Google Sheets.");
    } finally {
      setIsSyncing(false);
    }
  };

  const downloadMatchesCSV = () => {
    if (!previewData) return;
    
    const headers = ["Bout #", "Category", "Blue Player", "Blue Club", "Red Player", "Red Club"];
    const rows = previewData.matches.map(m => [
      formatBoutNumber(m.ring || 1, m.bout, boutNumberingMode),
      m.category,
      m.blue_name,
      m.blue_club,
      m.red_name,
      m.red_club
    ]);
    
    const csvContent = [headers, ...rows].map(e => e.join(",")).join("\n");
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", `matches_${currentEvent?.name || 'export'}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-8 max-w-5xl mx-auto">
      <AnimatePresence>
        {showDuplicateModal && pendingFile && (
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl"
            >
              <div className="w-16 h-16 bg-amber-100 rounded-2xl flex items-center justify-center mb-6 mx-auto">
                <AlertCircle size={32} className="text-amber-600" />
              </div>
              <h3 className="text-xl font-black text-center text-slate-900 mb-2">Duplicate File Detected</h3>
              <p className="text-slate-500 text-center mb-8">
                You have already processed a file named <strong className="text-slate-700">"{pendingFile.name}"</strong> with the same size. Are you sure you want to upload it again?
              </p>
              <div className="flex gap-4">
                <button 
                  onClick={() => {
                    setShowDuplicateModal(false);
                    setPendingFile(null);
                  }}
                  className="flex-1 px-6 py-3 bg-slate-100 text-slate-700 font-bold rounded-xl hover:bg-slate-200 transition-colors"
                >
                  Cancel
                </button>
                <button 
                  onClick={() => {
                    acceptFile(pendingFile);
                    setShowDuplicateModal(false);
                    setPendingFile(null);
                  }}
                  className="flex-1 px-6 py-3 bg-amber-500 text-white font-bold rounded-xl hover:bg-amber-600 transition-colors"
                >
                  Upload Anyway
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <div className="bg-white rounded-[2.5rem] p-8 border border-slate-200 shadow-sm">
        <div className="flex items-center justify-between gap-4 mb-8">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-indigo-600 rounded-2xl flex items-center justify-center shadow-lg shadow-indigo-900/20">
              <RefreshCw size={24} className="text-white" />
            </div>
            <div>
              <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tight italic">AI Bracket Setup</h2>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mt-1">Upload PDF/Image to auto-generate matches & mappings</p>
            </div>
          </div>
        </div>

        {!currentEventId ? (
          <div className="p-12 bg-indigo-50 border-2 border-dashed border-indigo-200 rounded-[2rem] text-center space-y-6">
            <div className="w-20 h-20 bg-indigo-100 rounded-3xl flex items-center justify-center mx-auto">
              <RefreshCw className="text-indigo-600 animate-spin-slow" size={40} />
            </div>
            <div className="space-y-2">
              <h3 className="text-2xl font-black text-indigo-900 uppercase tracking-tight italic">Select Active Event</h3>
              <p className="text-sm text-indigo-700 font-medium">To use AI Setup, please link this session to a tournament event first.</p>
            </div>
            
            <div className="flex flex-col items-center gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-lg mx-auto">
                {events.map((e, idx) => (
                  <button
                    key={`${e.id}-${idx}`}
                    onClick={() => onSelectEvent?.(e.id)}
                    className="p-4 bg-white border border-indigo-100 rounded-2xl text-left hover:border-indigo-400 hover:shadow-lg transition-all group"
                  >
                    <p className="text-xs font-black text-indigo-600 uppercase tracking-widest mb-1 group-hover:text-indigo-700">{e.ringQuantity} Rings</p>
                    <p className="text-sm font-bold text-slate-800">{e.name}</p>
                  </button>
                ))}
              </div>
              
              {events.length === 0 && (
                <div className="p-4 bg-white/50 border border-indigo-100 rounded-xl">
                  <p className="text-xs font-bold text-indigo-500">No events found. Create one in Settings &gt; Event Management.</p>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-8">
            {/* Upload Area */}
            <div 
              onClick={() => fileInputRef.current?.click()}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={cn(
                "p-12 border-4 border-dashed rounded-[3rem] text-center cursor-pointer transition-all group",
                isDragging ? "border-indigo-400 bg-indigo-50 scale-[1.02]" :
                file ? "border-green-200 bg-green-50" : "border-slate-100 bg-slate-50 hover:border-indigo-200 hover:bg-indigo-50"
              )}
            >
              <input 
                type="file" 
                ref={fileInputRef} 
                onChange={handleFileChange} 
                onClick={(e) => { (e.target as HTMLInputElement).value = '' }}
                className="hidden" 
                accept=".pdf,.png,.jpg,.jpeg,.csv,.xlsx"
              />
              
              {file || (previewData && previewData.fileName) ? (
                <div className="space-y-4">
                  <div className="w-20 h-20 bg-green-600 rounded-3xl flex items-center justify-center mx-auto shadow-xl shadow-green-900/20">
                    {(file?.type || previewData?.fileType || '').includes('pdf') ? <FileText size={40} className="text-white" /> : <FileIcon size={40} className="text-white" />}
                  </div>
                  <div>
                    <p className="text-xl font-black text-slate-900">{file?.name || previewData?.fileName}</p>
                    <p className="text-sm font-bold text-green-600 uppercase tracking-widest mt-1">
                      {file ? "File Ready for Processing" : "Previously Analyzed Results"}
                    </p>
                  </div>
                  <button 
                    onClick={(e) => { e.stopPropagation(); clearResults(); }}
                    className="text-xs font-bold text-slate-400 hover:text-red-600 uppercase tracking-widest flex items-center gap-1 mx-auto"
                  >
                    <X size={14} /> {file ? "Remove File" : "Clear Results"}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="w-20 h-20 bg-slate-200 rounded-3xl flex items-center justify-center mx-auto group-hover:bg-indigo-600 transition-colors">
                    <Upload size={40} className="text-slate-400 group-hover:text-white transition-colors" />
                  </div>
                  <div>
                    <p className="text-xl font-black text-slate-900">Drop Bracket PDF or Image here</p>
                    <p className="text-sm font-bold text-slate-400 uppercase tracking-widest mt-1">Supports PDF, PNG, JPG, CSV, Excel</p>
                  </div>
                </div>
              )}
            </div>

            {statusMessage && (
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between gap-3 text-emerald-700 text-sm font-bold">
                <div className="flex items-center gap-3">
                  <CheckCircle2 size={20} className="shrink-0" />
                  <span>{statusMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setStatusMessage(null)}
                  className="text-emerald-500 hover:text-emerald-700"
                >
                  <X size={16} />
                </button>
              </div>
            )}

            {error && (
              <div className="p-4 bg-red-50 border border-red-100 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-red-600 text-sm font-bold">
                <div className="flex items-center gap-3 flex-1 min-w-[240px]">
                  <AlertCircle size={20} className="shrink-0" />
                  <span>{error}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {file && (
                    <button
                      type="button"
                      onClick={() => processFile()}
                      className="px-3.5 py-1.5 bg-slate-900 text-white text-xs font-black rounded-xl hover:bg-slate-800 transition-colors shadow-sm"
                    >
                      Process File Again
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* AI Settings */}
            <div className="flex flex-wrap items-center gap-6 p-6 bg-white rounded-3xl border border-slate-200 shadow-sm">
              <div className="flex items-center gap-3">
                <div className={cn(
                  "w-10 h-10 rounded-xl flex items-center justify-center transition-all",
                  isThinkingMode ? "bg-indigo-600 text-white shadow-lg shadow-indigo-200" : "bg-slate-100 text-slate-400"
                )}>
                  <Sparkles size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black uppercase tracking-widest text-slate-900">Deep Thinking Mode</span>
                    <button 
                      onClick={() => setIsThinkingMode(!isThinkingMode)}
                      className={cn(
                        "w-10 h-5 rounded-full relative transition-all",
                        isThinkingMode ? "bg-indigo-600" : "bg-slate-200"
                      )}
                    >
                      <div className={cn(
                        "absolute top-1 w-3 h-3 bg-white rounded-full transition-all",
                        isThinkingMode ? "left-6" : "left-1"
                      )} />
                    </button>
                  </div>
                  <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">
                    {isThinkingMode ? "Using Pro Model + Reasoning (Slower, More Accurate)" : "Using Flash Model (Faster, Standard Accuracy)"}
                  </p>
                </div>
              </div>

              <div className="h-8 w-px bg-slate-100 hidden md:block" />

              <div className="flex items-center gap-3">
                <div className={cn(
                  "w-10 h-10 rounded-xl flex items-center justify-center transition-all",
                  isPoomsaeMode ? "bg-purple-600 text-white shadow-lg shadow-purple-200" : "bg-slate-100 text-slate-400"
                )}>
                  <Zap size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black uppercase tracking-widest text-slate-900">Individual Poomsae Mode</span>
                    <button 
                      onClick={() => setIsPoomsaeMode(!isPoomsaeMode)}
                      className={cn(
                        "w-10 h-5 rounded-full relative transition-all",
                        isPoomsaeMode ? "bg-purple-600" : "bg-slate-200"
                      )}
                    >
                      <div className={cn(
                        "absolute top-1 w-3 h-3 bg-white rounded-full transition-all",
                        isPoomsaeMode ? "left-6" : "left-1"
                      )} />
                    </button>
                  </div>
                  <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">Map every player as a sequential performance (e.g. 1, 2, 3...)</p>
                </div>
              </div>
            </div>

            {/* Admin Note Section */}
            <div className="space-y-2">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Additional Instructions for AI (Optional)</label>
              <textarea 
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                placeholder="e.g. Ignore the first page, or only extract matches for Ring 3, or names are written in a specific way..."
                className="w-full p-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold outline-none focus:ring-2 focus:ring-indigo-500 transition-all min-h-[100px] resize-none"
              />
            </div>

            <div className="flex justify-center">
              <button
                onClick={processFile}
                disabled={!file || isProcessing}
                className="px-12 py-5 bg-indigo-600 text-white rounded-[2rem] font-black uppercase tracking-widest hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 transition-all shadow-xl shadow-indigo-200 flex items-center gap-3"
              >
                {isProcessing ? <RefreshCw size={24} className="animate-spin" /> : <GitBranch size={24} />}
                {isProcessing ? "Analyzing Bracket with AI..." : "Analyze with AI"}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Preview Area */}
      <AnimatePresence>
        {previewData && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-white rounded-[2.5rem] border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="p-8 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-green-600 rounded-2xl flex items-center justify-center">
                  <CheckCircle2 size={24} className="text-white" />
                </div>
                <div>
                  <h3 className="text-xl font-black uppercase tracking-tight italic">AI Extraction Results</h3>
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mt-1">Review before applying to system</p>
                </div>
              </div>
              <div className="flex items-center gap-4">
                <div className="flex bg-white/10 p-1 rounded-xl">
                  <button 
                    onClick={() => setActivePreviewTab('matches')}
                    className={cn(
                      "px-4 py-2 text-[10px] font-black uppercase tracking-widest rounded-lg transition-all",
                      activePreviewTab === 'matches' ? "bg-white text-slate-900" : "text-slate-400 hover:text-white"
                    )}
                  >
                    Matches ({previewData.matches.length})
                  </button>
                  <button 
                    onClick={() => setActivePreviewTab('mappings')}
                    className={cn(
                      "px-4 py-2 text-[10px] font-black uppercase tracking-widest rounded-lg transition-all",
                      activePreviewTab === 'mappings' ? "bg-white text-slate-900" : "text-slate-400 hover:text-white"
                    )}
                  >
                    Mappings ({previewData.mappings.length})
                  </button>
                </div>
                <button 
                  onClick={clearResults}
                  className="p-2 text-slate-400 hover:text-red-400 transition-colors"
                  title="Clear Results"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="p-8 space-y-8">
              {/* Target Court / Ring Assignment Card */}
              <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 p-5 rounded-3xl border border-indigo-500/30 text-white flex flex-col md:flex-row items-center justify-between gap-4 shadow-xl">
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-600 flex items-center justify-center text-white shadow-lg shadow-indigo-600/30 shrink-0">
                    <LayoutGrid size={24} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="font-black text-sm uppercase tracking-wider text-white">Target Court / Ring Assignment</h4>
                      <span className="bg-indigo-500/30 text-indigo-300 text-[10px] font-black px-2 py-0.5 rounded-full uppercase tracking-wider border border-indigo-400/30">
                        Admin Selection
                      </span>
                    </div>
                    <p className="text-xs text-indigo-200 mt-0.5">
                      Select which ring to put this boutchart into (assigns matches to Dashboard, Court Queue & Advancement Logic).
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 w-full md:w-auto justify-end">
                  <span className="text-xs font-black text-indigo-300 uppercase tracking-widest">
                    Assign All Bouts To:
                  </span>
                  <select
                    value={bulkTargetRing}
                    onChange={(e) => {
                      const val = e.target.value === 'auto' ? 'auto' : Number(e.target.value);
                      handleBulkRingChange(val);
                    }}
                    className="bg-slate-800 text-white font-black text-xs md:text-sm px-4 py-2.5 rounded-xl border border-indigo-400/50 outline-none focus:ring-2 focus:ring-indigo-400 cursor-pointer shadow-md"
                  >
                    <option value="auto">Auto-detect from Bout Numbers</option>
                    {availableRings.map(r => (
                      <option key={r.ringNumber} value={r.ringNumber} className="bg-slate-900 text-white font-bold">
                        Ring {r.ringNumber} {namingMode === 'alphabet' ? `(Court ${String.fromCharCode(64 + r.ringNumber)})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {activePreviewTab === 'matches' ? (
                <div className="space-y-6">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-black text-slate-900 uppercase tracking-widest">Initial Matches Found</h4>
                    <div className="flex items-center gap-4">
                      <button 
                        onClick={refineWithAI}
                        disabled={isProcessing}
                        className="flex items-center gap-2 text-xs font-black text-amber-600 uppercase tracking-widest hover:text-amber-700 disabled:opacity-50"
                      >
                        {isProcessing ? <RefreshCw size={16} className="animate-spin" /> : <Sparkles size={16} />}
                        Refine with AI
                      </button>
                      <button 
                        onClick={syncToSheet}
                        disabled={isSyncing}
                        className="flex items-center gap-2 text-xs font-black text-green-600 uppercase tracking-widest hover:text-green-700 disabled:opacity-50"
                      >
                        {isSyncing ? <RefreshCw size={16} className="animate-spin" /> : <Send size={16} />}
                        Sync to Google Sheet
                      </button>
                      <button 
                        onClick={downloadMatchesCSV}
                        className="flex items-center gap-2 text-xs font-black text-indigo-600 uppercase tracking-widest hover:text-indigo-700"
                      >
                        <FileSpreadsheet size={16} /> Download CSV
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto rounded-2xl border border-slate-100">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-100">
                          <th className="px-4 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Ring</th>
                          <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Bout #</th>
                          <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Category</th>
                          <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">{isPoomsaeMode ? 'Performer' : 'Blue Player'}</th>
                          {!isPoomsaeMode && <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Red Player</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-50">
                        {previewData.matches.map((m, i) => (
                          <tr key={i} className="hover:bg-slate-50 transition-colors">
                            <td className="px-4 py-4">
                              <select
                                value={m.ring || 1}
                                onChange={(e) => handleMatchEdit(i, 'ring', Number(e.target.value))}
                                className="bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-black px-2.5 py-1 rounded-lg border border-slate-200 outline-none cursor-pointer"
                              >
                                {availableRings.map(r => (
                                  <option key={r.ringNumber} value={r.ringNumber}>
                                    Ring {r.ringNumber} {namingMode === 'alphabet' ? `(${String.fromCharCode(64 + r.ringNumber)})` : ''}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-6 py-4">
                              <input 
                                type="text" 
                                value={formatBoutNumber(m.ring || 1, m.bout, boutNumberingMode)} 
                                onChange={(e) => handleMatchEdit(i, 'bout', e.target.value)}
                                className="w-16 text-sm font-black text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-indigo-500 outline-none transition-colors"
                              />
                            </td>
                            <td className="px-6 py-4">
                              <input 
                                type="text" 
                                value={m.category || ''} 
                                onChange={(e) => handleMatchEdit(i, 'category', e.target.value)}
                                className="w-full text-xs font-bold text-slate-500 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-indigo-500 outline-none transition-colors"
                              />
                            </td>
                            <td className="px-6 py-4">
                              <input 
                                type="text" 
                                value={m.blue_name || ''} 
                                onChange={(e) => handleMatchEdit(i, 'blue_name', e.target.value)}
                                placeholder={isPoomsaeMode ? "Performer Name" : "Blue Name"}
                                className={cn(
                                  "w-full text-sm font-black bg-transparent border-b border-transparent outline-none transition-colors mb-1",
                                  isPoomsaeMode ? "text-slate-900 hover:border-slate-300 focus:border-slate-500" : "text-blue-600 hover:border-blue-300 focus:border-blue-500"
                                )}
                              />
                              <input 
                                type="text" 
                                value={m.blue_club || ''} 
                                onChange={(e) => handleMatchEdit(i, 'blue_club', e.target.value)}
                                placeholder={isPoomsaeMode ? "Performer Club" : "Blue Club"}
                                className={cn(
                                  "w-full text-[10px] font-bold uppercase bg-transparent border-b border-transparent outline-none transition-colors",
                                  isPoomsaeMode ? "text-slate-500 hover:border-slate-300 focus:border-slate-500" : "text-slate-400 hover:border-slate-300 focus:border-blue-500"
                                )}
                              />
                            </td>
                            {!isPoomsaeMode && (
                              <td className="px-6 py-4">
                                <input 
                                  type="text" 
                                  value={m.red_name || ''} 
                                  onChange={(e) => handleMatchEdit(i, 'red_name', e.target.value)}
                                  placeholder="Red Name"
                                  className="w-full text-sm font-black text-red-600 bg-transparent border-b border-transparent hover:border-red-300 focus:border-red-500 outline-none transition-colors mb-1"
                                />
                                <input 
                                  type="text" 
                                  value={m.red_club || ''} 
                                  onChange={(e) => handleMatchEdit(i, 'red_club', e.target.value)}
                                  placeholder="Red Club"
                                  className="w-full text-[10px] font-bold text-slate-400 uppercase bg-transparent border-b border-transparent hover:border-slate-300 focus:border-red-500 outline-none transition-colors"
                                />
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="space-y-6">
                  <h4 className="text-sm font-black text-slate-900 uppercase tracking-widest">Advancement Logic Found</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {previewData.mappings.map((m, i) => (
                      <div key={i} className="p-4 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between group hover:border-indigo-200 transition-all">
                        <div className="flex items-center gap-3">
                          <div className="w-12 h-10 bg-white rounded-xl border border-slate-200 flex items-center justify-center shadow-sm">
                            <input 
                              type="text" 
                              value={formatBoutNumber(1, m.sourceBout || '', boutNumberingMode)} 
                              onChange={(e) => handleMappingEdit(i, 'sourceBout', e.target.value)}
                              className="w-full text-center font-black text-slate-900 bg-transparent outline-none"
                            />
                          </div>
                          <ChevronRight size={16} className="text-slate-300" />
                          <div className="w-12 h-10 bg-indigo-600 rounded-xl flex items-center justify-center shadow-lg shadow-indigo-900/20">
                            <input 
                              type="text" 
                              value={formatBoutNumber(1, m.nextBout || '', boutNumberingMode)} 
                              onChange={(e) => handleMappingEdit(i, 'nextBout', e.target.value)}
                              className="w-full text-center font-black text-white bg-transparent outline-none placeholder-indigo-300"
                            />
                          </div>
                        </div>
                        <select 
                          value={m.slot || 'Chung'} 
                          onChange={(e) => handleMappingEdit(i, 'slot', e.target.value)}
                          className={cn(
                            "px-2 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest outline-none cursor-pointer border-none",
                            m.slot === 'Chung' ? "bg-blue-100 text-blue-600" : "bg-red-100 text-red-600"
                          )}
                        >
                          <option value="Chung">CHUNG</option>
                          <option value="Hong">HONG</option>
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Total Bouts Summary */}
              <div className="bg-slate-50 p-6 rounded-3xl border border-slate-200">
                <h4 className="text-sm font-black text-slate-900 uppercase tracking-widest mb-4 flex items-center gap-2">
                  <Trophy size={18} className="text-red-600" />
                  Calculated Total Bouts Per Ring
                </h4>
                <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
                  {(() => {
                    const ringTotals = new Map<number, number>();
                    
                    const getRingFromBout = (bout: string) => {
                      if (bulkTargetRing !== 'auto') return Number(bulkTargetRing);
                      const boutNum = parseInt(bout.replace(/[^0-9]/g, ''));
                      if (!isNaN(boutNum) && boutNum >= 1000) {
                        const calcRing = Math.floor(boutNum / 1000);
                        if (calcRing <= 12) return calcRing;
                      }
                      const prefix = bout.charAt(0).toUpperCase();
                      if (prefix === 'A') return 1;
                      if (prefix === 'B') return 2;
                      if (prefix === 'C') return 3;
                      if (prefix === 'D') return 4;
                      if (prefix === 'E') return 5;
                      if (prefix === 'F') return 6;
                      if (prefix === 'G') return 7;
                      if (prefix === 'H') return 8;
                      if (prefix === 'I') return 9;
                      if (prefix === 'J') return 10;
                      if (prefix === 'K') return 11;
                      if (prefix === 'L') return 12;
                      return 1;
                    };

                    previewData.matches.forEach(m => {
                      const boutStr = (m.bout || '').toString();
                      const boutNum = parseInt(boutStr.replace(/[^0-9]/g, ''));
                      const ringNum = Number(m.ring || getRingFromBout(boutStr));
                      if (!isNaN(boutNum)) {
                        const currentMax = ringTotals.get(ringNum) || 0;
                        if (boutNum > currentMax) ringTotals.set(ringNum, boutNum);
                      }
                    });

                    previewData.mappings.forEach(m => {
                      const sourceStr = (m.sourceBout || '').toString();
                      const nextStr = (m.nextBout || '').toString();
                      const sourceNum = parseInt(sourceStr.replace(/[^0-9]/g, '') || '0');
                      const nextNum = parseInt(nextStr.replace(/[^0-9]/g, '') || '0');
                      
                      const matchingSource = previewData.matches.find((match: MatchData) => isBoutMatch(match.bout, m.sourceBout));
                      const matchingNext = previewData.matches.find((match: MatchData) => isBoutMatch(match.bout, m.nextBout));

                      const sRing = matchingSource ? Number(matchingSource.ring) : getRingFromBout(sourceStr);
                      const nRing = matchingNext ? Number(matchingNext.ring) : getRingFromBout(nextStr);

                      if (sourceNum > (ringTotals.get(sRing) || 0)) ringTotals.set(sRing, sourceNum);
                      if (nextNum > (ringTotals.get(nRing) || 0)) ringTotals.set(nRing, nextNum);
                    });

                    return Array.from(ringTotals.entries())
                      .sort(([a], [b]) => a - b)
                      .map(([ringNum, maxBout]) => (
                        <div key={ringNum} className="bg-white p-4 rounded-2xl border border-slate-100 shadow-sm">
                          <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Ring {ringNum}</p>
                          <p className="text-xl font-black text-slate-800">{maxBout}</p>
                        </div>
                      ));
                  })()}
                </div>
              </div>

              <div className="mt-12 flex flex-col items-center gap-4">
                <p className="text-xs font-bold text-slate-500 text-center max-w-md">
                  Applying will save the **Advancement Mappings** and load the **Initial Players** into the Match Queue. 
                  You can also sync these to your Google Sheet using the button in the Results section.
                </p>
                <button 
                  onClick={handleApply}
                  disabled={isProcessing}
                  className="px-12 py-5 bg-green-600 text-white rounded-[2rem] font-black uppercase tracking-widest hover:bg-green-700 transition-all shadow-xl shadow-green-200 flex items-center gap-3"
                >
                  {isProcessing ? <RefreshCw size={24} className="animate-spin" /> : <Save size={24} />}
                  Apply Mappings to System
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
