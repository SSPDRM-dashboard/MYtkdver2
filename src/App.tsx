import React, { useState, useEffect, useCallback, useRef, Component } from 'react';
import { 
  Trophy, 
  Users, 
  LayoutDashboard, 
  Settings, 
  Bell, 
  Shield, 
  ShieldOff, 
  Plus, 
  ChevronLeft,
  Search,
  CheckCircle2,
  Check,
  AlertCircle,
  QrCode,
  CreditCard,
  Trash2,
  LogIn,
  LogOut,
  UserPlus,
  Key,
  User as UserIcon,
  Lock,
  Edit2,
  Calendar,
  AlertTriangle,
  Monitor,
  Maximize,
  Minimize,
  RefreshCw,
  X,
  Database,
  Download,
  Play,
  ArrowLeft,
  ClipboardCheck,
  PieChart,
  Layers,
  RotateCcw,
  Pause,
  Upload,
  Image,
  ChevronDown,
  ChevronRight,
  LayoutGrid,
  Clock,
  Square,
  Copy,
  Users2,
  Volume2,
  Link2
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { QRCodeSVG } from 'qrcode.react';
import { MatchData, RingStatus, EventData, BoutMapping, MatchHistoryItem, AdminBoutOverride, RingWinnerBroadcast, RingTimerState, RingPoomsaeSelection, PoomsaeJudgeScore, RingPoomsaeScoringTarget, PoomsaeSideScoreSummary, PoomsaeJudgeBreakdownItem, PoomsaeJudgePresence } from './types';
import { PoomsaeScreenView } from './components/PoomsaeScreenView';
import { JudgeScoringView } from './components/JudgeScoringView';
import { WaychampSettings, WaychampStatusResponse, WaychampPendingResult, WaychampPoomsaePendingResult, WaychampMatStatus } from './components/WaychampSettings';
import { buildPoomsaeJudgeScoreDocId, calculatePoomsaePanelScore, clampAccuracy, clampPresentation, formatPoomsaeScore, round2 } from './lib/poomsaeScoring';
import { speakTaekwondoCommand, stopTaekwondoVoice, TaekwondoVoicePhase } from './lib/taekwondoVoice';
import { TASheet } from './components/TASheet';
import { InspectionLogs } from './components/InspectionLogs';
import { RingSummary } from './components/RingSummary';
import { AdminMapping } from './components/AdminMapping';
import { AIBracketSetup } from './components/AIBracketSetup';
import { TournamentAssistant } from './components/TournamentAssistant';
import { SearchWinner } from './components/SearchWinner';
import { EventReport } from './components/EventReport';
import { BoutChart } from './components/BoutChart';
import { AdminFontSizeControls } from './components/AdminFontSizeControls';
import { PlayerLogoBadge } from './components/PlayerLogoBadge';
import { TeamLogosManagerModal } from './components/TeamLogosManagerModal';
import { 
  syncToGoogleSheets as rawSyncToGoogleSheets, 
  updateWinnerInGoogleSheets as rawUpdateWinnerInGoogleSheets, 
  updateBoutDetailsInGoogleSheets as rawUpdateBoutDetailsInGoogleSheets, 
  updatePointsInGoogleSheets as rawUpdatePointsInGoogleSheets,
  updateTransferInGoogleSheets as rawUpdateTransferInGoogleSheets,
  testSync 
} from './services/googleSheets';
import { cn, normalizeBoutNumber, normalizeBoutWithRing, getBoutNumber, formatBoutNumber, isBoutMatch, parseRingNumber, extractWinnerOfBout, getEventSpreadsheetUrl, getEventWebAppUrl, findBoutOverride } from './lib/utils';
import { collection, addDoc, onSnapshot, query, orderBy, limit, serverTimestamp, doc, setDoc, deleteDoc, getDoc, getDocFromServer, where, getDocs } from 'firebase/firestore';
import { db, disableFirestoreNetwork } from './firebase';
import Papa from 'papaparse';

function sanitizeForFirestore(obj: any): any {
  if (obj === undefined) return null;
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore);
  
  const sanitized: any = {};
  for (const key in obj) {
    if (obj[key] !== undefined) {
      sanitized[key] = sanitizeForFirestore(obj[key]);
    }
  }
  return sanitized;
}

// Simple deep equality check to prevent redundant writes
function isEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!keysB.includes(key) || !isEqual(a[key], b[key])) return false;
  }
  return true;
}

function cleanPlaceholder(text?: string | null): string {
  if (!text || typeof text !== 'string') return "---";
  const t = text.trim().toUpperCase();
  const placeholders = ["NEW COMPETITOR", "CLUB A", "CLUB B", "OPEN CATEGORY", "---", "-"];
  if (placeholders.includes(t)) return "---";
  return text;
}

function hasPlayers(bout: MatchData | null | undefined): boolean {
  if (!bout) return false;
  return cleanPlaceholder(bout.blue_name) !== "---" || cleanPlaceholder(bout.red_name) !== "---";
}

function formatTimerMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const POOMSAE_FORMS = [
  'Taegeuk Il Jang (1)',
  'Taegeuk Ee Jang (2)',
  'Taegeuk Sam Jang (3)',
  'Taegeuk Sa Jang (4)',
  'Taegeuk Oh Jang (5)',
  'Taegeuk Yuk Jang (6)',
  'Taegeuk Chil Jang (7)',
  'Taegeuk Pal Jang (8)',
  'Koryo',
  'Keumgang',
  'Taebaek',
  'Pyongwon',
  'Sipjin',
  'Jitae',
  'Chonkwon',
  'Hansu',
  'Ilyeo'
] as const;

export let isFirestoreQuotaExceeded = localStorage.getItem('tkd_disable_firebase') === 'true';

export const handleGlobalQuotaTrigger = () => {
  isFirestoreQuotaExceeded = true;
  disableFirestoreNetwork();
  window.dispatchEvent(new CustomEvent('firestore-quota-exceeded'));
};

export const manuallyDisableFirebase = () => {
  localStorage.setItem('tkd_disable_firebase', 'true');
  handleGlobalQuotaTrigger();
};

export const manuallyEnableFirebase = () => {
  window.dispatchEvent(new CustomEvent('request-reboot'));
};

function useLocalState<T>(key: string, initialValue: T) {
  const [state, setState] = useState<T>(() => {
    const saved = localStorage.getItem(key);
    if (saved !== null) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        return saved as unknown as T;
      }
    }
    return initialValue;
  });

  const setLocalState = React.useCallback((updater: T | ((prev: T) => T)) => {
    setState(prev => {
      const newValue = typeof updater === 'function' ? (updater as any)(prev) : updater;
      localStorage.setItem(key, JSON.stringify(newValue));
      return newValue;
    });
  }, [key]);

  return [state, setLocalState] as const;
}

const SYNC_TAB_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

function canClientWriteToCloud(): boolean {
  if (typeof window !== 'undefined') {
    const viewParam = new URLSearchParams(window.location.search).get('view')?.toLowerCase().trim();
    const readOnlyViews = [
      'public',
      'poomsae',
      'poomsae1',
      'poomsae2',
      'court',
      'court1',
      'court2',
      'screen1',
      'screen2',
      'poomsae_screen',
      'poomsae_screen_2',
      'court_screen',
      'court_screen_2',
      'court-1',
      'court-2',
      'poomsae-1',
      'poomsae-2',
      'screen-1',
      'screen-2',
      'judge',
      'j'
    ];
    if (viewParam && readOnlyViews.includes(viewParam)) return false;
  }
  const savedUser = localStorage.getItem('tkd_user');
  if (savedUser) {
    try {
      const parsed = JSON.parse(savedUser);
      return ['admin', 'user', 'ta'].includes(parsed?.role);
    } catch {
      return false;
    }
  }
  return false;
}

export function useSyncedState<T>(key: string, initialValue: T) {
  const [state, setState] = useState<T>(() => {
    const saved = localStorage.getItem(key);
    if (saved !== null) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        return saved as unknown as T;
      }
    }
    return initialValue;
  });

  const lastRemoteValue = useRef<string>('');
  const timeoutRef = useRef<any>(null);
  const latestValueRef = useRef<T>(state);
  const inFlightValueRef = useRef<string | null>(null);

  // Keep latestValueRef synced with the current state as a fallback
  useEffect(() => {
    latestValueRef.current = state;
  }, [state]);

  // Same-browser cross-tab instant sync via BroadcastChannel & localStorage 'storage' event
  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('tkd_synced_state');
        channel.onmessage = (event) => {
          const msg = event.data as { key?: string; value?: T; sender?: string } | undefined;
          if (!msg || msg.sender === SYNC_TAB_ID || msg.key !== key) return;
          const incomingStr = JSON.stringify(msg.value);
          if (incomingStr !== JSON.stringify(latestValueRef.current)) {
            lastRemoteValue.current = incomingStr;
            latestValueRef.current = msg.value as T;
            try {
              localStorage.setItem(key, incomingStr);
            } catch {}
            setState(msg.value as T);
          }
        };
      }
    } catch {
      // ignore BroadcastChannel errors
    }

    const handleStorage = (e: StorageEvent) => {
      if (e.key === key && e.newValue !== null) {
        try {
          if (e.newValue !== JSON.stringify(latestValueRef.current)) {
            const parsed = JSON.parse(e.newValue) as T;
            lastRemoteValue.current = e.newValue;
            latestValueRef.current = parsed;
            setState(parsed);
          }
        } catch {
          // ignore parse errors
        }
      }
    };
    window.addEventListener('storage', handleStorage);

    return () => {
      if (channel) channel.close();
      window.removeEventListener('storage', handleStorage);
    };
  }, [key]);

  useEffect(() => {
    if (isFirestoreQuotaExceeded) {
      return;
    }

    let isMounted = true;
    let unsub = () => {};

    const handleQuota = () => {
      handleGlobalQuotaTrigger();
      unsub();
    };

    const handleGlobalQuota = () => {
      unsub();
    };
    window.addEventListener('firestore-quota-exceeded', handleGlobalQuota);

    if (isFirestoreQuotaExceeded) return;
    try {
      unsub = onSnapshot(doc(db, 'sync', key), (document) => {
        if (!isMounted) return;

        if (document.exists()) {
          let remoteValue = document.data().value;
          const canWrite = canClientWriteToCloud();
          
          // CRDT Last-Write-Wins Merge for tkd_rings on authorized writer clients only;
          // read-only clients (Court Screen URL, Public Display, unauthenticated viewers) must always accept remote snapshots directly.
          if (canWrite && key === 'tkd_rings' && Array.isArray(remoteValue)) {
            const localRings = (latestValueRef.current || []) as any[];
            const remoteRings = remoteValue as any[];
            
            const allRingNumbers = Array.from(new Set([
              ...localRings.map(r => r.ringNumber),
              ...remoteRings.map(r => r.ringNumber)
            ])).sort((a, b) => a - b);

            const mergedRings = allRingNumbers.map(ringNum => {
              const localRing = localRings.find(r => r.ringNumber === ringNum);
              const remoteRing = remoteRings.find(r => r.ringNumber === ringNum);

              if (!localRing) return remoteRing!;
              if (!remoteRing) return localRing;

              const localVersion = localRing.version || 0;
              const remoteVersion = remoteRing.version || 0;

              if (localVersion > remoteVersion) {
                return localRing;
              } else if (remoteVersion > localVersion) {
                return remoteRing;
              } else {
                // Secondary physical fallback to resolve same version conflicts safely
                const localTime = localRing.updatedAt || 0;
                const remoteTime = remoteRing.updatedAt || 0;
                if (localTime > remoteTime) {
                  return localRing;
                }
                return remoteRing;
              }
            });
            
            const isRingContentChanged = (r1: any, r2: any): boolean => {
              if (!r1 || !r2) return true;
              return JSON.stringify(r1.currentBout) !== JSON.stringify(r2.currentBout) ||
                JSON.stringify(r1.onDeck) !== JSON.stringify(r2.onDeck) ||
                JSON.stringify(r1.inTheHole) !== JSON.stringify(r2.inTheHole) ||
                r1.nextBoutNumber !== r2.nextBoutNumber ||
                r1.totalBouts !== r2.totalBouts ||
                r1.isFinalBouts !== r2.isFinalBouts;
            };

            const hasLocalNewer = mergedRings.some((mr) => {
              const lr = localRings.find(r => r.ringNumber === mr.ringNumber);
              const rr = remoteRings.find(r => r.ringNumber === mr.ringNumber);
              if (!lr) return false;
              if (!rr) return true; // Local is newer since remote doesn't have it
              
              const localVersion = lr.version || 0;
              const remoteVersion = rr.version || 0;
              
              // Only consider local newer if there is actually a change in the physical contents of the ring
              const contentChanged = isRingContentChanged(lr, rr);
              if (!contentChanged) return false;

              if (localVersion > remoteVersion) return true;
              if (remoteVersion > localVersion) return false;
              
              return (lr.updatedAt || 0) > (rr.updatedAt || 0);
            });
            
            if (hasLocalNewer) {
              const remoteRingsStr = JSON.stringify(remoteRings);
              lastRemoteValue.current = remoteRingsStr;
              
              setSyncedState(mergedRings as unknown as T);
              return;
            } else {
              remoteValue = mergedRings;
            }
          }

          // Enforce persistent admin overrides on incoming remote snapshots for tkd_rings and tkd_bout_queue
          if ((key === 'tkd_rings' || key === 'tkd_bout_queue') && Array.isArray(remoteValue)) {
            try {
              const savedOverrides = JSON.parse(localStorage.getItem('tkd_admin_bout_overrides') || '{}');
              if (Object.keys(savedOverrides).length > 0) {
                if (key === 'tkd_bout_queue') {
                  remoteValue = (remoteValue as any[]).map((item: any) => {
                    if (!item?.data) return item;
                    const ov = findBoutOverride(savedOverrides, item.data.bout, item.data.eventId);
                    if (ov && ov.isTransferred && ov.transferredToRing) {
                      return {
                        ...item,
                        data: {
                          ...item.data,
                          ring: ov.transferredToRing,
                          transferredToRing: ov.transferredToRing,
                          isTransferred: true,
                          originalRing: ov.originalRing || item.data.originalRing || item.data.ring
                        }
                      };
                    }
                    return item;
                  });
                } else if (key === 'tkd_rings') {
                  remoteValue = (remoteValue as any[]).map((ring: any) => {
                    const purgeIfTransferredElsewhere = (bout: any) => {
                      if (!bout) return null;
                      const ov = findBoutOverride(savedOverrides, bout.bout, bout.eventId);
                      if (ov && ov.isTransferred && ov.transferredToRing && ring.ringNumber !== ov.transferredToRing) {
                        return null;
                      }
                      return bout;
                    };
                    return {
                      ...ring,
                      currentBout: purgeIfTransferredElsewhere(ring.currentBout),
                      onDeck: purgeIfTransferredElsewhere(ring.onDeck),
                      inTheHole: purgeIfTransferredElsewhere(ring.inTheHole),
                      suspendedBouts: Array.isArray(ring.suspendedBouts)
                        ? ring.suspendedBouts.filter((b: any) => {
                            const ov = findBoutOverride(savedOverrides, b.bout, b.eventId);
                            return !(ov && ov.isTransferred && ov.transferredToRing && ring.ringNumber !== ov.transferredToRing);
                          })
                        : ring.suspendedBouts
                    };
                  });
                }
              }
            } catch (_) {}
          }

          const remoteValueStr = JSON.stringify(remoteValue);
          
          if (remoteValueStr !== lastRemoteValue.current) {
            // Guard: If we currently have a pending local change (either in the debounce delay
            // or actively in-flight being written to Firestore), do NOT let an older stale remote snapshot
            // overwrite our current local state.
            const hasPendingWrite = timeoutRef.current !== null || inFlightValueRef.current !== null;
            if (hasPendingWrite) {
              const currentPendingStr = JSON.stringify(latestValueRef.current);
              if (remoteValueStr === currentPendingStr || remoteValueStr === inFlightValueRef.current) {
                lastRemoteValue.current = remoteValueStr;
                if (inFlightValueRef.current === remoteValueStr) {
                  inFlightValueRef.current = null;
                }
              }
              // Skip updating state to prevent the flashing-back/jumping visual feedback loop
              return;
            }

            lastRemoteValue.current = remoteValueStr;
            setState(remoteValue);
            localStorage.setItem(key, remoteValueStr);
          }
        }
      }, (error) => {
        if (error.code === 'resource-exhausted' || error.message?.toLowerCase().includes('quota')) {
          handleQuota();
        } else if (error.code !== 'permission-denied') {
          console.error(`Firestore Sync Error (${key}):`, error);
        }
      });
    } catch (e: any) {
      if (e.code === 'resource-exhausted' || e.message?.toLowerCase().includes('quota')) {
        handleQuota();
      }
    }

    return () => {
      isMounted = false;
      unsub();
      window.removeEventListener('firestore-quota-exceeded', handleGlobalQuota);
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, [key]);

  const setSyncedState = React.useCallback((updater: T | ((prev: T) => T)) => {
    setState(prev => {
      let newValue = typeof updater === 'function' ? (updater as any)(prev) : updater;
      
      // Inject logical versions & physical timestamps for tkd_rings changes to avoid distributed logical overwrites & clock drift
      if (key === 'tkd_rings') {
        const prevArray = (prev || []) as any[];
        const nextArray = (newValue || []) as any[];
        newValue = nextArray.map((nextRing) => {
          const prevRing = prevArray.find(r => r.ringNumber === nextRing.ringNumber);
          const isChanged = !prevRing || 
            JSON.stringify(prevRing.currentBout) !== JSON.stringify(nextRing.currentBout) ||
            JSON.stringify(prevRing.onDeck) !== JSON.stringify(nextRing.onDeck) ||
            JSON.stringify(prevRing.inTheHole) !== JSON.stringify(nextRing.inTheHole) ||
            prevRing.nextBoutNumber !== nextRing.nextBoutNumber ||
            prevRing.totalBouts !== nextRing.totalBouts ||
            prevRing.isFinalBouts !== nextRing.isFinalBouts;
          
          if (isChanged) {
            // Keep the remote's version and updatedAt if they represent a merged snapshot change already newer than local
            const isRemoteVersionNewer = nextRing.version && nextRing.version > (prevRing?.version || 0);
            const isRemoteTimeNewer = nextRing.updatedAt && nextRing.updatedAt > (prevRing?.updatedAt || 0);
            
            if (isRemoteVersionNewer || isRemoteTimeNewer) {
              return nextRing;
            }
            return {
              ...nextRing,
              version: (prevRing?.version || 0) + 1,
              updatedAt: Date.now()
            };
          }
          return {
            ...nextRing,
            version: nextRing.version || (prevRing && prevRing.version) || 0,
            updatedAt: nextRing.updatedAt || (prevRing && prevRing.updatedAt) || 0
          };
        }) as unknown as T;
      }
      
      // Safety: Only write to local & remote if value actually changed
      if (!isEqual(prev, newValue)) {
        const valStr = JSON.stringify(newValue);
        localStorage.setItem(key, valStr);
        latestValueRef.current = newValue;

        try {
          if (typeof BroadcastChannel !== 'undefined') {
            const ch = new BroadcastChannel('tkd_synced_state');
            ch.postMessage({ key, value: newValue, sender: SYNC_TAB_ID });
            ch.close();
          }
        } catch {
          // ignore BroadcastChannel errors
        }
        
        // Clear previous pending write to avoid extra intermediate updates
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
          timeoutRef.current = null;
        }

        // Only allow authorized logged-in users (admin, user, ta) to push updates to Firestore 
        // to prevent spectator/viewer/guest/court-screen clients from overwriting the cloud state.
        const canWriteToCloud = canClientWriteToCloud();

        // Guard against writing the same value back to Firestore, and ensure user is authorized
        if (canWriteToCloud && valStr !== lastRemoteValue.current) {
          const syncToFirestore = () => {
            timeoutRef.current = null;
            const currentPending = latestValueRef.current;
            const currentStr = JSON.stringify(currentPending);
            
            if (currentStr !== lastRemoteValue.current) {
              // Update the in-flight reference to track active network write
              inFlightValueRef.current = currentStr;
              
              if (!isFirestoreQuotaExceeded) {
                setDoc(doc(db, 'sync', key), { value: sanitizeForFirestore(currentPending) })
                  .then(() => {
                    // Update our last known remote string ONLY after confirmation from Firestore
                    lastRemoteValue.current = currentStr;
                    if (inFlightValueRef.current === currentStr) {
                      inFlightValueRef.current = null;
                    }
                  })
                  .catch(err => {
                    if (inFlightValueRef.current === currentStr) {
                      inFlightValueRef.current = null;
                    }
                    if (err.code === 'resource-exhausted' || err.message?.toLowerCase().includes('quota')) {
                      console.warn(`Firestore Quota Exceeded for ${key}. Updates will stay local until reset.`);
                      handleGlobalQuotaTrigger();
                    } else {
                      console.error(`Error syncing key ${key} to Firestore:`, err);
                    }
                  });
              }
            }
          };

          // Optimized 50ms delay for ultra-fast, near-instant propagation
          timeoutRef.current = setTimeout(syncToFirestore, 50);
        }
      }
      return newValue;
    });
  }, [key]);

  return [state, setSyncedState] as const;
}

// Mock Initial Data
const INITIAL_RINGS: RingStatus[] = Array.from({ length: 12 }, (_, i) => ({
  ringNumber: i + 1,
  currentBout: null,
  onDeck: null,
  inTheHole: null
}));

interface UserAccount {
  username: string;
  password: string;
  role: 'admin' | 'user' | 'viewer' | 'ta' | 'report';
  assignedRing?: number;
}

interface BoutTransferBroadcast {
  id: string;
  fromRing: string;
  toRing: string;
  boutNumber: string;
  timestamp: any;
  pinnedUntil: string;
  isPinned: boolean;
  author?: string;
}

interface PublicViewErrorBoundaryProps {
  children: React.ReactNode;
  key?: React.Key;
}

interface PublicViewErrorBoundaryState {
  hasError: boolean;
}

class PublicViewErrorBoundary extends React.Component<PublicViewErrorBoundaryProps, PublicViewErrorBoundaryState> {
  state: PublicViewErrorBoundaryState = { hasError: false };
  autoRecoverTimer: any = null;

  constructor(props: PublicViewErrorBoundaryProps) {
    super(props);
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any, errorInfo: any) {
    console.error("Public View Error Boundary caught an exception:", error, errorInfo);
    if (this.autoRecoverTimer) clearTimeout(this.autoRecoverTimer);
    this.autoRecoverTimer = setTimeout(() => {
      (this as any).setState({ hasError: false });
    }, 800);
  }

  componentDidUpdate(prevProps: PublicViewErrorBoundaryProps) {
    if (this.state.hasError && prevProps !== (this as any).props) {
      if (this.autoRecoverTimer) clearTimeout(this.autoRecoverTimer);
      (this as any).setState({ hasError: false });
    }
  }

  componentWillUnmount() {
    if (this.autoRecoverTimer) clearTimeout(this.autoRecoverTimer);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-4 bg-slate-900/90 text-white rounded-2xl border border-slate-800 text-center my-2 flex items-center justify-center gap-3 animate-pulse">
          <div className="w-2.5 h-2.5 bg-emerald-400 rounded-full animate-ping shrink-0" />
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-400 font-mono">
            Auto Updating Live Display...
          </p>
        </div>
      );
    }
    return (this as any).props.children;
  }
}

function PinnedTransferBanner({ transfers, isAdmin, onDelete }: { 
  transfers: BoutTransferBroadcast[], 
  isAdmin: boolean,
  onDelete: (id: string) => void 
}) {
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  const activeTransfers = (transfers || []).filter(t => {
    if (!t || !t.isPinned || !t.pinnedUntil) return false;
    const expiry = new Date(t.pinnedUntil);
    return !isNaN(expiry.getTime()) && expiry > now;
  });

  if (activeTransfers.length === 0) return null;

  return (
    <div className="w-full grid grid-cols-1 lg:grid-cols-2 gap-3 px-8 pt-4 pb-2 shrink-0 transition-all">
      {activeTransfers.map((t) => {
        const expiry = new Date(t.pinnedUntil);
        const diffMs = expiry.getTime() - now.getTime();
        const diffMin = Math.max(0, Math.floor(diffMs / 60000));
        const diffSec = Math.max(0, Math.floor((diffMs % 60000) / 1000));
        const isSingle = activeTransfers.length === 1;
        
        return (
          <div 
            key={t.id} 
            className={`bg-yellow-500 text-slate-950 border-4 border-yellow-400 rounded-3xl p-5 md:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-[0_10px_30px_rgba(234,179,8,0.25)] relative ${isSingle ? "lg:col-span-2" : ""}`}
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-slate-950 text-yellow-500 rounded-2xl flex items-center justify-center font-black shrink-0">
                <Bell size={24} className="animate-bounce" />
              </div>
              <div className="flex flex-col">
                <span className="text-[11px] font-black uppercase tracking-[0.25em] text-slate-800 leading-none">
                  Announcement Bout Transfer
                </span>
                <span className="text-lg md:text-2xl font-black uppercase tracking-tight text-slate-950 mt-1">
                  Ring {t.fromRing} ➡️ Ring {t.toRing} - Bout {t.boutNumber}
                </span>
              </div>
            </div>
            
            <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-end shrink-0">
              {isAdmin && (
                <button
                  onClick={() => onDelete(t.id)}
                  className="p-3 bg-red-650 hover:bg-red-700 bg-red-600 text-white rounded-2xl transition-all font-black uppercase text-[10px] tracking-widest flex items-center gap-1.5 shadow shadow-red-900/20 active:scale-95 cursor-pointer"
                  title="Cancel and Delete Pin"
                >
                  <X size={14} />
                  <span>Cancel Pin</span>
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function AnnouncementPopup({ announcement, onClose, size = 'normal' }: { announcement: { message: string, id: string } | null, onClose: () => void, size?: 'normal' | 'large' }) {
  const isLarge = size === 'large';
  return (
    <AnimatePresence>
      {announcement && (
        <motion.div
          initial={{ opacity: 0, x: "-50%", y: "-40%", scale: 0.9 }}
          animate={{ opacity: 1, x: "-50%", y: "-50%", scale: 1 }}
          exit={{ opacity: 0, x: "-50%", y: "-40%", scale: 0.9 }}
          className={cn(
            "fixed top-1/2 left-1/2 z-[100] w-full px-4",
            isLarge ? "max-w-6xl" : "max-w-2xl"
          )}
        >
          <div className="bg-slate-900 border-4 border-red-600 rounded-[2rem] shadow-[0_20px_50px_rgba(220,38,38,0.3)] overflow-hidden">
            <div className={cn("bg-red-600 flex items-center justify-between", isLarge ? "px-10 py-5" : "px-8 py-3")}>
              <div className="flex items-center gap-3">
                <Bell size={isLarge ? 32 : 20} className="text-white animate-bounce" />
                <span className={cn("font-black text-white uppercase tracking-[0.2em]", isLarge ? "text-xl" : "text-sm")}>Official Announcement</span>
              </div>
              <button 
                onClick={onClose}
                className="p-1 hover:bg-white/20 rounded-lg text-white transition-colors"
              >
                <X size={isLarge ? 32 : 20} />
              </button>
            </div>
            <div className={cn("text-center", isLarge ? "p-16" : "p-8")}>
              <p className={cn("font-black text-white leading-tight tracking-tight", isLarge ? "text-5xl" : "text-2xl")}>
                {announcement.message}
              </p>
              <div className={cn("flex items-center justify-center gap-2", isLarge ? "mt-10" : "mt-6")}>
                <div className={cn("bg-red-600/30 rounded-full overflow-hidden", isLarge ? "h-2 w-24" : "h-1 w-12")}>
                  <motion.div 
                    initial={{ width: "100%" }}
                    animate={{ width: "0%" }}
                    transition={{ duration: 60, ease: "linear" }}
                    className="h-full bg-red-600"
                  />
                </div>
                <span className={cn("font-bold text-slate-500 uppercase tracking-widest", isLarge ? "text-sm" : "text-[10px]")}>Closing in 1m</span>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

import { EditBoutDetailsModal } from './components/EditBoutDetailsModal';

export default function App() {
  const [events, setEvents] = useSyncedState<EventData[]>('tkd_events_v3', []);
  const [currentEventId, setCurrentEventId] = useSyncedState<string | null>('tkd_current_event_v3', null);
  const [displayEventName, setDisplayEventName] = useSyncedState<string>('tkd_display_event_name', '');

  const lastEventIdRef = useRef<string | null>(currentEventId);

  useEffect(() => {
    if (currentEventId && currentEventId !== lastEventIdRef.current) {
      const activeEvent = events.find(e => e.id === currentEventId);
      if (activeEvent) {
        setDisplayEventName(activeEvent.name);
      }
    }
    lastEventIdRef.current = currentEventId;
  }, [currentEventId, events, setDisplayEventName]);

  const [user, setUser] = useState<UserAccount | null>(() => {
    const saved = localStorage.getItem('tkd_user');
    const loginTime = localStorage.getItem('tkd_login_time');
    
    if (saved && loginTime) {
      const now = new Date().getTime();
      const loginTs = parseInt(loginTime);
      const twoWeeks = 14 * 24 * 60 * 60 * 1000;
      
      if (now - loginTs > twoWeeks) {
        localStorage.removeItem('tkd_user');
        localStorage.removeItem('tkd_login_time');
        return null;
      }
      return JSON.parse(saved);
    }
    return null;
  });
  const [accounts, setAccounts] = useSyncedState<UserAccount[]>('tkd_accounts', (() => {
    let parsed: UserAccount[] = [
      { username: 'admin', password: 'lee093', role: 'admin' }
    ];
    for (let i = 1; i <= 12; i++) {
      parsed.push({
        username: `ring${i}`,
        password: '123',
        role: 'user',
        assignedRing: i
      });
    }
    parsed.push({ username: 'viewer', password: '123', role: 'viewer' });
    parsed.push({ username: 'TA', password: '123', role: 'ta' });
    parsed.push({ username: 'report', password: '123', role: 'report' });
    return parsed;
  })());

  const isRingOperator = user?.role === 'user' || sessionStorage.getItem('user_role') === 'court_clerk';
  const [isTouchOrTablet, setIsTouchOrTablet] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.innerWidth < 1280 ||
      (typeof navigator !== 'undefined' && (navigator.maxTouchPoints > 0 && window.innerWidth <= 1366)) ||
      (typeof navigator !== 'undefined' && /iPad|iPhone|Android|Tablet/i.test(navigator.userAgent))
    );
  });

  useEffect(() => {
    const handleDeviceResize = () => {
      const isTouch = (
        window.innerWidth < 1280 ||
        (typeof navigator !== 'undefined' && (navigator.maxTouchPoints > 0 && window.innerWidth <= 1366)) ||
        (typeof navigator !== 'undefined' && /iPad|iPhone|Android|Tablet/i.test(navigator.userAgent))
      );
      setIsTouchOrTablet(isTouch);
    };
    window.addEventListener('resize', handleDeviceResize);
    return () => window.removeEventListener('resize', handleDeviceResize);
  }, []);

  const [rings, setRings] = useSyncedState<RingStatus[]>('tkd_rings', INITIAL_RINGS);
  const [autoPullRings, setAutoPullRings] = useSyncedState<Record<number, boolean>>('tkd_autopull', {});
  const [isAutoUpdateNames, setIsAutoUpdateNames] = useSyncedState<boolean>('tkd_auto_update_names', true);
  const [boutQueue, setBoutQueue] = useSyncedState<{id: string, data: MatchData}[]>('tkd_bout_queue', []);
  const [adminBoutOverrides, setAdminBoutOverrides] = useSyncedState<Record<string, AdminBoutOverride>>('tkd_admin_bout_overrides', {});
  const [matchHistory, setMatchHistory] = useState<MatchHistoryItem[]>([]);
  
  // Track the absolute newest data to avoid stale closures in event listeners
  const latestDataRef = useRef({
    matchHistory,
    currentEventId,
    events,
    adminBoutOverrides
  });
  useEffect(() => {
    latestDataRef.current = {
      matchHistory,
      currentEventId,
      events,
      adminBoutOverrides
    };
  }, [matchHistory, currentEventId, events, adminBoutOverrides]);
  const [mappings, setMappings] = useState<BoutMapping[]>([]);
  const [athletes, setAthletes] = useState([
    { name: "Ahmad bin Ibrahim", ic: "080512-14-5567", club: "KST", category: "Junior Male -45kg", status: "Verified" as const },
    { name: "Lim Wei Kang", ic: "091122-08-1234", club: "TKT", category: "Junior Male -45kg", status: "Pending" as const },
    { name: "Siti Nurhaliza", ic: "100101-10-9876", club: "PST", category: "Junior Female -42kg", status: "Verified" as const },
  ]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [activeAnnouncement, setActiveAnnouncement] = useState<{ message: string, id: string } | null>(null);
  const [showAnnouncementInput, setShowAnnouncementInput] = useState(false);
  const [announcementText, setAnnouncementText] = useState('');
  const [announcementTarget, setAnnouncementTarget] = useState<'all' | 'users'>('all');
  const [broadcastModalType, setBroadcastModalType] = useState<'standard' | 'transfer'>('standard');
  const [transferFromRing, setTransferFromRing] = useState('');
  const [transferToRing, setTransferToRing] = useState('');
  const [transferBoutNumber, setTransferBoutNumber] = useState('');
  const [boutTransfers, setBoutTransfers] = useState<BoutTransferBroadcast[]>([]);
  const [dashboardSelectedRing, setDashboardSelectedRing] = useState<number>(() => {
    try {
      const savedUser = localStorage.getItem('tkd_user');
      if (savedUser) {
        const parsed = JSON.parse(savedUser);
        if (parsed?.assignedRing) return Number(parsed.assignedRing);
      }
    } catch (e) {}
    return 1;
  });

  useEffect(() => {
    if (user?.assignedRing) {
      setDashboardSelectedRing(Number(user.assignedRing));
    }
  }, [user]);

  useEffect(() => {
    if (!currentEventId || isFirestoreQuotaExceeded) return;
    const q = query(collection(db, 'event_logic'), where('eventId', '==', currentEventId));
    let unsub = () => {};
    
    const handleGlobalQuota = () => {
      unsub();
    };
    window.addEventListener('firestore-quota-exceeded', handleGlobalQuota);

    if (isFirestoreQuotaExceeded) return;
    try {
      unsub = onSnapshot(q, (snapshot) => {
        const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as BoutMapping));
        console.log('Mappings updated:', data.length);
        setMappings(data);
      }, (error) => {
        if (error.code === 'resource-exhausted' || error.message?.toLowerCase().includes('quota')) {
          handleGlobalQuotaTrigger();
          unsub();
        } else if (error.code !== 'permission-denied') {
          console.error("Firestore Mappings Error:", error);
        }
      });
    } catch (e: any) {
      if (e.code === 'resource-exhausted' || e.message?.toLowerCase().includes('quota')) {
        handleGlobalQuotaTrigger();
      }
    }

    return () => {
      unsub();
      window.removeEventListener('firestore-quota-exceeded', handleGlobalQuota);
    };
  }, [currentEventId]);

  useEffect(() => {
    if (!currentEventId || isFirestoreQuotaExceeded) return;
    const q = query(collection(db, 'matchHistory'), where('eventId', '==', currentEventId));
    let unsub = () => {};

    const handleGlobalQuota = () => {
      unsub();
    };
    window.addEventListener('firestore-quota-exceeded', handleGlobalQuota);

    if (isFirestoreQuotaExceeded) return;
    try {
      unsub = onSnapshot(q, (snapshot) => {
        const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as any));
        // Replace entire history with collection state to stay in sync with Firestore source of truth
        setMatchHistory(data);
      }, (error) => {
        if (error.code === 'resource-exhausted' || error.message?.toLowerCase().includes('quota')) {
          handleGlobalQuotaTrigger();
          unsub();
        } else if (error.code !== 'permission-denied') {
          console.error("Firestore History Error:", error);
        }
      });
    } catch (e: any) {
      if (e.code === 'resource-exhausted' || e.message?.toLowerCase().includes('quota')) {
        handleGlobalQuotaTrigger();
      }
    }

    return () => {
      unsub();
      window.removeEventListener('firestore-quota-exceeded', handleGlobalQuota);
    };
  }, [currentEventId]);

  useEffect(() => {
    if (!currentEventId || isFirestoreQuotaExceeded) return;
    const q = query(collection(db, 'backup_data'), where('eventId', '==', currentEventId));
    let unsub = () => {};

    const handleGlobalQuota = () => {
      unsub();
    };
    window.addEventListener('firestore-quota-exceeded', handleGlobalQuota);

    if (isFirestoreQuotaExceeded) return;
    try {
      unsub = onSnapshot(q, (snapshot) => {
        if (snapshot.empty) return;
        setBackupData(prev => {
          const next = { ...(prev || {}) };
          snapshot.docs.forEach(docSnap => {
            const data = docSnap.data();
            const groupKey = `${currentEventId}_${data.ringNum}`;
            next[groupKey] = {
              mappings: data.mappings || [],
              matches: data.matches || []
            };
          });
          try {
            localStorage.setItem('tkd_backup_data_v3', JSON.stringify(next));
          } catch (_) {}
          return next;
        });
      }, (error) => {
        if (error.code === 'resource-exhausted' || error.message?.toLowerCase().includes('quota')) {
          handleGlobalQuotaTrigger();
          unsub();
        } else if (error.code !== 'permission-denied') {
          console.error("Firestore backup_data Error:", error);
        }
      });
    } catch (e: any) {
      if (e.code === 'resource-exhausted' || e.message?.toLowerCase().includes('quota')) {
        handleGlobalQuotaTrigger();
      }
    }

    return () => {
      unsub();
      window.removeEventListener('firestore-quota-exceeded', handleGlobalQuota);
    };
  }, [currentEventId]);



  // Automated queue pruning to prevent completed bouts from lingering in the queue
  useEffect(() => {
    if (!currentEventId || boutQueue.length === 0 || matchHistory.length === 0) return;
    
    // Only run if the user has write clearance (is authorized) to write state changes to cloud
    const savedUser = localStorage.getItem('tkd_user');
    let canWrite = false;
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        canWrite = ['admin', 'user', 'ta'].includes(parsed?.role);
      } catch (_) {}
    }
    if (!canWrite) return;

    const completedHistory = matchHistory.filter(h => h.eventId === currentEventId && h.winner && h.winner !== '-' && h.winner.trim() !== '');
    if (completedHistory.length === 0) return;

    const remainingBouts = boutQueue.filter(item => {
      // Do NOT filter out custom "restored_" entries if they are meant to be replayed
      if (item.id.startsWith('restored_')) return true;
      
      const normalizedBout = normalizeBoutWithRing(item.data.bout, Number(item.data.ring));
      const isCompleted = completedHistory.some(h => isBoutMatch(h.bout, normalizedBout));
      return !isCompleted;
    });

    if (remainingBouts.length !== boutQueue.length) {
      console.log(`Auto-cleaned ${boutQueue.length - remainingBouts.length} completed bouts from boutQueue.`);
      setBoutQueue(remainingBouts);
      localStorage.setItem('tkd_bout_queue', JSON.stringify(remainingBouts));
    }
  }, [matchHistory, currentEventId, boutQueue, setBoutQueue]);


  useEffect(() => {
    const handleSyncHistory = (e: any) => {
      const newHistory = e.detail;
      setMatchHistory(prev => {
        let updated = [...prev];
        newHistory.forEach((item: any) => {
          const index = updated.findIndex(h => h.id === item.id);
          if (index !== -1) {
            updated[index] = item;
          } else {
            updated.push(item);
          }
        });
        return updated;
      });
    };
    
    const handleForcePropagate = (e?: any, isSilent = false) => {
      if (!isSilent) console.log('Force propagating winners triggered');
      const sheetMatches: any[] = e?.detail || [];
      
      // We will manually scan match history and update boutQueue and rings immediately.
      let ringsUpdated = false;
      let queueUpdated = false;
      
      const processBout = (bout: MatchData) => {
        let updated = false;
        
        const { matchHistory, currentEventId, events, adminBoutOverrides } = latestDataRef.current;
        const currentEvt = events.find(e => e.id === currentEventId);
        const currentEvtName = (currentEvt ? currentEvt.name : '').trim().toLowerCase();

        // Check if an active Admin Override exists for this bout (composite key or fuzzy match)
        const override = findBoutOverride(adminBoutOverrides, bout.bout, currentEventId);

        if (override) {
          // If this bout was transferred, lock and enforce the transferred ring
          if (override.isTransferred && override.transferredToRing && bout.ring !== override.transferredToRing) {
            bout.ring = override.transferredToRing;
            bout.isTransferred = true;
            bout.transferredToRing = override.transferredToRing;
            if (override.originalRing) bout.originalRing = override.originalRing;
            updated = true;
          }

          // If this bout was manually edited by admin, strictly enforce the admin's edits
          if (override.isManuallyEdited) {
            if (override.blue_name !== undefined && bout.blue_name !== override.blue_name) {
              bout.blue_name = override.blue_name;
              updated = true;
            }
            if (override.blue_club !== undefined && bout.blue_club !== override.blue_club) {
              bout.blue_club = override.blue_club;
              updated = true;
            }
            if (override.red_name !== undefined && bout.red_name !== override.red_name) {
              bout.red_name = override.red_name;
              updated = true;
            }
            if (override.red_club !== undefined && bout.red_club !== override.red_club) {
              bout.red_club = override.red_club;
              updated = true;
            }
            if (override.category !== undefined && bout.category !== override.category) {
              bout.category = override.category;
              updated = true;
            }
            bout.isManuallyEdited = true;
            return updated; // Strictly return early and lock against automated Google Sheets or bracket overrides!
          }
        }

        const normalizeStr = (s: string | null | undefined) => s ? s.toLowerCase().replace(/[^a-z0-9]/g, '').trim() : '';

        // Helper to determine if a field is currently a placeholder or empty
        const isPlaceholderOrEmpty = (name: string | null | undefined) => {
          if (!name) return true;
          const u = name.trim().toUpperCase();
          return (
            u === '' ||
            u === '-' ||
            u === '---' ||
            u === 'WINNER' ||
            u === 'TBD' ||
            u.startsWith('WINNER OF ') ||
            Boolean(extractWinnerOfBout(name)) ||
            cleanPlaceholder(name) === '---'
          );
        };

        const isPlaceholderClub = (club: string | null | undefined) => {
          if (!club) return true;
          const u = club.trim().toUpperCase();
          return !u || u === '-' || u === '---' || u === 'CLUB A' || u === 'CLUB B' || /^(?:BLUE|RED)\s*CLUB[A-Z0-9]*$/i.test(u);
        };

        // 1. Try to fulfill "WINNER OF X" placeholders using matchHistory
        const blueBoutId = extractWinnerOfBout(bout.blue_name);
        // Only allow automatic advancement if this field is currently a placeholder or empty, or not manually edited
        if (blueBoutId && (isPlaceholderOrEmpty(bout.blue_name) || !bout.isManuallyEdited)) {
          let historyMatch = matchHistory.find((h: MatchHistoryItem) => 
            isBoutMatch(h.bout, blueBoutId) && 
            h.eventId === currentEventId &&
            h.ring === bout.ring &&
            normalizeStr(h.category) === normalizeStr(bout.category)
          );
          if (!historyMatch) {
            historyMatch = matchHistory.find((h: MatchHistoryItem) => 
              isBoutMatch(h.bout, blueBoutId) && 
              h.eventId === currentEventId &&
              normalizeStr(h.category) === normalizeStr(bout.category)
            );
          }
          if (!historyMatch) {
            historyMatch = matchHistory.find((h: MatchHistoryItem) => 
              isBoutMatch(h.bout, blueBoutId) && 
              h.eventId === currentEventId &&
              h.ring === bout.ring
            );
          }
          if (!historyMatch) {
            historyMatch = matchHistory.find((h: MatchHistoryItem) => 
              isBoutMatch(h.bout, blueBoutId) && 
              h.eventId === currentEventId
            );
          }
          if (historyMatch && historyMatch.winner && historyMatch.winner !== '-' && historyMatch.winner.trim() !== '') {
            bout.blue_name = historyMatch.winner.toUpperCase();
            if (historyMatch.winnerClub) bout.blue_club = historyMatch.winnerClub.toUpperCase();
            else if (isPlaceholderClub(bout.blue_club)) bout.blue_club = '';
            updated = true;
          }
        }
        
        const redBoutId = extractWinnerOfBout(bout.red_name);
        // Only allow automatic advancement if this field is currently a placeholder or empty, or not manually edited
        if (redBoutId && (isPlaceholderOrEmpty(bout.red_name) || !bout.isManuallyEdited)) {
          let historyMatch = matchHistory.find((h: MatchHistoryItem) => 
            isBoutMatch(h.bout, redBoutId) && 
            h.eventId === currentEventId &&
            h.ring === bout.ring &&
            normalizeStr(h.category) === normalizeStr(bout.category)
          );
          if (!historyMatch) {
            historyMatch = matchHistory.find((h: MatchHistoryItem) => 
              isBoutMatch(h.bout, redBoutId) && 
              h.eventId === currentEventId &&
              normalizeStr(h.category) === normalizeStr(bout.category)
            );
          }
          if (!historyMatch) {
            historyMatch = matchHistory.find((h: MatchHistoryItem) => 
              isBoutMatch(h.bout, redBoutId) && 
              h.eventId === currentEventId &&
              h.ring === bout.ring
            );
          }
          if (!historyMatch) {
            historyMatch = matchHistory.find((h: MatchHistoryItem) => 
              isBoutMatch(h.bout, redBoutId) && 
              h.eventId === currentEventId
            );
          }
          if (historyMatch && historyMatch.winner && historyMatch.winner !== '-' && historyMatch.winner.trim() !== '') {
            bout.red_name = historyMatch.winner.toUpperCase();
            if (historyMatch.winnerClub) bout.red_club = historyMatch.winnerClub.toUpperCase();
            else if (isPlaceholderClub(bout.red_club)) bout.red_club = '';
            updated = true;
          }
        }

        // 2. Override with direct player names from the Google Sheet if available
        const sheetM = sheetMatches.find(sm => {
          const matchesBout = isBoutMatch(sm.matchNo, bout.bout);
          const matchesRing = String(sm.ringNo) === String(bout.ring);
          const smEventName = sm.eventName ? sm.eventName.trim().toLowerCase() : '';
          const matchesEvent = currentEvtName ? smEventName === currentEvtName : true;
          return matchesBout && matchesRing && matchesEvent;
        });
        if (sheetM) {
          // Rule: If the bout was manually edited, we only let sheet names overwrite the corner name
          // if that corner is CURRENTLY a placeholder or empty. If it contains a real name, we NEVER let sheets overwrite it.
          if (sheetM.blueName && sheetM.blueName !== '-' && !/WINNER(?: OF)?\s+/i.test(sheetM.blueName)) {
            if (isPlaceholderOrEmpty(bout.blue_name) || !bout.isManuallyEdited) {
              if (bout.blue_name?.toUpperCase() !== sheetM.blueName.toUpperCase()) {
                bout.blue_name = sheetM.blueName.toUpperCase();
                if (sheetM.blueClub) bout.blue_club = sheetM.blueClub.toUpperCase();
                updated = true;
              }
            }
          }
          if (sheetM.redName && sheetM.redName !== '-' && !/WINNER(?: OF)?\s+/i.test(sheetM.redName)) {
            if (isPlaceholderOrEmpty(bout.red_name) || !bout.isManuallyEdited) {
              if (bout.red_name?.toUpperCase() !== sheetM.redName.toUpperCase()) {
                bout.red_name = sheetM.redName.toUpperCase();
                if (sheetM.redClub) bout.red_club = sheetM.redClub.toUpperCase();
                updated = true;
              }
            }
          }
        }

        return updated;
      };

      setRings(prevRings => {
        let newRings = [...prevRings];
        newRings = newRings.map(ring => {
          let ringChanged = false;
          let r = { ...ring };
          ['currentBout', 'onDeck', 'inTheHole'].forEach(slot => {
            const currentSlotBout = r[slot as keyof typeof r] as MatchData | null;
            if (currentSlotBout) {
              const ov = findBoutOverride(latestDataRef.current.adminBoutOverrides, currentSlotBout.bout, currentEventId);
              if (ov && ov.isTransferred && ov.transferredToRing && ov.transferredToRing !== ring.ringNumber) {
                (r as any)[slot] = null;
                ringChanged = true;
                return;
              }
              const bout = { ...currentSlotBout };
              if (processBout(bout)) {
                (r as any)[slot] = bout;
                ringChanged = true;
              }
            }
          });
          if (ringChanged) ringsUpdated = true;
          return r;
        });
        return ringsUpdated ? newRings : prevRings;
      });

      setBoutQueue(prevQueue => {
        let newQueue = [...prevQueue];
        newQueue = newQueue.map(item => {
          let bout = { ...item.data };
          if (processBout(bout)) {
            queueUpdated = true;
            return { ...item, data: bout };
          }
          return item;
        });
        return queueUpdated ? newQueue : prevQueue;
      });
      
      // Also trigger a match history replace to poke the effect
      if (ringsUpdated || queueUpdated) {
        setMatchHistory(prev => [...prev]);
        if (!isSilent) console.log('Force propagate complete.');
      }
    };

    window.addEventListener('tkd_sync_history', handleSyncHistory);
    window.addEventListener('tkd_force_propagate_winners', handleForcePropagate);
    
    // Auto-run force propagate if enabled
    let autoPropagateInterval: number | undefined;
    if (isAutoUpdateNames) {
      autoPropagateInterval = window.setInterval(() => {
        // Don't log on auto-run to avoid spamming console
        handleForcePropagate(null, true); 
      }, 300000); // 5 minutes
    }

    return () => {
      window.removeEventListener('tkd_sync_history', handleSyncHistory);
      window.removeEventListener('tkd_force_propagate_winners', handleForcePropagate);
      if (autoPropagateInterval) clearInterval(autoPropagateInterval);
    }
  }, [setMatchHistory, isAutoUpdateNames]);

  // 3. Mandatory Multi-Device Network Throttling
  // Since 12 devices are querying data simultaneously, implement randomized polling jitter to prevent server crashing.
  useEffect(() => {
    const syncDashboardWithServer = () => {
      // Background synchronization loop logic
      window.dispatchEvent(new CustomEvent('tkd_force_propagate_winners'));
    };

    // Example exactly as requested: setInterval(syncDashboardWithServer, 3000 + Math.random() * 1000);
    const intervalId = setInterval(syncDashboardWithServer, 3000 + Math.random() * 1000);

    return () => clearInterval(intervalId);
  }, []);

  // Ensure TA and report accounts exist for returning users
  useEffect(() => {
    let changed = false;
    let newAccounts = [...accounts];
    if (accounts.length > 0 && !accounts.some(a => a.username === 'TA')) {
      newAccounts.push({ username: 'TA', password: '123', role: 'ta' });
      changed = true;
    }
    if (accounts.length > 0 && !accounts.some(a => a.username === 'report')) {
      newAccounts.push({ username: 'report', password: '123', role: 'report' });
      changed = true;
    }
    if (changed) setAccounts(newAccounts);
  }, [accounts, setAccounts]);

  // Auto-logout check interval
  useEffect(() => {
    if (!user) return;

    const checkTimeout = () => {
      const loginTime = localStorage.getItem('tkd_login_time');
      if (loginTime) {
        const now = new Date().getTime();
        const loginTs = parseInt(loginTime);
        const twoWeeks = 14 * 24 * 60 * 60 * 1000;
        
        if (now - loginTs > twoWeeks) {
          handleLogout();
        }
      }
    };

    const interval = setInterval(checkTimeout, 60000); // Check every minute
    return () => clearInterval(interval);
  }, [user]);

  useEffect(() => {
    if (isFirestoreQuotaExceeded) return;
    const q = query(collection(db, 'announcements'), orderBy('timestamp', 'desc'), limit(1));
    let unsubscribe = () => {};

    const handleGlobalQuota = () => {
      unsubscribe();
    };
    window.addEventListener('firestore-quota-exceeded', handleGlobalQuota);

    if (isFirestoreQuotaExceeded) return;
    try {
      unsubscribe = onSnapshot(q, (snapshot) => {
        if (!snapshot.empty) {
          const data = snapshot.docs[0].data();
          const id = snapshot.docs[0].id;
          
          const target = data.target || 'all';
          if (target === 'users' && user?.role !== 'user') return;
          
          // Check if it's too old (more than 12 hours)
          if (data.timestamp) {
            const ts = data.timestamp.toDate ? data.timestamp.toDate() : new Date(data.timestamp);
            const now = new Date();
            if (now.getTime() - ts.getTime() > 12 * 60 * 60 * 1000) return;
          }

          const lastSeen = localStorage.getItem('tkd_last_announcement');
          const isDismissed = localStorage.getItem(`tkd_announcement_dismissed_${id}`);
          
          if (lastSeen !== id && !isDismissed) {
            setActiveAnnouncement({ message: data.message, id });
            localStorage.setItem('tkd_last_announcement', id);
            
            const timer = setTimeout(() => {
              setActiveAnnouncement(null);
            }, 60000);
            return () => clearTimeout(timer);
          }
        }
      }, (error) => {
        if (error.code === 'resource-exhausted' || error.message?.toLowerCase().includes('quota')) {
          handleGlobalQuotaTrigger();
          unsubscribe();
        } else if (error.code !== 'permission-denied') {
          console.error("Firestore Announcements Error:", error);
        }
      });
    } catch (e: any) {
      if (e.code === 'resource-exhausted' || e.message?.toLowerCase().includes('quota')) {
        handleGlobalQuotaTrigger();
      }
    }

    return () => {
      unsubscribe();
      window.removeEventListener('firestore-quota-exceeded', handleGlobalQuota);
    };
  }, [user?.role]);

  useEffect(() => {
    if (isFirestoreQuotaExceeded) return;
    const q = query(collection(db, 'bout_transfers'), orderBy('timestamp', 'desc'), limit(25));
    let unsubscribe = () => {};

    const handleGlobalQuota = () => {
      unsubscribe();
    };
    window.addEventListener('firestore-quota-exceeded', handleGlobalQuota);

    try {
      unsubscribe = onSnapshot(q, (snapshot) => {
        const list = snapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        } as BoutTransferBroadcast));
        setBoutTransfers(list);
      }, (error) => {
        if (error.code === 'resource-exhausted' || error.message?.toLowerCase().includes('quota')) {
          handleGlobalQuotaTrigger();
          unsubscribe();
        } else if (error.code !== 'permission-denied') {
          console.error("Firestore Bout Transfers Error:", error);
        }
      });
    } catch (e: any) {
      if (e?.code === 'resource-exhausted' || e?.message?.toLowerCase().includes('quota')) {
        handleGlobalQuotaTrigger();
      } else {
        console.error("Error setting up bout transfers listener:", e);
      }
    }

    return () => {
      unsubscribe();
      window.removeEventListener('firestore-quota-exceeded', handleGlobalQuota);
    };
  }, [isFirestoreQuotaExceeded]);

  const handleSendTransferBroadcast = async () => {
    if (!transferFromRing || !transferToRing || !transferBoutNumber) return;
    if (isFirestoreQuotaExceeded) {
      console.warn("Firestore quota exceeded, cannot send transfer announcement.");
      return;
    }
    
    try {
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 30 * 60 * 1000); // 30 minutes later
      
      await addDoc(collection(db, 'bout_transfers'), {
        fromRing: transferFromRing.trim(),
        toRing: transferToRing.trim(),
        boutNumber: transferBoutNumber.trim().toUpperCase(),
        timestamp: serverTimestamp(),
        pinnedUntil: expiresAt.toISOString(),
        isPinned: true,
        author: user?.username || 'Admin'
      });
      
      setTransferFromRing('');
      setTransferToRing('');
      setTransferBoutNumber('');
      setShowAnnouncementInput(false);
      setBroadcastModalType('standard');
    } catch (error: any) {
      console.error("Error sending transfer broadcast:", error);
      if (error.code === 'resource-exhausted' || error.message?.toLowerCase().includes('quota')) {
        handleGlobalQuotaTrigger();
      }
    }
  };

  const handleCancelTransferPin = async (id: string) => {
    if (isFirestoreQuotaExceeded) return;
    try {
      await deleteDoc(doc(db, 'bout_transfers', id));
    } catch (error: any) {
      console.error("Error deleting transfer broadcast:", error);
    }
  };

  const handleAnnouncementClose = () => {
    if (activeAnnouncement) {
      localStorage.setItem(`tkd_announcement_dismissed_${activeAnnouncement.id}`, 'true');
    }
    setActiveAnnouncement(null);
  };

  const handleSendAnnouncement = async () => {
    if (!announcementText.trim()) return;
    if (isFirestoreQuotaExceeded) {
      console.warn("Firestore quota exceeded, cannot send announcement.");
      return;
    }
    try {
      await addDoc(collection(db, 'announcements'), {
        message: announcementText,
        timestamp: serverTimestamp(),
        author: user?.username || 'Admin',
        target: announcementTarget
      });
      setAnnouncementText('');
      setShowAnnouncementInput(false);
    } catch (error: any) {
      console.error("Error sending announcement:", error);
      if (error.code === 'resource-exhausted' || error.message?.toLowerCase().includes('quota')) {
        handleGlobalQuotaTrigger();
      }
    }
  };
  const [activeTab, setActiveTab] = useState<string>(() => {
    const savedUser = localStorage.getItem('tkd_user');
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        if (parsed.role === 'viewer') return 'general';
        if (parsed.role === 'user') return 'mats';
        if (parsed.role === 'report') return 'report';
        if (parsed.role === 'ta') return 'ta-sheet';
      } catch (e) {
        // ignore
      }
    }
    return 'dashboard';
  });
  const [isImportingBouts, setIsImportingBouts] = useState(false);
  const [isPublicView, setIsPublicView] = useState(() => {
    // Check environment variable or URL parameter
    const isPublicEnv = typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_APP_MODE === 'PUBLIC';
    const isPublicUrl = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('view') === 'public';
    return isPublicEnv || isPublicUrl;
  });
  const [isStandalonePoomsae, setIsStandalonePoomsae] = useState(() => {
    if (typeof window === 'undefined') return false;
    const v = (new URLSearchParams(window.location.search).get('view') || '').toLowerCase().trim();
    return ['poomsae', 'poomsae1', 'court', 'court1', 'screen1', 'poomsae_screen', 'court_screen', 'court-1', 'poomsae-1', 'screen-1'].includes(v);
  });
  const [isStandalonePoomsae2, setIsStandalonePoomsae2] = useState(() => {
    if (typeof window === 'undefined') return false;
    const v = (new URLSearchParams(window.location.search).get('view') || '').toLowerCase().trim();
    return ['poomsae2', 'court2', 'screen2', 'poomsae_screen_2', 'court_screen_2', 'court-2', 'poomsae-2', 'screen-2'].includes(v);
  });
  const [isStandaloneJudge, setIsStandaloneJudge] = useState(() => {
    if (typeof window === 'undefined') return false;
    const v = (new URLSearchParams(window.location.search).get('view') || '').toLowerCase().trim();
    return ['judge', 'j', 'scoring'].includes(v);
  });
  const [judgeScreenNumber, setJudgeScreenNumber] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const j = Number(sp.get('judge') || sp.get('j') || sp.get('judgeNumber'));
      if (j >= 1 && j <= 7) return j;
    }
    return 1;
  });
  const [poomsaeScreenRing, setPoomsaeScreenRing] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const ringParam = sp.get('ring') || sp.get('court') || sp.get('courtNumber') || sp.get('r') || sp.get('ringNumber');
      if (ringParam) {
        return parseRingNumber(ringParam) || 1;
      }
    }
    const savedUser = localStorage.getItem('tkd_user');
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        if (parsed?.assignedRing) return Number(parsed.assignedRing) || 1;
      } catch {
        // ignore
      }
    }
    return 1;
  });

  useEffect(() => {
    const handlePopState = () => {
      const sp = new URLSearchParams(window.location.search);
      const v = (sp.get('view') || '').toLowerCase().trim();
      setIsPublicView(v === 'public' || (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_APP_MODE === 'PUBLIC'));
      setIsStandalonePoomsae(['poomsae', 'poomsae1', 'court', 'court1', 'screen1', 'poomsae_screen', 'court_screen', 'court-1', 'poomsae-1', 'screen-1'].includes(v));
      setIsStandalonePoomsae2(['poomsae2', 'court2', 'screen2', 'poomsae_screen_2', 'court_screen_2', 'court-2', 'poomsae-2', 'screen-2'].includes(v));
      setIsStandaloneJudge(['judge', 'j', 'scoring'].includes(v));
      const j = Number(sp.get('judge') || sp.get('j') || sp.get('judgeNumber'));
      if (j >= 1 && j <= 7) setJudgeScreenNumber(j);
      const r = sp.get('ring') || sp.get('court') || sp.get('courtNumber') || sp.get('r') || sp.get('ringNumber');
      if (r) {
        const parsedR = parseRingNumber(r);
        if (parsedR) setPoomsaeScreenRing(parsedR);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);
  const [showLogin, setShowLogin] = useState(false);
  const [showNewBoutModal, setShowNewBoutModal] = useState(false);
  const [newBoutInitialRing, setNewBoutInitialRing] = useState<number | undefined>(undefined);
  const [showEditResultModal, setShowEditResultModal] = useState(false);
  const [showEditBoutDetailsModal, setShowEditBoutDetailsModal] = useState(false);
  const [showAddRingModal, setShowAddRingModal] = useState(false);

  const [ringNamingMode, setRingNamingMode] = useSyncedState<'number' | 'alphabet'>('tkd_ring_naming_mode', 'number');
  const [boutNumberingMode, setBoutNumberingMode] = useSyncedState<'numeric' | 'alphanumeric'>('tkd_bout_numbering_mode', 'alphanumeric');
  const [categories, setCategories] = useSyncedState<string[]>('tkd_categories', ["Junior Male -45kg", "Junior Female -42kg", "Senior Male -54kg", "INDIVIDUAL POOMSAE"]);
  const [clubs, setClubs] = useSyncedState<string[]>('tkd_clubs', ["KST", "TKT", "PST", "MTA"]);
  const [googleSheetUrl, setGoogleSheetUrl] = useSyncedState<string>('tkd_sheet_url', 'https://script.google.com/macros/s/AKfycbxG7SG0HB8WPom3-Pknpjy0Da2bupLF4s7cmqhRci-gosmcATjZubldik7kacnlLoIq/exec');
  const [localSheetUrl, setLocalSheetUrl] = useState(googleSheetUrl);
  useEffect(() => {
    setLocalSheetUrl(googleSheetUrl);
  }, [googleSheetUrl]);
  useEffect(() => {
    // Automatically migrate existing clients with the old default URL in their local storage to the new default URL
    if (googleSheetUrl === 'https://script.google.com/macros/s/AKfycbykWTnkJwZ649ntvetGSL793ZNFPJE9yhjnNpTWpoS8NmVPjMDGp2PAb12dWK8KWLfm/exec') {
      setGoogleSheetUrl('https://script.google.com/macros/s/AKfycbxG7SG0HB8WPom3-Pknpjy0Da2bupLF4s7cmqhRci-gosmcATjZubldik7kacnlLoIq/exec');
    }
  }, [googleSheetUrl, setGoogleSheetUrl]);
  const [isSheetSaved, setIsSheetSaved] = useState(false);

  const getActiveSyncUrl = (passedUrl?: string) => {
    const event = currentEventId ? events.find(e => e.id === currentEventId) : null;
    return getEventWebAppUrl(event || undefined, passedUrl || googleSheetUrl);
  };

  const handleSyncError = (action: string, error: any, targetUrl: string) => {
    const errorStr = error instanceof Error ? error.message : String(error);
    let msg = errorStr;
    
    if (errorStr.toLowerCase().includes('failed to fetch')) {
      if (targetUrl && !targetUrl.includes('script.google.com') && !targetUrl.includes('/exec')) {
        msg = "CORS / Web App URL Error. The configured URL appears to be a standard Google Sheets spreadsheet URL, not a Google Apps Script Web App. Please deploy your Google Sheet Script as a Web App (authorized to run as 'Anyone'), and configure the Web App URL (ending in /exec) in the event settings.";
      } else {
        msg = "Network connection failed (Failed to fetch). Please verify your Google Sheets Web App URL is valid, offline, or has access permission set to 'Anyone'.";
      }
    }
    
    setLastSyncError(`${action} failed: ${msg}`);
    addToSyncLog(action, 'error', msg);
    console.warn(`[Google Sheets Sync] ${action} failed: ${msg}`, error);
  };

  const syncToGoogleSheets = async (url: string, data: MatchData, eventName: string = '', reason: string = '') => {
    const activeUrl = getActiveSyncUrl(url);
    try {
      const res = await rawSyncToGoogleSheets(activeUrl, data, eventName, reason);
      setLastSyncError(null);
      return res;
    } catch (e) {
      handleSyncError('New Bout Sync', e, activeUrl);
      return false;
    }
  };

  const updateWinnerInGoogleSheets = async (url: string, ring: number, bout: string | number, winner: string, eventName: string = '', winnerSide?: string, blueName?: string, redName?: string, points?: any, winnerClub?: string, blueClub?: string, redClub?: string) => {
    const activeUrl = getActiveSyncUrl(url);
    try {
      const res = await rawUpdateWinnerInGoogleSheets(activeUrl, ring, bout, winner, eventName, winnerSide, blueName, redName, points, winnerClub, blueClub, redClub);
      setLastSyncError(null);
      return res;
    } catch (e) {
      handleSyncError('Winner Sync', e, activeUrl);
      return false;
    }
  };

  const updateBoutDetailsInGoogleSheets = async (url: string, ring: number, bout: string | number, blueName: string, blueClub: string, redName: string, redClub: string, eventName: string = '') => {
    const activeUrl = getActiveSyncUrl(url);
    try {
      const res = await rawUpdateBoutDetailsInGoogleSheets(activeUrl, ring, bout, blueName, blueClub, redName, redClub, eventName);
      setLastSyncError(null);
      return res;
    } catch (e) {
      handleSyncError('Bout Details Sync', e, activeUrl);
      return false;
    }
  };

  const updatePointsInGoogleSheets = async (url: string, ring: number, bout: string | number, points: any, eventName: string = '') => {
    const activeUrl = getActiveSyncUrl(url);
    try {
      const res = await rawUpdatePointsInGoogleSheets(activeUrl, ring, bout, points, eventName);
      setLastSyncError(null);
      return res;
    } catch (e) {
      handleSyncError('Points Sync', e, activeUrl);
      return false;
    }
  };
  const [showTotalBoutsPublic, setShowTotalBoutsPublic] = useSyncedState<boolean>('tkd_show_total_bouts_public', true);
  const [showOnlyActiveRings, setShowOnlyActiveRings] = useSyncedState<boolean>('tkd_show_only_active_rings', false);
  const [showEmptyBoutAsInactive, setShowEmptyBoutAsInactive] = useSyncedState<boolean>('tkd_show_empty_bout_inactive', false);
  const [ringControlLayout, setRingControlLayout] = useSyncedState<'winner' | 'point'>('tkd_ring_control_layout', 'winner');
  const [publicViewLayout, setPublicViewLayout] = useSyncedState<'standard' | 'point'>('tkd_public_view_layout', 'standard');
  const [showPublicStandbyQueue, setShowPublicStandbyQueue] = useSyncedState<boolean>('tkd_show_public_standby_queue', true);
  const [publicStandbyQueueCount, setPublicStandbyQueueCount] = useSyncedState<number>('tkd_public_standby_queue_count', 3);
  const [publicStandbyQueuePoomsaeCount, setPublicStandbyQueuePoomsaeCount] = useSyncedState<number>('tkd_public_standby_queue_poomsae_count', 8);
  const [showSponsorFooter, setShowSponsorFooter] = useSyncedState<boolean>('tkd_show_sponsor_footer', true);
  const [showInspectionPopupSetting, setShowInspectionPopupSetting] = useSyncedState<boolean>('tkd_show_inspection_popup_setting', true);
  const [confirmResultSubmission, setConfirmResultSubmission] = useSyncedState<boolean>('tkd_confirm_result_submission', false);
  const [pendingWinnerSelection, setPendingWinnerSelection] = useState<{ ringNumber: number; boutNumber: string | number; winner: string; winType?: string } | null>(null);
  const [publicEventId, setPublicEventId] = useSyncedState<string>('tkd_public_event_id', 'active');
  const [visibleRingsCount, setVisibleRingsCount] = useSyncedState<number>('tkd_visible_rings_count', 12);
  const [slideInterval, setSlideInterval] = useSyncedState<number>('tkd_slide_interval', 15);
  const [activeNameFontScale, setActiveNameFontScale] = useSyncedState<number>('tkd_active_name_font_scale', 100);
  const [activeClubFontScale, setActiveClubFontScale] = useSyncedState<number>('tkd_active_club_font_scale', 100);
  const [activeBoutFontScale, setActiveBoutFontScale] = useSyncedState<number>('tkd_active_bout_font_scale', 100);
  const [standbyNameFontScale, setStandbyNameFontScale] = useSyncedState<number>('tkd_standby_name_font_scale', 100);
  const [standbyClubFontScale, setStandbyClubFontScale] = useSyncedState<number>('tkd_standby_club_font_scale', 100);
  const [standbyBoutFontScale, setStandbyBoutFontScale] = useSyncedState<number>('tkd_standby_bout_font_scale', 100);
  const [backupData, setBackupData] = useLocalState<Record<string, { mappings: BoutMapping[], matches: MatchData[] }>>('tkd_backup_data_v3', {});
  const [teamLogos, setTeamLogos] = useSyncedState<Record<string, string>>('tkd_team_logos', {});
  const [ringWinnerBanners, setRingWinnerBanners] = useSyncedState<Record<number, RingWinnerBroadcast>>('tkd_ring_winner_banners', {});
  const [winnerDisplaySeconds, setWinnerDisplaySeconds] = useSyncedState<number>('tkd_winner_display_seconds', 5);
  const [matchTimerSeconds, setMatchTimerSeconds] = useSyncedState<number>('tkd_match_timer_seconds', 90);
  const [ringTimers, setRingTimers] = useSyncedState<Record<number, RingTimerState>>('tkd_ring_timers', {});
  const [ringControllerModes, setRingControllerModes] = useSyncedState<Record<number, 'kyorugi' | 'poomsae'>>('tkd_ring_controller_modes', {});
  const [ringPoomsaeSelections, setRingPoomsaeSelections] = useSyncedState<Record<number, RingPoomsaeSelection>>('tkd_ring_poomsae_selection', {});
  const [poomsaeJudgeCount, setPoomsaeJudgeCount] = useSyncedState<3 | 5 | 7>('tkd_poomsae_judge_count', 5);
  const [poomsaeScoringCount, setPoomsaeScoringCount] = useSyncedState<1 | 2>('tkd_poomsae_scoring_count', 2);
  const [showPoomsaeJudgeBreakdown, setShowPoomsaeJudgeBreakdown] = useSyncedState<boolean>('tkd_show_poomsae_judge_breakdown', true);
  const [poomsaeJudgeRevealMode, setPoomsaeJudgeRevealMode] = useSyncedState<'one_by_one' | 'all_submitted'>('tkd_poomsae_judge_reveal_mode', 'one_by_one');
  const [ringPoomsaeTargets, setRingPoomsaeTargets] = useSyncedState<Record<number, RingPoomsaeScoringTarget>>('tkd_ring_poomsae_targets', {});
  const [poomsaeJudgeScores, setPoomsaeJudgeScores] = useState<PoomsaeJudgeScore[]>(() => {
    try {
      const saved = localStorage.getItem('tkd_poomsae_judge_scores');
      if (saved) return JSON.parse(saved) as PoomsaeJudgeScore[];
    } catch {}
    return [];
  });
  const [poomsaeJudgePresence, setPoomsaeJudgePresence] = useState<Record<string, PoomsaeJudgePresence>>(() => {
    try {
      const saved = localStorage.getItem('tkd_poomsae_judge_presence_v1');
      if (saved) return JSON.parse(saved) as Record<string, PoomsaeJudgePresence>;
    } catch {}
    return {};
  });
  const [confirmedWinnerPopup, setConfirmedWinnerPopup] = useState<RingWinnerBroadcast | null>(null);
  const [winnerPopupProgressStarted, setWinnerPopupProgressStarted] = useState(false);
  const [winnerPopupSecondsLeft, setWinnerPopupSecondsLeft] = useState(5);
  const [showPlayerLogos, setShowPlayerLogos] = useSyncedState<boolean>('tkd_show_player_logos', true);
  const [isTeamLogosModalOpen, setIsTeamLogosModalOpen] = useState(false);
  const [isQuotaExceeded, setIsQuotaExceeded] = useState(false);
  const [showRebootModal, setShowRebootModal] = useState(false);
  const [backupToLoad, setBackupToLoad] = useState<{ mappings: BoutMapping[]; matches: MatchData[] } | null>(null);
  const [waychampEnabled, setWaychampEnabled] = useState<boolean>(false);
  const [waychampAutoApply, setWaychampAutoApply] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('tkd_waychamp_auto_apply');
      if (saved === null) return true;
      return saved === 'true';
    } catch {
      return true;
    }
  });
  const [waychampStatusData, setWaychampStatusData] = useState<WaychampStatusResponse | null>(null);
  const processedWaychampResultIdsRef = useRef<Set<string>>(new Set());
  const lastWaychampScoreSyncRef = useRef<Record<string, string>>({});
  const lastWaychampSyncPayloadRef = useRef<string>('');
  const ringsRef = useRef<RingStatus[]>(rings);
  const boutQueueRef = useRef(boutQueue);
  const currentEventIdRef = useRef<string | null>(currentEventId);
  const waychampAutoApplyRef = useRef<boolean>(waychampAutoApply);
  const handlePointsUpdateAppRef = useRef<(ringNumber: number, boutNumber: string | number, newPoints: any) => Promise<void>>(async () => {});
  const executeWinnerSelectRef = useRef<(ringNumber: number, boutNumber: string | number, winner: string, winType?: string) => Promise<void>>(async () => {});
  ringsRef.current = rings;
  boutQueueRef.current = boutQueue;
  currentEventIdRef.current = currentEventId;
  waychampAutoApplyRef.current = waychampAutoApply;

  const handleSaveTeamLogo = (key: string, url: string) => {
    setTeamLogos(prev => ({
      ...(prev || {}),
      [key]: url
    }));
  };

  const handleDeleteTeamLogo = (key: string) => {
    setTeamLogos(prev => {
      const next = { ...(prev || {}) };
      delete next[key];
      return next;
    });
  };

  const broadcastRingTimers = (timersMap: Record<number, RingTimerState>) => {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel('tkd_ring_timers');
        ch.postMessage(timersMap);
        ch.close();
      }
    } catch {
      // ignore BroadcastChannel errors
    }
  };

  const broadcastRingPoomsaeSelections = (selectionsMap: Record<number, RingPoomsaeSelection>) => {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel('tkd_ring_poomsae_selection');
        ch.postMessage(selectionsMap);
        ch.close();
      }
    } catch {
      // ignore BroadcastChannel errors
    }
  };

  const handleUpdateRingPoomsaeSelection = (ringNumber: number, field: 'poomsae1' | 'poomsae2', value: string) => {
    const boutKey = getRingBoutKey(ringNumber);
    const nowMs = Date.now();
    setRingPoomsaeSelections(prev => {
      const existing = prev?.[ringNumber];
      const sameBout = !existing?.boutKey || existing.boutKey === 'idle' || existing.boutKey === boutKey;
      const baseP1 = sameBout ? (existing?.poomsae1 || '') : '';
      const baseP2 = sameBout ? (existing?.poomsae2 || '') : '';
      const updated: Record<number, RingPoomsaeSelection> = {
        ...(prev || {}),
        [ringNumber]: {
          ringNumber,
          poomsae1: field === 'poomsae1' ? value : baseP1,
          poomsae2: field === 'poomsae2' ? value : baseP2,
          boutKey,
          updatedAt: nowMs
        }
      };
      broadcastRingPoomsaeSelections(updated);
      return updated;
    });
  };

  const clearRingPoomsaeSelection = (ringNumber: number, overrideBoutKey?: string) => {
    const boutKey = overrideBoutKey !== undefined ? overrideBoutKey : getRingBoutKey(ringNumber);
    const nowMs = Date.now();
    setRingPoomsaeSelections(prev => {
      const updated: Record<number, RingPoomsaeSelection> = {
        ...(prev || {}),
        [ringNumber]: {
          ringNumber,
          poomsae1: '',
          poomsae2: '',
          boutKey,
          updatedAt: nowMs
        }
      };
      broadcastRingPoomsaeSelections(updated);
      return updated;
    });
  };

  const getRingBoutKey = (ringNumber: number): string => {
    const r = rings.find(item => Number(item.ringNumber) === Number(ringNumber));
    const cb = r?.currentBout;
    return cb ? `${cb.eventId || ''}_${cb.bout}` : 'idle';
  };

  // Real-time Firestore + same-browser BroadcastChannel sync for Poomsae Judge Scores
  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('tkd_poomsae_judge_scores');
        channel.onmessage = (event) => {
          const msg = event.data as { type?: string; score?: PoomsaeJudgeScore; scores?: PoomsaeJudgeScore[]; clearedIds?: string[] } | undefined;
          if (!msg) return;
          if (msg.type === 'upsert' && msg.score) {
            setPoomsaeJudgeScores((prev) => {
              const filtered = prev.filter((s) => s.id !== msg.score!.id);
              const next = [...filtered, msg.score!];
              try { localStorage.setItem('tkd_poomsae_judge_scores', JSON.stringify(next)); } catch {}
              return next;
            });
          } else if (msg.type === 'clear' && msg.clearedIds) {
            const clearSet = new Set(msg.clearedIds);
            setPoomsaeJudgeScores((prev) => {
              const next = prev.filter((s) => !clearSet.has(s.id));
              try { localStorage.setItem('tkd_poomsae_judge_scores', JSON.stringify(next)); } catch {}
              return next;
            });
          }
        };
      }
    } catch {}

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'tkd_poomsae_judge_scores' && e.newValue) {
        try {
          setPoomsaeJudgeScores(JSON.parse(e.newValue) as PoomsaeJudgeScore[]);
        } catch {}
      }
    };
    window.addEventListener('storage', handleStorage);

    let unsub = () => {};
    const handleGlobalQuota = () => {
      unsub();
    };
    window.addEventListener('firestore-quota-exceeded', handleGlobalQuota);

    if (!isFirestoreQuotaExceeded) {
      try {
        unsub = onSnapshot(collection(db, 'poomsae_judge_scores'), (snapshot) => {
          const cloudScores = snapshot.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PoomsaeJudgeScore, 'id'>) }));
          setPoomsaeJudgeScores(cloudScores);
          try {
            localStorage.setItem('tkd_poomsae_judge_scores', JSON.stringify(cloudScores));
          } catch {}
        }, (error) => {
          if (error.code === 'resource-exhausted' || error.message?.toLowerCase().includes('quota')) {
            handleGlobalQuotaTrigger();
            unsub();
          } else if (error.code !== 'permission-denied') {
            console.error('Firestore poomsae_judge_scores error:', error);
          }
        });
      } catch (e: any) {
        if (e?.code === 'resource-exhausted' || e?.message?.toLowerCase().includes('quota')) {
          handleGlobalQuotaTrigger();
        }
      }
    }

    return () => {
      if (channel) channel.close();
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('firestore-quota-exceeded', handleGlobalQuota);
      unsub();
    };
  }, []);

  const handleSubmitPoomsaeJudgeScore = async (score: PoomsaeJudgeScore) => {
    setPoomsaeJudgeScores((prev) => {
      const next = [...prev.filter((s) => s.id !== score.id), score];
      try {
        localStorage.setItem('tkd_poomsae_judge_scores', JSON.stringify(next));
      } catch {}
      return next;
    });
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel('tkd_poomsae_judge_scores');
        ch.postMessage({ type: 'upsert', score });
        ch.close();
      }
    } catch {}

    if (!isFirestoreQuotaExceeded) {
      try {
        await setDoc(doc(db, 'poomsae_judge_scores', score.id), sanitizeForFirestore(score));
      } catch (e: any) {
        if (e?.code === 'resource-exhausted' || e?.message?.toLowerCase().includes('quota')) {
          handleGlobalQuotaTrigger();
        } else {
          throw e;
        }
      }
    }
  };

  // Real-time Firestore + BroadcastChannel sync for Poomsae Judge Panel connection presence
  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('tkd_poomsae_judge_presence');
        channel.onmessage = (event) => {
          const msg = event.data as { type?: string; presence?: PoomsaeJudgePresence } | undefined;
          if (!msg || msg.type !== 'presence' || !msg.presence) return;
          const p = msg.presence;
          setPoomsaeJudgePresence((prev) => {
            const existing = prev[p.id];
            if (!p.online && existing && existing.sessionId && existing.sessionId !== p.sessionId && existing.online) {
              return prev;
            }
            const next = { ...prev, [p.id]: p };
            try { localStorage.setItem('tkd_poomsae_judge_presence_v1', JSON.stringify(next)); } catch {}
            return next;
          });
        };
      }
    } catch {}

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'tkd_poomsae_judge_presence_v1' && e.newValue) {
        try {
          setPoomsaeJudgePresence(JSON.parse(e.newValue) as Record<string, PoomsaeJudgePresence>);
        } catch {}
      }
    };
    window.addEventListener('storage', handleStorage);

    let unsub = () => {};
    const handleGlobalQuota = () => {
      unsub();
    };
    window.addEventListener('firestore-quota-exceeded', handleGlobalQuota);

    if (!isFirestoreQuotaExceeded) {
      try {
        unsub = onSnapshot(collection(db, 'poomsae_judge_presence'), (snapshot) => {
          const nextMap: Record<string, PoomsaeJudgePresence> = {};
          snapshot.docs.forEach((d) => {
            const data = d.data() as Omit<PoomsaeJudgePresence, 'id'>;
            nextMap[d.id] = { id: d.id, ...data };
          });
          setPoomsaeJudgePresence(nextMap);
          try {
            localStorage.setItem('tkd_poomsae_judge_presence_v1', JSON.stringify(nextMap));
          } catch {}
        }, (error) => {
          if (error.code === 'resource-exhausted' || error.message?.toLowerCase().includes('quota')) {
            handleGlobalQuotaTrigger();
            unsub();
          } else if (error.code !== 'permission-denied') {
            console.error('Firestore poomsae_judge_presence error:', error);
          }
        });
      } catch (e: any) {
        if (e?.code === 'resource-exhausted' || e?.message?.toLowerCase().includes('quota')) {
          handleGlobalQuotaTrigger();
        }
      }
    }

    return () => {
      if (channel) channel.close();
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('firestore-quota-exceeded', handleGlobalQuota);
      unsub();
    };
  }, []);

  const handleReportJudgePresence = useCallback((
    ringNumber: number,
    judgeNumber: number,
    online: boolean,
    sessionId: string
  ) => {
    const id = `r${ringNumber}_j${judgeNumber}`;
    const record: PoomsaeJudgePresence = {
      id,
      ringNumber,
      judgeNumber,
      sessionId,
      online,
      lastSeenAt: Date.now(),
    };

    setPoomsaeJudgePresence((prev) => {
      const existing = prev[id];
      if (!online && existing && existing.sessionId && existing.sessionId !== sessionId && existing.online) {
        return prev;
      }
      const next = { ...prev, [id]: record };
      try {
        localStorage.setItem('tkd_poomsae_judge_presence_v1', JSON.stringify(next));
      } catch {}
      return next;
    });

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel('tkd_poomsae_judge_presence');
        ch.postMessage({ type: 'presence', presence: record });
        ch.close();
      }
    } catch {}

    if (!isFirestoreQuotaExceeded) {
      setDoc(doc(db, 'poomsae_judge_presence', id), sanitizeForFirestore(record)).catch((e: any) => {
        if (e?.code === 'resource-exhausted' || e?.message?.toLowerCase().includes('quota')) {
          handleGlobalQuotaTrigger();
        }
      });
    }
  }, []);

  const handleUpdateRingPoomsaeTarget = (
    ringNumber: number,
    patch: Partial<RingPoomsaeScoringTarget>,
    overrideBoutKey?: string
  ) => {
    const boutKey = overrideBoutKey !== undefined ? overrideBoutKey : getRingBoutKey(ringNumber);
    const nowMs = Date.now();
    setRingPoomsaeTargets((prev) => {
      const existing = prev?.[ringNumber];
      const sameBout = !existing?.boutKey || existing.boutKey === 'idle' || existing.boutKey === boutKey;
      const resolvedPoomsaeCount: 1 | 2 =
        patch.poomsaeCount ??
        existing?.poomsaeCount ??
        poomsaeScoringCount ??
        2;
      const resolvedActivePoomsae: 1 | 2 =
        resolvedPoomsaeCount === 1
          ? 1
          : (patch.activePoomsae ?? (sameBout ? existing?.activePoomsae : undefined) ?? 1);
      const nextForRing: RingPoomsaeScoringTarget = {
        ringNumber,
        judgeCount: patch.judgeCount ?? (sameBout ? existing?.judgeCount : undefined) ?? poomsaeJudgeCount ?? 5,
        poomsaeCount: resolvedPoomsaeCount,
        activeSide: patch.activeSide ?? (sameBout ? existing?.activeSide : undefined) ?? 'blue',
        activePoomsae: resolvedActivePoomsae,
        showFinalScoreOnScreen:
          patch.showFinalScoreOnScreen !== undefined
            ? patch.showFinalScoreOnScreen
            : sameBout && existing?.showFinalScoreOnScreen !== undefined
              ? existing.showFinalScoreOnScreen
              : true,
        judgeRevealMode:
          patch.judgeRevealMode ??
          existing?.judgeRevealMode ??
          poomsaeJudgeRevealMode ??
          'one_by_one',
        boutKey,
        clearedAt: patch.clearedAt !== undefined ? patch.clearedAt : (sameBout ? existing?.clearedAt : undefined),
        updatedAt: nowMs,
      };
      return {
        ...(prev || {}),
        [ringNumber]: nextForRing,
      };
    });
  };

  const handleClearRingPoomsaeScores = async (
    ringNumber: number,
    options?: { side?: 'blue' | 'red'; poomsaeNo?: 1 | 2; overrideBoutKey?: string }
  ) => {
    const boutKey = options?.overrideBoutKey !== undefined ? options.overrideBoutKey : getRingBoutKey(ringNumber);
    const nowMs = Date.now();
    const toDelete = poomsaeJudgeScores.filter((s) => {
      if (Number(s.ringNumber) !== Number(ringNumber)) return false;
      if (boutKey && boutKey !== 'idle' && s.boutKey !== boutKey && s.boutKey !== `${currentEventId || ''}_${boutKey.split('_').slice(1).join('_')}`) {
        return false;
      }
      if (options?.side && s.side !== options.side) return false;
      if (options?.poomsaeNo && s.poomsaeNo !== options.poomsaeNo) return false;
      return true;
    });

    const clearedIds = toDelete.map((s) => s.id);
    if (clearedIds.length > 0) {
      const clearSet = new Set(clearedIds);
      setPoomsaeJudgeScores((prev) => {
        const next = prev.filter((s) => !clearSet.has(s.id));
        try {
          localStorage.setItem('tkd_poomsae_judge_scores', JSON.stringify(next));
        } catch {}
        return next;
      });
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          const ch = new BroadcastChannel('tkd_poomsae_judge_scores');
          ch.postMessage({ type: 'clear', clearedIds });
          ch.close();
        }
      } catch {}

      if (!isFirestoreQuotaExceeded) {
        Promise.allSettled(
          clearedIds.map((docId) => deleteDoc(doc(db, 'poomsae_judge_scores', docId)))
        ).catch(() => {});
      }
    }

    if (!options?.side && !options?.poomsaeNo) {
      handleUpdateRingPoomsaeTarget(ringNumber, {
        activeSide: 'blue',
        activePoomsae: 1,
        clearedAt: nowMs,
      }, boutKey);
    }
  };

  const getRingPoomsaeSummaries = (
    ringObj: RingStatus
  ): { blue: PoomsaeSideScoreSummary; red: PoomsaeSideScoreSummary } => {
    const emptySummary: PoomsaeSideScoreSummary = {
      p1Total: null,
      p2Total: null,
      finalTotal: null,
      p1Complete: false,
      p2Complete: false,
    };
    const cb = ringObj.currentBout;
    if (!cb) return { blue: emptySummary, red: emptySummary };

    const target =
      ringPoomsaeTargets?.[ringObj.ringNumber] ??
      (ringPoomsaeTargets as Record<string, RingPoomsaeScoringTarget> | undefined)?.[String(ringObj.ringNumber)];
    const expectedBoutKey = `${cb.eventId || ''}_${cb.bout}`;
    const targetMatches =
      !target?.boutKey || target.boutKey === 'idle' || target.boutKey === expectedBoutKey;

    if (targetMatches && target?.showFinalScoreOnScreen === false) {
      return { blue: emptySummary, red: emptySummary };
    }

    const panelSize: 3 | 5 | 7 = (targetMatches ? target?.judgeCount : undefined) || poomsaeJudgeCount || 5;
    const poomsaeCount: 1 | 2 =
      target?.poomsaeCount ?? poomsaeScoringCount ?? 2;
    const clearedAt = targetMatches && target?.clearedAt ? target.clearedAt : 0;

    const matchingBoutScores = poomsaeJudgeScores.filter((s) => {
      if (Number(s.ringNumber) !== Number(ringObj.ringNumber)) return false;
      if (String(s.boutNumber) !== String(cb.bout)) return false;
      const evA = String(cb.eventId || 'default');
      const evB = String(s.eventId || 'default');
      if (evA !== evB && cb.eventId && s.eventId) return false;
      if (clearedAt > 0 && s.submittedAt < clearedAt) return false;
      return true;
    });

    const computeForSide = (side: 'blue' | 'red'): PoomsaeSideScoreSummary => {
      const sideScores = matchingBoutScores.filter((s) => s.side === side);
      const p1Scores = sideScores.filter((s) => s.poomsaeNo === 1);
      const p2Scores = poomsaeCount === 2 ? sideScores.filter((s) => s.poomsaeNo === 2) : [];
      const p1Res = calculatePoomsaePanelScore(p1Scores, panelSize);
      const p2Res = calculatePoomsaePanelScore(p2Scores, panelSize);
      const p1Total = p1Res.isComplete ? p1Res.totalScore : null;
      const p2Total = poomsaeCount === 2 && p2Res.isComplete ? p2Res.totalScore : null;
      let finalTotal: number | null = null;
      let finalAccuracy: number | null = null;
      let finalPresentation: number | null = null;
      if (poomsaeCount === 1) {
        if (p1Total !== null) {
          finalTotal = p1Total;
          finalAccuracy = p1Res.avgAccuracy;
          finalPresentation = p1Res.avgPresentation;
        }
      } else {
        if (p1Total !== null && p2Total !== null) {
          finalTotal = round2(p1Total + p2Total);
          finalAccuracy = round2(p1Res.avgAccuracy + p2Res.avgAccuracy);
          finalPresentation = round2(p1Res.avgPresentation + p2Res.avgPresentation);
        } else if (p1Total !== null) {
          finalTotal = p1Total;
          finalAccuracy = p1Res.avgAccuracy;
          finalPresentation = p1Res.avgPresentation;
        } else if (p2Total !== null) {
          finalTotal = p2Total;
          finalAccuracy = p2Res.avgAccuracy;
          finalPresentation = p2Res.avgPresentation;
        }
      }

      let activePoomsaeNo: 1 | 2 = poomsaeCount === 1 ? 1 : (p2Res.submittedCount > 0 ? 2 : 1);
      if (poomsaeCount === 2 && targetMatches && target?.activePoomsae) {
        if (target.activeSide === side) {
          activePoomsaeNo = target.activePoomsae;
        } else if (target.activePoomsae === 2 && (p2Res.submittedCount > 0 || p1Res.submittedCount === 0)) {
          activePoomsaeNo = 2;
        }
      }

      const revealMode: 'one_by_one' | 'all_submitted' =
        target?.judgeRevealMode || poomsaeJudgeRevealMode || 'one_by_one';
      const activeScores = activePoomsaeNo === 2 ? p2Scores : p1Scores;
      const activeRes = activePoomsaeNo === 2 ? p2Res : p1Res;
      const canRevealBreakdown = revealMode === 'one_by_one' || activeRes.isComplete;
      const judgeBreakdown: PoomsaeJudgeBreakdownItem[] = Array.from({ length: panelSize }, (_, idx) => {
        const judgeNumber = idx + 1;
        const found = activeScores.find((s) => Number(s.judgeNumber) === judgeNumber);
        if (!canRevealBreakdown) {
          return {
            judgeNumber,
            label: judgeNumber === 1 ? 'Referee' : `Judge ${judgeNumber - 1}`,
            submitted: false,
            submittedHidden: Boolean(found),
            accuracy: null,
            presentation: null,
            droppedAccuracy: false,
            droppedPresentation: false,
          };
        }
        return {
          judgeNumber,
          label: judgeNumber === 1 ? 'Referee' : `Judge ${judgeNumber - 1}`,
          submitted: Boolean(found),
          submittedHidden: false,
          accuracy: found ? clampAccuracy(found.accuracy) : null,
          presentation: found ? clampPresentation(found.presentation) : null,
          droppedAccuracy: Boolean(
            found &&
              activeRes.dropsApplied &&
              (activeRes.droppedAccuracyMinJudge === judgeNumber ||
                activeRes.droppedAccuracyMaxJudge === judgeNumber)
          ),
          droppedPresentation: Boolean(
            found &&
              activeRes.dropsApplied &&
              (activeRes.droppedPresentationMinJudge === judgeNumber ||
                activeRes.droppedPresentationMaxJudge === judgeNumber)
          ),
        };
      });

      return {
        p1Total,
        p2Total,
        finalTotal,
        finalAccuracy,
        finalPresentation,
        p1Complete: p1Res.isComplete,
        p2Complete: poomsaeCount === 2 ? p2Res.isComplete : false,
        poomsaeCount,
        judgeCount: panelSize,
        activePoomsaeNo,
        judgeBreakdown,
      };
    };

    return {
      blue: computeForSide('blue'),
      red: computeForSide('red'),
    };
  };

  const handleStartRingTimer = (ringNumber: number) => {
    const defaultDur = Math.max(1, Number(matchTimerSeconds) || 90);
    const boutKey = getRingBoutKey(ringNumber);
    const nowMs = Date.now();
    setRingTimers(prev => {
      const existing = prev?.[ringNumber];
      const sameBout = !existing?.boutKey || existing.boutKey === 'idle' || existing.boutKey === boutKey;
      const canResume = Boolean(existing && sameBout && !existing.isRunning && existing.remainingSeconds > 0);
      const nextRemaining = canResume ? existing!.remainingSeconds : defaultDur;
      const nextDuration = canResume ? (existing!.durationSeconds || defaultDur) : defaultDur;
      const updated: Record<number, RingTimerState> = {
        ...(prev || {}),
        [ringNumber]: {
          ringNumber,
          durationSeconds: nextDuration,
          remainingSeconds: nextRemaining,
          isRunning: true,
          startedAt: nowMs,
          boutKey,
          updatedAt: nowMs
        }
      };
      broadcastRingTimers(updated);
      return updated;
    });
  };

  const handleStopRingTimer = (ringNumber: number) => {
    const defaultDur = Math.max(1, Number(matchTimerSeconds) || 90);
    const boutKey = getRingBoutKey(ringNumber);
    const nowMs = Date.now();
    setRingTimers(prev => {
      const existing = prev?.[ringNumber];
      if (!existing) return prev || {};
      let nextRemaining = existing.remainingSeconds;
      if (existing.isRunning && existing.startedAt) {
        const elapsed = (nowMs - existing.startedAt) / 1000;
        nextRemaining = Math.max(0, Math.ceil(existing.remainingSeconds - elapsed));
      }
      const updated: Record<number, RingTimerState> = {
        ...(prev || {}),
        [ringNumber]: {
          ringNumber,
          durationSeconds: existing.durationSeconds || defaultDur,
          remainingSeconds: nextRemaining,
          isRunning: false,
          startedAt: null,
          boutKey: existing.boutKey || boutKey,
          updatedAt: nowMs
        }
      };
      broadcastRingTimers(updated);
      return updated;
    });
  };

  const handleResetRingTimer = (ringNumber: number, overrideBoutKey?: string) => {
    const defaultDur = Math.max(1, Number(matchTimerSeconds) || 90);
    const boutKey = overrideBoutKey !== undefined ? overrideBoutKey : getRingBoutKey(ringNumber);
    const nowMs = Date.now();
    setRingTimers(prev => {
      const updated: Record<number, RingTimerState> = {
        ...(prev || {}),
        [ringNumber]: {
          ringNumber,
          durationSeconds: defaultDur,
          remainingSeconds: defaultDur,
          isRunning: false,
          startedAt: null,
          boutKey,
          updatedAt: nowMs
        }
      };
      broadcastRingTimers(updated);
      return updated;
    });
  };

  const handleUpdateMatchTimerSetting = (newSeconds: number) => {
    const clamped = Math.max(5, Math.min(3600, Math.round(newSeconds)));
    setMatchTimerSeconds(clamped);
    setRingTimers(prev => {
      const next: Record<number, RingTimerState> = { ...(prev || {}) };
      let changed = false;
      Object.keys(next).forEach((k) => {
        const rNum = Number(k);
        const t = next[rNum];
        if (t && !t.isRunning) {
          next[rNum] = {
            ...t,
            durationSeconds: clamped,
            remainingSeconds: clamped,
            startedAt: null,
            updatedAt: Date.now()
          };
          changed = true;
        }
      });
      if (changed) {
        broadcastRingTimers(next);
        return next;
      }
      return prev;
    });
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel('tkd_match_timer_setting');
        ch.postMessage(clamped);
        ch.close();
      }
    } catch {
      // ignore
    }
  };

  const handleSetRingControllerMode = (ringNumber: number, mode: 'kyorugi' | 'poomsae') => {
    setRingControllerModes(prev => ({
      ...(prev || {}),
      [ringNumber]: mode
    }));
    if (mode === 'kyorugi' && ringTimers?.[ringNumber]?.isRunning) {
      handleResetRingTimer(ringNumber);
    }
  };

  const handleSetAllRingsControllerMode = (mode: 'kyorugi' | 'poomsae') => {
    setRingControllerModes(prev => {
      const next: Record<number, 'kyorugi' | 'poomsae'> = { ...(prev || {}) };
      currentRings.forEach(r => {
        next[r.ringNumber] = mode;
      });
      return next;
    });
    if (mode === 'kyorugi') {
      currentRings.forEach(r => {
        if (ringTimers?.[r.ringNumber]?.isRunning) {
          handleResetRingTimer(r.ringNumber);
        }
      });
    }
  };

  useEffect(() => {
    const handleQuotaExceeded = () => {
      setIsQuotaExceeded(true);
      disableFirestoreNetwork();
    };
    const handleRequestReboot = () => {
      setShowRebootModal(true);
    };
    window.addEventListener('firestore-quota-exceeded', handleQuotaExceeded);
    window.addEventListener('request-reboot', handleRequestReboot);
    return () => {
      window.removeEventListener('firestore-quota-exceeded', handleQuotaExceeded);
      window.removeEventListener('request-reboot', handleRequestReboot);
    };
  }, []);

  useEffect(() => {
    if (!confirmedWinnerPopup) return;
    if (winnerDisplaySeconds <= 0) {
      setConfirmedWinnerPopup(null);
      return;
    }
    const durationSec = Math.max(1, Number(winnerDisplaySeconds) || 5);
    setWinnerPopupSecondsLeft(durationSec);
    setWinnerPopupProgressStarted(false);

    const rafId = requestAnimationFrame(() => {
      setWinnerPopupProgressStarted(true);
    });

    const tickInterval = setInterval(() => {
      setWinnerPopupSecondsLeft((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);

    const closeTimer = setTimeout(() => {
      setConfirmedWinnerPopup(null);
      setWinnerPopupProgressStarted(false);
    }, durationSec * 1000);

    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(tickInterval);
      clearTimeout(closeTimer);
    };
  }, [confirmedWinnerPopup?.confirmedAt, winnerDisplaySeconds]);

  const handleConfirmReboot = () => {
    localStorage.removeItem('tkd_disable_firebase');
    isFirestoreQuotaExceeded = false;
    window.location.reload();
  };

  const handleCancelReboot = () => {
    setShowRebootModal(false);
  };

  // Auto-select first event when currentEventId is null or not valid (authorized sessions only)
  useEffect(() => {
    if (isStandalonePoomsae || isStandalonePoomsae2 || isStandaloneJudge || isPublicView) return;
    if (events.length > 0) {
      if (!currentEventId || !events.some(e => e.id === currentEventId)) {
        const defaultEventId = events[0].id;
        setCurrentEventId(defaultEventId);
        localStorage.setItem('tkd_current_event_v3', defaultEventId);
        
        const event = events.find(e => e.id === defaultEventId);
        if (event) {
          const webAppUrl = getEventWebAppUrl(event, googleSheetUrl);
          setGoogleSheetUrl(webAppUrl);
          localStorage.setItem('tkd_sheet_url', webAppUrl);
        }
        console.log("Automatically synchronized and activated default event:", defaultEventId);
      }
    }
  }, [events, currentEventId, setCurrentEventId, setGoogleSheetUrl, isStandalonePoomsae, isStandalonePoomsae2, isStandaloneJudge, isPublicView]);

  // Persistence & Cross-tab Sync handled by useSyncedState

  const allExistingClubs = React.useMemo(() => {
    const clubsSet = new Set<string>();
    rings.forEach(r => {
      if (r.currentBout?.blue_club) clubsSet.add(r.currentBout.blue_club);
      if (r.currentBout?.red_club) clubsSet.add(r.currentBout.red_club);
      if (r.onDeck?.blue_club) clubsSet.add(r.onDeck.blue_club);
      if (r.onDeck?.red_club) clubsSet.add(r.onDeck.red_club);
      if (r.inTheHole?.blue_club) clubsSet.add(r.inTheHole.blue_club);
      if (r.inTheHole?.red_club) clubsSet.add(r.inTheHole.red_club);
    });
    boutQueue.forEach(q => {
      if (q.data.blue_club) clubsSet.add(q.data.blue_club);
      if (q.data.red_club) clubsSet.add(q.data.red_club);
    });
    matchHistory.forEach(h => {
      if (h.winnerClub) clubsSet.add(h.winnerClub);
      if (h.blue_club) clubsSet.add(h.blue_club);
      if (h.red_club) clubsSet.add(h.red_club);
    });
    return Array.from(clubsSet).filter(c => c && c.trim() && c.trim() !== '---');
  }, [rings, boutQueue, matchHistory]);

  const getRingName = (num: number) => {
    if (ringNamingMode === 'number') return num.toString();
    return String.fromCharCode(64 + num); // 1 -> A, 2 -> B, etc.
  };

  const getCurrentEventName = () => {
    if (!currentEventId) return '-';
    const event = events.find(e => e.id === currentEventId);
    return event ? event.name : '-';
  };

  const getCurrentEventDate = () => {
    if (!currentEventId) return '';
    const event = events.find(e => e.id === currentEventId);
    return event ? event.eventDate : '';
  };

  const formatTime = (date: Date | string) => {
    const d = typeof date === 'string' ? new Date(date) : date;
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const getFilteredQueue = (ringNum?: number) => {
    const completedHistory = matchHistory.filter(h => h.eventId === currentEventId && h.winner && h.winner !== '-' && h.winner.trim() !== '');

    return boutQueue
      .map(item => {
        const ov = findBoutOverride(adminBoutOverrides, item.data.bout, item.data.eventId || currentEventId);
        if (ov && ov.isTransferred && ov.transferredToRing && (item.data.ring !== ov.transferredToRing || !item.data.isTransferred)) {
          return {
            ...item,
            data: {
              ...item.data,
              ring: ov.transferredToRing,
              transferredToRing: ov.transferredToRing,
              isTransferred: true,
              originalRing: ov.originalRing || item.data.originalRing || item.data.ring
            }
          };
        }
        return item;
      })
      .filter(item => {
        const matchesEvent = (!item.data.eventId && !currentEventId) || item.data.eventId === currentEventId;
        const itemRing = parseRingNumber(item.data.ring);
        const matchesRing = ringNum === undefined || itemRing === parseRingNumber(ringNum);
        const matchesUserRing = user?.role === 'admin' || itemRing === parseRingNumber(user?.assignedRing);
        const normalizedBout = normalizeBoutWithRing(item.data.bout, itemRing, item.data.originalRing);
        const isCompleted = completedHistory.some(h => isBoutMatch(h.bout, normalizedBout));
        return matchesEvent && matchesRing && matchesUserRing && !isCompleted;
      })
      .sort((a, b) => {
        const parseBout = (bout: string | number) => {
          let s = bout.toString().replace(/\s+/g, '').toUpperCase();
          s = s.replace(/^([A-H])O+(\d+)([A-Z]*)$/, '$10$2$3');
          if (/^[A-Z]/.test(s)) return s;
          const parsed = parseInt(s.replace(/[^0-9]/g, ''));
          return isNaN(parsed) ? s : parsed;
        };

        const valA = parseBout(a.data.bout);
        const valB = parseBout(b.data.bout);

        if (typeof valA === 'number' && typeof valB === 'number') {
          if (valA !== valB) return valA - valB;
        } else if (typeof valA === 'string' && typeof valB === 'string') {
          if (valA !== valB) return valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' });
        } else if (typeof valA === 'number') {
          return -1;
        } else {
          return 1;
        }
        
        // Fallback to stable string comparison and ID-based tiebreaker
        const strA = (a.data.bout || '').toString();
        const strB = (b.data.bout || '').toString();
        
        // Exact identical IDs should not jump
        if (a.id === b.id) return 0;
        
        const strCmp = strA.localeCompare(strB, undefined, { numeric: true, sensitivity: 'base' });
        if (strCmp !== 0) return strCmp;
        return a.id.localeCompare(b.id);
      });
  };

  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [syncLog, setSyncLog] = useState<{timestamp: Date, action: string, status: 'success' | 'error', message: string}[]>([]);

  const addToSyncLog = (action: string, status: 'success' | 'error', message: string) => {
    setSyncLog(prev => [{ timestamp: new Date(), action, status, message }, ...prev].slice(0, 50));
  };

  const lastLoadedEventIdRef = useRef<string | null>(null);

  // Sync googleSheetUrl with current event when switching events
  useEffect(() => {
    if (currentEventId && events.length > 0) {
      if (lastLoadedEventIdRef.current !== currentEventId) {
        const event = events.find(e => e.id === currentEventId);
        if (event) {
          console.log("Loading Google Sheet URL for newly selected event:", event.name);
          const webAppUrl = getEventWebAppUrl(event, googleSheetUrl);
          setGoogleSheetUrl(webAppUrl);
          lastLoadedEventIdRef.current = currentEventId;
        }
      }
    } else {
      lastLoadedEventIdRef.current = null;
    }
  }, [currentEventId, events, setGoogleSheetUrl, googleSheetUrl]);

  const handleNewBoutSubmit = async (ringNumber: number, newData: MatchData) => {
    const userRole = sessionStorage.getItem('user_role');
    const assignedRing = sessionStorage.getItem('assigned_ring');
    const targetRingLetter = String.fromCharCode(64 + ringNumber);
    // Court Clerk has same authority as admin (unrestricted ring access)
    if (false && userRole === 'court_clerk' && assignedRing !== targetRingLetter) {
        alert("You are not authorized to modify this ring.");
        return;
    }

    console.log("Creating new bout:", newData);
    
    // Capitalize all letters
    const capitalizedData: MatchData = {
      ...newData,
      blue_name: newData.blue_name?.toUpperCase() || '',
      blue_club: newData.blue_club?.toUpperCase() || '',
      red_name: newData.red_name?.toUpperCase() || '',
      red_club: newData.red_club?.toUpperCase() || '',
      category: newData.category?.toUpperCase() || '',
      bout: newData.bout?.toString().toUpperCase() || '',
      allowCompleted: true,
    };

    // Update categories and clubs lists
    if (capitalizedData.category && !categories.includes(capitalizedData.category)) {
      setCategories(prev => [...prev, capitalizedData.category]);
    }
    if (capitalizedData.blue_club && !clubs.includes(capitalizedData.blue_club)) {
      setClubs(prev => [...prev, capitalizedData.blue_club]);
    }
    if (capitalizedData.red_club && !clubs.includes(capitalizedData.red_club)) {
      setClubs(prev => [...prev, capitalizedData.red_club]);
    }

    // Add to queue
    const queueItem = { id: Math.random().toString(36).substr(2, 9), data: { ...capitalizedData, eventId: currentEventId || null } };
    setBoutQueue(prev => [...prev, queueItem]);

    // Note: We removed the direct sync to Google Sheets from here to prevent duplicate entries.
    // The bout will be synced to Google Sheets when it is pulled to a ring via handleBoutUpdate.
    console.log("Bout added to queue. It will sync to Google Sheets when pulled to a ring.");
  };

  const handleCreateManualInspectionBout = async (
    ringNo: string,
    matchNo: string,
    category: string,
    blueName: string,
    blueClub: string,
    redName: string,
    redClub: string,
    colorToInspect: 'blue' | 'red'
  ) => {
    if (!matchNo.trim()) {
      alert("Match No is required.");
      return;
    }

    const ringNumber = parseRingNumber(ringNo) || 1;

    const data: MatchData = {
      bout: matchNo.toUpperCase().trim(),
      ring: ringNumber,
      category: category ? category.toUpperCase().trim() : 'MANUAL CATEGORY',
      blue_name: blueName ? blueName.toUpperCase().trim() : 'BLUE PLAYER',
      blue_club: blueClub ? blueClub.toUpperCase().trim() : '',
      red_name: redName ? redName.toUpperCase().trim() : 'RED PLAYER',
      red_club: redClub ? redClub.toUpperCase().trim() : '',
      blue_inspected: colorToInspect === 'blue',
      red_inspected: colorToInspect === 'red',
      blue_signature: colorToInspect === 'blue' ? 'MANUAL_INSPEC_BYPASS' : '',
      red_signature: colorToInspect === 'red' ? 'MANUAL_INSPEC_BYPASS' : '',
      blue_checklist: [],
      red_checklist: [],
      eventId: currentEventId || null,
      allowCompleted: true,
      privacy_mode: false,
      inspectedAt: Date.now()
    };

    if (data.category && !categories.includes(data.category)) {
      setCategories(prev => [...prev, data.category]);
    }
    if (data.blue_club && !clubs.includes(data.blue_club)) {
      setClubs(prev => [...prev, data.blue_club]);
    }
    if (data.red_club && !clubs.includes(data.red_club)) {
      setClubs(prev => [...prev, data.red_club]);
    }

    const queueItem = { id: Math.random().toString(36).substr(2, 9), data };
    setBoutQueue(prev => [...prev, queueItem]);

    alert(`Bypass Success: Match ${matchNo.toUpperCase().trim()} created in Ring ${ringNumber} and ${colorToInspect === 'blue' ? 'Chung (Blue)' : 'Hong (Red)'} is marked as inspected!`);
  };

  const handleImportInitialBouts = async () => {
    if (!user?.assignedRing) {
      alert("No ring assigned to this account.");
      return;
    }

    setIsImportingBouts(true);
    try {
      let activeUrl = "https://docs.google.com/spreadsheets/d/14TrlxR_rk9S7WmdanXGLlE4Y-ry9TqY6_B6HYA0Uuus/export?format=csv";
      if (currentEventId && events.length > 0) {
        const event = events.find(e => e.id === currentEventId);
        const resolvedSpreadsheet = getEventSpreadsheetUrl(event);
        if (resolvedSpreadsheet) {
          activeUrl = resolvedSpreadsheet;
          if (!activeUrl.includes('/export?')) {
            activeUrl = activeUrl.replace(/\/edit.*$/, '') + '/export?format=csv';
          }
        }
      }
      const response = await fetch(activeUrl);
      if (!response.ok) throw new Error("Failed to fetch sheet data.");
      
      const csvText = await response.text();
      const results = Papa.parse<string[]>(csvText, {
        skipEmptyLines: true
      });

      const rows = results.data;
      if (rows.length < 2) {
        alert("Sheet is empty or missing data.");
        return;
      }

      // Skip header row
      const dataRows = rows.slice(1);
      const currentEventName = getCurrentEventName();

      // Filter by event name AND assigned ring
      const ringBouts = dataRows.filter(row => {
        const rowEventName = row[1]?.trim(); // Column B
        const rowRingNo = parseRingNumber(row[2]); // Column C
        return rowEventName && currentEventName &&
               rowEventName.toLowerCase().replace(/\s+/g, '') === currentEventName.toLowerCase().replace(/\s+/g, '') && 
               rowRingNo === Number(user.assignedRing);
      });
      
      if (ringBouts.length === 0) {
        alert(`No bouts found for Event "${currentEventName}" and Ring ${getRingName(Number(user.assignedRing))} in the sheet.`);
        return;
      }

      const newBouts = ringBouts.filter(row => {
        const ringNo = parseRingNumber(row[2]);
        const boutNo = normalizeBoutWithRing(row[3]?.trim(), ringNo);
        // Check if bout already exists in queue or rings
        const existsInQueue = boutQueue.some(q => q.data.eventId === currentEventId && normalizeBoutWithRing(q.data.bout, q.data.ring) === boutNo);
        const existsInRings = rings.some(r => 
          !r.isDeleted && (
            (r.currentBout && r.currentBout.eventId === currentEventId && normalizeBoutWithRing(r.currentBout.bout, r.ringNumber) === boutNo) ||
            (r.onDeck && r.onDeck.eventId === currentEventId && normalizeBoutWithRing(r.onDeck.bout, r.ringNumber) === boutNo) ||
            (r.inTheHole && r.inTheHole.eventId === currentEventId && normalizeBoutWithRing(r.inTheHole.bout, r.ringNumber) === boutNo)
          )
        );
        const existsInHistory = matchHistory.some(h => normalizeBoutWithRing(h.bout, ringNo) === boutNo && h.eventId === currentEventId);
        return !existsInQueue && !existsInRings && !existsInHistory;
      }).map(row => {
        const ringNo = parseRingNumber(row[2]);
        const normalizedBout = normalizeBoutWithRing(row[3]?.trim(), ringNo);
        return {
          id: Math.random().toString(36).substr(2, 9),
          data: {
            ring: ringNo, // Column C
            bout: normalizedBout,
            category: row[4], // Column E
            blue_name: row[5], // Column F
            blue_club: row[6], // Column G
            red_name: row[7], // Column H
            red_club: row[8], // Column I
            privacy_mode: false,
            eventId: currentEventId || null
          } as MatchData
        };
      });

      if (newBouts.length === 0) {
        alert(`No new bouts to import for Ring ${getRingName(Number(user.assignedRing))}. All bouts from sheet already exist in system.`);
        return;
      }

      setBoutQueue(prev => [...prev, ...newBouts]);
      alert(`Successfully imported ${newBouts.length} new bouts for Ring ${getRingName(Number(user.assignedRing))}.`);
    } catch (error) {
      console.error("Error importing bouts:", error);
      alert("Error importing bouts. Please check console for details.");
    } finally {
      setIsImportingBouts(false);
    }
  };

  const handleAdminImportBouts = async () => {
    setIsImportingBouts(true);
    try {
      let activeUrl = "https://docs.google.com/spreadsheets/d/14TrlxR_rk9S7WmdanXGLlE4Y-ry9TqY6_B6HYA0Uuus/export?format=csv";
      if (currentEventId && events.length > 0) {
        const event = events.find(e => e.id === currentEventId);
        const resolvedSpreadsheet = getEventSpreadsheetUrl(event);
        if (resolvedSpreadsheet) {
          activeUrl = resolvedSpreadsheet;
          if (!activeUrl.includes('/export?')) {
            activeUrl = activeUrl.replace(/\/edit.*$/, '') + '/export?format=csv';
          }
        }
      }
      const response = await fetch(activeUrl);
      if (!response.ok) throw new Error("Failed to fetch sheet data.");
      
      const csvText = await response.text();
      const results = Papa.parse<string[]>(csvText, {
        skipEmptyLines: true
      });

      const rows = results.data;
      if (rows.length < 2) {
        alert("Sheet is empty or missing data.");
        return;
      }

      const dataRows = rows.slice(1);
      const currentEventName = getCurrentEventName();

      const eventBouts = dataRows.filter(row => {
        const rowEventName = row[1]?.trim(); // Column B
        return rowEventName && currentEventName &&
               rowEventName.toLowerCase().replace(/\s+/g, '') === currentEventName.toLowerCase().replace(/\s+/g, '');
      });
      
      if (eventBouts.length === 0) {
        alert(`No bouts found for Event "${currentEventName}" in the sheet.`);
        return;
      }

      const addedKeys = new Set<string>();
      const newBouts = eventBouts.filter(row => {
        const ringNo = parseRingNumber(row[2]);
        const boutNo = normalizeBoutWithRing(row[3]?.trim(), ringNo);
        const dupKey = `${ringNo}_${boutNo}`;
        if (addedKeys.has(dupKey)) return false;
        
        const existsInQueue = boutQueue.some(q => q.data.eventId === currentEventId && normalizeBoutWithRing(q.data.bout, q.data.ring) === boutNo);
        const existsInRings = rings.some(r => 
          !r.isDeleted && (
            (r.currentBout && r.currentBout.eventId === currentEventId && normalizeBoutWithRing(r.currentBout.bout, r.ringNumber) === boutNo) ||
            (r.onDeck && r.onDeck.eventId === currentEventId && normalizeBoutWithRing(r.onDeck.bout, r.ringNumber) === boutNo) ||
            (r.inTheHole && r.inTheHole.eventId === currentEventId && normalizeBoutWithRing(r.inTheHole.bout, r.ringNumber) === boutNo)
          )
        );
        const existsInHistory = matchHistory.some(h => normalizeBoutWithRing(h.bout, ringNo) === boutNo && h.eventId === currentEventId);
        
        if (!existsInQueue && !existsInRings && !existsInHistory) {
          addedKeys.add(dupKey);
          return true;
        }
        return false;
      }).map(row => {
        const ringNo = parseRingNumber(row[2]);
        const normalizedBout = normalizeBoutWithRing(row[3]?.trim(), ringNo);
        return {
          id: Math.random().toString(36).substr(2, 9),
          data: {
            ring: ringNo, // Column C
            bout: normalizedBout,
            category: row[4], // Column E
            blue_name: row[5], // Column F
            blue_club: row[6], // Column G
            red_name: row[7], // Column H
            red_club: row[8], // Column I
            privacy_mode: false,
            eventId: currentEventId || null
          } as MatchData
        };
      });

      if (newBouts.length === 0) {
        alert(`No new bouts to import for Event "${currentEventName}". All bouts from sheet already exist in system.`);
        return;
      }

      setBoutQueue(prev => [...prev, ...newBouts]);
      alert(`Successfully imported ${newBouts.length} new bouts for Event "${currentEventName}".`);
    } catch (error) {
      console.error("Error importing bouts:", error);
      alert("Error importing bouts. Please check console for details.");
    } finally {
      setIsImportingBouts(false);
    }
  };

  const handleForceSync = async (data: MatchData) => {
    let activeUrl = googleSheetUrl;
    if (!activeUrl && currentEventId && events.length > 0) {
      const event = events.find(e => e.id === currentEventId);
      if (event && event.sheetUrl) {
        activeUrl = event.sheetUrl;
        setGoogleSheetUrl(activeUrl);
      }
    }

    if (activeUrl) {
      setIsSyncing(true);
      try {
        await syncToGoogleSheets(activeUrl, data, getCurrentEventName());
        addToSyncLog('Force Sync', 'success', `Bout ${data.bout} manually synced`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        addToSyncLog('Force Sync', 'error', msg);
      } finally {
        setIsSyncing(false);
      }
    } else {
      addToSyncLog('Force Sync', 'error', 'No Google Sheet URL configured');
    }
  };

  const syncResultsFromSheet = async () => {
    if (!currentEventId) {
      console.log('Sync skipped: No currentEventId');
      return;
    }
    let activeUrl = "https://docs.google.com/spreadsheets/d/14TrlxR_rk9S7WmdanXGLlE4Y-ry9TqY6_B6HYA0Uuus/export?format=csv";
    if (events.length > 0) {
      const event = events.find(e => e.id === currentEventId);
      const resolvedSpreadsheet = getEventSpreadsheetUrl(event);
      if (resolvedSpreadsheet) {
        activeUrl = resolvedSpreadsheet;
        if (!activeUrl.includes('/export?')) {
          activeUrl = activeUrl.replace(/\/edit.*$/, '') + '/export?format=csv';
        }
      }
    }
    const currentEventName = getCurrentEventName();
    setIsSyncing(true);
    console.log('Starting sync from sheet...', activeUrl);
    try {
      const response = await fetch(activeUrl);
      const csvText = await response.text();
      console.log('Fetched CSV text length:', csvText.length);
      
      return new Promise<void>((resolve, reject) => {
        Papa.parse(csvText, {
          complete: async (result) => {
            try {
              const rows = result.data as string[][];
              console.log('Parsed rows count:', rows.length);
              let syncCount = 0;
              for (let i = 1; i < rows.length; i++) {
                const row = rows[i];
                if (row.length >= 10) {
                  // Filter by Event Name (Column B)
                  const rowEventName = row[1]?.trim();
                  if (currentEventName && rowEventName && rowEventName.toLowerCase().replace(/\s+/g, '') !== currentEventName.toLowerCase().replace(/\s+/g, '')) {
                    continue; // Skip bouts that belong to a different event
                  }

                  const ringNo = parseRingNumber(row[2]); // Column C
                  const rawMatchNo = row[3]?.trim(); // Column D
                  const matchNo = normalizeBoutWithRing(rawMatchNo, ringNo);
                  const category = row[4]?.trim(); // Column E
                  const winner = (row.length >= 17 && row[15]) ? row[15]?.trim() : row[9]?.trim(); // Column P for 18-col sheets, else Column J
                  const winnerClub = (row.length >= 17 && row[16]) ? row[16]?.trim() : ''; // Column Q for 18-col sheets

                  if (matchNo && category && winner && winner !== '-' && winner !== '') {
                    let blue_name = row[5]?.trim() || '';
                    let blue_club = row[6]?.trim() || '';
                    let red_name = row[7]?.trim() || '';
                    let red_club = row[8]?.trim() || '';
                    let effectiveCategory = category;
                    let effectiveRingNo = ringNo;

                    const override = findBoutOverride(latestDataRef.current.adminBoutOverrides, rawMatchNo || matchNo, currentEventId);

                    if (override) {
                      if (override.isManuallyEdited) {
                        if (override.blue_name !== undefined) blue_name = override.blue_name;
                        if (override.blue_club !== undefined) blue_club = override.blue_club;
                        if (override.red_name !== undefined) red_name = override.red_name;
                        if (override.red_club !== undefined) red_club = override.red_club;
                        if (override.category !== undefined) effectiveCategory = override.category;
                      }
                      if (override.isTransferred && override.transferredToRing) {
                        effectiveRingNo = override.transferredToRing;
                      }
                    }
                    
                    const normWinner = winner.trim().toLowerCase();
                    const normBlue = blue_name.toLowerCase();
                    const normRed = red_name.toLowerCase();
                    let winnerSide: 'Blue' | 'Red' | undefined = undefined;
                    if (normWinner === normBlue || normBlue.includes(normWinner)) {
                      winnerSide = 'Blue';
                    } else if (normWinner === normRed || normRed.includes(normWinner)) {
                      winnerSide = 'Red';
                    }

                    const historyId = `${currentEventId}_${matchNo}`;
                    const historyItem = {
                      bout: matchNo,
                      category: effectiveCategory,
                      winner: winner,
                      winnerClub: winnerClub,
                      winnerSide: winnerSide,
                      blue_name: blue_name,
                      blue_club: blue_club,
                      red_name: red_name,
                      red_club: red_club,
                      eventId: currentEventId,
                      ring: effectiveRingNo,
                      syncedAt: new Date().toISOString()
                    };
                    
                    console.log(`Syncing result: Bout ${matchNo}, Category ${category}, Winner ${winner}`);
                    if (!isFirestoreQuotaExceeded) {
                      try {
                        await setDoc(doc(db, 'matchHistory', historyId), historyItem);
                      } catch (err: any) {
                        if (err.code === 'resource-exhausted' || err.message?.toLowerCase().includes('quota')) {
                          handleGlobalQuotaTrigger();
                        }
                      }
                    }
                    syncCount++;
                  }
                }
              }
              
              console.log('Sync completed. Total synced:', syncCount);
              if (syncCount > 0) {
                addToSyncLog('Bracket Sync', 'success', `Synced ${syncCount} results from sheet`);
                alert(`Successfully synced ${syncCount} winners from the Google Sheet.`);
              } else {
                addToSyncLog('Bracket Sync', 'success', 'No new results found in sheet');
                alert("No new winners found in the Google Sheet. Make sure Column J has winner names.");
              }
              resolve();
            } catch (err) {
              console.error('Error in Papa.parse complete:', err);
              reject(err);
            }
          },
          error: (err) => {
            console.error('Papa.parse error:', err);
            reject(err);
          },
          skipEmptyLines: true
        });
      });
    } catch (error) {
      console.error("Error syncing results from sheet:", error);
      addToSyncLog('Bracket Sync', 'error', error instanceof Error ? error.message : String(error));
    } finally {
      setIsSyncing(false);
    }
  };

  const silentSyncResultsFromSheet = async () => {
    if (!currentEventId || isFirestoreQuotaExceeded) {
      return;
    }
    
    let activeUrl = "https://docs.google.com/spreadsheets/d/14TrlxR_rk9S7WmdanXGLlE4Y-ry9TqY6_B6HYA0Uuus/export?format=csv";
    if (events.length > 0) {
      const event = events.find(e => e.id === currentEventId);
      const resolvedSpreadsheet = getEventSpreadsheetUrl(event);
      if (resolvedSpreadsheet) {
        activeUrl = resolvedSpreadsheet;
        if (!activeUrl.includes('/export?')) {
          activeUrl = activeUrl.replace(/\/edit.*$/, '') + '/export?format=csv';
        }
      }
    }
    
    try {
      const response = await fetch(activeUrl);
      if (!response.ok) return;
      const csvText = await response.text();
      
      Papa.parse(csvText, {
        complete: async (result) => {
          try {
            const rows = result.data as string[][];
            const currentEventName = getCurrentEventName();
            const sheetMatches: any[] = [];
            
            for (let i = 1; i < rows.length; i++) {
              const row = rows[i];
              if (row.length >= 10 && row[2] && row[3]) {
                const sheetEventName = row[1] || '';
                
                // Track matches for name propagation
                const matchNo = row[3] || '';
                const ringNo = parseRingNumber(row[2]);
                const normalizedMatchNo = normalizeBoutWithRing(matchNo, ringNo);
                const blueName = row[5] || '';
                const blueClub = row[6] || '';
                const redName = row[7] || '';
                const redClub = row[8] || '';
                const winner = (row.length >= 17 && row[15]) ? (row[15] || '').trim() : (row[9] || '').trim();
                const winnerClubFromSheet = (row.length >= 17 && row[16]) ? (row[16] || '').trim() : '';
                const category = row[4] || '';

                const newSheetMatch = {
                  eventName: sheetEventName,
                  ringNo: row[2] || '',
                  matchNo: matchNo,
                  category: category,
                  blueName: blueName,
                  blueClub: blueClub,
                  redName: redName,
                  redClub: redClub,
                  winner: winner
                };

                const existingIdx = sheetMatches.findIndex(m => 
                  String(m.ringNo) === String(row[2]) && 
                  normalizeBoutNumber(m.matchNo) === normalizeBoutNumber(matchNo)
                );
                if (existingIdx !== -1) {
                  sheetMatches[existingIdx] = newSheetMatch;
                } else {
                  sheetMatches.push(newSheetMatch);
                }

                // Match event name and process details
                if (currentEventName && sheetEventName.trim().toLowerCase() === currentEventName.trim().toLowerCase()) {
                  if (winner && winner.trim() && winner !== '-') {
                    const winnerTrimmed = winner.trim();
                    const normWinner = winnerTrimmed.toLowerCase();
                    const normBlue = blueName.toLowerCase();
                    const normRed = redName.toLowerCase();

                    const override = findBoutOverride(latestDataRef.current.adminBoutOverrides, matchNo, currentEventId);

                    let effectiveBlueName = blueName;
                    let effectiveBlueClub = blueClub;
                    let effectiveRedName = redName;
                    let effectiveRedClub = redClub;
                    let effectiveCategory = category;
                    let effectiveRingNo = ringNo;

                    if (override) {
                      if (override.isManuallyEdited) {
                        if (override.blue_name !== undefined) effectiveBlueName = override.blue_name;
                        if (override.blue_club !== undefined) effectiveBlueClub = override.blue_club;
                        if (override.red_name !== undefined) effectiveRedName = override.red_name;
                        if (override.red_club !== undefined) effectiveRedClub = override.red_club;
                        if (override.category !== undefined) effectiveCategory = override.category;
                      }
                      if (override.isTransferred && override.transferredToRing) {
                        effectiveRingNo = override.transferredToRing;
                      }
                    }

                    let winnerClub = winnerClubFromSheet;
                    let winnerSide: 'Blue' | 'Red' | undefined = undefined;
                    if (normWinner === effectiveBlueName.toLowerCase() || effectiveBlueName.toLowerCase().includes(normWinner)) {
                      if (!winnerClub) winnerClub = effectiveBlueClub;
                      winnerSide = 'Blue';
                    } else if (normWinner === effectiveRedName.toLowerCase() || effectiveRedName.toLowerCase().includes(normWinner)) {
                      if (!winnerClub) winnerClub = effectiveRedClub;
                      winnerSide = 'Red';
                    }

                    const historyId = `${currentEventId}_${normalizedMatchNo}`;
                    const existingItem = latestDataRef.current.matchHistory.find((h) => h.id === historyId);
                    const isDifferent = !existingItem || 
                                        existingItem.winner !== winnerTrimmed || 
                                        existingItem.winnerClub !== winnerClub ||
                                        existingItem.winnerSide !== winnerSide ||
                                        existingItem.blue_name !== effectiveBlueName ||
                                        existingItem.red_name !== effectiveRedName ||
                                        existingItem.ring !== effectiveRingNo;

                    if (isDifferent && !isFirestoreQuotaExceeded) {
                      const historyItem = {
                        id: historyId,
                        bout: normalizedMatchNo,
                        category: effectiveCategory,
                        winner: winnerTrimmed,
                        winnerClub: winnerClub,
                        ring: effectiveRingNo,
                        ...(winnerSide && { winnerSide }),
                        blue_name: effectiveBlueName,
                        blue_club: effectiveBlueClub,
                        red_name: effectiveRedName,
                        red_club: effectiveRedClub,
                        eventId: currentEventId,
                        syncedAt: serverTimestamp()
                      };
                      setDoc(doc(db, 'matchHistory', historyId), historyItem).catch(err => {
                        console.error("Silent sync save error:", err);
                      });
                    }
                  }
                }
              }
            }

            // Silently trigger name/placeholder propagation
            if (sheetMatches.length > 0) {
              window.dispatchEvent(new CustomEvent('tkd_force_propagate_winners', { detail: sheetMatches }));
            }
          } catch (e) {
            console.error("Silent sync parsing error:", e);
          }
        },
        skipEmptyLines: true
      });
    } catch (e) {
      // Fail silently to prevent spamming console or UI
    }
  };

  // Silent Automatic Periodic Synchronization with Google Sheets
  // Safely pulls winners and direct player details and propagates them in real-time
  useEffect(() => {
    if (!currentEventId || isFirestoreQuotaExceeded) return;

    // Run silent sync immediately on currentEventId change
    silentSyncResultsFromSheet();

    // Set up a background interval to poll changes from the Google Sheet every 60 seconds (60000ms)
    const interval = setInterval(() => {
      silentSyncResultsFromSheet();
    }, 60000);

    return () => clearInterval(interval);
  }, [currentEventId, events]);

  const pullBout = async (queueId: string) => {
    const item = boutQueue.find(q => q.id === queueId);
    if (!item) return;

    // Put current active match into suspended list instead of returning to queue
    const ring = rings.find(r => r.ringNumber === item.data.ring);
    if (ring && ring.currentBout && hasPlayers(ring.currentBout)) {
      const currentBout = ring.currentBout;
      setRings(prev => {
        const updated = prev.map(r => {
          if (r.ringNumber === item.data.ring) {
            const suspended = r.suspendedBouts ? [...r.suspendedBouts] : [];
            if (!suspended.some(b => isBoutMatch(b.bout, currentBout.bout))) {
              suspended.push({ ...currentBout, eventId: currentEventId || null });
            }
            return {
              ...r,
              suspendedBouts: suspended
            };
          }
          return r;
        });
        localStorage.setItem('tkd_rings', JSON.stringify(updated));
        return updated;
      });
    }

    // Remove from queue
    setBoutQueue(prev => {
      const updated = prev.filter(q => q.id !== queueId);
      localStorage.setItem('tkd_bout_queue', JSON.stringify(updated));
      return updated;
    });

    // Update ring
    handleBoutUpdate(item.data.ring, item.data);
  };

  const deleteBoutFromQueue = (queueId: string) => {
    setBoutQueue(prev => {
      const updated = prev.filter(q => q.id !== queueId);
      localStorage.setItem('tkd_bout_queue', JSON.stringify(updated));
      return updated;
    });
  };

  const removeBoutFromRingSlot = (ringNumber: number, slot: 'onDeck' | 'inTheHole') => {
    setRings(prev => {
      const updated = prev.map(r => r.ringNumber === ringNumber ? {
        ...r,
        [slot]: null
      } : r);
      localStorage.setItem('tkd_rings', JSON.stringify(updated));
      return updated;
    });
  };

  const handleTransferBout = (
    match: MatchData,
    fromRing: number,
    targetRing: number,
    queueItemId?: string,
    slot?: 'onDeck' | 'inTheHole'
  ) => {
    if (!match || fromRing === targetRing) return;

    const eventObj = events.find(e => e.id === (match.eventId || currentEventId));
    const evName = eventObj?.name || getCurrentEventName();
    const evDate = eventObj?.eventDate || '';
    const evId = match.eventId || currentEventId || 'default';
    const boutNorm = normalizeBoutNumber(match.bout);
    const overrideKey = `${evId}_${boutNorm}`;

    // 1. Remove from all ring slots in rings if present in other rings
    setRings(prev => {
      const updated = prev.map(r => {
        if (r.ringNumber === targetRing) return r;
        let ringChanged = false;
        const newRing = { ...r };
        if (r.currentBout && isBoutMatch(r.currentBout.bout, match.bout)) {
          newRing.currentBout = null;
          ringChanged = true;
        }
        if (r.onDeck && isBoutMatch(r.onDeck.bout, match.bout)) {
          newRing.onDeck = null;
          ringChanged = true;
        }
        if (r.inTheHole && isBoutMatch(r.inTheHole.bout, match.bout)) {
          newRing.inTheHole = null;
          ringChanged = true;
        }
        if (Array.isArray(r.suspendedBouts) && r.suspendedBouts.some(b => isBoutMatch(b.bout, match.bout))) {
          newRing.suspendedBouts = r.suspendedBouts.filter(b => !isBoutMatch(b.bout, match.bout));
          ringChanged = true;
        }
        return ringChanged ? newRing : r;
      });
      localStorage.setItem('tkd_rings', JSON.stringify(updated));
      return updated;
    });

    // 2. Update / Add to queue for targetRing
    const updatedMatch: MatchData = {
      ...match,
      ring: targetRing,
      originalRing: match.originalRing || fromRing,
      isTransferred: true,
      transferredToRing: targetRing
    };

    setBoutQueue(prev => {
      let found = false;
      const mapped = prev.map(q => {
        if (isBoutMatch(q.data.bout, match.bout) && (!q.data.eventId || q.data.eventId === evId)) {
          found = true;
          return {
            ...q,
            data: updatedMatch
          };
        }
        return q;
      });

      let updated = mapped;
      if (!found) {
        updated = [...mapped, {
          id: queueItemId || `transfer_${evId}_${boutNorm}_${Date.now()}`,
          data: updatedMatch
        }];
      }
      localStorage.setItem('tkd_bout_queue', JSON.stringify(updated));
      return updated;
    });

    // 3. Register persistent override so background sync can never revert this transfer
    const newOverride: AdminBoutOverride = {
      id: overrideKey,
      eventId: evId,
      eventName: evName,
      eventDate: evDate,
      bout: boutNorm,
      ring: targetRing,
      originalRing: match.originalRing || fromRing,
      transferredToRing: targetRing,
      isTransferred: true,
      updatedAt: Date.now()
    };

    setAdminBoutOverrides(prev => {
      const updated = {
        ...prev,
        [overrideKey]: newOverride,
        [`${evId}_${String(match.bout).trim()}`]: newOverride
      };
      localStorage.setItem('tkd_admin_bout_overrides', JSON.stringify(updated));
      return updated;
    });

    // 4. Update backupData across rings
    setBackupData(prev => {
      const next = { ...prev };
      const sourceKey = `${evId}_${fromRing}`;
      const targetKey = `${evId}_${targetRing}`;

      let movedMatch: MatchData | null = null;
      if (next[sourceKey] && Array.isArray(next[sourceKey].matches)) {
        const filtered = next[sourceKey].matches.filter(m => {
          if (isBoutMatch(m.bout, match.bout)) {
            movedMatch = {
              ...m,
              ring: targetRing,
              originalRing: m.originalRing || fromRing,
              isTransferred: true,
              transferredToRing: targetRing
            };
            return false;
          }
          return true;
        });
        next[sourceKey] = { ...next[sourceKey], matches: filtered };
      }

      if (movedMatch) {
        if (!next[targetKey]) next[targetKey] = { mappings: [], matches: [] };
        const targetMatches = [...(next[targetKey].matches || [])];
        if (!targetMatches.some(m => isBoutMatch(m.bout, match.bout))) {
          targetMatches.push(movedMatch);
        }
        next[targetKey] = { ...next[targetKey], matches: targetMatches };
      }

      localStorage.setItem('tkd_backup_data_v3', JSON.stringify(next));

      // Also persist to Firestore backup_data if available
      if (!isFirestoreQuotaExceeded) {
        if (next[sourceKey]) {
          setDoc(doc(db, 'backup_data', sourceKey), {
            eventId: evId,
            ringNum: fromRing,
            mappings: next[sourceKey].mappings || [],
            matches: next[sourceKey].matches || [],
            updatedAt: serverTimestamp()
          }, { merge: true }).catch(() => {});
        }
        if (next[targetKey]) {
          setDoc(doc(db, 'backup_data', targetKey), {
            eventId: evId,
            ringNum: targetRing,
            mappings: next[targetKey].mappings || [],
            matches: next[targetKey].matches || [],
            updatedAt: serverTimestamp()
          }, { merge: true }).catch(() => {});
        }
      }

      return next;
    });

    // 5. Update matchHistory if this bout was completed or in history
    setMatchHistory(prev => prev.map(h => 
      isBoutMatch(h.bout, match.bout) && (!h.eventId || h.eventId === evId)
        ? { ...h, ring: targetRing }
        : h
    ));

    // 6. Sync transfer to Google Sheets using fromRing to match row in sheet
    let activeUrl = googleSheetUrl;
    if (!activeUrl && currentEventId) {
      const ev = events.find(e => e.id === currentEventId);
      if (ev && ev.sheetUrl) activeUrl = ev.sheetUrl;
    }
    if (activeUrl) {
      rawUpdateTransferInGoogleSheets(
        activeUrl,
        fromRing,
        match.bout,
        `Transferred from Ring ${getRingName(fromRing)} to Ring ${getRingName(targetRing)}`,
        evName
      ).catch(err => console.warn("Google Sheet transfer sync failed:", err));
    }

    addToSyncLog("Transfer Bout Ring", "success", `Transferred Bout ${match.bout} from Ring ${getRingName(fromRing)} to Ring ${getRingName(targetRing)}`);
  };

  const transferBoutFromRingSlot = (ringNumber: number, slot: 'onDeck' | 'inTheHole', targetRing: number) => {
    const ring = rings.find(r => r.ringNumber === ringNumber);
    const match = ring ? ring[slot] : null;
    if (!match) return;
    handleTransferBout(match, ringNumber, targetRing, undefined, slot);
  };

  const pullRingSlotToActive = (ringNumber: number, slot: 'onDeck' | 'inTheHole') => {
    const ring = rings.find(r => r.ringNumber === ringNumber);
    const itemData = ring ? ring[slot] : null;
    if (!itemData) return;

    // Put current active match into suspended list
    if (ring && ring.currentBout && hasPlayers(ring.currentBout)) {
      const currentBout = ring.currentBout;
      setRings(prev => {
        const updated = prev.map(r => {
          if (r.ringNumber === ringNumber) {
            const suspended = r.suspendedBouts ? [...r.suspendedBouts] : [];
            if (!suspended.some(b => isBoutMatch(b.bout, currentBout.bout))) {
              suspended.push({ ...currentBout, eventId: currentEventId || null });
            }
            return {
              ...r,
              suspendedBouts: suspended,
              [slot]: null
            };
          }
          return r;
        });
        localStorage.setItem('tkd_rings', JSON.stringify(updated));
        return updated;
      });
    } else {
      setRings(prev => {
        const updated = prev.map(r => r.ringNumber === ringNumber ? {
          ...r,
          [slot]: null
        } : r);
        localStorage.setItem('tkd_rings', JSON.stringify(updated));
        return updated;
      });
    }

    // Update ring
    handleBoutUpdate(ringNumber, itemData);
  };


  const handleUpdateBoutNumberFromBracket = async (oldBoutId: string, newBoutId: string) => {
    // Determine the ring number from newBoutId if possible, or keep the old one?
    // Wait, oldBoutId looks like 'E09', newBoutId looks like 'E11'.
    // The bout property is 'E09'. We need to update it to 'E11'.
    
    // 1. Update matching bout in boutQueue
    let oldBoutRing = 1;
    let modifiedItems: MatchData[] = [];
    
    // We compute the new queue directly using the current boutQueue state, so we have immediate access to modifiedItems
    const updatedQueue = boutQueue.map(item => {
      const itemBout = normalizeBoutNumber(item.data.bout.toString());
      const oldBoutNorm = normalizeBoutNumber(oldBoutId);
      
      let newItem = { ...item };
      let modified = false;

      if (itemBout === oldBoutNorm) {
        // This is the bout being renamed
        newItem.data = { ...newItem.data, bout: newBoutId };
        oldBoutRing = item.data.ring;
        modified = true;
      }

      // 2. Update dependent future matches
      const oldWinnerPlaceholderStr = `WINNER OF ${oldBoutId.toUpperCase()}`;
      const oldWinnerPlaceholderNorm = `WINNER OF ${oldBoutNorm.toUpperCase()}`;
      
      if (newItem.data.blue_name && (newItem.data.blue_name.toUpperCase().includes(oldWinnerPlaceholderStr) || newItem.data.blue_name.toUpperCase().includes(oldWinnerPlaceholderNorm))) {
         newItem.data = { ...newItem.data, blue_name: newItem.data.blue_name.replace(new RegExp(`WINNER OF ${oldBoutId}`, 'i'), `WINNER OF ${newBoutId}`).replace(new RegExp(`WINNER OF ${oldBoutNorm}`, 'i'), `WINNER OF ${newBoutId}`) };
         modified = true;
      }
      if (newItem.data.red_name && (newItem.data.red_name.toUpperCase().includes(oldWinnerPlaceholderStr) || newItem.data.red_name.toUpperCase().includes(oldWinnerPlaceholderNorm))) {
         newItem.data = { ...newItem.data, red_name: newItem.data.red_name.replace(new RegExp(`WINNER OF ${oldBoutId}`, 'i'), `WINNER OF ${newBoutId}`).replace(new RegExp(`WINNER OF ${oldBoutNorm}`, 'i'), `WINNER OF ${newBoutId}`) };
         modified = true;
      }
      
      if (modified) modifiedItems.push(newItem.data);
      return modified ? newItem : item;
    });

    // 3. Sort chronologically by their ID sequence
    updatedQueue.sort((a, b) => String(a.data.bout).localeCompare(String(b.data.bout)));
    
    setBoutQueue(updatedQueue);
    localStorage.setItem('tkd_bout_queue', JSON.stringify(updatedQueue));

    // 4. Update Mappings
    if (currentEventId) {
       // Search local mappings for sourceBout or nextBout
       setMappings(prev => {
          return prev.map(m => {
             let mChanged = false;
             let mObj = { ...m };
             if (normalizeBoutNumber(m.sourceBout) === normalizeBoutNumber(oldBoutId)) {
                mObj.sourceBout = newBoutId;
                mChanged = true;
             }
             if (normalizeBoutNumber(m.nextBout) === normalizeBoutNumber(oldBoutId)) {
                mObj.nextBout = newBoutId;
                mChanged = true;
             }
             if (mChanged) {
                // Also update in firestore
                if (!isFirestoreQuotaExceeded) {
                   setDoc(doc(db, 'event_logic', m.id), mObj).catch(() => {});
                }
             }
             return mChanged ? mObj : m;
          });
       });
    }

    // 5. Trigger broadcast to Firebase/Sheets if needed
    // The handleBoutUpdate can update sheets
    setTimeout(() => {
       if (googleSheetUrl) {
           modifiedItems.forEach(updatedQueueItem => {
               updateBoutDetailsInGoogleSheets(
                  googleSheetUrl, 
                  updatedQueueItem.ring, // Use its own ring or oldBoutRing? Safe to use its current ring
                  updatedQueueItem.bout, 
                  updatedQueueItem.blue_name || '',
                  updatedQueueItem.blue_club || '',
                  updatedQueueItem.red_name || '',
                  updatedQueueItem.red_club || '',
                  getCurrentEventName()
               ).catch(console.error);
           });
       }
       window.dispatchEvent(new CustomEvent('tkd_force_propagate_winners'));
    }, 500);
  };

  const handleUpdateBoutNameFromBracket = async (boutId: string, color: 'blue' | 'red', newName: string) => {
    let oldBoutRing = 1;
    let modifiedItem: MatchData | null = null;
    const targetBoutNorm = normalizeBoutNumber(boutId);
    
    // 1. Update in boutQueue
    const updatedQueue = boutQueue.map(item => {
      const itemBout = normalizeBoutNumber(item.data.bout.toString());
      let newItem = { ...item };
      
      if (itemBout === targetBoutNorm) {
        if (color === 'blue') {
          newItem.data = { ...newItem.data, blue_name: newName };
        } else {
          newItem.data = { ...newItem.data, red_name: newName };
        }
        modifiedItem = newItem.data;
        return newItem;
      }
      return item;
    });

    setBoutQueue(updatedQueue);
    localStorage.setItem('tkd_bout_queue', JSON.stringify(updatedQueue));

    // 2. Update active rings
    setRings(prev => prev.map(r => {
      const newRing = { ...r };
      let changed = false;
      
      if (r.currentBout && normalizeBoutNumber(r.currentBout.bout) === targetBoutNorm) {
        if (color === 'blue') {
          newRing.currentBout = { ...r.currentBout, blue_name: newName };
        } else {
          newRing.currentBout = { ...r.currentBout, red_name: newName };
        }
        modifiedItem = newRing.currentBout;
        changed = true;
      }
      if (r.onDeck && normalizeBoutNumber(r.onDeck.bout) === targetBoutNorm) {
        if (color === 'blue') {
          newRing.onDeck = { ...r.onDeck, blue_name: newName };
        } else {
          newRing.onDeck = { ...r.onDeck, red_name: newName };
        }
        modifiedItem = newRing.onDeck;
        changed = true;
      }
      if (r.inTheHole && normalizeBoutNumber(r.inTheHole.bout) === targetBoutNorm) {
        if (color === 'blue') {
          newRing.inTheHole = { ...r.inTheHole, blue_name: newName };
        } else {
          newRing.inTheHole = { ...r.inTheHole, red_name: newName };
        }
        modifiedItem = newRing.inTheHole;
        changed = true;
      }

      return changed ? newRing : r;
    }));
    
    setTimeout(() => {
       if (googleSheetUrl && modifiedItem) {
           updateBoutDetailsInGoogleSheets(
              googleSheetUrl, 
              modifiedItem.ring, 
              modifiedItem.bout, 
              modifiedItem.blue_name || '',
              modifiedItem.blue_club || '',
              modifiedItem.red_name || '',
              modifiedItem.red_club || '',
              getCurrentEventName()
           ).catch(console.error);
       }
       window.dispatchEvent(new CustomEvent('tkd_force_propagate_winners'));
    }, 500);
  };

  const handleUpdateMatchInspection = async (ringNoStr: string, matchNo: string, color: 'blue' | 'red', inspected: boolean, signature?: string, checklist?: string[]) => {
    const ringNoNum = parseRingNumber(ringNoStr);
    const ringNo = ringNoNum.toString();
    const userRole = sessionStorage.getItem('user_role');
    const assignedRing = sessionStorage.getItem('assigned_ring');
    const targetRingLetter = String.fromCharCode(64 + ringNoNum);
    // Court Clerk has same authority as admin (unrestricted ring access)
    if (false && userRole === 'court_clerk' && assignedRing !== targetRingLetter) {
        alert("You are not authorized to modify this ring.");
        return;
    }

    const updateData = (match: MatchData) => {
      const updated = { 
        ...match, 
        [`${color}_inspected`]: inspected,
        inspectedAt: Date.now()
      };
      if (signature) updated[`${color}_signature`] = signature;
      if (checklist) updated[`${color}_checklist`] = checklist;
      return updated;
    };

    setRings(prev => {
      let changed = false;
      const updated = prev.map(ring => {
        if (ring.ringNumber.toString() === ringNo) {
          let r = { ...ring };
          let ringChanged = false;
          if (r.currentBout && isBoutMatch(r.currentBout.bout, matchNo)) {
            r.currentBout = updateData(r.currentBout);
            ringChanged = true;
          }
          if (r.onDeck && isBoutMatch(r.onDeck.bout, matchNo)) {
            r.onDeck = updateData(r.onDeck);
            ringChanged = true;
          }
          if (r.inTheHole && isBoutMatch(r.inTheHole.bout, matchNo)) {
            r.inTheHole = updateData(r.inTheHole);
            ringChanged = true;
          }
          if (ringChanged) {
            changed = true;
            return r;
          }
        }
        return ring;
      });
      return changed ? updated : prev;
    });

    setBoutQueue(prev => {
      let changed = false;
      const updated = prev.map(item => {
        if (item.data.ring.toString() === ringNo && isBoutMatch(item.data.bout, matchNo)) {
          changed = true;
          return { ...item, data: updateData(item.data) };
        }
        return item;
      });
      return changed ? updated : prev;
    });
  };


  useEffect(() => {
    // Advancement logic: Pull winners to next bouts based on mappings and "WINNER OF ..." placeholders
    if (!currentEventId) {
      return;
    }

    const normalizeStr = (s?: string | null) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '').trim();
    const isWildcardCat = (cat?: string | null) => {
      const n = normalizeStr(cat);
      return !n || n === 'autoextracted' || n === 'autoextractedfromfile';
    };
    const isPlaceholderClubStr = (club?: string | null) => {
      if (!club) return true;
      const u = club.trim().toUpperCase();
      return !u || u === '-' || u === '---' || u === 'CLUB A' || u === 'CLUB B' || /^(?:BLUE|RED)\s*CLUB[A-Z0-9]*$/i.test(u);
    };

    // Group mappings by target bout to handle both slots
    const targetBouts = new Map<string, { category: string, bout: string, ring?: number, blue?: string, red?: string, blueClub?: string, redClub?: string }>();

    const eventMappings = mappings.filter(m => !m.eventId || m.eventId === currentEventId);

    eventMappings.forEach(mapping => {
      const mappingRing = (mapping as any).ring ? Number((mapping as any).ring) : undefined;
      const mappingIsWildcard = isWildcardCat(mapping.categoryName);

      // 1. Exact category + event match
      let match = !mappingIsWildcard
        ? matchHistory.find(h =>
            isBoutMatch(h.bout, mapping.sourceBout) &&
            h.eventId === currentEventId &&
            normalizeStr(h.category) === normalizeStr(mapping.categoryName)
          )
        : undefined;

      // 2. Wildcard category or ring match
      if (!match) {
        match = matchHistory.find(h => {
          const boutsMatch = isBoutMatch(h.bout, mapping.sourceBout);
          const eventIdMatch = h.eventId === currentEventId;
          const catMatch = mappingIsWildcard || isWildcardCat(h.category) || normalizeStr(h.category) === normalizeStr(mapping.categoryName);
          const ringMatch = !mappingRing || !h.ring || Number(h.ring) === mappingRing;
          return boutsMatch && eventIdMatch && (catMatch || ringMatch);
        });
      }

      // 3. Unique completed bout fallback for this event
      if (!match) {
        const candidates = matchHistory.filter(h =>
          isBoutMatch(h.bout, mapping.sourceBout) &&
          h.eventId === currentEventId &&
          h.winner && h.winner !== '-' && h.winner.trim() !== ''
        );
        if (candidates.length === 1) {
          match = candidates[0];
        }
      }

      const key = normalizeBoutNumber(mapping.nextBout);
      if (match && match.winner && match.winner !== '-' && match.winner.trim() !== '') {
        if (!targetBouts.has(key)) {
          targetBouts.set(key, {
            category: !mappingIsWildcard ? mapping.categoryName : (match.category || ''),
            bout: mapping.nextBout,
            ring: mappingRing || match.ring
          });
        }
        const target = targetBouts.get(key)!;
        if (mappingRing && !target.ring) target.ring = mappingRing;

        const rawWinnerUpper = String(match.winner || '').trim().toUpperCase();
        const isNoWinner = ['NO WINNER', 'DOUBLE NO-SHOW', 'NO CONTEST'].includes(rawWinnerUpper);
        const normalizedSlot = (mapping.slot || '').toLowerCase();
        if (normalizedSlot.includes('chung') || normalizedSlot.includes('blue')) {
          target.blue = isNoWinner ? 'BYE' : match.winner;
          target.blueClub = isNoWinner ? '' : (match.winnerClub || '').toUpperCase();
        } else if (normalizedSlot.includes('hong') || normalizedSlot.includes('red')) {
          target.red = isNoWinner ? 'BYE' : match.winner;
          target.redClub = isNoWinner ? '' : (match.winnerClub || '').toUpperCase();
        }
        
        if (!mappingIsWildcard) {
          target.category = mapping.categoryName;
        }
      } else {
        if (!targetBouts.has(key)) {
          let mCat = mapping.categoryName;
          let mRing = mappingRing;
          const queueOrRingMatch =
            boutQueue.find(b => b.data.eventId === currentEventId && isBoutMatch(b.data.bout, mapping.nextBout))?.data ||
            rings.flatMap(r => [r.currentBout, r.onDeck, r.inTheHole]).find(b => b && b.eventId === currentEventId && isBoutMatch(b.bout, mapping.nextBout));
          if (queueOrRingMatch) {
            if (isWildcardCat(mCat)) mCat = queueOrRingMatch.category || '';
            if (!mRing && queueOrRingMatch.ring) mRing = Number(queueOrRingMatch.ring);
          }
          targetBouts.set(key, { category: mCat || '', bout: mapping.nextBout, ring: mRing });
        }
        const target = targetBouts.get(key)!;
        
        const ringNo = target.ring || parseRingNumber(mapping.sourceBout);
        const placeholderStr = `WINNER OF ${formatBoutNumber(ringNo, mapping.sourceBout, boutNumberingMode)}`;
        const normalizedSlot = (mapping.slot || '').toLowerCase();
        
        if (normalizedSlot.includes('chung') || normalizedSlot.includes('blue')) {
          if (!target.blue) {
            target.blue = placeholderStr;
            target.blueClub = '';
          }
        } else if (normalizedSlot.includes('hong') || normalizedSlot.includes('red')) {
          if (!target.red) {
            target.red = placeholderStr;
            target.redClub = '';
          }
        }
      }
    });

    // FALLBACK: Auto-detect "WINNER OF X" phrasing in matches and pull from match history
    const applyFallbackWinner = (boutData: MatchData | null | undefined) => {
      if (!boutData || (boutData.eventId && boutData.eventId !== currentEventId)) return;
      const checkWinnerStr = (nameStr: string, slot: 'blue' | 'red') => {
        if (!nameStr) return;
        const sourceBoutStr = extractWinnerOfBout(nameStr);
        if (sourceBoutStr) {
          let historyMatch = matchHistory.find(h => 
            isBoutMatch(h.bout, sourceBoutStr) && 
            h.eventId === currentEventId &&
            h.ring === boutData.ring &&
            normalizeStr(h.category) === normalizeStr(boutData.category)
          );
          if (!historyMatch) {
            historyMatch = matchHistory.find(h => 
              isBoutMatch(h.bout, sourceBoutStr) && 
              h.eventId === currentEventId &&
              normalizeStr(h.category) === normalizeStr(boutData.category)
            );
          }
          if (!historyMatch) {
            historyMatch = matchHistory.find(h => 
              isBoutMatch(h.bout, sourceBoutStr) && 
              h.eventId === currentEventId &&
              h.ring === boutData.ring
            );
          }
          if (!historyMatch) {
            historyMatch = matchHistory.find(h => 
              isBoutMatch(h.bout, sourceBoutStr) && 
              h.eventId === currentEventId
            );
          }
          
          if (historyMatch && historyMatch.winner && historyMatch.winner !== '-' && historyMatch.winner.trim() !== '') {
            const rawWinnerUpper = historyMatch.winner.trim().toUpperCase();
            const isNoWinner = ['NO WINNER', 'DOUBLE NO-SHOW', 'NO CONTEST'].includes(rawWinnerUpper);
            const propagatedName = isNoWinner ? 'BYE' : rawWinnerUpper;
            const propagatedClub = isNoWinner ? '' : (historyMatch.winnerClub ? historyMatch.winnerClub.toUpperCase() : '');
            const key = normalizeBoutNumber(boutData.bout);
            if (!targetBouts.has(key)) {
              targetBouts.set(key, { category: boutData.category, bout: String(boutData.bout), ring: boutData.ring });
            }
            const target = targetBouts.get(key)!;
            if (slot === 'blue' && (!target.blue || target.blue === 'WINNER' || Boolean(extractWinnerOfBout(target.blue)))) {
              target.blue = propagatedName;
              target.blueClub = propagatedClub;
            } else if (slot === 'red' && (!target.red || target.red === 'WINNER' || Boolean(extractWinnerOfBout(target.red)))) {
              target.red = propagatedName;
              target.redClub = propagatedClub;
            }
          }
        }
      };
      checkWinnerStr(boutData.blue_name, 'blue');
      checkWinnerStr(boutData.red_name, 'red');
    };

    boutQueue.forEach(item => applyFallbackWinner(item.data));
    rings.forEach(ring => {
      applyFallbackWinner(ring.currentBout);
      applyFallbackWinner(ring.onDeck);
      applyFallbackWinner(ring.inTheHole);
    });

    if (targetBouts.size === 0) return;

    let changed = false;
    let updatedQueue = [...boutQueue];
    let updatedRings = [...rings];

    targetBouts.forEach((info) => {
      let found = false;
      const targetBoutStr = info.bout;

      const shouldUpdateField = (current: string, next: string | undefined): boolean => {
        if (!next) return false;
        const normCurrent = (current || '').trim().toUpperCase();
        const normNext = next.trim().toUpperCase();
        if (normCurrent === normNext) return false;

        const currentIsPlaceholder =
          normCurrent === '' ||
          normCurrent === '-' ||
          normCurrent === '---' ||
          normCurrent === 'WINNER' ||
          normCurrent === 'TBD' ||
          normCurrent.startsWith('WINNER OF ') ||
          Boolean(extractWinnerOfBout(current)) ||
          cleanPlaceholder(current) === '---';

        // If current is already a real name, DO NOT overwrite it.
        if (!currentIsPlaceholder) {
          return false;
        }

        return true;
      };

      // Check rings (scoped to currentEventId)
      updatedRings = updatedRings.map(ring => {
        let ringDocChanged = false;
        const updateBout = (bout: MatchData | null) => {
          if (bout && (!bout.eventId || bout.eventId === currentEventId) && isBoutMatch(bout.bout, targetBoutStr)) {
            found = true;
            if (bout.isManuallyEdited) {
              const hasPlaceholder = Boolean(extractWinnerOfBout(bout.blue_name)) || Boolean(extractWinnerOfBout(bout.red_name));
              if (!hasPlaceholder) {
                return bout;
              }
            }
            const newData = { ...bout };
            let boutChanged = false;
            
            if (info.blue && shouldUpdateField(newData.blue_name, info.blue)) {
              console.log(`Advancing ${info.blue} to Ring ${ring.ringNumber} Bout ${bout.bout} (Chung)`);
              newData.blue_name = info.blue.toUpperCase();
              if (info.blueClub) newData.blue_club = info.blueClub.toUpperCase();
              else if (isPlaceholderClubStr(newData.blue_club)) newData.blue_club = '';
              boutChanged = true;
            }
            if (info.red && shouldUpdateField(newData.red_name, info.red)) {
              console.log(`Advancing ${info.red} to Ring ${ring.ringNumber} Bout ${bout.bout} (Hong)`);
              newData.red_name = info.red.toUpperCase();
              if (info.redClub) newData.red_club = info.redClub.toUpperCase();
              else if (isPlaceholderClubStr(newData.red_club)) newData.red_club = '';
              boutChanged = true;
            }
            
            if (boutChanged) {
              ringDocChanged = true;
              changed = true;
            }
            return newData;
          }
          return bout;
        };

        const newCurrent = updateBout(ring.currentBout);
        const newOnDeck = updateBout(ring.onDeck);
        const newInTheHole = updateBout(ring.inTheHole);

        if (ringDocChanged) {
          return { ...ring, currentBout: newCurrent, onDeck: newOnDeck, inTheHole: newInTheHole };
        }
        return ring;
      });

      // Check queue (scoped to currentEventId)
      updatedQueue = updatedQueue.map(item => {
        if ((!item.data.eventId || item.data.eventId === currentEventId) && isBoutMatch(item.data.bout, targetBoutStr)) {
          found = true;
          if (item.data.isManuallyEdited) {
            const hasPlaceholder = Boolean(extractWinnerOfBout(item.data.blue_name)) || Boolean(extractWinnerOfBout(item.data.red_name));
            if (!hasPlaceholder) {
              return item;
            }
          }
          const newData = { ...item.data };
          let itemChanged = false;

          if (info.blue && shouldUpdateField(newData.blue_name, info.blue)) {
            console.log(`Advancing ${info.blue} to Queue Bout ${item.data.bout} (Chung) - REPLACING: ${newData.blue_name}`);
            newData.blue_name = info.blue.toUpperCase();
            if (info.blueClub) newData.blue_club = info.blueClub.toUpperCase();
            else if (isPlaceholderClubStr(newData.blue_club)) newData.blue_club = '';
            itemChanged = true;
          }
          if (info.red && shouldUpdateField(newData.red_name, info.red)) {
            console.log(`Advancing ${info.red} to Queue Bout ${item.data.bout} (Hong) - REPLACING: ${newData.red_name}`);
            newData.red_name = info.red.toUpperCase();
            if (info.redClub) newData.red_club = info.redClub.toUpperCase();
            else if (isPlaceholderClubStr(newData.red_club)) newData.red_club = '';
            itemChanged = true;
          }
          
          if (itemChanged) {
            changed = true;
            return { ...item, data: newData };
          }
        }
        return item;
      });

      // If not found anywhere, generate it once both slots are known and it's not already completed in match history
      const isTargetCompletedInHistory = matchHistory.some(h => 
        isBoutMatch(h.bout, targetBoutStr) && 
        h.eventId === currentEventId && 
        h.winner && 
        h.winner !== '-' && 
        h.winner.trim() !== ''
      );

      if (!found && info.blue && info.red && !isTargetCompletedInHistory) {
        const ringNum = info.ring || getRingFromBout(targetBoutStr);
        const newBout: MatchData = {
          ring: ringNum,
          bout: formatBoutNumber(ringNum, targetBoutStr, boutNumberingMode),
          category: (info.category || '').toUpperCase(),
          blue_name: (info.blue || '').toUpperCase(),
          blue_club: (info.blueClub || '').toUpperCase(),
          red_name: (info.red || '').toUpperCase(),
          red_club: (info.redClub || '').toUpperCase(),
          privacy_mode: false,
          eventId: currentEventId
        };

        updatedQueue.push({
          id: `gen_${currentEventId}_${targetBoutStr}_${info.category}`,
          data: newBout
        });
        changed = true;
      }
    });

    if (changed) {
      console.log('Players advanced to next bouts based on mappings');
      setBoutQueue(updatedQueue);
      setRings(updatedRings);
      localStorage.setItem('tkd_bout_queue', JSON.stringify(updatedQueue));
      localStorage.setItem('tkd_rings', JSON.stringify(updatedRings));
    }
  }, [mappings, matchHistory, currentEventId, boutQueue, rings, boutNumberingMode]);

  // Auto-pull logic removed as per user request (manual pull only)
  
  const handleWinnerSelect = async (ringNumber: number, boutNumber: string | number, winner: string, winType?: string) => {
    if (confirmResultSubmission) {
      setPendingWinnerSelection({ ringNumber, boutNumber, winner, winType });
    } else {
      executeWinnerSelect(ringNumber, boutNumber, winner, winType);
    }
  };

  const executeWinnerSelect = async (ringNumber: number, boutNumber: string | number, winner: string, winType?: string) => {
    const userRole = sessionStorage.getItem('user_role');
    const assignedRing = sessionStorage.getItem('assigned_ring');
    const targetRingLetter = String.fromCharCode(64 + ringNumber);
    // Court Clerk has same authority as admin (unrestricted ring access)
    if (false && userRole === 'court_clerk' && assignedRing !== targetRingLetter) {
        alert("You are not authorized to modify this ring.");
        return;
    }

    let activeUrl = googleSheetUrl;
    if (!activeUrl && currentEventId && events.length > 0) {
      const event = events.find(e => e.id === currentEventId);
      if (event && event.sheetUrl) {
        activeUrl = event.sheetUrl;
        setGoogleSheetUrl(activeUrl);
      }
    }

    const ring = rings.find(r => r.ringNumber === ringNumber);
    const currentBout = ring?.currentBout;
    const isCompleted = winner === 'Completed';
    const isNoWinner = winner === 'No Winner';
    const effectiveWinType = isNoWinner ? (winType || 'WDR') : (winType || 'PTF');
    const winnerName = isNoWinner
      ? 'NO WINNER'
      : isCompleted 
        ? (currentBout?.blue_name || currentBout?.red_name || 'Completed') 
        : (winner === 'Blue' ? currentBout?.blue_name : currentBout?.red_name);

    const targetSyncRing = currentBout?.originalRing || ringNumber;
    const winnerClub = isNoWinner
      ? '-'
      : isCompleted 
        ? (currentBout?.blue_club || currentBout?.red_club || '-') 
        : (winner === 'Blue' ? currentBout?.blue_club : (winner === 'Red' ? currentBout?.red_club : '-'));

    if (currentBout) {
      const winnerBroadcast: RingWinnerBroadcast = {
        ringNumber,
        eventId: currentBout.eventId || currentEventId || null,
        boutNumber: currentBout.bout || boutNumber,
        category: currentBout.category || '',
        stage: getStageForBout(currentBout.bout || boutNumber, currentBout.category || ''),
        winnerSide: isNoWinner ? 'No Winner' : (isCompleted ? 'Completed' : (winner === 'Red' ? 'Red' : 'Blue')),
        winnerName: winnerName || winner,
        winnerClub: winnerClub && winnerClub !== '-' ? winnerClub : '',
        blueName: currentBout.blue_name || '',
        blueClub: currentBout.blue_club || '',
        blueLogo: currentBout.blue_logo || currentBout.blue_flag || '',
        redName: currentBout.red_name || '',
        redClub: currentBout.red_club || '',
        redLogo: currentBout.red_logo || currentBout.red_flag || '',
        privacyMode: Boolean(currentBout.privacy_mode),
        winType: effectiveWinType,
        confirmedAt: Date.now()
      };
      setRingWinnerBanners(prev => ({
        ...(prev || {}),
        [ringNumber]: winnerBroadcast
      }));
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          const ch = new BroadcastChannel('tkd_winner_popup');
          ch.postMessage(winnerBroadcast);
          ch.close();
        }
      } catch {
        // ignore BroadcastChannel errors
      }
      if (winnerDisplaySeconds > 0) {
        setConfirmedWinnerPopup(winnerBroadcast);
      }
      handleResetRingTimer(ringNumber, 'idle');
      clearRingPoomsaeSelection(ringNumber, 'idle');
      handleUpdateRingPoomsaeTarget(ringNumber, { activeSide: 'blue', activePoomsae: 1, clearedAt: Date.now() }, 'idle');
    }

    if (activeUrl) {
      setIsSyncing(true);
      setLastSyncError(null);
      updateWinnerInGoogleSheets(
        activeUrl, 
        targetSyncRing, 
        boutNumber, 
        winnerName || winner,
        getCurrentEventName(),
        winner,
        currentBout?.blue_name,
        currentBout?.red_name,
        currentBout?.points,
        winnerClub,
        currentBout?.blue_club,
        currentBout?.red_club
      ).then(() => {
        addToSyncLog('Winner', 'success', `Winner for Bout ${boutNumber} sent`);
      }).catch(e => {
        const msg = e instanceof Error ? e.message : String(e);
        setLastSyncError(`Winner sync failed: ${msg}`);
        addToSyncLog('Winner', 'error', msg);
      }).finally(() => setIsSyncing(false));
    }

    // Save to match history for advancement logic
    if (currentEventId && currentBout) {
      const historyItem: MatchHistoryItem = {
        id: `${currentEventId}_${normalizeBoutNumber(boutNumber)}`,
        bout: normalizeBoutNumber(boutNumber),
        category: currentBout.category,
        winner: winnerName || winner,
        winnerClub: winner === 'Blue' ? currentBout.blue_club : (winner === 'Red' ? currentBout.red_club : '-'),
        winnerSide: (winner === 'Blue' || winner === 'Red') ? (winner as 'Blue' | 'Red') : undefined,
        blue_name: currentBout.blue_name || '',
        blue_club: currentBout.blue_club || '',
        red_name: currentBout.red_name || '',
        red_club: currentBout.red_club || '',
        eventId: currentEventId,
        ring: ringNumber,
        winType: effectiveWinType,
        points: currentBout.points
      };
      
      setMatchHistory(prev => {
        const filtered = prev.filter(h => h.id !== historyItem.id);
        const updated = [...filtered, historyItem];
        return updated;
      });

      // Also save to Firestore
      const historyId = `${currentEventId}_${normalizeBoutNumber(boutNumber)}`;
      const toSave: any = {
        ...historyItem,
        syncedAt: serverTimestamp()
      };
      if (toSave.winnerSide === undefined) delete toSave.winnerSide;
              if (toSave.points === undefined) delete toSave.points;
      if (toSave.winnerClub === undefined) delete toSave.winnerClub;
      if (toSave.points === undefined) delete toSave.points;
      
      if (!isFirestoreQuotaExceeded) {
        setDoc(doc(db, 'matchHistory', historyId), toSave).catch(err => {
          console.error("Error saving match history:", err);
          if (err.code === 'resource-exhausted' || err.message?.toLowerCase().includes('quota')) {
            handleGlobalQuotaTrigger();
          }
        });
      }

      // Check and generate next bout (if No Winner / Double No-Show, advance 'BYE' so opposing bracket winner walks over)
      checkAndGenerateNextBout(
        boutNumber,
        isNoWinner ? 'BYE' : (winnerName || winner),
        isNoWinner ? '' : (winner === 'Blue' ? currentBout.blue_club : currentBout.red_club),
        currentBout.category
      );
    }
    
    const currentCompletedHistory = matchHistory.filter(h => h.eventId === currentEventId && h.winner && h.winner !== '-' && h.winner.trim() !== '');
    if (currentEventId && currentBout) {
      const currentHistoryId = `${currentEventId}_${normalizeBoutNumber(boutNumber)}`;
      if (!currentCompletedHistory.some(h => h.id === currentHistoryId)) {
        currentCompletedHistory.push({
          id: currentHistoryId,
          bout: normalizeBoutNumber(boutNumber),
          category: currentBout.category,
          winner: winnerName || winner,
          winnerClub: winner === 'Blue' ? currentBout.blue_club : (winner === 'Red' ? currentBout.red_club : '-'),
          winnerSide: (winner === 'Blue' || winner === 'Red') ? (winner as 'Blue' | 'Red') : undefined,
          eventId: currentEventId,
          ring: ringNumber
        });
      }
    }

    const ringQueue = boutQueue.filter(q => {
      if (q.data.ring !== ringNumber) return false;
      if (q.data.eventId !== currentEventId) return false;
      const normalizedBout = normalizeBoutWithRing(q.data.bout, ringNumber);
      const isCompleted = currentCompletedHistory.some(h => isBoutMatch(h.bout, normalizedBout));
      return !isCompleted;
    });

    // Sort ringQueue so that nextItemToPull is the first/top upcoming bout in actual sorted sequence
    ringQueue.sort((a, b) => {
      const parseBout = (bout: string | number) => {
        let s = bout.toString().replace(/\s+/g, '').toUpperCase();
        s = s.replace(/^([A-H])O+(\d+)([A-Z]*)$/, '$10$2$3');
        if (/^[A-Z]/.test(s)) return s;
        const parsed = parseInt(s.replace(/[^0-9]/g, ''));
        return isNaN(parsed) ? s : parsed;
      };

      const valA = parseBout(a.data.bout);
      const valB = parseBout(b.data.bout);

      if (typeof valA === 'number' && typeof valB === 'number') {
        if (valA !== valB) return valA - valB;
      } else if (typeof valA === 'string' && typeof valB === 'string') {
        if (valA !== valB) return valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' });
      } else if (typeof valA === 'number') {
        return -1;
      } else {
        return 1;
      }
      
      const strA = (a.data.bout || '').toString();
      const strB = (b.data.bout || '').toString();
      if (a.id === b.id) return 0;
      const strCmp = strA.localeCompare(strB, undefined, { numeric: true, sensitivity: 'base' });
      if (strCmp !== 0) return strCmp;
      return a.id.localeCompare(b.id);
    });

    const nextBoutIndex = boutQueue.findIndex(q => {
      if (q.data.ring !== ringNumber) return false;
      if (q.data.eventId !== currentEventId) return false;
      const normalizedBout = normalizeBoutWithRing(q.data.bout, ringNumber);
      const isCompleted = currentCompletedHistory.some(h => isBoutMatch(h.bout, normalizedBout));
      return !isCompleted;
    });
    

    // Auto-advance ring: Move onDeck to current, inTheHole to onDeck
    let pulledFromQueue = false;
    let nextItemToPull: {id: string, data: MatchData} | null = null;

    if (autoPullRings[ringNumber] && !ring?.onDeck && !ring?.inTheHole) {
      if (ringQueue.length > 0) {
        nextItemToPull = ringQueue[0];
        pulledFromQueue = true;
      }
    }

    setRings(prev => {
      const updated = prev.map(r => {
        if (r.ringNumber === ringNumber) {
          let nextBout = r.onDeck || r.inTheHole;
          let nextNextBout = r.onDeck ? r.inTheHole : null;
          
          if (!nextBout && pulledFromQueue && nextItemToPull) {
            nextBout = nextItemToPull.data;
          }

          return {
            ...r,
            currentBout: nextBout,
            onDeck: nextNextBout,
            inTheHole: null,
            nextBoutNumber: nextBout ? getBoutNumber(nextBout.bout) + 1 : r.nextBoutNumber
          };
        }
        return r;
      });
      localStorage.setItem('tkd_rings', JSON.stringify(updated));
      return updated;
    });

    if (pulledFromQueue && nextItemToPull) {
      setBoutQueue(prev => {
        const updated = prev.filter(q => q.id !== nextItemToPull!.id);
        localStorage.setItem('tkd_bout_queue', JSON.stringify(updated));
        return updated;
      });
    }

    // Sync the new current bout to Google Sheets if it exists
    const nextBoutToSyncWin = ring?.onDeck || ring?.inTheHole || (pulledFromQueue && nextItemToPull ? nextItemToPull.data : null);
    if (nextBoutToSyncWin && activeUrl) {
      const dataToSync = { ...nextBoutToSyncWin, ring: nextBoutToSyncWin.originalRing || nextBoutToSyncWin.ring };
      syncToGoogleSheets(activeUrl, dataToSync, getCurrentEventName());
    }

    }


  const handleRestoreMatch = async (matchToRestore: MatchHistoryItem) => {
    if (!currentEventId) return;

    let activeUrl = googleSheetUrl;
    if (!activeUrl && currentEventId && events.length > 0) {
      const event = events.find(e => e.id === currentEventId);
      if (event && event.sheetUrl) {
        activeUrl = event.sheetUrl;
      }
    }

    const ringToUse = matchToRestore.ring || getRingFromBout(matchToRestore.bout) || 1;

    const newBoutId = `restored_${currentEventId}_${Date.now()}`;
    const restoredMatchData: MatchData = {
      ring: ringToUse,
      originalRing: ringToUse,
      bout: matchToRestore.bout,
      category: matchToRestore.category || '',
      blue_name: matchToRestore.blue_name || '',
      blue_club: matchToRestore.blue_club || '',
      red_name: matchToRestore.red_name || '',
      red_club: matchToRestore.red_club || '',
      points: {},
      eventId: currentEventId,
      allowCompleted: true,
      privacy_mode: false
    };

    setRings(prevRings => {
      let ringUpdated = false;
      const updatedRings = prevRings.map(r => {
        let newRing = { ...r };
        let changed = false;
        ['currentBout', 'onDeck', 'inTheHole'].forEach(slot => {
          const slotBout = newRing[slot as keyof typeof newRing] as MatchData | null;
          if (slotBout && slotBout.bout && isBoutMatch(slotBout.bout, matchToRestore.bout)) {
            (newRing as any)[slot] = null;
            changed = true;
            ringUpdated = true;
          }
        });
        
        // Compact slots if needed
        if (changed) {
           if (!newRing.currentBout && newRing.onDeck) {
             newRing.currentBout = newRing.onDeck;
             newRing.onDeck = newRing.inTheHole;
             newRing.inTheHole = null;
           } else if (!newRing.onDeck && newRing.inTheHole) {
             newRing.onDeck = newRing.inTheHole;
             newRing.inTheHole = null;
           }
        }
        return newRing;
      });
      
      if (ringUpdated) {
        localStorage.setItem('tkd_rings', JSON.stringify(updatedRings));
        return updatedRings;
      }
      return prevRings;
    });

    setBoutQueue(prev => {
      // Actively remove any existing queue items for this bout to prevent uniqueQueue collision
      const filtered = prev.filter(q => {
        const qRing = q.data.ring || 1;
        if (isBoutMatch(q.data.bout, matchToRestore.bout) && qRing === ringToUse) {
           return false;
        }
        return true;
      });
      const updated = [...filtered, { id: newBoutId, data: restoredMatchData }];
      return updated;
    });

    setMatchHistory(prev => {
      const updated = prev.filter(h => h.id !== matchToRestore.id);
      return updated;
    });

    if (!isFirestoreQuotaExceeded) {
      deleteDoc(doc(db, 'matchHistory', matchToRestore.id)).catch(err => {
        console.error("Error removing restored match from history:", err);
      });
    }

    if (activeUrl) {
      updateWinnerInGoogleSheets(
        activeUrl, 
        ringToUse, 
        matchToRestore.bout, 
        '-', 
        getCurrentEventName(), 
        '-', 
        '-', 
        '-'
      ).catch(e => console.error("Error clearing winner in sheets:", e));
    }

    // Try to auto-populate the player names from Google Sheets right away
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('tkd_force_propagate_winners'));
    }, 1000);
  };

  const getRingFromBout = (bout: string | number): number => {
    const boutStr = bout.toString().toUpperCase();
    const prefix = boutStr.charAt(0);
    const boutNum = parseInt(boutStr.replace(/[^0-9]/g, ''));
    
    // Numeric range logic (1000s = Ring 1, 2000s = Ring 2, etc.)
    if (!isNaN(boutNum) && boutNum >= 1000) {
      return Math.floor(boutNum / 1000);
    }
    
    // Letter prefix logic
    if (prefix === 'A') return 1;
    if (prefix === 'B') return 2;
    if (prefix === 'C') return 3;
    if (prefix === 'D') return 4;
    if (prefix === 'E') return 5;
    if (prefix === 'F') return 6;
    if (prefix === 'G') return 7;
    if (prefix === 'H') return 8;
    
    return 1; // Default
  };

  const checkAndGenerateNextBout = (completedBout: string | number, winnerName: string, winnerClub: string, categoryName?: string) => {
    if (!currentEventId) return;

    const normHelper = (s?: string | null) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '').trim();
    const isWildcardCat = (s?: string | null) => {
      const n = normHelper(s);
      return !n || n === 'autoextracted' || n === 'autoextractedfromfile';
    };
    const isPlaceholderNameStr = (name?: string | null) => {
      if (!name) return true;
      const u = name.trim().toUpperCase();
      return (
        u === '' ||
        u === '-' ||
        u === '---' ||
        u === 'WINNER' ||
        u === 'TBD' ||
        Boolean(extractWinnerOfBout(name)) ||
        cleanPlaceholder(name) === '---'
      );
    };
    const isPlaceholderClubStr = (club?: string | null) => {
      if (!club) return true;
      const u = club.trim().toUpperCase();
      return !u || u === '-' || u === '---' || u === 'CLUB A' || u === 'CLUB B' || /^(?:BLUE|RED)\s*CLUB[A-Z0-9]*$/i.test(u);
    };

    const getMappingCategory = (m: any) => {
      if (!isWildcardCat(m.categoryName)) {
        return m.categoryName;
      }
      const nextMatch = boutQueue.find(b => b.data.eventId === currentEventId && isBoutMatch(b.data.bout, m.nextBout))?.data ||
                        rings.flatMap(r => [r.currentBout, r.onDeck, r.inTheHole]).find(b => b && b.eventId === currentEventId && isBoutMatch(b.bout, m.nextBout));
      return nextMatch?.category || '';
    };

    const compBoutHistObj = matchHistory.find(h => isBoutMatch(h.bout, completedBout) && h.eventId === currentEventId);
    const resolvedCat = categoryName || (compBoutHistObj ? compBoutHistObj.category : '');
    const eventMappings = mappings.filter(m => !m.eventId || m.eventId === currentEventId);

    // 1. Find mappings matching completedBout (strict category first, then wildcard/fallback)
    let relevantMappings = eventMappings.filter(m => {
      if (!isBoutMatch(m.sourceBout, completedBout)) return false;
      const mappingCategory = getMappingCategory(m);
      if (resolvedCat && !isWildcardCat(mappingCategory)) {
        return normHelper(mappingCategory) === normHelper(resolvedCat);
      }
      return true;
    });

    if (relevantMappings.length === 0) {
      relevantMappings = eventMappings.filter(m => isBoutMatch(m.sourceBout, completedBout));
    }

    // Also discover direct "WINNER OF <completedBout>" placeholders in queue or rings that might not have a mapping row
    const seenTargets = new Set(
      relevantMappings.map(m => `${normalizeBoutNumber(m.nextBout)}_${(m.slot || '').toLowerCase().includes('hong') || (m.slot || '').toLowerCase().includes('red') ? 'Hong' : 'Chung'}`)
    );

    const inspectForDirectPlaceholder = (b: MatchData | null | undefined) => {
      if (!b || (b.eventId && b.eventId !== currentEventId)) return;
      const blueRef = extractWinnerOfBout(b.blue_name);
      if (blueRef && isBoutMatch(blueRef, completedBout)) {
        const key = `${normalizeBoutNumber(b.bout)}_Chung`;
        if (!seenTargets.has(key)) {
          seenTargets.add(key);
          relevantMappings.push({
            id: `virtual_${b.bout}_Chung`,
            eventId: currentEventId,
            eventName: '',
            categoryName: b.category || resolvedCat || '',
            sourceBout: String(completedBout),
            nextBout: String(b.bout),
            slot: 'Chung',
            ring: b.ring
          } as any);
        }
      }
      const redRef = extractWinnerOfBout(b.red_name);
      if (redRef && isBoutMatch(redRef, completedBout)) {
        const key = `${normalizeBoutNumber(b.bout)}_Hong`;
        if (!seenTargets.has(key)) {
          seenTargets.add(key);
          relevantMappings.push({
            id: `virtual_${b.bout}_Hong`,
            eventId: currentEventId,
            eventName: '',
            categoryName: b.category || resolvedCat || '',
            sourceBout: String(completedBout),
            nextBout: String(b.bout),
            slot: 'Hong',
            ring: b.ring
          } as any);
        }
      }
    };

    boutQueue.forEach(q => inspectForDirectPlaceholder(q.data));
    rings.forEach(r => {
      inspectForDirectPlaceholder(r.currentBout);
      inspectForDirectPlaceholder(r.onDeck);
      inspectForDirectPlaceholder(r.inTheHole);
    });

    for (const mapping of relevantMappings) {
      const nextBoutId = mapping.nextBout;
      const targetCategory = getMappingCategory(mapping) || resolvedCat || '';
      const slotNormalized: 'Chung' | 'Hong' =
        (mapping.slot || '').toLowerCase().includes('hong') || (mapping.slot || '').toLowerCase().includes('red')
          ? 'Hong'
          : 'Chung';

      // Find the other mapping for the same nextBout
      const otherMapping = eventMappings.find(m => {
        if (!isBoutMatch(m.nextBout, nextBoutId) || m.id === mapping.id) return false;
        const mSlot = (m.slot || '').toLowerCase().includes('hong') || (m.slot || '').toLowerCase().includes('red') ? 'Hong' : 'Chung';
        if (mSlot === slotNormalized) return false;
        const otherCat = getMappingCategory(m);
        return isWildcardCat(targetCategory) || isWildcardCat(otherCat) || normHelper(otherCat) === normHelper(targetCategory);
      });

      let blue_name = '';
      let blue_club = '';
      let red_name = '';
      let red_club = '';
      let shouldGenerate = false;

      if (slotNormalized === 'Chung') {
        blue_name = winnerName;
        blue_club = winnerClub;
      } else {
        red_name = winnerName;
        red_club = winnerClub;
      }

      if (otherMapping) {
        const otherWinner = matchHistory.find(h =>
          isBoutMatch(h.bout, otherMapping.sourceBout) &&
          h.eventId === currentEventId &&
          (isWildcardCat(targetCategory) || isWildcardCat(h.category) || normHelper(h.category) === normHelper(targetCategory))
        ) || matchHistory.find(h =>
          isBoutMatch(h.bout, otherMapping.sourceBout) &&
          h.eventId === currentEventId
        );

        if (otherWinner && otherWinner.winner && otherWinner.winner !== '-' && otherWinner.winner.trim() !== '') {
          const isOtherNoWinner = ['NO WINNER', 'DOUBLE NO-SHOW', 'NO CONTEST'].includes((otherWinner.winner || '').trim().toUpperCase());
          const resolvedOtherWinner = isOtherNoWinner ? 'BYE' : otherWinner.winner;
          const resolvedOtherClub = isOtherNoWinner ? '' : (otherWinner.winnerClub || '');
          const otherSlot = (otherMapping.slot || '').toLowerCase().includes('hong') || (otherMapping.slot || '').toLowerCase().includes('red') ? 'Hong' : 'Chung';
          if (otherSlot === 'Chung') {
            blue_name = resolvedOtherWinner;
            blue_club = resolvedOtherClub;
          } else {
            red_name = resolvedOtherWinner;
            red_club = resolvedOtherClub;
          }
          shouldGenerate = true;
        }
      } else {
        shouldGenerate = true;
      }

      const matchesTargetCategory = (boutCat?: string | null) => {
        if (isWildcardCat(targetCategory) || isWildcardCat(boutCat)) return true;
        return normHelper(boutCat) === normHelper(targetCategory);
      };

      const existsInRings = rings.some(r => (
        (r.currentBout && isBoutMatch(r.currentBout.bout, nextBoutId) && (!r.currentBout.eventId || r.currentBout.eventId === currentEventId) && matchesTargetCategory(r.currentBout.category)) ||
        (r.onDeck && isBoutMatch(r.onDeck.bout, nextBoutId) && (!r.onDeck.eventId || r.onDeck.eventId === currentEventId) && matchesTargetCategory(r.onDeck.category)) ||
        (r.inTheHole && isBoutMatch(r.inTheHole.bout, nextBoutId) && (!r.inTheHole.eventId || r.inTheHole.eventId === currentEventId) && matchesTargetCategory(r.inTheHole.category))
      ));

      // Update rings if nextBout is already loaded in a ring slot
      setRings(prevRings => {
        let ringsModified = false;
        const nextRings = prevRings.map(r => {
          let ringChanged = false;
          let updatedRing = { ...r };
          ['currentBout', 'onDeck', 'inTheHole'].forEach(slot => {
            const boutInSlot = updatedRing[slot as keyof RingStatus] as MatchData | null;
            if (
              boutInSlot &&
              isBoutMatch(boutInSlot.bout, nextBoutId) &&
              (!boutInSlot.eventId || boutInSlot.eventId === currentEventId) &&
              (matchesTargetCategory(boutInSlot.category) || isBoutMatch(extractWinnerOfBout(slotNormalized === 'Chung' ? boutInSlot.blue_name : boutInSlot.red_name), completedBout))
            ) {
              if (boutInSlot.isManuallyEdited) {
                const hasPlaceholder = Boolean(extractWinnerOfBout(boutInSlot.blue_name)) || Boolean(extractWinnerOfBout(boutInSlot.red_name));
                if (!hasPlaceholder) return;
              }
              const nextBlueName = blue_name && isPlaceholderNameStr(boutInSlot.blue_name) ? blue_name.toUpperCase() : boutInSlot.blue_name;
              const nextBlueClub = blue_name && isPlaceholderNameStr(boutInSlot.blue_name)
                ? (blue_club ? blue_club.toUpperCase() : (isPlaceholderClubStr(boutInSlot.blue_club) ? '' : boutInSlot.blue_club))
                : boutInSlot.blue_club;
              const nextRedName = red_name && isPlaceholderNameStr(boutInSlot.red_name) ? red_name.toUpperCase() : boutInSlot.red_name;
              const nextRedClub = red_name && isPlaceholderNameStr(boutInSlot.red_name)
                ? (red_club ? red_club.toUpperCase() : (isPlaceholderClubStr(boutInSlot.red_club) ? '' : boutInSlot.red_club))
                : boutInSlot.red_club;

              if (
                nextBlueName !== boutInSlot.blue_name ||
                nextBlueClub !== boutInSlot.blue_club ||
                nextRedName !== boutInSlot.red_name ||
                nextRedClub !== boutInSlot.red_club
              ) {
                updatedRing = {
                  ...updatedRing,
                  [slot]: {
                    ...boutInSlot,
                    blue_name: nextBlueName,
                    blue_club: nextBlueClub,
                    red_name: nextRedName,
                    red_club: nextRedClub,
                  }
                };
                ringChanged = true;
                ringsModified = true;
              }
            }
          });
          return ringChanged ? updatedRing : r;
        });
        if (ringsModified) {
          localStorage.setItem('tkd_rings', JSON.stringify(nextRings));
          return nextRings;
        }
        return prevRings;
      });

      // Atomically update existing bouts in boutQueue or generate a new bout inside setBoutQueue
      setBoutQueue(prev => {
        let matchedInQueue = false;
        let queueModified = false;

        const updated = prev.map(q => {
          if (
            isBoutMatch(q.data.bout, nextBoutId) &&
            (!q.data.eventId || q.data.eventId === currentEventId) &&
            (matchesTargetCategory(q.data.category) || isBoutMatch(extractWinnerOfBout(slotNormalized === 'Chung' ? q.data.blue_name : q.data.red_name), completedBout))
          ) {
            matchedInQueue = true;
            if (q.data.isManuallyEdited) {
              const hasPlaceholder = Boolean(extractWinnerOfBout(q.data.blue_name)) || Boolean(extractWinnerOfBout(q.data.red_name));
              if (!hasPlaceholder) return q;
            }
            const existing = q.data;
            const nextBlueName = blue_name && isPlaceholderNameStr(existing.blue_name) ? blue_name.toUpperCase() : existing.blue_name;
            const nextBlueClub = blue_name && isPlaceholderNameStr(existing.blue_name)
              ? (blue_club ? blue_club.toUpperCase() : (isPlaceholderClubStr(existing.blue_club) ? '' : existing.blue_club))
              : existing.blue_club;
            const nextRedName = red_name && isPlaceholderNameStr(existing.red_name) ? red_name.toUpperCase() : existing.red_name;
            const nextRedClub = red_name && isPlaceholderNameStr(existing.red_name)
              ? (red_club ? red_club.toUpperCase() : (isPlaceholderClubStr(existing.red_club) ? '' : existing.red_club))
              : existing.red_club;

            if (
              nextBlueName !== existing.blue_name ||
              nextBlueClub !== existing.blue_club ||
              nextRedName !== existing.red_name ||
              nextRedClub !== existing.red_club
            ) {
              queueModified = true;
              return {
                ...q,
                data: {
                  ...existing,
                  blue_name: nextBlueName,
                  blue_club: nextBlueClub,
                  red_name: nextRedName,
                  red_club: nextRedClub,
                }
              };
            }
          }
          return q;
        });

        if (!matchedInQueue && shouldGenerate && !existsInRings) {
          const ringNum = (mapping as any).ring || getRingFromBout(nextBoutId);
          const newMatch: MatchData = {
            ring: ringNum,
            bout: formatBoutNumber(ringNum, nextBoutId, boutNumberingMode),
            blue_name: blue_name.toUpperCase(),
            blue_club: blue_club.toUpperCase(),
            red_name: red_name.toUpperCase(),
            red_club: red_club.toUpperCase(),
            category: targetCategory.toUpperCase(),
            privacy_mode: false,
            eventId: currentEventId
          };
          const nextArr = [...updated, { id: `auto_${currentEventId}_${nextBoutId}_${Date.now()}`, data: newMatch }];
          localStorage.setItem('tkd_bout_queue', JSON.stringify(nextArr));
          return nextArr;
        }

        if (queueModified) {
          localStorage.setItem('tkd_bout_queue', JSON.stringify(updated));
          return updated;
        }
        return prev;
      });
    }
  };

  const handlePointsUpdateApp = async (ringNumber: number, boutNumber: string | number, newPoints: any) => {
    const userRole = sessionStorage.getItem('user_role');
    const assignedRing = sessionStorage.getItem('assigned_ring');
    const targetRingLetter = String.fromCharCode(64 + ringNumber);
    // Court Clerk has same authority as admin (unrestricted ring access)
    if (false && userRole === 'court_clerk' && assignedRing !== targetRingLetter) {
        alert("You are not authorized to modify this ring.");
        return;
    }

    const ring = ringsRef.current.find(r => r.ringNumber === ringNumber);
    const targetSyncRing = ring?.currentBout?.originalRing || ringNumber;

    const nextRingsSync = ringsRef.current.map(r =>
      r.ringNumber === ringNumber && r.currentBout && isBoutMatch(r.currentBout.bout, boutNumber)
        ? { ...r, currentBout: { ...r.currentBout, points: newPoints } }
        : r
    );
    ringsRef.current = nextRingsSync;
    setRings(prev => {
      const updated = prev.map(r => r.ringNumber === ringNumber && r.currentBout && isBoutMatch(r.currentBout.bout, boutNumber) ? { 
        ...r, 
        currentBout: { ...r.currentBout, points: newPoints }
      } : r);
      ringsRef.current = updated;
      localStorage.setItem('tkd_rings', JSON.stringify(updated));
      return updated;
    });

    if (googleSheetUrl && currentEventId) {
      updatePointsInGoogleSheets(googleSheetUrl, targetSyncRing, boutNumber, newPoints, getCurrentEventName());
    }
  };

  const handleBoutUpdate = async (ringNumber: number, newData: MatchData) => {
    const userRole = sessionStorage.getItem('user_role');
    const assignedRing = sessionStorage.getItem('assigned_ring');
    const targetRingLetter = String.fromCharCode(64 + ringNumber);
    // Court Clerk has same authority as admin (unrestricted ring access)
    if (false && userRole === 'court_clerk' && assignedRing !== targetRingLetter) {
        alert("You are not authorized to modify this ring.");
        return;
    }

    // Capitalize all letters for ring controller and normalize bout number
    const capitalizedData: MatchData = {
      ...newData,
      eventId: newData.eventId || currentEventId || null,
      blue_name: newData.blue_name?.toUpperCase() || '',
      blue_club: newData.blue_club?.toUpperCase() || '',
      red_name: newData.red_name?.toUpperCase() || '',
      red_club: newData.red_club?.toUpperCase() || '',
      category: newData.category?.toUpperCase() || '',
      bout: normalizeBoutWithRing(newData.bout, ringNumber, newData.originalRing),
    };

    // Update categories and clubs lists
    if (capitalizedData.category && !categories.includes(capitalizedData.category)) {
      const newCats = [...categories, capitalizedData.category];
      setCategories(newCats);
      localStorage.setItem('tkd_categories', JSON.stringify(newCats));
    }
    if (capitalizedData.blue_club && !clubs.includes(capitalizedData.blue_club)) {
      const newClubs = [...clubs, capitalizedData.blue_club];
      setClubs(newClubs);
      localStorage.setItem('tkd_clubs', JSON.stringify(newClubs));
    }
    if (capitalizedData.red_club && !clubs.includes(capitalizedData.red_club)) {
      const newClubs = [...clubs, capitalizedData.red_club];
      setClubs(newClubs);
      localStorage.setItem('tkd_clubs', JSON.stringify(newClubs));
    }

    // Update rings state IMMEDIATELY for real-time sync
    setRings(prev => {
      const updated = prev.map(r => r.ringNumber === ringNumber ? { 
        ...r, 
        currentBout: capitalizedData,
        nextBoutNumber: getBoutNumber(capitalizedData.bout) + 1
      } : r);
      localStorage.setItem('tkd_rings', JSON.stringify(updated));
      return updated;
    });

    // Auto sync to Google Sheets
    let activeUrl = googleSheetUrl;
    if (!activeUrl && currentEventId && events.length > 0) {
      const event = events.find(e => e.id === currentEventId);
      if (event && event.sheetUrl) {
        activeUrl = event.sheetUrl;
        setGoogleSheetUrl(activeUrl);
      }
    }

    if (activeUrl) {
      setIsSyncing(true);
      try {
        const dataToSync = { ...capitalizedData, ring: capitalizedData.originalRing || capitalizedData.ring };
        await syncToGoogleSheets(activeUrl, dataToSync, getCurrentEventName());
      } catch (e) {
        console.error('Sync error:', e);
      } finally {
        setIsSyncing(false);
      }
    }
  };

  // ============================================================================
  // WAYCHAMP PSS / OVR BACKGROUND BRIDGE SYNC & RESULT HANDLERS
  // ============================================================================
  const syncWaychampRingsToServer = async (force = false) => {
    try {
      const activeRings = rings.filter(r => !r.isDeleted && r.ringNumber <= visibleRingsCount);
      const eventQueue = boutQueue
        .filter(q => !currentEventId || !q.data?.eventId || q.data.eventId === currentEventId)
        .map(q => q.data);
      const eventHistory = matchHistory.filter(h => !currentEventId || !h.eventId || h.eventId === currentEventId);
      const payloadStr = JSON.stringify({
        eventName: getCurrentEventName() || displayEventName || '',
        eventDate: getCurrentEventDate() || '',
        rings: activeRings,
        boutQueue: eventQueue,
        matchHistory: eventHistory,
      });
      if (!force && payloadStr === lastWaychampSyncPayloadRef.current) return;
      const res = await fetch('/api/waychamp/sync-rings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payloadStr,
      });
      if (res.ok) {
        lastWaychampSyncPayloadRef.current = payloadStr;
      }
    } catch {
      // ignore network error when offline
    }
  };

  const ackWaychampResultIds = async (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      await fetch('/api/waychamp/ack-result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
    } catch {
      // ignore
    }
  };

  const fetchWaychampStatus = async () => {
    if (isFirestoreQuotaExceeded) return;
    try {
      const res = await fetch('/api/waychamp/status');
      if (res.status === 429) {
        handleGlobalQuotaTrigger();
        return;
      }
      if (!res.ok) return;
      const json: WaychampStatusResponse = await res.json();
      setWaychampStatusData(json);

      // Sync live round scores & round winners (R1, R2, R3) pushed from Waychamp into active ring bouts
      if (json.enabled && json.liveMatStatus) {
        let latestRings = ringsRef.current;
        const activeEvtId = currentEventIdRef.current;

        // Always follow Waychamp when it loads or starts a new match (within the last 15 minutes):
        // promote the matching bout from onDeck/inTheHole/queue/suspended into currentBout,
        // safely moving any different previous active bout into suspendedBouts so nothing is lost.
        Object.values(json.liveMatStatus).forEach((matStat) => {
          if (!matStat.boutNumber) return;
          const matKeyUpper = String(matStat.mat || '').trim().toUpperCase();
          if (matKeyUpper === 'POOMSAE' || matKeyUpper === 'VENUE-MANAGEMENT' || matKeyUpper === 'OVR') return;

          const seenMs = matStat.lastSeenAt ? Date.parse(matStat.lastSeenAt) : 0;
          const isRecent = seenMs > 0 && Date.now() - seenMs < 60 * 60 * 1000;
          const evUpper = String(matStat.eventType || '').trim().toUpperCase();
          const isFinished =
            Boolean(matStat.winner) ||
            evUpper === 'MATCH_FINISHED' ||
            evUpper === 'MATCH_END' ||
            evUpper === 'END_MATCH';
          if (!isRecent || isFinished) return;

          const matchesEvt = (b?: MatchData | null) =>
            Boolean(b && (!b.eventId || !activeEvtId || b.eventId === activeEvtId));

          const findBoutOnRing = (candidate: RingStatus) => {
            if (candidate.onDeck && matchesEvt(candidate.onDeck) && isBoutMatch(candidate.onDeck.bout, matStat.boutNumber!)) {
              return { promoted: candidate.onDeck, source: 'onDeck' as const, queueItemId: null as string | null };
            }
            if (candidate.inTheHole && matchesEvt(candidate.inTheHole) && isBoutMatch(candidate.inTheHole.bout, matStat.boutNumber!)) {
              return { promoted: candidate.inTheHole, source: 'inTheHole' as const, queueItemId: null as string | null };
            }
            const qMatch = boutQueueRef.current.find(
              q => Number(q.data.ring) === Number(candidate.ringNumber) && matchesEvt(q.data) && isBoutMatch(q.data.bout, matStat.boutNumber!)
            );
            if (qMatch) {
              return { promoted: qMatch.data, source: 'queue' as const, queueItemId: qMatch.id };
            }
            const sMatch = (candidate.suspendedBouts || []).find(
              b => matchesEvt(b) && isBoutMatch(b.bout, matStat.boutNumber!)
            );
            if (sMatch) {
              return { promoted: sMatch, source: 'suspended' as const, queueItemId: null as string | null };
            }
            return null;
          };

          // Prefer matching ringNumber, otherwise check any active ring holding this exact boutNumber
          let ringObj = latestRings.find(r => !r.isDeleted && Number(r.ringNumber) === Number(matStat.ringNumber));
          if (ringObj && ringObj.currentBout && matchesEvt(ringObj.currentBout) && isBoutMatch(ringObj.currentBout.bout, matStat.boutNumber)) {
            return;
          }
          let found = ringObj ? findBoutOnRing(ringObj) : null;
          if (!found) {
            const alreadyActiveElsewhere = latestRings.some(
              r => !r.isDeleted && r.currentBout && matchesEvt(r.currentBout) && isBoutMatch(r.currentBout.bout, matStat.boutNumber!)
            );
            if (alreadyActiveElsewhere) return;
            for (const candidate of latestRings) {
              if (candidate.isDeleted) continue;
              const match = findBoutOnRing(candidate);
              if (match) {
                ringObj = candidate;
                found = match;
                break;
              }
            }
          }

          if (!ringObj || !found) return;
          const { promoted, source, queueItemId } = found;
          const targetRingNumber = ringObj.ringNumber;
          const promotedBout: MatchData = { ...promoted, eventId: promoted.eventId || activeEvtId || null, points: promoted.points || {} };
          const applyPromotion = (list: RingStatus[]) =>
            list.map(r => {
              if (r.ringNumber !== targetRingNumber) return r;
              let nextSuspended = r.suspendedBouts ? [...r.suspendedBouts] : [];
              if (source === 'suspended') {
                nextSuspended = nextSuspended.filter(b => !isBoutMatch(b.bout, matStat.boutNumber!));
              }
              if (
                r.currentBout &&
                hasPlayers(r.currentBout) &&
                !isBoutMatch(r.currentBout.bout, promotedBout.bout) &&
                !nextSuspended.some(b => isBoutMatch(b.bout, r.currentBout!.bout))
              ) {
                nextSuspended.push({ ...r.currentBout, eventId: r.currentBout.eventId || activeEvtId || null });
              }
              return {
                ...r,
                currentBout: promotedBout,
                onDeck: source === 'onDeck' ? r.inTheHole : r.onDeck,
                inTheHole: source === 'onDeck' || source === 'inTheHole' ? null : r.inTheHole,
                suspendedBouts: nextSuspended,
                nextBoutNumber: promotedBout.bout ? getBoutNumber(promotedBout.bout) + 1 : r.nextBoutNumber,
              };
            });

          latestRings = applyPromotion(latestRings);
          delete lastWaychampScoreSyncRef.current[matStat.mat];
          ringsRef.current = latestRings;
          setRings(prev => {
            const updated = applyPromotion(prev);
            localStorage.setItem('tkd_rings', JSON.stringify(updated));
            return updated;
          });
          if (source === 'queue' && queueItemId) {
            setBoutQueue(prev => {
              const updated = prev.filter(q => q.id !== queueItemId);
              localStorage.setItem('tkd_bout_queue', JSON.stringify(updated));
              return updated;
            });
          }
        });

        Object.values(json.liveMatStatus).forEach((matStat) => {
          if (!matStat.boutNumber) return;
          const activeEvtId = currentEventIdRef.current;
          const matchesActiveEvt = (b?: MatchData | null) =>
            Boolean(b && (!b.eventId || !activeEvtId || b.eventId === activeEvtId));
          let targetRing = latestRings.find(
            r => !r.isDeleted && Number(r.ringNumber) === Number(matStat.ringNumber) && r.currentBout && matchesActiveEvt(r.currentBout) && isBoutMatch(r.currentBout.bout, matStat.boutNumber!)
          );
          if (!targetRing) {
            const seenMs = matStat.lastSeenAt ? Date.parse(matStat.lastSeenAt) : 0;
            const isRecent = seenMs > 0 && Date.now() - seenMs < 15 * 60 * 1000;
            if (isRecent) {
              targetRing = latestRings.find(
                r => !r.isDeleted && r.currentBout && matchesActiveEvt(r.currentBout) && isBoutMatch(r.currentBout.bout, matStat.boutNumber!)
              );
            }
          }
          if (!targetRing?.currentBout) return;

          const currentPts = targetRing.currentBout.points || {};
          const nextPts = { ...currentPts };
          let changed = false;

          const activeRoundNum = Number(matStat.round);
          const evUpper = String(matStat.eventType || '').trim().toUpperCase();
          const isMatchFinished =
            Boolean(matStat.winner) ||
            evUpper === 'MATCH_FINISHED' ||
            evUpper === 'MATCH_END' ||
            evUpper === 'END_MATCH';
          const isRoundEnded =
            evUpper === 'END_ROUND' ||
            evUpper === 'ROUND_END' ||
            evUpper === 'ROUND_FINISHED';

          // 1) Clear stale future rounds (and undecided active-round winner) left over from a previous match
          if (!isMatchFinished && Number.isFinite(activeRoundNum) && activeRoundNum >= 1 && activeRoundNum <= 3) {
            const activeRoundFloor = Math.floor(activeRoundNum);
            (['1', '2', '3'] as const).forEach((rKey) => {
              const rNum = Number(rKey);
              const rs = matStat.roundScores?.[rKey];
              const bKey = rKey === '1' ? 'r1Blue' : rKey === '2' ? 'r2Blue' : 'r3Blue';
              const rdKey = rKey === '1' ? 'r1Red' : rKey === '2' ? 'r2Red' : 'r3Red';
              const wKey = rKey === '1' ? 'r1Winner' : rKey === '2' ? 'r2Winner' : 'r3Winner';
              if (rNum > activeRoundFloor && !rs) {
                if (nextPts[bKey]) { nextPts[bKey] = ''; changed = true; }
                if (nextPts[rdKey]) { nextPts[rdKey] = ''; changed = true; }
                if (nextPts[wKey]) { nextPts[wKey] = ''; changed = true; }
              } else if (rNum === activeRoundFloor && !isRoundEnded && !rs?.ended && !rs?.winner) {
                if (nextPts[wKey]) { nextPts[wKey] = ''; changed = true; }
              }
            });
          }

          // 2) Apply every preserved round from roundScores (prevents missing R1/R2 between polls)
          if (matStat.roundScores) {
            (['1', '2', '3'] as const).forEach((rKey) => {
              const rs = matStat.roundScores?.[rKey];
              if (!rs) return;
              const bKey = rKey === '1' ? 'r1Blue' : rKey === '2' ? 'r2Blue' : 'r3Blue';
              const rdKey = rKey === '1' ? 'r1Red' : rKey === '2' ? 'r2Red' : 'r3Red';
              const wKey = rKey === '1' ? 'r1Winner' : rKey === '2' ? 'r2Winner' : 'r3Winner';
              if (rs.blue !== undefined && String(nextPts[bKey] ?? '') !== String(rs.blue)) {
                nextPts[bKey] = String(rs.blue);
                changed = true;
              }
              if (rs.red !== undefined && String(nextPts[rdKey] ?? '') !== String(rs.red)) {
                nextPts[rdKey] = String(rs.red);
                changed = true;
              }
              if ((rs.winner === 'Blue' || rs.winner === 'Red') && nextPts[wKey] !== rs.winner) {
                nextPts[wKey] = rs.winner;
                changed = true;
              }
            });
          }

          // 3) Ensure latest active round score is always reflected
          if (matStat.blueScore !== undefined || matStat.redScore !== undefined) {
            const roundNum = Math.min(3, Math.max(1, Number(matStat.round) || 1));
            const bKey = roundNum === 1 ? 'r1Blue' : roundNum === 2 ? 'r2Blue' : 'r3Blue';
            const rdKey = roundNum === 1 ? 'r1Red' : roundNum === 2 ? 'r2Red' : 'r3Red';
            if (matStat.blueScore !== undefined && String(nextPts[bKey] ?? '') !== String(matStat.blueScore)) {
              nextPts[bKey] = String(matStat.blueScore);
              changed = true;
            }
            if (matStat.redScore !== undefined && String(nextPts[rdKey] ?? '') !== String(matStat.redScore)) {
              nextPts[rdKey] = String(matStat.redScore);
              changed = true;
            }
          }

          if (!changed) return;
          lastWaychampScoreSyncRef.current[matStat.mat] = JSON.stringify(nextPts);
          handlePointsUpdateAppRef.current(targetRing.ringNumber, targetRing.currentBout.bout, nextPts);
        });
      }

      // Auto-apply incoming winners if Admin enabled Auto-Apply
      if (json.enabled && waychampAutoApplyRef.current) {
        const latestRings = ringsRef.current;
        const activeEvtId = currentEventIdRef.current;
        const matchesActiveEvt = (b?: MatchData | null) =>
          Boolean(b && (!b.eventId || !activeEvtId || b.eventId === activeEvtId));
        const findRingForWinner = (ringNumber: number, boutNumber: string, seenAt?: string) => {
          let targetRing = latestRings.find(
            r => !r.isDeleted && Number(r.ringNumber) === Number(ringNumber) && r.currentBout && matchesActiveEvt(r.currentBout) && isBoutMatch(r.currentBout.bout, boutNumber)
          );
          if (!targetRing) {
            const seenMs = seenAt ? Date.parse(seenAt) : 0;
            const isRecent = seenMs > 0 && Date.now() - seenMs < 15 * 60 * 1000;
            if (isRecent) {
              targetRing = latestRings.find(
                r => !r.isDeleted && r.currentBout && matchesActiveEvt(r.currentBout) && isBoutMatch(r.currentBout.bout, boutNumber)
              );
            }
          }
          return targetRing;
        };

        const ackedIds: string[] = [];
        const appliedBouts = new Set<string>();
        if (Array.isArray(json.pendingResults) && json.pendingResults.length > 0) {
          for (const pending of json.pendingResults) {
            if (pending.winner === 'tie') continue;
            if (processedWaychampResultIdsRef.current.has(pending.id)) continue;
            const targetRing = findRingForWinner(pending.ringNumber, pending.boutNumber, pending.receivedAt);
            if (targetRing?.currentBout) {
              processedWaychampResultIdsRef.current.add(pending.id);
              ackedIds.push(pending.id);
              appliedBouts.add(`${targetRing.ringNumber}_${String(targetRing.currentBout.bout).trim().toUpperCase()}`);
              await executeWinnerSelectRef.current(
                targetRing.ringNumber,
                targetRing.currentBout.bout,
                pending.winner === 'red' ? 'Red' : 'Blue',
                pending.winType || 'PTF'
              );
            }
          }
        }
        // Fallback: if liveMatStatus holds a fresh winner whose pendingResult was trimmed or missed
        if (json.liveMatStatus) {
          for (const matStat of Object.values(json.liveMatStatus)) {
            if (!matStat.boutNumber || (matStat.winner !== 'blue' && matStat.winner !== 'red')) continue;
            const matKeyUpper = String(matStat.mat || '').trim().toUpperCase();
            if (matKeyUpper === 'POOMSAE' || matKeyUpper === 'VENUE-MANAGEMENT' || matKeyUpper === 'OVR') continue;
            const seenMs = matStat.lastSeenAt ? Date.parse(matStat.lastSeenAt) : 0;
            if (!seenMs || Date.now() - seenMs > 15 * 60 * 1000) continue;
            const liveWinKey = `live_win_${matKeyUpper}_${String(matStat.boutNumber).trim().toUpperCase()}_${matStat.winner}`;
            if (processedWaychampResultIdsRef.current.has(liveWinKey)) continue;
            const targetRing = findRingForWinner(matStat.ringNumber, matStat.boutNumber, matStat.lastSeenAt);
            if (!targetRing?.currentBout) continue;
            const boutSig = `${targetRing.ringNumber}_${String(targetRing.currentBout.bout).trim().toUpperCase()}`;
            if (appliedBouts.has(boutSig)) continue;
            processedWaychampResultIdsRef.current.add(liveWinKey);
            appliedBouts.add(boutSig);
            await executeWinnerSelectRef.current(
              targetRing.ringNumber,
              targetRing.currentBout.bout,
              matStat.winner === 'red' ? 'Red' : 'Blue',
              matStat.winType || 'PTF'
            );
          }
        }
        if (ackedIds.length > 0) {
          await ackWaychampResultIds(ackedIds);
        }
      }
    } catch {
      // ignore network error
    }
  };

  const handleToggleWaychampEnabled = async (next: boolean) => {
    setWaychampEnabled(next);
    const nextAutoApply = next ? true : waychampAutoApply;
    if (next) {
      setWaychampAutoApply(true);
    }
    try {
      localStorage.setItem('tkd_waychamp_enabled', String(next));
      if (next) {
        localStorage.setItem('tkd_waychamp_auto_apply', 'true');
      }
    } catch {}
    try {
      await fetch('/api/waychamp/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next, autoApplyWinner: nextAutoApply }),
      });
      if (next) {
        await syncWaychampRingsToServer(true);
      }
      await fetchWaychampStatus();
    } catch {
      // ignore
    }
  };

  const handleToggleWaychampAutoApply = async (next: boolean) => {
    setWaychampAutoApply(next);
    try {
      localStorage.setItem('tkd_waychamp_auto_apply', String(next));
    } catch {}
    try {
      await fetch('/api/waychamp/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: waychampEnabled, autoApplyWinner: next }),
      });
      await fetchWaychampStatus();
    } catch {
      // ignore
    }
  };

  const handleApplyWaychampPendingResult = async (pending: WaychampPendingResult) => {
    if (pending.winner === 'tie') return;
    processedWaychampResultIdsRef.current.add(pending.id);
    const targetRing = rings.find(
      r => !r.isDeleted && Number(r.ringNumber) === Number(pending.ringNumber) && r.currentBout && isBoutMatch(r.currentBout.bout, pending.boutNumber)
    );
    const boutNumToApply = targetRing?.currentBout?.bout ?? pending.boutNumber;
    await executeWinnerSelect(
      pending.ringNumber,
      boutNumToApply,
      pending.winner === 'red' ? 'Red' : 'Blue',
      pending.winType || 'PTF'
    );
    await ackWaychampResultIds([pending.id]);
    await fetchWaychampStatus();
  };

  const handleDismissWaychampPendingResult = async (id: string) => {
    processedWaychampResultIdsRef.current.add(id);
    await ackWaychampResultIds([id]);
    await fetchWaychampStatus();
  };

  const ackWaychampPoomsaeResultIds = async (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      await fetch('/api/waychamp/ack-poomsae-result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
    } catch {
      // ignore
    }
  };

  const handleApplyWaychampPoomsaeResult = async (pending: WaychampPoomsaePendingResult) => {
    if (pending.mode !== 'sp' || (pending.winnerColor !== 'BLUE' && pending.winnerColor !== 'RED')) return;
    const targetRing = rings.find(
      r => !r.isDeleted && Number(r.ringNumber) === Number(pending.ringNumber) && r.currentBout && isBoutMatch(r.currentBout.bout, pending.boutNumber)
    );
    const boutNumToApply = targetRing?.currentBout?.bout ?? pending.boutNumber;
    if (targetRing?.currentBout && (pending.blueTotalGrade || pending.redTotalGrade)) {
      const nextPts = {
        ...(targetRing.currentBout.points || {}),
        ...(pending.blueTotalGrade ? { r1Blue: pending.blueTotalGrade } : {}),
        ...(pending.redTotalGrade ? { r1Red: pending.redTotalGrade } : {}),
        r1Winner: pending.winnerColor === 'RED' ? 'Red' : 'Blue',
      };
      handlePointsUpdateAppRef.current(targetRing.ringNumber, targetRing.currentBout.bout, nextPts);
    }
    await executeWinnerSelect(
      pending.ringNumber,
      boutNumToApply,
      pending.winnerColor === 'RED' ? 'Red' : 'Blue',
      'PTF'
    );
    await ackWaychampPoomsaeResultIds([pending.id]);
    await fetchWaychampStatus();
  };

  const handleDismissWaychampPoomsaeResult = async (id: string) => {
    await ackWaychampPoomsaeResultIds([id]);
    await fetchWaychampStatus();
  };

  // Keep Waychamp API OFF by default on load until admin explicitly turns it ON
  // (avoids auto-enabling API and avoids unnecessary Firestore reads on startup).

  // Keep server Waychamp OVR/Schedule updated across all tabs whenever rings/queue/history change
  useEffect(() => {
    if (user?.role !== 'admin' || !waychampEnabled || isFirestoreQuotaExceeded) return;
    const t = setTimeout(() => {
      syncWaychampRingsToServer(false);
    }, 5000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.role, waychampEnabled, isFirestoreQuotaExceeded, rings, boutQueue, matchHistory, currentEventId, visibleRingsCount, displayEventName]);

  handlePointsUpdateAppRef.current = handlePointsUpdateApp;
  executeWinnerSelectRef.current = executeWinnerSelect;

  const getWaychampMatStatusForRing = (ringNumber: number, currentBout?: MatchData | null): WaychampMatStatus | null => {
    if (!waychampEnabled || !waychampStatusData?.liveMatStatus || !currentBout?.bout) return null;
    const entries = Object.values(waychampStatusData.liveMatStatus) as WaychampMatStatus[];
    const exactMatch = entries.find(
      (m) =>
        Number(m.ringNumber) === Number(ringNumber) &&
        m.boutNumber &&
        isBoutMatch(currentBout.bout, m.boutNumber)
    );
    if (exactMatch) return exactMatch;
    const recentMatch = entries.find((m) => {
      if (!m.boutNumber || !isBoutMatch(currentBout.bout, m.boutNumber)) return false;
      const seenMs = m.lastSeenAt ? Date.parse(m.lastSeenAt) : 0;
      return seenMs > 0 && Date.now() - seenMs < 15 * 60 * 1000;
    });
    return recentMatch || null;
  };

  // Poll incoming Waychamp traffic every 10s while ON & tab is visible (uses refs to avoid stale closures & quota drain)
  useEffect(() => {
    if (user?.role !== 'admin' || !waychampEnabled || isFirestoreQuotaExceeded) return;
    const pollIfVisible = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchWaychampStatus();
    };
    pollIfVisible();
    const timer = setInterval(pollIfVisible, 10000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.role, waychampEnabled, waychampAutoApply, isFirestoreQuotaExceeded]);

  const suspendActiveBout = (ringNumber: number) => {
    const ring = rings.find(r => r.ringNumber === ringNumber);
    const currentBout = ring?.currentBout;
    if (!currentBout) return;

    setRings(prev => {
      const updated = prev.map(r => {
        if (r.ringNumber === ringNumber) {
          const suspended = r.suspendedBouts ? [...r.suspendedBouts] : [];
          if (!suspended.some(b => isBoutMatch(b.bout, currentBout.bout))) {
            suspended.push({ ...currentBout, eventId: currentEventId || null });
          }
          return {
            ...r,
            currentBout: null,
            suspendedBouts: suspended
          };
        }
        return r;
      });
      localStorage.setItem('tkd_rings', JSON.stringify(updated));
      return updated;
    });
    handleResetRingTimer(ringNumber, 'idle');
    clearRingPoomsaeSelection(ringNumber, 'idle');
    handleUpdateRingPoomsaeTarget(ringNumber, { activeSide: 'blue', activePoomsae: 1, clearedAt: Date.now() }, 'idle');
  };

  const resumeSuspendedBout = (ringNumber: number, boutNumber: string | number) => {
    setRings(prev => {
      const updated = prev.map(r => {
        if (r.ringNumber === ringNumber) {
          const suspended = r.suspendedBouts ? [...r.suspendedBouts] : [];
          const targetIndex = suspended.findIndex(b => isBoutMatch(b.bout, boutNumber));
          if (targetIndex === -1) return r;

          const boutToResume = suspended[targetIndex];
          const nextSuspended = suspended.filter((_, idx) => idx !== targetIndex);

          // If there is currently an active match that is not complete and has players, suspend IT first!
          const activeBout = r.currentBout;
          if (activeBout && hasPlayers(activeBout)) {
            if (!nextSuspended.some(b => isBoutMatch(b.bout, activeBout.bout))) {
              nextSuspended.push({ ...activeBout, eventId: currentEventId || null });
            }
          }

          const resumedBoutNo = getBoutNumber(boutToResume.bout);
          return {
            ...r,
            currentBout: boutToResume,
            suspendedBouts: nextSuspended,
            nextBoutNumber: resumedBoutNo > 0 ? resumedBoutNo + 1 : r.nextBoutNumber
          };
        }
        return r;
      });
      localStorage.setItem('tkd_rings', JSON.stringify(updated));
      return updated;
    });
    handleResetRingTimer(ringNumber, `${currentEventId || ''}_${boutNumber}`);
    clearRingPoomsaeSelection(ringNumber, `${currentEventId || ''}_${boutNumber}`);
    handleUpdateRingPoomsaeTarget(ringNumber, { activeSide: 'blue', activePoomsae: 1 }, `${currentEventId || ''}_${boutNumber}`);
  };

  const removeSuspendedBout = (ringNumber: number, boutNumber: string | number) => {
    setRings(prev => {
      const updated = prev.map(r => {
        if (r.ringNumber === ringNumber) {
          const suspended = r.suspendedBouts ? r.suspendedBouts.filter(b => !isBoutMatch(b.bout, boutNumber)) : [];
          return {
            ...r,
            suspendedBouts: suspended
          };
        }
        return r;
      });
      localStorage.setItem('tkd_rings', JSON.stringify(updated));
      return updated;
    });
  };

  const returnActiveBoutToQueue = (ringNumber: number) => {
    const ring = rings.find(r => r.ringNumber === ringNumber);
    const currentBout = ring?.currentBout;
    if (!currentBout) return;

    // Add back to the upcoming queue (boutQueue)
    const queueItem = { 
      id: Math.random().toString(36).substr(2, 9), 
      data: { ...currentBout, eventId: currentEventId || null } 
    };

    setBoutQueue(prev => {
      const updated = [queueItem, ...prev];
      localStorage.setItem('tkd_bout_queue', JSON.stringify(updated));
      return updated;
    });

    // Remove from ring currentBout slot
    setRings(prev => {
      const updated = prev.map(r => {
        if (r.ringNumber === ringNumber) {
          const returnedBoutNo = getBoutNumber(currentBout.bout);
          return {
            ...r,
            currentBout: null,
            nextBoutNumber: returnedBoutNo > 0 ? returnedBoutNo : r.nextBoutNumber
          };
        }
        return r;
      });
      localStorage.setItem('tkd_rings', JSON.stringify(updated));
      return updated;
    });
    handleResetRingTimer(ringNumber, 'idle');
    clearRingPoomsaeSelection(ringNumber, 'idle');
    handleUpdateRingPoomsaeTarget(ringNumber, { activeSide: 'blue', activePoomsae: 1, clearedAt: Date.now() }, 'idle');
  };

  const startRing = (ringNumber: number) => {
    const ring = rings.find(r => r.ringNumber === ringNumber);
    const sortedQueueForRing = getFilteredQueue(ringNumber);
    
    // Reset final bouts flag when starting a new session
    setRings(prev => {
      const updated = prev.map(r => r.ringNumber === ringNumber ? { ...r, isFinalBouts: false } : r);
      localStorage.setItem('tkd_rings', JSON.stringify(updated));
      return updated;
    });

    if (ring && (ring.onDeck || ring.inTheHole)) {
      // If we have matches in either onDeck or inTheHole, perform a conveyor belt shift
      const nextBout = ring.onDeck || ring.inTheHole;
      const nextNextBout = ring.onDeck ? ring.inTheHole : null;
      let pulledFromQueue = false;
      let nextItemToPull: { id: string, data: MatchData } | null = null;

      if (sortedQueueForRing.length > 0) {
        nextItemToPull = sortedQueueForRing[0];
        pulledFromQueue = true;
      }

      setRings(prev => {
        const updated = prev.map(r => {
          if (r.ringNumber === ringNumber) {
            return {
              ...r,
              currentBout: nextBout,
              onDeck: nextNextBout,
              inTheHole: nextItemToPull ? nextItemToPull.data : null,
              nextBoutNumber: nextBout ? getBoutNumber(nextBout.bout) + 1 : r.nextBoutNumber
            };
          }
          return r;
        });
        localStorage.setItem('tkd_rings', JSON.stringify(updated));
        return updated;
      });

      if (pulledFromQueue && nextItemToPull) {
        setBoutQueue(prev => {
          const updated = prev.filter(q => q.id !== nextItemToPull!.id);
          localStorage.setItem('tkd_bout_queue', JSON.stringify(updated));
          return updated;
        });
      }

      // Sync the new active bout to Google Sheets
      let activeUrl = googleSheetUrl;
      if (!activeUrl && currentEventId && events.length > 0) {
        const event = events.find(e => e.id === currentEventId);
        if (event && event.sheetUrl) {
          activeUrl = event.sheetUrl;
        }
      }
      if (nextBout && activeUrl) {
        const dataToSync = { ...nextBout, ring: nextBout.originalRing || nextBout.ring };
        syncToGoogleSheets(activeUrl, dataToSync, getCurrentEventName());
      }
    } else if (sortedQueueForRing.length > 0) {
      // If no onDeck exists, but standby matches are available inside the standby queue
      // Pull up to 3 matches directly to active ring slots
      const bout1 = sortedQueueForRing[0];
      const bout2 = sortedQueueForRing[1];
      const bout3 = sortedQueueForRing[2];

      setRings(prev => {
        const updated = prev.map(r => {
          if (r.ringNumber === ringNumber) {
            return {
              ...r,
              currentBout: bout1.data,
              onDeck: bout2 ? bout2.data : null,
              inTheHole: bout3 ? bout3.data : null,
              nextBoutNumber: getBoutNumber(bout1.data.bout) + 1
            };
          }
          return r;
        });
        localStorage.setItem('tkd_rings', JSON.stringify(updated));
        return updated;
      });

      const idsToRemove = [bout1.id];
      if (bout2) idsToRemove.push(bout2.id);
      if (bout3) idsToRemove.push(bout3.id);

      setBoutQueue(prev => {
        const updated = prev.filter(q => !idsToRemove.includes(q.id));
        localStorage.setItem('tkd_bout_queue', JSON.stringify(updated));
        return updated;
      });

      // Sync Google Sheets
      let activeUrl = googleSheetUrl;
      if (!activeUrl && currentEventId && events.length > 0) {
        const event = events.find(e => e.id === currentEventId);
        if (event && event.sheetUrl) {
          activeUrl = event.sheetUrl;
        }
      }
      if (bout1.data && activeUrl) {
        const dataToSync = { ...bout1.data, ring: bout1.data.originalRing || bout1.data.ring };
        syncToGoogleSheets(activeUrl, dataToSync, getCurrentEventName());
      }
    } else if (ring && ring.totalBouts) {
      return;
    } else {
      const defaultMatch: MatchData = {
        ring: ringNumber,
        bout: ring?.nextBoutNumber || 1,
        blue_name: "",
        blue_club: "",
        red_name: "",
        red_club: "",
        category: "",
        privacy_mode: false
      };
      handleBoutUpdate(ringNumber, defaultMatch);
    }
  };

  const addRing = (ringNumber: number) => {
    setRings(prev => {
      const existingIndex = prev.findIndex(r => r.ringNumber === ringNumber);
      if (existingIndex >= 0) {
        if (prev[existingIndex].isDeleted) {
          const updated = prev.map(r => r.ringNumber === ringNumber ? { 
            ...r, 
            isDeleted: false,
            currentBout: null,
            onDeck: null,
            inTheHole: null,
            nextBoutNumber: 1 
          } : r);
          localStorage.setItem('tkd_rings', JSON.stringify(updated));
          return updated;
        }
        return prev;
      }
      const newRing: RingStatus = {
        ringNumber: ringNumber,
        currentBout: null,
        onDeck: null,
        inTheHole: null,
        nextBoutNumber: 1
      };
      const next = [...prev, newRing].sort((a, b) => a.ringNumber - b.ringNumber);
      localStorage.setItem('tkd_rings', JSON.stringify(next));
      return next;
    });
  };

  const deleteRing = (ringNumber: number) => {
    setRings(prev => {
      const next = prev.map(r => r.ringNumber === ringNumber ? { ...r, isDeleted: true } : r);
      localStorage.setItem('tkd_rings', JSON.stringify(next));
      return next;
    });
  };

  const handleUpdateTotalBouts = (ringNumber: number, total: number) => {
    setRings(prev => {
      const ring = prev.find(r => r.ringNumber === ringNumber);
      if (ring) {
        const isSessionInProgress = ring.nextBoutNumber && ring.nextBoutNumber > 1 && ring.totalBouts && ring.nextBoutNumber <= ring.totalBouts;
        if (isSessionInProgress) return prev;
      }
      const updated = prev.map(r => r.ringNumber === ringNumber ? { ...r, totalBouts: total, isFinalBouts: false } : r);
      localStorage.setItem('tkd_rings', JSON.stringify(updated));
      return updated;
    });
  };

  const ringMapping: Record<string, string> = {
    "ring1": "A", "ring2": "B", "ring3": "C", "ring4": "D",
    "ring5": "E", "ring6": "F", "ring7": "G", "ring8": "H",
    "ring9": "I", "ring10": "J", "ring11": "K", "ring12": "L"
  };

  const handleLogin = (username: string, pass: string, eventId?: string) => {
    const found = accounts.find(a => a.username === username && a.password === pass);
    if (found) {
      if (ringMapping[username]) {
        sessionStorage.setItem('assigned_ring', ringMapping[username]);
        sessionStorage.setItem('user_role', 'court_clerk');
      }
      
      setUser(found);
      localStorage.setItem('tkd_user', JSON.stringify(found));
      localStorage.setItem('tkd_login_time', new Date().getTime().toString());
      if (eventId) {
        setCurrentEventId(eventId);
        localStorage.setItem('tkd_current_event_v3', eventId);
        const event = events.find(e => e.id === eventId);
        if (event && event.sheetUrl) {
          setGoogleSheetUrl(event.sheetUrl);
          localStorage.setItem('tkd_sheet_url', event.sheetUrl);
        }
      }
      
      if (found.role === 'viewer') {
        setActiveTab('general');
      } else if (found.role === 'user' || sessionStorage.getItem('user_role') === 'court_clerk') {
        setActiveTab('mats');
      } else if (found.role === 'report') {
        setActiveTab('report');
      } else if (found.role === 'ta') {
        setActiveTab('ta-sheet');
      } else {
        setActiveTab('dashboard');
      }
      
      return true;
    }
    return false;
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Secret shortcut: Ctrl + Shift + L to show login
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'l') {
        if (!user) setShowLogin(true);
        else setIsPublicView(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [user]);

  const handleLogout = () => {
    setUser(null);
    localStorage.removeItem('tkd_user');
    localStorage.removeItem('tkd_login_time');
    setShowLogin(true);
  };

  const handleAddEvent = (newEvent: EventData) => {
    const updated = [...events, newEvent];
    setEvents(updated);
    localStorage.setItem('tkd_events_v3', JSON.stringify(updated));
    
    // Automatically activate the newly created event
    setCurrentEventId(newEvent.id);
    localStorage.setItem('tkd_current_event_v3', newEvent.id);
    if (newEvent.sheetUrl) {
      setGoogleSheetUrl(newEvent.sheetUrl);
      localStorage.setItem('tkd_sheet_url', newEvent.sheetUrl);
    }

    // Safely auto-generate all 12 rings with clean active/upcoming matches
    // We use a high version number to force the CRDT merge to accept this clean slate over older remote rings
    const currentVersions = rings.map(r => r.version || 0);
    const maxVersion = currentVersions.length > 0 ? Math.max(...currentVersions) : 0;
    
    const nextRings: RingStatus[] = Array.from({ length: 12 }, (_, i) => ({
      ringNumber: i + 1,
      currentBout: null,
      onDeck: null,
      inTheHole: null,
      suspendedBouts: [],
      version: maxVersion + 10,
      updatedAt: Date.now()
    }));
    
    setRings(nextRings);
    localStorage.setItem('tkd_rings', JSON.stringify(nextRings));

    // Update visibleRingsCount to match the new event's ring quantity
    const neededRingsCount = newEvent.ringQuantity || 12;
    setVisibleRingsCount(neededRingsCount);
    localStorage.setItem('tkd_visible_rings_count', String(neededRingsCount));

    // Clear the upcoming standby/bout queue for the new event
    setBoutQueue([]);
    localStorage.setItem('tkd_bout_queue', '[]');
  };

  const handleUpdateEvent = (updatedEvent: EventData) => {
    const updated = events.map(e => e.id === updatedEvent.id ? updatedEvent : e);
    setEvents(updated);
    localStorage.setItem('tkd_events_v3', JSON.stringify(updated));
    
    // If the updated event is currently selected, also update googleSheetUrl in real-time
    if (updatedEvent.id === currentEventId) {
      setGoogleSheetUrl(updatedEvent.sheetUrl);
      localStorage.setItem('tkd_sheet_url', updatedEvent.sheetUrl);
    }
  };

  const handleUpdateActiveEventName = (newName: string) => {
    if (currentEventId) {
      const activeEvent = events.find(e => e.id === currentEventId);
      if (activeEvent) {
        handleUpdateEvent({ ...activeEvent, name: newName });
      }
    } else {
      const newEventId = `event_${Date.now()}`;
      const newEvent: EventData = {
        id: newEventId,
        name: newName,
        eventDate: new Date().toISOString().split('T')[0],
        sheetUrl: '',
        ringQuantity: 4,
        createdAt: new Date()
      };
      handleAddEvent(newEvent);
    }
  };

  const handleDeleteEvent = async (id: string) => {
    const updated = events.filter(e => e.id !== id);
    setEvents(updated);
    localStorage.setItem('tkd_events_v3', JSON.stringify(updated));
    
    // Clean up local backups mapping for this event to avoid bloating local storage
    setBackupData(prev => {
      const next = { ...prev };
      Object.keys(next).forEach(key => {
        if (key.startsWith(`${id}_`)) {
          delete next[key];
        }
      });
      return next;
    });

    // Clean up event-specific documents in Firestore to prevent stale records from surviving
    if (!isFirestoreQuotaExceeded) {
      try {
        const qLogic = query(collection(db, 'event_logic'), where('eventId', '==', id));
        const logicSnapshot = await getDocs(qLogic);
        const logicPromises = logicSnapshot.docs.map(docSnap => deleteDoc(docSnap.ref));
        await Promise.all(logicPromises);
      } catch (err) {
        console.error("Error cleaning up Firestore event_logic for event:", id, err);
      }

      try {
        const qHistory = query(collection(db, 'matchHistory'), where('eventId', '==', id));
        const historySnapshot = await getDocs(qHistory);
        const historyPromises = historySnapshot.docs.map(docSnap => deleteDoc(docSnap.ref));
        await Promise.all(historyPromises);
      } catch (err) {
        console.error("Error cleaning up Firestore matchHistory for event:", id, err);
      }

      try {
        const qBackup = query(collection(db, 'backup_data'), where('eventId', '==', id));
        const backupSnapshot = await getDocs(qBackup);
        const backupPromises = backupSnapshot.docs.map(docSnap => deleteDoc(docSnap.ref));
        await Promise.all(backupPromises);
      } catch (err) {
        console.error("Error cleaning up Firestore backup_data for event:", id, err);
      }
    }
    
    if (updated.length === 0) {
      setBoutQueue([]);
      localStorage.removeItem('tkd_bout_queue');
      setMatchHistory([]);
      localStorage.removeItem('tkd_match_history');
      setMappings([]);
      localStorage.removeItem('tkd_bout_mappings');
      setCurrentEventId(null);
      localStorage.removeItem('tkd_current_event_v3');
      const clearedRings = Array.from({ length: 12 }, (_, i) => ({
        ringNumber: i + 1,
        currentBout: null,
        onDeck: null,
        inTheHole: null
      }));
      setRings(clearedRings);
      localStorage.setItem('tkd_rings', JSON.stringify(clearedRings));
    } else {
      // Remove related bout queue
      const updatedQueue = boutQueue.filter(b => b.data.eventId !== id);
      setBoutQueue(updatedQueue);
      localStorage.setItem('tkd_bout_queue', JSON.stringify(updatedQueue));

      // Remove related match history
      const updatedHistory = matchHistory.filter(h => h.eventId !== id);
      setMatchHistory(updatedHistory);
      localStorage.setItem('tkd_match_history', JSON.stringify(updatedHistory));

      // Remove related bout mappings
      const updatedMappings = mappings.filter(m => m.eventId !== id);
      setMappings(updatedMappings);
      localStorage.setItem('tkd_bout_mappings', JSON.stringify(updatedMappings));

      if (currentEventId === id) {
        setCurrentEventId(null);
        localStorage.removeItem('tkd_current_event_v3');
        // Clear rings if current event is deleted
        const clearedRings = Array.from({ length: 12 }, (_, i) => ({
          ringNumber: i + 1,
          currentBout: null,
          onDeck: null,
          inTheHole: null
        }));
        setRings(clearedRings);
        localStorage.setItem('tkd_rings', JSON.stringify(clearedRings));
      }
    }
  };

  const handleAddAccount = (newAcc: UserAccount) => {
    const updated = [...accounts, newAcc];
    setAccounts(updated);
    localStorage.setItem('tkd_accounts', JSON.stringify(updated));
  };

  const handleDeleteAccount = (username: string) => {
    if (username === 'admin') return; // Protect main admin
    const updated = accounts.filter(a => a.username !== username);
    setAccounts(updated);
    localStorage.setItem('tkd_accounts', JSON.stringify(updated));
    if (user?.username === username) {
      handleLogout();
    }
  };

  const handleEditPassword = (username: string, newPassword: string) => {
    const updated = accounts.map(a => a.username === username ? { ...a, password: newPassword } : a);
    setAccounts(updated);
    localStorage.setItem('tkd_accounts', JSON.stringify(updated));
  };

  const currentBoutQueue = React.useMemo(() => {
    if (!currentEventId || events.length === 0) return boutQueue;
    return boutQueue.filter(b => !b.data.eventId || b.data.eventId === currentEventId);
  }, [boutQueue, currentEventId, events.length]);

  const currentRings = React.useMemo(() => {
    const effCount = (typeof visibleRingsCount === 'number' && !isNaN(visibleRingsCount) && visibleRingsCount > 0) ? visibleRingsCount : 12;
    let nonDeleted = (rings || []).filter(r => r && !r.isDeleted && r.ringNumber <= effCount);
    if (nonDeleted.length === 0) {
      nonDeleted = (rings || []).filter(r => r && !r.isDeleted);
    }
    if (nonDeleted.length === 0) {
      nonDeleted = Array.from({ length: effCount }, (_, i) => ({
        ringNumber: i + 1,
        currentBout: null,
        onDeck: null,
        inTheHole: null
      }));
    }
    if (!currentEventId || events.length === 0) {
      return nonDeleted;
    }
    return nonDeleted.map(r => ({
      ...r,
      currentBout: r.currentBout && (!r.currentBout.eventId || !currentEventId || String(r.currentBout.eventId) === String(currentEventId)) ? r.currentBout : (r.currentBout || null),
      onDeck: r.onDeck && (!r.onDeck.eventId || !currentEventId || String(r.onDeck.eventId) === String(currentEventId)) ? r.onDeck : (r.onDeck || null),
      inTheHole: r.inTheHole && (!r.inTheHole.eventId || !currentEventId || String(r.inTheHole.eventId) === String(currentEventId)) ? r.inTheHole : (r.inTheHole || null),
    }));
  }, [rings, currentEventId, visibleRingsCount, events.length]);

  const effectivePublicEventId = React.useMemo(() => {
    if (events.length === 0) return null;
    if (publicEventId === 'active') {
      return currentEventId;
    }
    return publicEventId || currentEventId;
  }, [publicEventId, currentEventId, events.length]);

  const publicBoutQueue = React.useMemo(() => {
    if (!effectivePublicEventId || events.length === 0) return boutQueue || [];
    const filtered = (boutQueue || []).filter(b => b && b.data && (!b.data.eventId || String(b.data.eventId) === String(effectivePublicEventId)));
    return filtered.length > 0 ? filtered : (boutQueue || []);
  }, [boutQueue, effectivePublicEventId, events.length]);

  const publicRings = React.useMemo(() => {
    const effCount = (typeof visibleRingsCount === 'number' && !isNaN(visibleRingsCount) && visibleRingsCount > 0) ? visibleRingsCount : 12;
    let nonDeleted = (rings || []).filter(r => r && !r.isDeleted && r.ringNumber <= effCount);
    if (nonDeleted.length === 0) {
      nonDeleted = (rings || []).filter(r => r && !r.isDeleted);
    }
    if (nonDeleted.length === 0) {
      nonDeleted = Array.from({ length: effCount }, (_, i) => ({
        ringNumber: i + 1,
        currentBout: null,
        onDeck: null,
        inTheHole: null
      }));
    }
    if (!effectivePublicEventId || events.length === 0) {
      return nonDeleted;
    }
    return nonDeleted.map(r => ({
      ...r,
      currentBout: r.currentBout && (!r.currentBout.eventId || !effectivePublicEventId || String(r.currentBout.eventId) === String(effectivePublicEventId)) ? r.currentBout : (r.currentBout || null),
      onDeck: r.onDeck && (!r.onDeck.eventId || !effectivePublicEventId || String(r.onDeck.eventId) === String(effectivePublicEventId)) ? r.onDeck : (r.onDeck || null),
      inTheHole: r.inTheHole && (!r.inTheHole.eventId || !effectivePublicEventId || String(r.inTheHole.eventId) === String(effectivePublicEventId)) ? r.inTheHole : (r.inTheHole || null),
    }));
  }, [rings, effectivePublicEventId, visibleRingsCount, events.length]);

  const getStageForBout = (boutId: string | number, categoryName: string): string => {
    if (!boutId || !categoryName || typeof categoryName !== 'string') return "";
    const activeEvtId = effectivePublicEventId || currentEventId;
    
    // 1. Try with AI mappings first
    const catMappings = (mappings || []).filter(m => 
      m && m.eventId === activeEvtId && 
      m.categoryName && typeof m.categoryName === 'string' &&
      m.categoryName.trim().toUpperCase() === categoryName.trim().toUpperCase()
    );
    
    if (catMappings.length > 0) {
      let distance = 0;
      let curr = String(boutId);
      let iterations = 0;
      while (iterations < 20) {
        const m = catMappings.find(x => x && x.sourceBout && normalizeBoutNumber(x.sourceBout) === normalizeBoutNumber(curr));
        if (!m || !m.nextBout) break;
        curr = String(m.nextBout);
        distance++;
        iterations++;
      }
      
      switch (distance) {
        case 0: return "FINAL";
        case 1: return "SEMI FINAL";
        case 2: return "QUARTER FINAL";
        case 3: return "ROUND OF 16";
        case 4: return "ROUND OF 32";
        case 5: return "ROUND OF 64";
        case 6: return "ROUND OF 128";
        default: return "";
      }
    } else {
      // 2. Guess from bout chronological position in category
      const allBouts = [
        ...(matchHistory || []).filter(h => h && h.eventId === activeEvtId && h.category === categoryName && h.bout != null).map(h => h.bout),
        ...(boutQueue || []).filter(q => q && q.data && q.data.eventId === activeEvtId && q.data.category === categoryName && q.data.bout != null).map(q => q.data.bout),
        ...(rings || []).filter(r => r && r.currentBout?.eventId === activeEvtId && r.currentBout?.category === categoryName && r.currentBout?.bout != null).map(r => r.currentBout!.bout)
      ];
      
      const uniqueBouts = Array.from(new Set(allBouts.filter(b => b != null).map(b => normalizeBoutNumber(String(b)))))
        .filter(Boolean)
        .sort((a, b) => {
          const numA = parseInt(a.replace(/[^0-9]/g, ''));
          const numB = parseInt(b.replace(/[^0-9]/g, ''));
          if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
          return a.localeCompare(b);
        });
        
      if (uniqueBouts.length === 0) return "";
      
      const targetBout = normalizeBoutNumber(String(boutId));
      const index = uniqueBouts.indexOf(targetBout);
      if (index === -1) return "";
      
      const reverseIndex = uniqueBouts.length - 1 - index;
      
      if (reverseIndex === 0) return "FINAL";
      if (reverseIndex <= 2) return "SEMI FINAL";
      if (reverseIndex <= 6) return "QUARTER FINAL";
      if (reverseIndex <= 14) return "ROUND OF 16";
      if (reverseIndex <= 30) return "ROUND OF 32";
      if (reverseIndex <= 62) return "ROUND OF 64";
      
      return "";
    }
  };

  const publicEventName = React.useMemo(() => {
    if (!effectivePublicEventId) return '';
    const event = events.find(e => e.id === effectivePublicEventId);
    return event ? event.name : '';
  }, [events, effectivePublicEventId]);

  if (isStandalonePoomsae || isStandalonePoomsae2) {
    const standaloneRings = currentRings.length > 0 ? currentRings : publicRings;
    const selectedRingObj =
      standaloneRings.find(r => parseRingNumber(r.ringNumber) === parseRingNumber(poomsaeScreenRing)) ||
      (rings || []).find(r => parseRingNumber(r.ringNumber) === parseRingNumber(poomsaeScreenRing)) ||
      standaloneRings[0] || {
        ringNumber: poomsaeScreenRing || 1,
        currentBout: null,
        onDeck: null,
        inTheHole: null
      };
    const isScreen2 = isStandalonePoomsae2;
    const summaries = isScreen2 ? getRingPoomsaeSummaries(selectedRingObj) : null;
    return (
      <PoomsaeScreenView
        ring={selectedRingObj}
        availableRings={standaloneRings}
        namingMode={ringNamingMode}
        boutNumberingMode={boutNumberingMode}
        currentEventId={currentEventId || effectivePublicEventId}
        teamLogos={teamLogos}
        winnerBanner={ringWinnerBanners?.[selectedRingObj.ringNumber] || null}
        timerState={ringTimers?.[selectedRingObj.ringNumber] || null}
        defaultTimerSeconds={matchTimerSeconds}
        poomsaeSelection={ringPoomsaeSelections?.[selectedRingObj.ringNumber] || null}
        getStageForBout={getStageForBout}
        onSelectRing={(nextRing) => {
          setPoomsaeScreenRing(nextRing);
          try {
            const url = new URL(window.location.href);
            url.searchParams.set('view', isScreen2 ? 'poomsae2' : 'poomsae');
            url.searchParams.set('ring', String(nextRing));
            window.history.replaceState({}, '', url.toString());
          } catch {}
        }}
        onBack={user ? () => {
          setIsStandalonePoomsae(false);
          setIsStandalonePoomsae2(false);
        } : undefined}
        canSwitchRing={true}
        isStandalone={true}
        winnerDisplaySeconds={winnerDisplaySeconds}
        showFinalScore={isScreen2}
        showJudgeBreakdown={showPoomsaeJudgeBreakdown}
        poomsaeCount={ringPoomsaeTargets?.[selectedRingObj.ringNumber]?.poomsaeCount || poomsaeScoringCount}
        blueScoreSummary={summaries?.blue || null}
        redScoreSummary={summaries?.red || null}
      />
    );
  }

  if (isStandaloneJudge) {
    const standaloneRings = currentRings.length > 0 ? currentRings : publicRings;
    const selectedRingObj =
      standaloneRings.find(r => parseRingNumber(r.ringNumber) === parseRingNumber(poomsaeScreenRing)) ||
      (rings || []).find(r => parseRingNumber(r.ringNumber) === parseRingNumber(poomsaeScreenRing)) ||
      standaloneRings[0] || {
        ringNumber: poomsaeScreenRing || 1,
        currentBout: null,
        onDeck: null,
        inTheHole: null
      };
    return (
      <JudgeScoringView
        ring={selectedRingObj}
        availableRings={standaloneRings}
        namingMode={ringNamingMode}
        boutNumberingMode={boutNumberingMode}
        currentEventId={currentEventId || effectivePublicEventId}
        currentEventName={getCurrentEventName() || publicEventName}
        currentEventDate={getCurrentEventDate()}
        judgeNumber={judgeScreenNumber}
        defaultJudgeCount={poomsaeJudgeCount}
        defaultPoomsaeCount={poomsaeScoringCount}
        scoringTarget={ringPoomsaeTargets?.[selectedRingObj.ringNumber] || null}
        poomsaeSelection={ringPoomsaeSelections?.[selectedRingObj.ringNumber] || null}
        existingScores={poomsaeJudgeScores}
        onSelectRing={(nextRing) => {
          setPoomsaeScreenRing(nextRing);
          try {
            const url = new URL(window.location.href);
            url.searchParams.set('view', 'judge');
            url.searchParams.set('ring', String(nextRing));
            url.searchParams.set('judge', String(judgeScreenNumber));
            window.history.replaceState({}, '', url.toString());
          } catch {}
        }}
        onSelectJudge={(nextJudge) => {
          setJudgeScreenNumber(nextJudge);
          try {
            const url = new URL(window.location.href);
            url.searchParams.set('view', 'judge');
            url.searchParams.set('ring', String(selectedRingObj.ringNumber));
            url.searchParams.set('judge', String(nextJudge));
            window.history.replaceState({}, '', url.toString());
          } catch {}
        }}
        onSubmitScore={handleSubmitPoomsaeJudgeScore}
        onReportPresence={handleReportJudgePresence}
        onBack={user ? () => setIsStandaloneJudge(false) : undefined}
      />
    );
  }

  if (!user && showLogin && !isPublicView) {
    return <LoginScreen onLogin={handleLogin} events={events} onBack={() => setShowLogin(false)} />;
  }

  if (!user) {
    return (
      <PublicViewErrorBoundary>
        <PublicDashboardView 
          rings={publicRings} 
          boutQueue={publicBoutQueue}
          getStageForBout={getStageForBout} 
          namingMode={ringNamingMode} 
          onBack={() => setShowLogin(true)} 
          isSpectator={true}
          showTotalBouts={showTotalBoutsPublic}
          boutNumberingMode={boutNumberingMode}
          showOnlyActiveRings={showOnlyActiveRings}
          showEmptyBoutAsInactive={showEmptyBoutAsInactive}
          showPublicStandbyQueue={showPublicStandbyQueue}
          publicStandbyQueueCount={publicStandbyQueueCount}
          setPublicStandbyQueueCount={setPublicStandbyQueueCount}
          publicStandbyQueuePoomsaeCount={publicStandbyQueuePoomsaeCount}
          setPublicStandbyQueuePoomsaeCount={setPublicStandbyQueuePoomsaeCount}
          publicViewLayout={publicViewLayout}
          selectedEventName={publicEventName}
          boutTransfers={boutTransfers}
          isAdmin={false}
          onDeleteTransfer={handleCancelTransferPin}
          currentEventId={effectivePublicEventId}
          events={events}
          onUpdateEventName={handleUpdateActiveEventName}
          displayEventName={displayEventName}
          onUpdateDisplayEventName={setDisplayEventName}
          activeNameFontScale={activeNameFontScale}
          setActiveNameFontScale={setActiveNameFontScale}
          activeClubFontScale={activeClubFontScale}
          setActiveClubFontScale={setActiveClubFontScale}
          activeBoutFontScale={activeBoutFontScale}
          setActiveBoutFontScale={setActiveBoutFontScale}
          standbyNameFontScale={standbyNameFontScale}
          setStandbyNameFontScale={setStandbyNameFontScale}
          standbyClubFontScale={standbyClubFontScale}
          setStandbyClubFontScale={setStandbyClubFontScale}
          standbyBoutFontScale={standbyBoutFontScale}
          setStandbyBoutFontScale={setStandbyBoutFontScale}
        />
      </PublicViewErrorBoundary>
    );
  }

  if (isPublicView) {
    return (
      <PublicViewErrorBoundary>
        <PublicDashboardView 
          rings={publicRings} 
          boutQueue={publicBoutQueue}
          getStageForBout={getStageForBout} 
          namingMode={ringNamingMode} 
          onBack={() => setIsPublicView(false)} 
          showTotalBouts={showTotalBoutsPublic}
          boutNumberingMode={boutNumberingMode}
          showOnlyActiveRings={showOnlyActiveRings}
          showEmptyBoutAsInactive={showEmptyBoutAsInactive}
          showPublicStandbyQueue={showPublicStandbyQueue}
          publicStandbyQueueCount={publicStandbyQueueCount}
          setPublicStandbyQueueCount={setPublicStandbyQueueCount}
          publicStandbyQueuePoomsaeCount={publicStandbyQueuePoomsaeCount}
          setPublicStandbyQueuePoomsaeCount={setPublicStandbyQueuePoomsaeCount}
          publicViewLayout={publicViewLayout}
          selectedEventName={publicEventName}
          boutTransfers={boutTransfers}
          isAdmin={user?.role === 'admin'}
          onDeleteTransfer={handleCancelTransferPin}
          currentEventId={effectivePublicEventId}
          events={events}
          onUpdateEventName={handleUpdateActiveEventName}
          displayEventName={displayEventName}
          onUpdateDisplayEventName={setDisplayEventName}
          activeNameFontScale={activeNameFontScale}
          setActiveNameFontScale={setActiveNameFontScale}
          activeClubFontScale={activeClubFontScale}
          setActiveClubFontScale={setActiveClubFontScale}
          activeBoutFontScale={activeBoutFontScale}
          setActiveBoutFontScale={setActiveBoutFontScale}
          standbyNameFontScale={standbyNameFontScale}
          setStandbyNameFontScale={setStandbyNameFontScale}
          standbyClubFontScale={standbyClubFontScale}
          setStandbyClubFontScale={setStandbyClubFontScale}
          standbyBoutFontScale={standbyBoutFontScale}
          setStandbyBoutFontScale={setStandbyBoutFontScale}
        />
      </PublicViewErrorBoundary>
    );
  }

  return (
    <div className={cn("min-h-[100dvh] bg-slate-50 flex text-slate-900 font-sans", (isRingOperator && isTouchOrTablet) ? "flex-col" : (isRingOperator ? "flex-col xl:flex-row" : "flex-col md:flex-row"))}>
      {/* Top Header (Visible on Mobile & iPad for Ring Operator) */}
      <header className={cn("bg-white border-b border-slate-200 p-3.5 sm:p-4 flex items-center justify-between sticky top-0 z-[60] print:hidden", (isRingOperator && isTouchOrTablet) ? "flex" : (isRingOperator ? "xl:hidden" : "md:hidden"))}>
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 sm:w-9 sm:h-9 bg-red-600 rounded-lg sm:rounded-xl flex items-center justify-center text-white shadow-lg shadow-red-200 shrink-0">
            <Trophy size={18} />
          </div>
          <div>
            <h1 className="font-bold text-sm sm:text-base leading-tight">MY-TKD</h1>
            <p className="text-[10px] text-slate-500 font-black uppercase tracking-wider">
              {isRingOperator ? `Ring ${getRingName(Number(user?.assignedRing) || 1)} Controller` : 'Tournament Manager'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {events.length > 0 && currentEventId && (
            <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 bg-slate-100 rounded-lg text-[10px] font-bold text-slate-600 uppercase tracking-wider border border-slate-200">
              <span className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
              {events.find(e => e.id === currentEventId)?.name || 'Event'}
            </span>
          )}
          <button 
            onClick={handleLogout}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors text-xs font-bold"
            title="Logout"
          >
            <LogOut size={16} />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </header>

      {/* Sidebar (Desktop) */}
      <aside className={cn("w-64 bg-white border-r border-slate-200 flex-col h-screen sticky top-0 print:hidden", (isRingOperator && isTouchOrTablet) ? "hidden" : (isRingOperator ? "hidden xl:flex" : "hidden md:flex"))}>
        <div className="p-6 flex items-center gap-3 border-b border-slate-100">
          <div className="w-10 h-10 bg-red-600 rounded-lg flex items-center justify-center text-white shadow-lg shadow-red-200">
            <Trophy size={24} />
          </div>
          <div>
            <h1 className="font-black text-lg leading-tight tracking-tighter">MY-TKD</h1>
            <p className="text-[10px] text-slate-500 font-black uppercase tracking-widest">Tournament Manager</p>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-4 space-y-1">
          {user?.role === 'admin' && (
            <>
              <NavItem 
                icon={<LayoutDashboard size={20} />} 
                label="Dashboard" 
                active={activeTab === 'dashboard'} 
                onClick={() => setActiveTab('dashboard')} 
              />
              <NavGroup
                icon={<Monitor size={20} />}
                label="Views"
                isActive={['general', 'standby', 'site_view', 'points', 'poomsae_screen', 'poomsae_screen_2'].includes(activeTab)}
              >
                <NavItem 
                  icon={<Monitor size={18} />} 
                  label="Onsite View" 
                  active={activeTab === 'general'} 
                  onClick={() => setActiveTab('general')} 
                />
                <NavItem 
                  icon={<LayoutDashboard size={18} />} 
                  label="Standby View" 
                  active={activeTab === 'standby'} 
                  onClick={() => setActiveTab('standby')} 
                />
                <NavItem 
                  icon={<LayoutDashboard size={18} />} 
                  label="Site View" 
                  active={activeTab === 'site_view'} 
                  onClick={() => setActiveTab('site_view')} 
                />
                <NavItem 
                  icon={<LayoutDashboard size={18} />} 
                  label="Point View" 
                  active={activeTab === 'points'} 
                  onClick={() => setActiveTab('points')} 
                />
                <NavItem 
                  icon={<Monitor size={18} />} 
                  label="Poomsae Screen" 
                  active={activeTab === 'poomsae_screen'} 
                  onClick={() => setActiveTab('poomsae_screen')} 
                />
                <NavItem 
                  icon={<Monitor size={18} />} 
                  label="Poomsae Screen 2" 
                  active={activeTab === 'poomsae_screen_2'} 
                  onClick={() => setActiveTab('poomsae_screen_2')} 
                />
              </NavGroup>
              <NavItem 
                icon={<LayoutDashboard size={20} />} 
                label="Live Controller" 
                active={activeTab === 'mats'} 
                onClick={() => setActiveTab('mats')} 
              />
              <NavItem 
                icon={<Shield size={20} />} 
                label="Bracket Logic" 
                active={activeTab === 'mapping'} 
                onClick={() => setActiveTab('mapping')} 
              />
              <NavItem 
                icon={<RefreshCw size={20} />} 
                label="AI Setup" 
                active={activeTab === 'ai-setup'} 
                onClick={() => setActiveTab('ai-setup')} 
              />
              <NavItem 
                icon={<Layers size={20} />} 
                label="Bout Chart" 
                active={activeTab === 'bout-chart'} 
                onClick={() => setActiveTab('bout-chart')} 
              />
              <NavItem 
                icon={<Search size={20} />} 
                label="Search Winner" 
                active={activeTab === 'search-winner'} 
                onClick={() => setActiveTab('search-winner')} 
              />
            </>
          )}
          {user?.role === 'user' && (
            <>
              <NavItem 
                icon={<LayoutDashboard size={20} />} 
                label={`Ring ${getRingName(Number(user?.assignedRing) || 1)}`} 
                active={activeTab === 'mats'} 
                onClick={() => setActiveTab('mats')} 
                badge={rings.find(r => r.ringNumber === Number(user?.assignedRing))?.totalBouts || 0}
              />
              <NavItem 
                icon={<Monitor size={20} />} 
                label="Poomsae Screen" 
                active={activeTab === 'poomsae_screen'} 
                onClick={() => {
                  setPoomsaeScreenRing(Number(user?.assignedRing) || 1);
                  setActiveTab('poomsae_screen');
                }} 
              />
              <NavItem 
                icon={<Monitor size={20} />} 
                label="Poomsae Screen 2" 
                active={activeTab === 'poomsae_screen_2'} 
                onClick={() => {
                  setPoomsaeScreenRing(Number(user?.assignedRing) || 1);
                  setActiveTab('poomsae_screen_2');
                }} 
              />
              <NavItem 
                icon={<Search size={20} />} 
                label="Search Winner" 
                active={activeTab === 'search-winner'} 
                onClick={() => setActiveTab('search-winner')} 
              />
            </>
          )}
          {user?.role === 'viewer' && (
            <>
              <NavGroup
                icon={<Monitor size={20} />}
                label="Views"
                isActive={['general', 'standby', 'site_view', 'points', 'poomsae_screen', 'poomsae_screen_2'].includes(activeTab)}
              >
                <NavItem 
                  icon={<Monitor size={18} />} 
                  label="Onsite View" 
                  active={activeTab === 'general'} 
                  onClick={() => setActiveTab('general')} 
                />
                <NavItem 
                  icon={<LayoutDashboard size={18} />} 
                  label="Standby View" 
                  active={activeTab === 'standby'} 
                  onClick={() => setActiveTab('standby')} 
                />
                <NavItem 
                  icon={<LayoutDashboard size={18} />} 
                  label="Site View" 
                  active={activeTab === 'site_view'} 
                  onClick={() => setActiveTab('site_view')} 
                />
                <NavItem 
                  icon={<LayoutDashboard size={18} />} 
                  label="Point View" 
                  active={activeTab === 'points'} 
                  onClick={() => setActiveTab('points')} 
                />
                <NavItem 
                  icon={<Monitor size={18} />} 
                  label="Poomsae Screen" 
                  active={activeTab === 'poomsae_screen'} 
                  onClick={() => setActiveTab('poomsae_screen')} 
                />
                <NavItem 
                  icon={<Monitor size={18} />} 
                  label="Poomsae Screen 2" 
                  active={activeTab === 'poomsae_screen_2'} 
                  onClick={() => setActiveTab('poomsae_screen_2')} 
                />
                <NavItem 
                  icon={<QrCode size={18} />} 
                  label="Public View" 
                  onClick={() => setIsPublicView(true)} 
                />
              </NavGroup>
            </>
          )}
          {user?.role === 'ta' && (
            <>
              <NavGroup
                icon={<Monitor size={20} />}
                label="Views"
                isActive={['standby', 'site_view'].includes(activeTab)}
              >
                <NavItem 
                  icon={<LayoutDashboard size={18} />} 
                  label="Standby View" 
                  active={activeTab === 'standby'} 
                  onClick={() => setActiveTab('standby')} 
                />
                <NavItem 
                  icon={<LayoutDashboard size={18} />} 
                  label="Site View" 
                  active={activeTab === 'site_view'} 
                  onClick={() => setActiveTab('site_view')} 
                />
              </NavGroup>
              <NavItem 
                icon={<LayoutDashboard size={20} />} 
                label="TA Sheet" 
                active={activeTab === 'ta-sheet'} 
                onClick={() => setActiveTab('ta-sheet')} 
              />
              <NavItem 
                icon={<Edit2 size={20} />} 
                label="Player Inspection" 
                active={activeTab === 'player-signature'} 
                onClick={() => setActiveTab('player-signature')} 
              />
              <NavItem 
                icon={<ClipboardCheck size={20} />} 
                label="Inspection Logs" 
                active={activeTab === 'inspection-logs'} 
                onClick={() => setActiveTab('inspection-logs')} 
              />
              <NavItem 
                icon={<Search size={20} />} 
                label="Search Winner" 
                active={activeTab === 'search-winner'} 
                onClick={() => setActiveTab('search-winner')} 
              />
            </>
          )}
          {user?.role === 'report' && (
            <NavItem 
              icon={<Trophy size={20} />} 
              label="Tournament Report" 
              active={activeTab === 'report'} 
              onClick={() => setActiveTab('report')} 
            />
          )}
          {user?.role === 'admin' && (
            <>
              <NavItem 
                icon={<Trophy size={20} />} 
                label="Tournament Report" 
                active={activeTab === 'report'} 
                onClick={() => setActiveTab('report')} 
              />

              <NavItem 
                icon={<ClipboardCheck size={20} />} 
                label="Inspection Logs" 
                active={activeTab === 'inspection-logs'} 
                onClick={() => setActiveTab('inspection-logs')} 
              />
              <NavItem 
                icon={<QrCode size={20} />} 
                label="Public View" 
                onClick={() => setIsPublicView(true)} 
              />
            </>
          )}
        </nav>

        <div className="p-4 border-t border-slate-100 space-y-2">
          <div className="px-4 py-2 bg-slate-50 rounded-xl flex items-center gap-3">
            <div className="w-8 h-8 bg-slate-200 rounded-full flex items-center justify-center text-slate-600 font-bold text-xs flex-shrink-0">
              {user?.username.charAt(0).toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-bold text-slate-800 truncate">{user?.username}</p>
              <p className="text-[10px] text-slate-500 uppercase font-black">{user?.role}</p>
            </div>
            <button 
              onClick={handleLogout}
              className="p-1.5 hover:bg-red-50 text-slate-400 hover:text-red-500 rounded-lg transition-colors flex-shrink-0"
              title="Logout"
            >
              <LogOut size={16} />
            </button>
          </div>
          {user?.role === 'admin' && (
            <>
              <button 
                onClick={() => setActiveTab('settings')}
                className={cn(
                  "w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-bold transition-all group",
                  activeTab === 'settings' 
                    ? "bg-red-50 text-red-600" 
                    : "text-slate-500 hover:bg-slate-50 hover:text-slate-700"
                )}
              >
                <Settings size={20} className="group-hover:rotate-45 transition-transform duration-300" />
                Settings
              </button>
              <button 
                onClick={() => setActiveTab('waychamp-api')}
                className={cn(
                  "w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-bold transition-all group text-left",
                  activeTab === 'waychamp-api' 
                    ? "bg-red-50 text-red-600" 
                    : "text-slate-500 hover:bg-slate-50 hover:text-slate-700"
                )}
              >
                <Link2 size={18} className="flex-shrink-0" />
                <span className="leading-tight">Waychamp/OVR API Integration</span>
              </button>
            </>
          )}
        </div>

        <div className="p-4 border-t border-slate-100">
          <div className="bg-slate-50 rounded-xl p-4">
            <div className="flex items-center gap-2 mb-2">
              <div className={cn(
                "w-2 h-2 rounded-full",
                googleSheetUrl ? "bg-green-500 animate-pulse" : "bg-slate-300"
              )} />
              <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">Live Sync</span>
            </div>
            <p className="text-[10px] text-slate-400 leading-relaxed">
              {googleSheetUrl ? (
                <>
                  {user?.role === 'admin' ? 'Connected to Google Sheets:' : 'Connected to System'} <br/>
                  <span className="text-slate-600 truncate block">Active Web App</span>
                </>
              ) : (
                <>
                  {user?.role === 'admin' ? 'Google Sheets:' : 'System Status:'} <br/>
                  <span className="text-red-400 font-bold">Not Configured</span>
                </>
              )}
            </p>
            {lastSyncError && (
              <div className="mt-2 p-2 bg-red-50 border border-red-100 rounded-lg">
                <p className="text-[9px] font-bold text-red-600 leading-tight">
                  {lastSyncError}
                </p>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className={cn("flex-1 flex flex-col overflow-hidden", (isRingOperator && isTouchOrTablet) ? "h-auto min-h-screen" : (isRingOperator ? "xl:h-screen" : "md:h-screen"))}>
        {isQuotaExceeded && (
          <div className="bg-gradient-to-r from-red-600 to-amber-600 text-white px-4 py-2.5 text-center text-xs font-bold flex flex-col sm:flex-row items-center justify-center gap-2 relative z-50 border-b border-red-700 shadow-md">
            <div className="flex items-center gap-2 justify-center">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 animate-bounce text-amber-200" />
              <span>
                <strong>Firestore Daily Quota Exceeded!</strong> Real-time cloud sync is paused; all operator actions remain fully active locally (offline-first backup mode) and will automatically upload when the quota resets tomorrow.
              </span>
            </div>
            <div className="flex gap-3 items-center justify-center shrink-0 mt-1 sm:mt-0">
              <a 
                href="https://console.firebase.google.com/project/vocal-vigil-452005-p0/firestore/databases/ai-studio-e1347685-6c03-4b4d-bc4e-0dc0bfd5b849/data?openUpgradeDialog=true" 
                target="_blank" 
                rel="noopener noreferrer" 
                className="bg-white text-red-700 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider"
              >
                Upgrade / Check Quota
              </a>
              <button 
                onClick={() => setIsQuotaExceeded(false)}
                className="text-white hover:text-slate-200 underline text-[10px] font-mono py-0.5"
              >
                [Dismiss]
              </button>
            </div>
          </div>
        )}

        {/* Scrollable Area */}
        <div className={cn(
          "flex-1 overflow-y-auto",
          (isRingOperator && activeTab === 'mats') ? "p-2 sm:p-4 md:p-8 space-y-2 sm:space-y-4 md:space-y-8 pb-28 xl:pb-8" : (isRingOperator ? "p-3 sm:p-4 md:p-8 space-y-4 md:space-y-8 pb-32 xl:pb-8" : "p-4 md:p-8 space-y-6 md:space-y-8 pb-24 md:pb-8")
        )}>
          {/* Page Header */}
          <div className={cn("flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-2 sm:mb-4 md:mb-8 print:hidden", (isRingOperator && activeTab === 'mats') && "hidden sm:flex")}>
            <div className="flex items-center gap-4">
              <h2 className="text-xl md:text-2xl font-black text-slate-900 capitalize tracking-tight">
                {activeTab === 'poomsae_screen_2' ? 'Poomsae Screen 2' : activeTab === 'poomsae_screen' ? 'Poomsae Screen' : activeTab}
              </h2>
            </div>
            
            <div className="flex flex-wrap items-center gap-2 md:gap-4">
              {events.length > 0 && user?.role === 'admin' ? (
                <div className="flex items-center gap-2">
                  <div className={cn("w-1.5 h-1.5 rounded-full", currentEventId ? "bg-green-500 animate-pulse" : "bg-slate-300")} />
                  <select
                    value={currentEventId || ''}
                    onChange={(e) => {
                      const id = e.target.value;
                      if (!id) {
                        setCurrentEventId(null);
                        localStorage.removeItem('tkd_current_event_v3');
                        return;
                      }
                      setCurrentEventId(id);
                      localStorage.setItem('tkd_current_event_v3', id);
                      const event = events.find(ev => ev.id === id);
                      if (event && event.sheetUrl) {
                        setGoogleSheetUrl(event.sheetUrl);
                        localStorage.setItem('tkd_sheet_url', event.sheetUrl);
                      }
                    }}
                    className="px-4 py-2 bg-slate-100 rounded-xl text-[10px] md:text-xs font-black text-slate-600 border border-slate-200 uppercase tracking-widest focus:ring-2 focus:ring-red-500 outline-none"
                  >
                    <option value="">Select Tournament Event...</option>
                    {events.map((e, i) => (
                      <option key={`${e.id}-${i}`} value={e.id}>{e.name}</option>
                    ))}
                  </select>
                </div>
              ) : events.length > 0 && currentEventId ? (
                <div className="px-4 py-2 bg-slate-100 rounded-xl text-[10px] md:text-xs font-black text-slate-600 border border-slate-200 uppercase tracking-widest flex items-center gap-2">
                  <div className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
                  Event: {events.find(e => e.id === currentEventId)?.name || 'Unknown Event'}
                </div>
              ) : null}
              <div className="flex flex-col items-end gap-2 w-full sm:w-auto">
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <button 
                    onClick={() => setShowAnnouncementInput(true)}
                    className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 md:px-6 py-2 md:py-2.5 bg-red-600 text-white rounded-xl text-[10px] md:text-sm font-black uppercase tracking-widest hover:bg-red-700 transition-all shadow-lg shadow-red-200"
                  >
                    <Bell size={16} />
                    <span>Broadcast</span>
                  </button>
                  <button 
                    onClick={() => setShowEditBoutDetailsModal(true)}
                    className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 md:px-6 py-2 md:py-2.5 bg-indigo-600 text-white rounded-xl text-[10px] md:text-sm font-black uppercase tracking-widest hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-200"
                  >
                    <Edit2 size={16} />
                    <span className="hidden md:inline">Edit Details</span>
                    <span className="md:hidden">Details</span>
                  </button>
                  <button 
                    onClick={() => setIsTeamLogosModalOpen(true)}
                    className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 md:px-5 py-2 md:py-2.5 bg-emerald-600 text-white rounded-xl text-[10px] md:text-sm font-black uppercase tracking-widest hover:bg-emerald-700 transition-all shadow-lg shadow-emerald-200"
                    title="Manage and Synchronize Team/Player Logos & Flags"
                  >
                    <Image size={16} />
                    <span className="hidden md:inline">Logos & Flags</span>
                    <span className="md:hidden">Logos</span>
                  </button>
                  {user?.role !== 'ta' && (
                    <>
                      <button 
                        onClick={() => setShowEditResultModal(true)}
                        className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 md:px-6 py-2 md:py-2.5 bg-blue-600 text-white rounded-xl text-[10px] md:text-sm font-black uppercase tracking-widest hover:bg-blue-700 transition-all shadow-lg shadow-blue-200"
                      >
                        <Edit2 size={16} />
                        <span className="hidden md:inline">Edit Result</span>
                        <span className="md:hidden">Result</span>
                      </button>
                      <button 
                        onClick={() => setShowNewBoutModal(true)}
                        className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 md:px-6 py-2 md:py-2.5 bg-slate-900 text-white rounded-xl text-[10px] md:text-sm font-black uppercase tracking-widest hover:bg-slate-800 transition-all shadow-lg shadow-slate-200"
                      >
                        <Plus size={16} />
                        <span>New</span>
                      </button>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                </div>
              </div>
            </div>
          </div>

          {activeTab === 'dashboard' && (() => {
            const nonDeletedRings = currentRings;
            const activeCount = nonDeletedRings.filter(r => r.currentBout).length;
            const selectedRingObj = nonDeletedRings.find(r => r.ringNumber === dashboardSelectedRing) || nonDeletedRings[0] || rings[0];
            const activeDashboardSelectedRing = selectedRingObj ? selectedRingObj.ringNumber : dashboardSelectedRing;

            return (
              <>
                {user?.role === 'admin' && (
                  <div className="bg-white border border-slate-200 rounded-3xl p-5 mb-6 shadow-sm">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
                      <div>
                        <h3 className="text-lg font-bold flex items-center gap-2 text-slate-800">
                          <Database size={20} className="text-amber-600" />
                          Backup Mapping Recovery
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">Click a ring to recover and review its previous bracket logic in AI Setup.</p>
                      </div>
                    </div>
                    
                    <div className="flex items-center gap-2 overflow-x-auto pb-2 -mx-2 px-2 scrollbar-none flex-nowrap lg:flex-wrap">
                      {nonDeletedRings.map((ringObj) => {
                        const ringNum = ringObj.ringNumber;
                        const groupKey = `${currentEventId}_${ringNum}`;
                        const ringBackup = backupData && backupData[groupKey];
                        const backupMappingsCount = ringBackup?.mappings?.length || 0;
                        const backupMatchesCount = ringBackup?.matches?.length || 0;
                        const hasBackup = backupMappingsCount > 0 || backupMatchesCount > 0;
                        
                        return (
                          <button
                            key={ringNum}
                            type="button"
                            disabled={isSyncing}
                            title={hasBackup ? `Ring ${ringNamingMode === 'alphabet' ? String.fromCharCode(64 + ringNum) : ringNum}: ${backupMatchesCount} bouts, ${backupMappingsCount} mappings available` : undefined}
                            onClick={async () => {
                              if (!currentEventId) return;
                              setIsSyncing(true);
                              try {
                                const backupDoc = await getDoc(doc(db, 'backup_data', groupKey));
                                if (backupDoc.exists()) {
                                  const data = backupDoc.data();
                                  const toLoad = {
                                    mappings: data.mappings || [],
                                    matches: data.matches || []
                                  };
                                  // Cache in local state to show indicator and avoid refetching
                                  setBackupData(prev => {
                                    const next = {
                                      ...(prev || {}),
                                      [groupKey]: toLoad
                                    };
                                    try {
                                      localStorage.setItem('tkd_backup_data_v3', JSON.stringify(next));
                                    } catch (_) {}
                                    return next;
                                  });
                                  setBackupToLoad(toLoad);
                                  setActiveTab('ai-setup');
                                } else {
                                  const toLoad = backupData[groupKey] || { mappings: [], matches: [] };
                                  if ((!toLoad.mappings || toLoad.mappings.length === 0) && (!toLoad.matches || toLoad.matches.length === 0)) {
                                    alert("No backup data found for this ring on the cloud or locally.");
                                    return;
                                  }
                                  setBackupToLoad(toLoad);
                                  setActiveTab('ai-setup');
                                }
                              } catch (err) {
                                console.error("Error fetching backup from Firestore:", err);
                                const toLoad = backupData[groupKey] || { mappings: [], matches: [] };
                                if ((!toLoad.mappings || toLoad.mappings.length === 0) && (!toLoad.matches || toLoad.matches.length === 0)) {
                                  alert("No backup data found for this ring. Error: " + (err instanceof Error ? err.message : String(err)));
                                  return;
                                }
                                setBackupToLoad(toLoad);
                                setActiveTab('ai-setup');
                              } finally {
                                setIsSyncing(false);
                              }
                            }}
                            className={cn(
                              "flex-1 min-w-[70px] h-12 flex flex-col items-center justify-center rounded-2xl border text-xs font-black transition-all duration-200 shadow-sm relative",
                              hasBackup 
                                ? "bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100"
                                : "bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100 flex"
                            )}
                          >
                            <span className="text-[9px] opacity-75 font-bold leading-none uppercase">Ring</span>
                            <span className="text-base font-black leading-tight mt-0.5">{ringNamingMode === 'alphabet' ? String.fromCharCode(64 + ringNum) : ringNum}</span>
                            {hasBackup && (
                              <span className="absolute top-1.5 right-1.5 flex h-2 w-2">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                                <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500 border border-white"></span>
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Ring 1 to 12 Selection Bar on Top */}
                <div className="bg-white border border-slate-200 rounded-3xl p-5 mb-6 shadow-sm">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
                    <div>
                      <h3 className="text-lg font-bold flex items-center gap-2 text-slate-800">
                        <LayoutDashboard size={20} className="text-red-600" />
                        Active Ring Selection
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">Select a ring below to view and manage its active bout and upcoming queue.</p>
                    </div>
                    <div className="flex items-center gap-2 self-start sm:self-center">
                      <span className="flex h-2 w-2 rounded-full bg-green-500 animate-pulse" />
                      <span className="text-xs font-bold text-green-600 bg-green-50 px-3 py-1 rounded-full uppercase tracking-widest">
                        {activeCount} active ring{activeCount !== 1 ? 's' : ''} live
                      </span>
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-2 overflow-x-auto pb-2 -mx-2 px-2 scrollbar-none flex-nowrap lg:flex-wrap">
                    {nonDeletedRings.map((ringObj) => {
                      const ringNum = ringObj.ringNumber;
                      const isRingActive = !!ringObj.currentBout;
                      const isSelected = activeDashboardSelectedRing === ringNum;
                      const ringMode = ringControllerModes?.[ringNum] || 'kyorugi';
                      
                      return (
                        <button
                          key={ringNum}
                          type="button"
                          id={`dashboard-ring-tab-${ringNum}`}
                          onClick={() => setDashboardSelectedRing(ringNum)}
                          className={cn(
                            "flex-1 min-w-[70px] h-12 flex flex-col items-center justify-center rounded-2xl border text-xs font-black transition-all duration-200 shadow-sm outline-none px-2 relative cursor-pointer",
                            isSelected
                              ? "bg-slate-900 border-slate-900 text-white ring-2 ring-offset-2 ring-slate-900"
                              : "bg-white border-slate-200 text-slate-700 hover:bg-slate-100"
                          )}
                        >
                          <span className="text-[9px] opacity-75 font-bold leading-none uppercase">Ring</span>
                          <span className="text-base font-black leading-tight mt-0.5">{getRingName(ringNum)}</span>
                          {ringMode === 'poomsae' && (
                            <span
                              className={cn(
                                "absolute bottom-1 left-1.5 px-1 rounded text-[7px] font-black uppercase tracking-wider",
                                isSelected ? "bg-red-600 text-white" : "bg-red-100 text-red-600"
                              )}
                              title="Poomsae Mode"
                            >
                              P
                            </span>
                          )}
                          {isRingActive && (
                            <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-green-500 border border-white flex items-center justify-center animate-pulse" title="Ongoing Bout" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                  {/* Live Rings */}
                  <div className="lg:col-span-2 space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3 sm:gap-5">
                        <h3 className="text-lg font-bold flex items-center gap-2 text-slate-800">
                          <LayoutDashboard size={20} className="text-red-600" />
                          Active Ring Overview (Ring {getRingName(activeDashboardSelectedRing)})
                        </h3>
                        <div className="inline-flex items-center bg-slate-200/80 p-1 rounded-xl border border-slate-200 shadow-inner" role="group" aria-label="Active Ring Controller Mode">
                          <button
                            type="button"
                            onClick={() => handleSetRingControllerMode(selectedRingObj.ringNumber, 'kyorugi')}
                            className={cn(
                              "px-3.5 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all cursor-pointer",
                              (ringControllerModes?.[selectedRingObj.ringNumber] || 'kyorugi') === 'kyorugi'
                                ? "bg-slate-900 text-white shadow-sm"
                                : "text-slate-600 hover:text-slate-900"
                            )}
                          >
                            Kyorugi
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSetRingControllerMode(selectedRingObj.ringNumber, 'poomsae')}
                            className={cn(
                              "px-3.5 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all cursor-pointer",
                              (ringControllerModes?.[selectedRingObj.ringNumber] || 'kyorugi') === 'poomsae'
                                ? "bg-red-600 text-white shadow-sm"
                                : "text-slate-600 hover:text-slate-900"
                            )}
                          >
                            Poomsae
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {selectedRingObj.currentBout ? (
                          <>
                            <span className="flex h-2 w-2 rounded-full bg-green-500 animate-pulse" />
                            <span className="text-xs font-bold text-green-600 uppercase tracking-widest">
                              Live
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="flex h-2 w-2 rounded-full bg-slate-300" />
                            <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">
                              Inactive
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-1 gap-6">
                      <RingCard 
                        key={selectedRingObj.ringNumber} 
                        ring={selectedRingObj} 
                        namingMode={ringNamingMode}
                        categories={categories}
                        clubs={clubs}
                        queueCount={getFilteredQueue(selectedRingObj.ringNumber).length}
                        onUpdate={(data) => handleBoutUpdate(selectedRingObj.ringNumber, data)}
                        onPointsUpdate={(points, boutNum) => handlePointsUpdateApp(selectedRingObj.ringNumber, boutNum ?? selectedRingObj.currentBout?.bout ?? '', points)}
                        onUpdateTotalBouts={(total) => handleUpdateTotalBouts(selectedRingObj.ringNumber, total)}
                        onStart={() => startRing(selectedRingObj.ringNumber)}
                        onDelete={user?.role === 'admin' ? () => deleteRing(selectedRingObj.ringNumber) : undefined}
                        onWinnerSelect={(winner, winType) => handleWinnerSelect(selectedRingObj.ringNumber, selectedRingObj.currentBout?.bout || 0, winner, winType)}
                        currentEventId={currentEventId}
                        onForceSync={handleForceSync}
                        isAutoPull={autoPullRings[selectedRingObj.ringNumber] || false}
                        onToggleAutoPull={() => setAutoPullRings(prev => ({ ...prev, [selectedRingObj.ringNumber]: !prev[selectedRingObj.ringNumber] }))}
                        user={user}
                        boutNumberingMode={boutNumberingMode}
                        layout={ringControlLayout}
                        showInspectionPopupSetting={showInspectionPopupSetting}
                        onReturnToQueue={() => returnActiveBoutToQueue(selectedRingObj.ringNumber)}
                        onResumeSuspended={(boutNum) => resumeSuspendedBout(selectedRingObj.ringNumber, boutNum)}
                        onRemoveSuspended={(boutNum) => removeSuspendedBout(selectedRingObj.ringNumber, boutNum)}
                        onSuspendCurrentBout={() => suspendActiveBout(selectedRingObj.ringNumber)}
                        transfers={boutTransfers}
                        getStageForBout={getStageForBout}
                        timerState={ringTimers?.[selectedRingObj.ringNumber] || null}
                        defaultTimerSeconds={matchTimerSeconds}
                        onStartTimer={() => handleStartRingTimer(selectedRingObj.ringNumber)}
                        onStopTimer={() => handleStopRingTimer(selectedRingObj.ringNumber)}
                        onResetTimer={() => handleResetRingTimer(selectedRingObj.ringNumber)}
                        controllerMode={ringControllerModes?.[selectedRingObj.ringNumber] || 'kyorugi'}
                        poomsaeSelection={ringPoomsaeSelections?.[selectedRingObj.ringNumber] || null}
                        onChangePoomsaeSelection={(field, value) => handleUpdateRingPoomsaeSelection(selectedRingObj.ringNumber, field, value)}
                        defaultPoomsaeJudgeCount={poomsaeJudgeCount}
                        defaultPoomsaeCount={poomsaeScoringCount}
                        defaultPoomsaeRevealMode={poomsaeJudgeRevealMode}
                        poomsaeScoringTarget={ringPoomsaeTargets?.[selectedRingObj.ringNumber] || null}
                        poomsaeJudgeScores={poomsaeJudgeScores}
                        poomsaeJudgePresence={poomsaeJudgePresence}
                        onUpdatePoomsaeTarget={(patch) => handleUpdateRingPoomsaeTarget(selectedRingObj.ringNumber, patch)}
                        onClearPoomsaeScores={(opts) => handleClearRingPoomsaeScores(selectedRingObj.ringNumber, opts)}
                        onSubmitPoomsaeScore={handleSubmitPoomsaeJudgeScore}
                        onUpdatePoomsaeScore={handleSubmitPoomsaeJudgeScore}
                        waychampMatStatus={getWaychampMatStatusForRing(selectedRingObj.ringNumber, selectedRingObj.currentBout)}
                      />
                    </div>
                  </div>

                  {/* Sidebar (Queue Only) */}
                  {(() => {
                    const upcomingBouts: { id: string; type: 'onDeck' | 'inTheHole' | 'normal'; data: MatchData }[] = [];
                    
                    if (selectedRingObj) {
                      if (selectedRingObj.onDeck && selectedRingObj.onDeck.eventId === currentEventId) {
                        const ov = findBoutOverride(adminBoutOverrides, selectedRingObj.onDeck.bout, currentEventId);
                        if (!(ov && ov.isTransferred && ov.transferredToRing && ov.transferredToRing !== selectedRingObj.ringNumber)) {
                          upcomingBouts.push({
                            id: `ondeck-${selectedRingObj.onDeck.bout}`,
                            type: 'onDeck',
                            data: { ...selectedRingObj.onDeck, ring: selectedRingObj.ringNumber }
                          });
                        }
                      }
                      if (selectedRingObj.inTheHole && selectedRingObj.inTheHole.eventId === currentEventId) {
                        const ov = findBoutOverride(adminBoutOverrides, selectedRingObj.inTheHole.bout, currentEventId);
                        if (!(ov && ov.isTransferred && ov.transferredToRing && ov.transferredToRing !== selectedRingObj.ringNumber)) {
                          upcomingBouts.push({
                            id: `inhole-${selectedRingObj.inTheHole.bout}`,
                            type: 'inTheHole',
                            data: { ...selectedRingObj.inTheHole, ring: selectedRingObj.ringNumber }
                          });
                        }
                      }
                    }
                    
                    const normalQueue = getFilteredQueue(activeDashboardSelectedRing);
                    normalQueue.forEach(item => {
                      upcomingBouts.push({
                        id: item.id,
                        type: 'normal',
                        data: item.data
                      });
                    });

                    return (
                      <div className="space-y-6">
                        {/* Bout Queue */}
                        <div className="space-y-4">
                          <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold flex items-center gap-2 text-slate-800">
                              <Calendar size={20} className="text-red-600" />
                              Upcoming Bouts (Ring {getRingName(activeDashboardSelectedRing)})
                            </h3>
                            <span className="bg-red-100 text-red-600 text-xs font-bold px-2 py-1 rounded-full">
                              {upcomingBouts.length}
                            </span>
                          </div>
                          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col max-h-[400px]">
                            <div className="p-4 overflow-y-auto space-y-3 font-sans">
                              {upcomingBouts.length === 0 ? (
                                <p className="text-sm text-slate-500 text-center py-8">No upcoming bouts for Ring {getRingName(activeDashboardSelectedRing)}.</p>
                              ) : (
                                upcomingBouts.map((item, idx) => {
                                  return (
                                    <div key={`${item.id}-${idx}`} className={cn(
                                      "border rounded-2xl p-4 flex items-center justify-between shadow-sm gap-3",
                                      item.type === 'onDeck' ? "bg-blue-50/70 border-blue-100" :
                                      item.type === 'inTheHole' ? "bg-amber-50/70 border-amber-100" :
                                      "bg-slate-50 border-slate-100"
                                    )}>
                                      <button 
                                        onClick={() => {
                                          if (item.type === 'onDeck') {
                                            removeBoutFromRingSlot(selectedRingObj.ringNumber, 'onDeck');
                                          } else if (item.type === 'inTheHole') {
                                            removeBoutFromRingSlot(selectedRingObj.ringNumber, 'inTheHole');
                                          } else {
                                            deleteBoutFromQueue(item.id);
                                          }
                                        }}
                                        className="p-1.5 text-slate-300 hover:text-red-500 transition-all shrink-0 cursor-pointer"
                                        title="Remove from Queue"
                                      >
                                        <X size={14} />
                                      </button>
                                      
                                      <div className="flex-1">
                                        <div className="flex items-center gap-2 mb-2 flex-wrap">
                                          <span className="text-[11px] font-bold text-slate-600 bg-slate-200 px-2 py-1 rounded-md">Ring {getRingName(item.data.ring)}</span>
                                          <span className="text-[11px] font-bold text-red-600 bg-red-100 px-2 py-1 rounded-md">Bout {formatBoutNumber(item.data.ring, item.data.bout, boutNumberingMode)}</span>
                                          
                                          {item.type === 'onDeck' && (
                                            <span className="text-[10px] font-black text-blue-600 bg-blue-100 border border-blue-200 px-2 py-0.5 rounded-full uppercase tracking-wider">
                                              On Deck
                                            </span>
                                          )}
                                          {item.type === 'inTheHole' && (
                                            <span className="text-[10px] font-black text-amber-600 bg-amber-100 border border-amber-200 px-2 py-0.5 rounded-full uppercase tracking-wider">
                                              In Hole
                                            </span>
                                          )}

                                          <div className="flex items-center gap-1">
                                            <span className="text-[10px] font-bold text-slate-400">Move:</span>
                                            <select
                                              value={item.data.ring || ''}
                                              onChange={(e) => {
                                                const targetRing = parseInt(e.target.value);
                                                if (targetRing) {
                                                  if (item.type === 'onDeck') {
                                                    transferBoutFromRingSlot(selectedRingObj.ringNumber, 'onDeck', targetRing);
                                                  } else if (item.type === 'inTheHole') {
                                                    transferBoutFromRingSlot(selectedRingObj.ringNumber, 'inTheHole', targetRing);
                                                  } else {
                                                    handleTransferBout(item.data, item.data.ring, targetRing, item.id);
                                                  }
                                                }
                                              }}
                                              className="text-[10px] font-bold text-indigo-600 bg-indigo-50 border border-indigo-200 rounded px-1 py-0.5 outline-none cursor-pointer hover:bg-indigo-100 transition-colors"
                                            >
                                              {currentRings.map(r => (
                                                <option key={r.ringNumber} value={r.ringNumber}>
                                                  Ring {getRingName(r.ringNumber)}
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                        </div>
                                        {(item.data.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || item.data.category?.toUpperCase().includes('FREESTYLE') || (item.data.category?.toUpperCase().includes('POOMSAE') && !cleanPlaceholder(item.data.red_name) && !!cleanPlaceholder(item.data.blue_name))) ? (
                                          <div>
                                            <p className="text-sm font-bold text-slate-800 leading-snug">{item.data.privacy_mode ? "---" : (cleanPlaceholder(item.data.blue_name) || "-")}</p>
                                            {cleanPlaceholder(item.data.blue_club) && (
                                              <p className="text-[11px] font-bold text-[#00a2e8] uppercase leading-tight mt-0.5">{cleanPlaceholder(item.data.blue_club)}</p>
                                            )}
                                          </div>
                                        ) : (
                                          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-x-2">
                                            <div className="min-w-0">
                                              <p className="text-sm font-bold text-slate-800 leading-snug break-words">{item.data.privacy_mode ? "---" : (cleanPlaceholder(item.data.blue_name) || "-")}</p>
                                              {cleanPlaceholder(item.data.blue_club) && (
                                                <p className="text-[11px] font-bold text-[#00a2e8] uppercase leading-tight mt-0.5 break-words">{cleanPlaceholder(item.data.blue_club)}</p>
                                              )}
                                            </div>
                                            <span className="text-[11px] font-black text-slate-400 uppercase pt-0.5 shrink-0">vs</span>
                                            <div className="min-w-0">
                                              <p className="text-sm font-bold text-slate-800 leading-snug break-words">{item.data.privacy_mode ? "---" : (cleanPlaceholder(item.data.red_name) || "-")}</p>
                                              {cleanPlaceholder(item.data.red_club) && (
                                                <p className="text-[11px] font-bold text-[#ed1c24] uppercase leading-tight mt-0.5 break-words">{cleanPlaceholder(item.data.red_club)}</p>
                                              )}
                                            </div>
                                          </div>
                                        )}
                                        <p className="text-[10px] font-bold text-slate-400 uppercase mt-1">{cleanPlaceholder(item.data.category)}</p>
                                      </div>
                                      
                                      <div className="flex flex-col items-end gap-2 shrink-0">
                                        {item.type === 'normal' ? (
                                          <button 
                                            onClick={() => pullBout(item.id)}
                                            className="p-2.5 bg-slate-900 text-white rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
                                            title="Pull to Active Ring"
                                          >
                                            <ChevronLeft size={18} />
                                          </button>
                                        ) : (
                                          <button 
                                            onClick={() => pullRingSlotToActive(selectedRingObj.ringNumber, item.type as 'onDeck' | 'inTheHole')}
                                            className="p-2.5 bg-slate-900 text-white rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
                                            title="Pull to Active Ring"
                                          >
                                            <ChevronLeft size={18} />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
              </div>
            </>
          );
        })()}

          {activeTab === 'standby' && (
            <StandbyView 
              rings={currentRings} 
              boutQueue={currentBoutQueue}
              getStageForBout={getStageForBout} 
              namingMode={ringNamingMode} 
              activeAnnouncement={activeAnnouncement}
              onAnnouncementClose={handleAnnouncementClose}
              currentEventId={currentEventId}
              boutNumberingMode={boutNumberingMode}
              showOnlyActiveRings={showOnlyActiveRings}
              showEmptyBoutAsInactive={showEmptyBoutAsInactive}
              isAdmin={user?.role === 'admin' || user?.role === 'ta'}
              isAdminOnly={user?.role === 'admin'}
              onUpdateInspection={handleUpdateMatchInspection}
              slideInterval={slideInterval}
              boutTransfers={boutTransfers}
              onDeleteTransfer={handleCancelTransferPin}
              events={events}
              onUpdateEventName={handleUpdateActiveEventName}
              displayEventName={displayEventName}
              onUpdateDisplayEventName={setDisplayEventName}
              activeNameFontScale={activeNameFontScale}
              setActiveNameFontScale={setActiveNameFontScale}
              activeClubFontScale={activeClubFontScale}
              setActiveClubFontScale={setActiveClubFontScale}
              activeBoutFontScale={activeBoutFontScale}
              setActiveBoutFontScale={setActiveBoutFontScale}
              standbyNameFontScale={standbyNameFontScale}
              setStandbyNameFontScale={setStandbyNameFontScale}
              standbyClubFontScale={standbyClubFontScale}
              setStandbyClubFontScale={setStandbyClubFontScale}
              standbyBoutFontScale={standbyBoutFontScale}
              setStandbyBoutFontScale={setStandbyBoutFontScale}
            />
          )}

          {activeTab === 'site_view' && (
            <SiteView 
              rings={currentRings} 
              boutQueue={currentBoutQueue}
              getStageForBout={getStageForBout} 
              namingMode={ringNamingMode} 
              activeAnnouncement={activeAnnouncement}
              onAnnouncementClose={handleAnnouncementClose}
              currentEventId={currentEventId}
              boutNumberingMode={boutNumberingMode}
              showOnlyActiveRings={showOnlyActiveRings}
              showEmptyBoutAsInactive={showEmptyBoutAsInactive}
              isAdmin={user?.role === 'admin' || user?.role === 'ta'}
              isAdminOnly={user?.role === 'admin'}
              onUpdateInspection={handleUpdateMatchInspection}
              slideInterval={slideInterval}
              boutTransfers={boutTransfers}
              onDeleteTransfer={handleCancelTransferPin}
              events={events}
              onUpdateEventName={handleUpdateActiveEventName}
              displayEventName={displayEventName}
              onUpdateDisplayEventName={setDisplayEventName}
              activeNameFontScale={activeNameFontScale}
              setActiveNameFontScale={setActiveNameFontScale}
              activeClubFontScale={activeClubFontScale}
              setActiveClubFontScale={setActiveClubFontScale}
              activeBoutFontScale={activeBoutFontScale}
              setActiveBoutFontScale={setActiveBoutFontScale}
              standbyNameFontScale={standbyNameFontScale}
              setStandbyNameFontScale={setStandbyNameFontScale}
              standbyClubFontScale={standbyClubFontScale}
              setStandbyClubFontScale={setStandbyClubFontScale}
              standbyBoutFontScale={standbyBoutFontScale}
              setStandbyBoutFontScale={setStandbyBoutFontScale}
            />
          )}

          {activeTab === 'points' && (
            <PointsView 
              rings={currentRings} 
              boutQueue={currentBoutQueue}
              getStageForBout={getStageForBout} 
              namingMode={ringNamingMode} 
              activeAnnouncement={activeAnnouncement}
              onAnnouncementClose={handleAnnouncementClose}
              currentEventId={currentEventId}
              boutNumberingMode={boutNumberingMode}
              showOnlyActiveRings={showOnlyActiveRings}
              showEmptyBoutAsInactive={showEmptyBoutAsInactive}
              isAdmin={user?.role === 'admin' || user?.role === 'ta'}
              isAdminOnly={user?.role === 'admin'}
              slideInterval={slideInterval}
              boutTransfers={boutTransfers}
              onDeleteTransfer={handleCancelTransferPin}
              events={events}
              onUpdateEventName={handleUpdateActiveEventName}
              displayEventName={displayEventName}
              onUpdateDisplayEventName={setDisplayEventName}
              activeNameFontScale={activeNameFontScale}
              setActiveNameFontScale={setActiveNameFontScale}
              activeClubFontScale={activeClubFontScale}
              setActiveClubFontScale={setActiveClubFontScale}
              activeBoutFontScale={activeBoutFontScale}
              setActiveBoutFontScale={setActiveBoutFontScale}
              standbyNameFontScale={standbyNameFontScale}
              setStandbyNameFontScale={setStandbyNameFontScale}
              standbyClubFontScale={standbyClubFontScale}
              setStandbyClubFontScale={setStandbyClubFontScale}
              standbyBoutFontScale={standbyBoutFontScale}
              setStandbyBoutFontScale={setStandbyBoutFontScale}
            />
          )}

          {activeTab === 'general' && (
            <OnsiteView 
              rings={currentRings} 
              boutQueue={currentBoutQueue}
              getStageForBout={getStageForBout} 
              namingMode={ringNamingMode} 
              activeAnnouncement={activeAnnouncement}
              onAnnouncementClose={handleAnnouncementClose}
              currentEventId={currentEventId}
              boutNumberingMode={boutNumberingMode}
              showOnlyActiveRings={showOnlyActiveRings}
              showEmptyBoutAsInactive={showEmptyBoutAsInactive}
              isAdmin={user?.role === 'admin' || user?.role === 'ta'}
              isAdminOnly={user?.role === 'admin'}
              slideInterval={slideInterval}
              boutTransfers={boutTransfers}
              onDeleteTransfer={handleCancelTransferPin}
              events={events}
              onUpdateEventName={handleUpdateActiveEventName}
              displayEventName={displayEventName}
              onUpdateDisplayEventName={setDisplayEventName}
              activeNameFontScale={activeNameFontScale}
              setActiveNameFontScale={setActiveNameFontScale}
              activeClubFontScale={activeClubFontScale}
              setActiveClubFontScale={setActiveClubFontScale}
              activeBoutFontScale={activeBoutFontScale}
              setActiveBoutFontScale={setActiveBoutFontScale}
              standbyNameFontScale={standbyNameFontScale}
              setStandbyNameFontScale={setStandbyNameFontScale}
              standbyClubFontScale={standbyClubFontScale}
              setStandbyClubFontScale={setStandbyClubFontScale}
              standbyBoutFontScale={standbyBoutFontScale}
              setStandbyBoutFontScale={setStandbyBoutFontScale}
            />
          )}

          {(activeTab === 'poomsae_screen' || activeTab === 'poomsae_screen_2') && (() => {
            const targetRingNum = user?.role === 'user' ? (Number(user?.assignedRing) || 1) : poomsaeScreenRing;
            const ringObj = currentRings.find(r => r.ringNumber === targetRingNum) || currentRings[0] || {
              ringNumber: targetRingNum || 1,
              currentBout: null,
              onDeck: null,
              inTheHole: null
            };
            const isScreen2 = activeTab === 'poomsae_screen_2';
            const summaries = isScreen2 ? getRingPoomsaeSummaries(ringObj) : null;
            return (
              <PoomsaeScreenView
                ring={ringObj}
                availableRings={currentRings}
                namingMode={ringNamingMode}
                boutNumberingMode={boutNumberingMode}
                currentEventId={currentEventId}
                teamLogos={teamLogos}
                winnerBanner={ringWinnerBanners?.[ringObj.ringNumber] || null}
                timerState={ringTimers?.[ringObj.ringNumber] || null}
                defaultTimerSeconds={matchTimerSeconds}
                poomsaeSelection={ringPoomsaeSelections?.[ringObj.ringNumber] || null}
                getStageForBout={getStageForBout}
                onSelectRing={setPoomsaeScreenRing}
                onBack={() => setActiveTab(user?.role === 'viewer' ? 'general' : 'mats')}
                canSwitchRing={user?.role === 'admin' || user?.role === 'viewer'}
                winnerDisplaySeconds={winnerDisplaySeconds}
                showFinalScore={isScreen2}
                showJudgeBreakdown={showPoomsaeJudgeBreakdown}
                poomsaeCount={ringPoomsaeTargets?.[ringObj.ringNumber]?.poomsaeCount || poomsaeScoringCount}
                blueScoreSummary={summaries?.blue || null}
                redScoreSummary={summaries?.red || null}
              />
            );
          })()}

          {activeTab === 'mats' && (() => {
            const operatorRingNum = Number(user?.assignedRing) || 1;
            const operatorControllerMode = ringControllerModes?.[operatorRingNum] || 'kyorugi';
            const adminAllPoomsae = currentRings.length > 0 && currentRings.every(r => (ringControllerModes?.[r.ringNumber] || 'kyorugi') === 'poomsae');
            return (
            <div className={cn("space-y-6", isRingOperator && "space-y-2 sm:space-y-6")}>
              <div className={cn("flex items-center justify-between gap-3 flex-wrap", isRingOperator ? "hidden sm:flex" : "flex")}>
                <div className="flex flex-wrap items-center gap-3 sm:gap-5">
                  <h3 className="text-lg font-bold flex items-center gap-2">
                    <LayoutDashboard size={20} className="text-red-600" />
                    {user?.role === 'admin' ? "Live Ring Control Center" : `Ring ${getRingName(operatorRingNum)} Controller`}
                    {isSyncing && (
                      <span className="ml-4 flex items-center gap-2 text-green-600 text-[10px] font-black animate-pulse">
                        <div className="w-1.5 h-1.5 bg-green-600 rounded-full" />
                        SYNCING TO SYSTEM
                      </span>
                    )}
                    {!googleSheetUrl && (
                      <span className="ml-4 text-red-500 text-[10px] font-black animate-pulse">
                        SYNC DISABLED (NO URL)
                      </span>
                    )}
                  </h3>
                  <div className="inline-flex items-center bg-slate-200/80 p-1 rounded-xl border border-slate-200 shadow-inner" role="group" aria-label="Controller Mode">
                    <button
                      type="button"
                      onClick={() => user?.role === 'admin' ? handleSetAllRingsControllerMode('kyorugi') : handleSetRingControllerMode(operatorRingNum, 'kyorugi')}
                      className={cn(
                        "px-3.5 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all cursor-pointer",
                        (user?.role === 'admin' ? !adminAllPoomsae : operatorControllerMode === 'kyorugi')
                          ? "bg-slate-900 text-white shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      Kyorugi
                    </button>
                    <button
                      type="button"
                      onClick={() => user?.role === 'admin' ? handleSetAllRingsControllerMode('poomsae') : handleSetRingControllerMode(operatorRingNum, 'poomsae')}
                      className={cn(
                        "px-3.5 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all cursor-pointer",
                        (user?.role === 'admin' ? adminAllPoomsae : operatorControllerMode === 'poomsae')
                          ? "bg-red-600 text-white shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      Poomsae
                    </button>
                  </div>
                </div>
                {user?.role === 'admin' && (
                  <button 
                    onClick={() => setShowAddRingModal(true)}
                    className="flex items-center gap-2 px-4 py-2 bg-red-600 text-white rounded-lg text-sm font-bold hover:bg-red-700 transition-colors shadow-lg shadow-red-200"
                  >
                    <Plus size={18} />
                    Add New Ring
                  </button>
                )}
              </div>
              {isRingOperator && (
                <div className="flex sm:hidden items-center justify-between px-1 pb-1">
                  <span className="text-xs font-black uppercase tracking-wider text-slate-600">
                    Controller Mode
                  </span>
                  <div className="inline-flex items-center bg-slate-200/80 p-0.5 rounded-lg border border-slate-200" role="group" aria-label="Controller Mode">
                    <button
                      type="button"
                      onClick={() => handleSetRingControllerMode(operatorRingNum, 'kyorugi')}
                      className={cn(
                        "px-3 py-1 rounded-md text-[11px] font-black uppercase tracking-wider transition-all cursor-pointer",
                        operatorControllerMode === 'kyorugi'
                          ? "bg-slate-900 text-white shadow-sm"
                          : "text-slate-600"
                      )}
                    >
                      Kyorugi
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetRingControllerMode(operatorRingNum, 'poomsae')}
                      className={cn(
                        "px-3 py-1 rounded-md text-[11px] font-black uppercase tracking-wider transition-all cursor-pointer",
                        operatorControllerMode === 'poomsae'
                          ? "bg-red-600 text-white shadow-sm"
                          : "text-slate-600"
                      )}
                    >
                      Poomsae
                    </button>
                  </div>
                </div>
              )}
              <div className={user?.role === 'admin' ? "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" : cn("grid grid-cols-1 xl:grid-cols-3 gap-6", isRingOperator && "gap-2 sm:gap-6")}>
                {user?.role === 'admin' ? (
                  currentRings.map((ring) => (
                    <RingCard 
                      key={ring.ringNumber} 
                      ring={ring} 
                      namingMode={ringNamingMode}
                      categories={categories}
                      clubs={clubs}
                      queueCount={getFilteredQueue(ring.ringNumber).length}
                      onUpdate={(data) => handleBoutUpdate(ring.ringNumber, data)}
                      onPointsUpdate={(points, boutNum) => handlePointsUpdateApp(ring.ringNumber, boutNum ?? ring.currentBout?.bout ?? '', points)}
                      onUpdateTotalBouts={(total) => handleUpdateTotalBouts(ring.ringNumber, total)}
                      onStart={() => startRing(ring.ringNumber)}
                      onDelete={() => deleteRing(ring.ringNumber)}
                      onWinnerSelect={(winner, winType) => handleWinnerSelect(ring.ringNumber, ring.currentBout?.bout || 0, winner, winType)}
                      currentEventId={currentEventId}
                      onForceSync={handleForceSync}
                      isAutoPull={autoPullRings[ring.ringNumber] || false}
                      onToggleAutoPull={() => setAutoPullRings(prev => ({ ...prev, [ring.ringNumber]: !prev[ring.ringNumber] }))}
                      user={user}
                      boutNumberingMode={boutNumberingMode}
                      layout={ringControlLayout}
                      showInspectionPopupSetting={showInspectionPopupSetting}
                      onReturnToQueue={() => returnActiveBoutToQueue(ring.ringNumber)}
                      onResumeSuspended={(boutNum) => resumeSuspendedBout(ring.ringNumber, boutNum)}
                      onRemoveSuspended={(boutNum) => removeSuspendedBout(ring.ringNumber, boutNum)}
                      onSuspendCurrentBout={() => suspendActiveBout(ring.ringNumber)}
                      transfers={boutTransfers}
                      getStageForBout={getStageForBout}
                      timerState={ringTimers?.[ring.ringNumber] || null}
                      defaultTimerSeconds={matchTimerSeconds}
                      onStartTimer={() => handleStartRingTimer(ring.ringNumber)}
                      onStopTimer={() => handleStopRingTimer(ring.ringNumber)}
                      onResetTimer={() => handleResetRingTimer(ring.ringNumber)}
                      controllerMode={ringControllerModes?.[ring.ringNumber] || 'kyorugi'}
                      onChangeControllerMode={(mode) => handleSetRingControllerMode(ring.ringNumber, mode)}
                      poomsaeSelection={ringPoomsaeSelections?.[ring.ringNumber] || null}
                      onChangePoomsaeSelection={(field, value) => handleUpdateRingPoomsaeSelection(ring.ringNumber, field, value)}
                      defaultPoomsaeJudgeCount={poomsaeJudgeCount}
                      defaultPoomsaeCount={poomsaeScoringCount}
                      defaultPoomsaeRevealMode={poomsaeJudgeRevealMode}
                      poomsaeScoringTarget={ringPoomsaeTargets?.[ring.ringNumber] || null}
                      poomsaeJudgeScores={poomsaeJudgeScores}
                      poomsaeJudgePresence={poomsaeJudgePresence}
                      onUpdatePoomsaeTarget={(patch) => handleUpdateRingPoomsaeTarget(ring.ringNumber, patch)}
                      onClearPoomsaeScores={(opts) => handleClearRingPoomsaeScores(ring.ringNumber, opts)}
                      onSubmitPoomsaeScore={handleSubmitPoomsaeJudgeScore}
                      onUpdatePoomsaeScore={handleSubmitPoomsaeJudgeScore}
                      waychampMatStatus={getWaychampMatStatusForRing(ring.ringNumber, ring.currentBout)}
                    />
                  ))
                ) : (
                  <>
                    <div className="col-span-1 xl:col-span-2">
                      {currentRings.filter(r => r.ringNumber === Number(user?.assignedRing)).map((ring) => (
                        <RingCard 
                          key={ring.ringNumber} 
                          ring={ring} 
                          namingMode={ringNamingMode}
                          categories={categories}
                          clubs={clubs}
                          queueCount={getFilteredQueue(ring.ringNumber).length}
                          onUpdate={(data) => handleBoutUpdate(ring.ringNumber, data)}
                          onPointsUpdate={(points, boutNum) => handlePointsUpdateApp(ring.ringNumber, boutNum ?? ring.currentBout?.bout ?? '', points)}
                          onUpdateTotalBouts={(total) => handleUpdateTotalBouts(ring.ringNumber, total)}
                          onStart={() => startRing(ring.ringNumber)}
                          onWinnerSelect={(winner, winType) => handleWinnerSelect(ring.ringNumber, ring.currentBout?.bout || 0, winner, winType)}
                          currentEventId={currentEventId}
                          onForceSync={handleForceSync}
                          isAutoPull={autoPullRings[ring.ringNumber] || false}
                          onToggleAutoPull={() => setAutoPullRings(prev => ({ ...prev, [ring.ringNumber]: !prev[ring.ringNumber] }))}
                          user={user}
                          boutNumberingMode={boutNumberingMode}
                          layout={ringControlLayout}
                          showInspectionPopupSetting={showInspectionPopupSetting}
                          onReturnToQueue={() => returnActiveBoutToQueue(ring.ringNumber)}
                          onResumeSuspended={(boutNum) => resumeSuspendedBout(ring.ringNumber, boutNum)}
                          onRemoveSuspended={(boutNum) => removeSuspendedBout(ring.ringNumber, boutNum)}
                          onSuspendCurrentBout={() => suspendActiveBout(ring.ringNumber)}
                          transfers={boutTransfers}
                          getStageForBout={getStageForBout}
                          timerState={ringTimers?.[ring.ringNumber] || null}
                          defaultTimerSeconds={matchTimerSeconds}
                          onStartTimer={() => handleStartRingTimer(ring.ringNumber)}
                          onStopTimer={() => handleStopRingTimer(ring.ringNumber)}
                          onResetTimer={() => handleResetRingTimer(ring.ringNumber)}
                          controllerMode={ringControllerModes?.[ring.ringNumber] || 'kyorugi'}
                          poomsaeSelection={ringPoomsaeSelections?.[ring.ringNumber] || null}
                          onChangePoomsaeSelection={(field, value) => handleUpdateRingPoomsaeSelection(ring.ringNumber, field, value)}
                          defaultPoomsaeJudgeCount={poomsaeJudgeCount}
                          defaultPoomsaeCount={poomsaeScoringCount}
                          defaultPoomsaeRevealMode={poomsaeJudgeRevealMode}
                          poomsaeScoringTarget={ringPoomsaeTargets?.[ring.ringNumber] || null}
                          poomsaeJudgeScores={poomsaeJudgeScores}
                          poomsaeJudgePresence={poomsaeJudgePresence}
                          onUpdatePoomsaeTarget={(patch) => handleUpdateRingPoomsaeTarget(ring.ringNumber, patch)}
                          onClearPoomsaeScores={(opts) => handleClearRingPoomsaeScores(ring.ringNumber, opts)}
                          onSubmitPoomsaeScore={handleSubmitPoomsaeJudgeScore}
                          onUpdatePoomsaeScore={handleSubmitPoomsaeJudgeScore}
                          waychampMatStatus={getWaychampMatStatusForRing(ring.ringNumber, ring.currentBout)}
                        />
                      ))}
                    </div>
                    {(() => {
                      const userUpcomingBouts: { id: string; type: 'onDeck' | 'inTheHole' | 'normal'; data: MatchData }[] = [];
                      
                      const userAssignedRingNum = parseRingNumber(user?.assignedRing);
                      currentRings.filter(r => r.ringNumber === userAssignedRingNum).forEach(ringObj => {
                        if (ringObj.onDeck && ringObj.onDeck.eventId === currentEventId) {
                          const ov = findBoutOverride(adminBoutOverrides, ringObj.onDeck.bout, currentEventId);
                          if (!(ov && ov.isTransferred && ov.transferredToRing && ov.transferredToRing !== ringObj.ringNumber)) {
                            userUpcomingBouts.push({
                              id: `ondeck-${ringObj.ringNumber}-${ringObj.onDeck.bout}`,
                              type: 'onDeck',
                              data: { ...ringObj.onDeck, ring: ringObj.ringNumber }
                            });
                          }
                        }
                        if (ringObj.inTheHole && ringObj.inTheHole.eventId === currentEventId) {
                          const ov = findBoutOverride(adminBoutOverrides, ringObj.inTheHole.bout, currentEventId);
                          if (!(ov && ov.isTransferred && ov.transferredToRing && ov.transferredToRing !== ringObj.ringNumber)) {
                            userUpcomingBouts.push({
                              id: `inhole-${ringObj.ringNumber}-${ringObj.inTheHole.bout}`,
                              type: 'inTheHole',
                              data: { ...ringObj.inTheHole, ring: ringObj.ringNumber }
                            });
                          }
                        }
                      });

                      getFilteredQueue(userAssignedRingNum).forEach(item => {
                        userUpcomingBouts.push({
                          id: item.id,
                          type: 'normal',
                          data: item.data
                        });
                      });

                      return (
                        <div className="col-span-1 xl:col-span-1 space-y-6" id="operator-upcoming-bouts">
                          <div className="space-y-4">
                            <div className="flex items-center justify-between">
                              <h3 className="text-lg font-bold flex items-center gap-2 text-slate-800">
                                <Calendar size={20} className="text-red-600" />
                                Upcoming Bouts
                              </h3>
                              <span className="bg-red-100 text-red-600 text-xs font-bold px-2 py-1 rounded-full">
                                {userUpcomingBouts.length}
                              </span>
                            </div>
                            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col max-h-[600px]">
                              <div className="p-4 overflow-y-auto space-y-3">
                                {userUpcomingBouts.length === 0 ? (
                                  <p className="text-sm text-slate-500 text-center py-8">No upcoming bouts.</p>
                                ) : (
                                  userUpcomingBouts.map((item, idx) => (
                                    <div key={`${item.id}-${idx}`} className={cn(
                                      "border rounded-2xl p-4 flex items-center justify-between shadow-sm",
                                      item.type === 'onDeck' ? "bg-blue-50/70 border-blue-100" :
                                      item.type === 'inTheHole' ? "bg-amber-50/70 border-amber-100" :
                                      "bg-slate-50 border-slate-100"
                                    )}>
                                      <div className="flex items-center gap-3 w-full">
                                        {item.type === 'normal' && (
                                          <button 
                                            onClick={() => deleteBoutFromQueue(item.id)}
                                            className="p-1.5 text-slate-300 hover:text-red-500 transition-all shrink-0 cursor-pointer"
                                            title="Remove from Queue"
                                          >
                                            <X size={14} />
                                          </button>
                                        )}
                                        {item.type === 'onDeck' && (
                                          <button 
                                            onClick={() => removeBoutFromRingSlot(item.data.ring, 'onDeck')}
                                            className="p-1.5 text-slate-300 hover:text-red-500 transition-all shrink-0 cursor-pointer"
                                            title="Remove from On Deck"
                                          >
                                            <X size={14} />
                                          </button>
                                        )}
                                        {item.type === 'inTheHole' && (
                                          <button 
                                            onClick={() => removeBoutFromRingSlot(item.data.ring, 'inTheHole')}
                                            className="p-1.5 text-slate-300 hover:text-red-500 transition-all shrink-0 cursor-pointer"
                                            title="Remove from In The Hole"
                                          >
                                            <X size={14} />
                                          </button>
                                        )}
                                        <div className="flex-1">
                                          <div className="flex items-center gap-2 mb-2 flex-wrap">
                                            <span className="text-[11px] font-bold text-slate-600 bg-slate-200 px-2 py-1 rounded-md">Ring {getRingName(item.data.ring)}</span>
                                            <span className="text-[11px] font-bold text-red-600 bg-red-100 px-2 py-1 rounded-md">Bout {formatBoutNumber(item.data.ring, item.data.bout, boutNumberingMode)}</span>
                                            
                                            {item.type === 'onDeck' && (
                                              <span className="text-[10px] font-black text-blue-600 bg-blue-100 border border-blue-200 px-2 py-0.5 rounded-full uppercase tracking-wider">
                                                On Deck
                                              </span>
                                            )}
                                            {item.type === 'inTheHole' && (
                                              <span className="text-[10px] font-black text-amber-600 bg-amber-100 border border-amber-200 px-2 py-0.5 rounded-full uppercase tracking-wider">
                                                In Hole
                                              </span>
                                            )}

                                            <div className="flex items-center gap-1">
                                              <span className="text-[10px] font-bold text-slate-400">Move:</span>
                                              <select
                                                value={item.data.ring || ''}
                                                onChange={(e) => {
                                                  const targetRing = parseInt(e.target.value);
                                                  if (targetRing) {
                                                    if (item.type === 'onDeck') {
                                                      transferBoutFromRingSlot(item.data.ring, 'onDeck', targetRing);
                                                    } else if (item.type === 'inTheHole') {
                                                      transferBoutFromRingSlot(item.data.ring, 'inTheHole', targetRing);
                                                    } else {
                                                      handleTransferBout(item.data, item.data.ring, targetRing, item.id);
                                                    }
                                                  }
                                                }}
                                                className="text-[10px] font-bold text-indigo-600 bg-indigo-50 border border-indigo-200 rounded px-1 py-0.5 outline-none cursor-pointer hover:bg-indigo-100 transition-colors"
                                              >
                                                {currentRings.map(r => (
                                                  <option key={r.ringNumber} value={r.ringNumber}>
                                                    Ring {getRingName(r.ringNumber)}
                                                  </option>
                                                ))}
                                              </select>
                                            </div>
                                          </div>
                                          {(item.data.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || item.data.category?.toUpperCase().includes('FREESTYLE') || (item.data.category?.toUpperCase().includes('POOMSAE') && !cleanPlaceholder(item.data.red_name) && !!cleanPlaceholder(item.data.blue_name))) ? (
                                            <div>
                                              <p className="text-sm font-bold text-slate-800 leading-snug">{item.data.privacy_mode ? "---" : (cleanPlaceholder(item.data.blue_name) || "-")}</p>
                                              {cleanPlaceholder(item.data.blue_club) && (
                                                <p className="text-[11px] font-bold text-[#00a2e8] uppercase leading-tight mt-0.5">{cleanPlaceholder(item.data.blue_club)}</p>
                                              )}
                                            </div>
                                          ) : (
                                            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-x-2">
                                              <div className="min-w-0">
                                                <p className="text-sm font-bold text-slate-800 leading-snug break-words">{item.data.privacy_mode ? "---" : (cleanPlaceholder(item.data.blue_name) || "-")}</p>
                                                {cleanPlaceholder(item.data.blue_club) && (
                                                  <p className="text-[11px] font-bold text-[#00a2e8] uppercase leading-tight mt-0.5 break-words">{cleanPlaceholder(item.data.blue_club)}</p>
                                                )}
                                              </div>
                                              <span className="text-[11px] font-black text-slate-400 uppercase pt-0.5 shrink-0">vs</span>
                                              <div className="min-w-0">
                                                <p className="text-sm font-bold text-slate-800 leading-snug break-words">{item.data.privacy_mode ? "---" : (cleanPlaceholder(item.data.red_name) || "-")}</p>
                                                {cleanPlaceholder(item.data.red_club) && (
                                                  <p className="text-[11px] font-bold text-[#ed1c24] uppercase leading-tight mt-0.5 break-words">{cleanPlaceholder(item.data.red_club)}</p>
                                                )}
                                              </div>
                                            </div>
                                          )}
                                          <p className="text-[10px] font-bold text-slate-400 uppercase mt-1">{cleanPlaceholder(item.data.category)}</p>
                                        </div>
                                      </div>
                                      <div className="flex flex-col items-end gap-2 shrink-0">
                                        {item.type === 'normal' ? (
                                          <button 
                                            onClick={() => pullBout(item.id)}
                                            className="p-2.5 bg-slate-900 text-white rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
                                            title="Pull to Active Ring"
                                          >
                                            <ChevronLeft size={18} />
                                          </button>
                                        ) : (
                                          <button 
                                            onClick={() => pullRingSlotToActive(item.data.ring, item.type as 'onDeck' | 'inTheHole')}
                                            className="p-2.5 bg-slate-900 text-white rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
                                            title="Pull to Active Ring"
                                          >
                                            <ChevronLeft size={18} />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  ))
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </>
                )}
              </div>
            </div>
            );
          })()}

          {activeTab === 'ta-sheet' && (
            <div className="max-w-5xl mx-auto">
              <TASheet 
                key="ta-sheet-view"
                boutQueue={boutQueue} 
                rings={currentRings} 
                currentEventName={getCurrentEventName()} 
                currentEventDate={getCurrentEventDate()}
                currentEventId={currentEventId || undefined}
                events={events}
                matchHistory={matchHistory}
                onUpdateInspection={handleUpdateMatchInspection}
                viewMode="print"
                boutNumberingMode={boutNumberingMode}
                isAutoUpdateNames={isAutoUpdateNames}
                onToggleAutoUpdateNames={setIsAutoUpdateNames}
                onCreateNewBout={() => setShowNewBoutModal(true)}
                categories={categories}
                clubs={clubs}
                onCreateManualInspectionBout={handleCreateManualInspectionBout}
              />
            </div>
          )}

          {activeTab === 'inspection' && (
            <div className="max-w-5xl mx-auto">
              <InspectionLogs rings={currentRings} boutQueue={boutQueue} matchHistory={matchHistory} currentEventId={currentEventId} />
            </div>
          )}

          {activeTab === 'player-signature' && (
            <div className="max-w-5xl mx-auto">
              <TASheet 
                key="signature-view"
                boutQueue={boutQueue} 
                rings={currentRings} 
                currentEventName={getCurrentEventName()} 
                currentEventDate={getCurrentEventDate()}
                currentEventId={currentEventId || undefined}
                events={events}
                matchHistory={matchHistory}
                onUpdateInspection={handleUpdateMatchInspection}
                viewMode="signature"
                boutNumberingMode={boutNumberingMode}
                isAutoUpdateNames={isAutoUpdateNames}
                onToggleAutoUpdateNames={setIsAutoUpdateNames}
                onCreateNewBout={() => setShowNewBoutModal(true)}
                categories={categories}
                clubs={clubs}
                onCreateManualInspectionBout={handleCreateManualInspectionBout}
              />
            </div>
          )}

          {activeTab === 'mapping' && user?.role === 'admin' && (
            <AdminMapping 
              currentEventId={currentEventId} 
              currentEventName={getCurrentEventName()}
              categories={categories} 
              events={events}
              onSyncMatches={handleAdminImportBouts}
              isSyncingMatches={isImportingBouts}
              boutNumberingMode={boutNumberingMode}
              matchHistory={matchHistory}
              parentMappings={mappings}
            />
          )}

          {activeTab === 'search-winner' && (
            <SearchWinner 
              matchHistory={matchHistory}
              currentEventId={currentEventId}
              onRestoreMatch={handleRestoreMatch}
              boutQueue={boutQueue}
              backupData={backupData}
              poomsaeJudgeScores={poomsaeJudgeScores}
              poomsaeJudgeCount={poomsaeJudgeCount}
            />
          )}

          {activeTab === 'report' && (
            <EventReport
              currentEventId={currentEventId}
              events={events}
              matchHistory={matchHistory}
              backupData={backupData}
              isAdmin={user?.role === 'admin'}
              rings={rings}
              boutQueue={boutQueue}
              athletes={athletes}
            />
          )}

          {activeTab === 'ai-setup' && user?.role === 'admin' && (
            <AIBracketSetup 
              currentEventId={currentEventId}
              events={events}
              onSelectEvent={(id) => {
                setCurrentEventId(id);
                localStorage.setItem('tkd_current_event_v3', id);
                const event = events.find(ev => ev.id === id);
                if (event && event.sheetUrl) {
                  setGoogleSheetUrl(event.sheetUrl);
                  localStorage.setItem('tkd_sheet_url', event.sheetUrl);
                }
              }}
              onSuccess={() => setActiveTab('mapping')}
              rings={rings}
              setRings={setRings}
              setBoutQueue={setBoutQueue}
              boutNumberingMode={boutNumberingMode}
              setBackupData={setBackupData}
              backupToLoad={backupToLoad}
              clearBackupToLoad={() => setBackupToLoad(null)}
              setMappings={setMappings}
              onSelectRing={(r) => setDashboardSelectedRing(r)}
              namingMode={ringNamingMode}
            />
          )}

          {activeTab === 'bout-chart' && user?.role === 'admin' && (
            <div className="max-w-7xl mx-auto">
               <BoutChart 
                  mappings={mappings}
                  boutQueue={boutQueue}
                  matchHistory={matchHistory}
                  rings={rings}
                  backupData={backupData}
                  currentEventId={currentEventId}
                  boutNumberingMode={boutNumberingMode}
                  onUpdateBoutNumber={handleUpdateBoutNumberFromBracket}
                  onUpdateBoutName={handleUpdateBoutNameFromBracket}
               />
            </div>
          )}

          {activeTab === 'inspection-logs' && (user?.role === 'admin' || user?.role === 'ta') && (
            <div className="max-w-5xl mx-auto">
              <InspectionLogs boutQueue={boutQueue} rings={rings.filter(r => !r.isDeleted && r.ringNumber <= visibleRingsCount)} matchHistory={matchHistory} boutNumberingMode={boutNumberingMode} currentEventId={currentEventId} />
            </div>
          )}

          {activeTab === 'waychamp-api' && user?.role === 'admin' && (
            <div className="max-w-4xl mx-auto space-y-8">
              <WaychampSettings
                rings={rings.filter(r => !r.isDeleted && r.ringNumber <= visibleRingsCount)}
                eventName={getCurrentEventName() || publicEventName || ''}
                eventDate={getCurrentEventDate() || ''}
                namingMode={ringNamingMode}
                isEnabled={waychampEnabled}
                autoApplyWinner={waychampAutoApply}
                statusData={waychampStatusData}
                onToggleEnabled={handleToggleWaychampEnabled}
                onToggleAutoApply={handleToggleWaychampAutoApply}
                onSyncNow={() => syncWaychampRingsToServer(true)}
                onRefreshStatus={fetchWaychampStatus}
                onApplyPendingResult={handleApplyWaychampPendingResult}
                onDismissPendingResult={handleDismissWaychampPendingResult}
                onApplyPoomsaeResult={handleApplyWaychampPoomsaeResult}
                onDismissPoomsaeResult={handleDismissWaychampPoomsaeResult}
              />
            </div>
          )}

          {activeTab === 'settings' && user?.role === 'admin' && (
            <div className="max-w-4xl mx-auto space-y-8">
              <div className="bg-white p-8 rounded-2xl border border-slate-200 shadow-sm space-y-6">
                <h3 className="text-xl font-bold flex items-center gap-2">
                  <Settings size={24} className="text-slate-400" />
                  System Configuration
                </h3>
                
                <div className="space-y-4">
                  <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-slate-700">Cloud Real-Time Sync (Firebase)</h4>
                      <p className="text-[10px] text-slate-500 mt-1">If enabled, scoreboards will sync globally over the internet. Disable this if you hit your daily quota or want to run 100% offline (LocalStorage only).</p>
                    </div>
                    {isFirestoreQuotaExceeded ? (
                      <button 
                        onClick={manuallyEnableFirebase}
                        className="px-4 py-2 bg-green-100 text-green-700 rounded-lg text-xs font-bold whitespace-nowrap hover:bg-green-200 transition-colors"
                      >
                        Enable Cloud Sync
                      </button>
                    ) : (
                      <button 
                        onClick={manuallyDisableFirebase}
                        className="px-4 py-2 bg-red-100 text-red-700 rounded-lg text-xs font-bold whitespace-nowrap hover:bg-red-200 transition-colors"
                      >
                        Disable Sync (Go Offline)
                      </button>
                    )}
                  </div>
                  
                  <div className="p-4 bg-slate-50 rounded-xl border border-slate-100">
                    <label className="block text-sm font-bold text-slate-700 mb-2">Google Sheets Web App URL</label>
                    <div className="flex gap-2">
                      <input 
                        type="text" 
                        value={localSheetUrl}
                        onChange={(e) => setLocalSheetUrl(e.target.value)}
                        placeholder="https://script.google.com/macros/s/.../exec"
                        className="flex-1 px-4 py-2 rounded-lg border border-slate-200 focus:ring-2 focus:ring-red-500 outline-none transition-all"
                      />
                      <button 
                        onClick={() => {
                          setGoogleSheetUrl(localSheetUrl);
                          localStorage.setItem('tkd_sheet_url', localSheetUrl);
                          // Also persist URL prefix to current event
                          if (currentEventId && events.length > 0) {
                            const updated = events.map(e => e.id === currentEventId ? { ...e, sheetUrl: localSheetUrl } : e);
                            setEvents(updated);
                            localStorage.setItem('tkd_events_v3', JSON.stringify(updated));
                          }
                          setIsSheetSaved(true);
                          setTimeout(() => setIsSheetSaved(false), 2000);
                        }}
                        className={cn(
                          "px-4 py-2 rounded-lg font-bold text-sm transition-all",
                          isSheetSaved ? "bg-green-600 text-white" : "bg-slate-900 text-white"
                        )}
                      >
                        {isSheetSaved ? "Saved!" : "Save URL"}
                      </button>
                    </div>
                    <p className="text-[10px] text-slate-500 mt-2">
                      Deploy a Google Apps Script as a Web App to receive match data.
                    </p>
                  </div>

                  <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-slate-700">Number of Judges (Current Championship)</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Sets the default Poomsae judge panel count (3, 5, or 7 Judges) used across all rings and judge devices.
                      </p>
                    </div>
                    <div className="inline-flex bg-white p-1 rounded-xl border border-slate-200 shadow-sm shrink-0">
                      {([3, 5, 7] as const).map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => setPoomsaeJudgeCount(cnt)}
                          className={cn(
                            "px-3.5 py-1.5 rounded-lg text-xs font-black uppercase transition-all cursor-pointer",
                            poomsaeJudgeCount === cnt
                              ? "bg-slate-900 text-white shadow-sm"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          {cnt} Judges
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Ring Naming Mode</p>
                        <p className="text-[10px] text-slate-500">Numbers vs Alphabets</p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-lg">
                        <button 
                          onClick={() => setRingNamingMode('number')}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            ringNamingMode === 'number' ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          1, 2, 3
                        </button>
                        <button 
                          onClick={() => setRingNamingMode('alphabet')}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            ringNamingMode === 'alphabet' ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          A, B, C
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Bout Numbering Method</p>
                        <p className="text-[10px] text-slate-500">1001 vs A01</p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-lg">
                        <button 
                          onClick={() => setBoutNumberingMode('numeric')}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            boutNumberingMode === 'numeric' ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          1001
                        </button>
                        <button 
                          onClick={() => setBoutNumberingMode('alphanumeric')}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            boutNumberingMode === 'alphanumeric' ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          A01
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Public View Total Bouts</p>
                        <p className="text-[10px] text-slate-500">Show total bouts (e.g., 1/10)</p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-lg">
                        <button 
                          onClick={() => setShowTotalBoutsPublic(true)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            showTotalBoutsPublic ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Show
                        </button>
                        <button 
                          onClick={() => setShowTotalBoutsPublic(false)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            !showTotalBoutsPublic ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Hide
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Display Filters</p>
                        <p className="text-[10px] text-slate-500">Show only rings with active bouts</p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-lg">
                        <button 
                          onClick={() => setShowOnlyActiveRings(false)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            !showOnlyActiveRings ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          All Rings
                        </button>
                        <button 
                          onClick={() => setShowOnlyActiveRings(true)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            showOnlyActiveRings ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Active Only
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Public View Layout</p>
                        <p className="text-[10px] text-slate-500">Default vs Live Points</p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-lg">
                        <button 
                          onClick={() => setPublicViewLayout('standard')}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            publicViewLayout === 'standard' ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Standard
                        </button>
                        <button 
                          onClick={() => setPublicViewLayout('point')}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            publicViewLayout === 'point' ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Points
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-slate-700 font-sans">Public View Event / Day</p>
                        <p className="text-[10px] text-slate-500 font-sans">Choose which tournament day or event is displayed live on public screens</p>
                      </div>
                      <select
                        value={publicEventId}
                        onChange={(e) => setPublicEventId(e.target.value)}
                        className="px-4 py-2 bg-white rounded-xl text-[10px] md:text-xs font-black text-slate-600 border border-slate-200 uppercase tracking-widest focus:ring-2 focus:ring-red-500 outline-none w-full sm:w-auto min-w-[200px] cursor-pointer"
                      >
                        <option value="active">Active Operator Event</option>
                        {events.map((e, i) => (
                          <option key={`${e.id}-${i}`} value={e.id}>{e.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-slate-700 font-sans">Number of Visible Rings</p>
                        <p className="text-[10px] text-slate-500 font-sans">Choose how many rings are visible across all views (1 to 12)</p>
                      </div>
                      <select
                        value={visibleRingsCount}
                        onChange={(e) => setVisibleRingsCount(Number(e.target.value))}
                        className="px-4 py-2 bg-white rounded-xl text-[10px] md:text-xs font-black text-slate-600 border border-slate-200 focus:ring-2 focus:ring-red-500 outline-none w-full sm:w-auto min-w-[200px] cursor-pointer"
                      >
                        {Array.from({ length: 12 }, (_, i) => i + 1).map((num) => (
                          <option key={num} value={num}>
                            {num} {num === 1 ? 'Ring' : 'Rings'} (1 - {ringNamingMode === 'alphabet' ? String.fromCharCode(64 + num) : num})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-slate-700 font-sans">Slide Change Interval</p>
                        <p className="text-[10px] text-slate-500 font-sans">How many seconds before auto-sliding in Standby/Points/Onsite views</p>
                      </div>
                      <select
                        value={slideInterval}
                        onChange={(e) => setSlideInterval(Number(e.target.value))}
                        className="px-4 py-2 bg-white rounded-xl text-[10px] md:text-xs font-black text-slate-600 border border-slate-200 focus:ring-2 focus:ring-red-500 outline-none w-full sm:w-auto min-w-[200px] cursor-pointer"
                      >
                        {[5, 10, 15, 20, 30, 45, 60].map((num) => (
                          <option key={num} value={num}>
                            {num} seconds
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Empty Ring View</p>
                        <p className="text-[10px] text-slate-500">How to display rings without active bouts</p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-lg">
                        <button 
                          onClick={() => setShowEmptyBoutAsInactive(false)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            !showEmptyBoutAsInactive ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Blurred View
                        </button>
                        <button 
                          onClick={() => setShowEmptyBoutAsInactive(true)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            showEmptyBoutAsInactive ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Inactive View
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Ring Control Layout</p>
                        <p className="text-[10px] text-slate-500">Choose the layout of the ring control panel</p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-lg">
                        <button 
                          onClick={() => setRingControlLayout('winner')}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            ringControlLayout === 'winner' ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Winner Only
                        </button>
                        <button 
                          onClick={() => setRingControlLayout('point')}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            ringControlLayout === 'point' ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Points Layout
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Public View Standby Queue</p>
                        <p className="text-[10px] text-slate-500">Show next bouts in public dashboard</p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-lg">
                        <button 
                          onClick={() => setShowPublicStandbyQueue(true)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            showPublicStandbyQueue ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Show
                        </button>
                        <button 
                          onClick={() => setShowPublicStandbyQueue(false)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            !showPublicStandbyQueue ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Hide
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Public View Standby Queue Quantity</p>
                        <p className="text-[10px] text-slate-500">Set how many upcoming bouts or players are shown in the public standby queue</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={publicStandbyQueueCount >= 999 ? 'all' : publicStandbyQueueCount}
                          onChange={(e) => {
                            const val = e.target.value === 'all' ? 999 : parseInt(e.target.value, 10);
                            setPublicStandbyQueueCount(val);
                          }}
                          className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-800 shadow-sm outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                        >
                          {[1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20].map(n => (
                            <option key={n} value={n}>{n} Bout{n > 1 ? 's' : ''} ({n * 2} Players)</option>
                          ))}
                          <option value="all">All Available Bouts</option>
                        </select>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Poomsae Standby Queue Quantity</p>
                        <p className="text-[10px] text-slate-500">Set upcoming player count specifically for Poomsae courts in public view</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={publicStandbyQueuePoomsaeCount >= 999 ? 'all' : publicStandbyQueuePoomsaeCount}
                          onChange={(e) => {
                            const val = e.target.value === 'all' ? 999 : parseInt(e.target.value, 10);
                            setPublicStandbyQueuePoomsaeCount(val);
                          }}
                          className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-800 shadow-sm outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                        >
                          {[2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 16, 20].map(n => (
                            <option key={n} value={n}>{n} Players / Bouts</option>
                          ))}
                          <option value="all">All Available Players</option>
                        </select>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Bottom Box (Sponsor Zone)</p>
                        <p className="text-[10px] text-slate-500">Show or hide the bottom sponsor and message box in public views</p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-lg">
                        <button 
                          onClick={() => setShowSponsorFooter(true)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            showSponsorFooter ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Show
                        </button>
                        <button 
                          onClick={() => setShowSponsorFooter(false)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            !showSponsorFooter ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Hide
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Competitor Flags & Team Logos</p>
                        <p className="text-[10px] text-slate-500">Show or hide player state/national flags and team logos across all views</p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-lg">
                        <button 
                          onClick={() => setShowPlayerLogos(true)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            showPlayerLogos ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Show
                        </button>
                        <button 
                          onClick={() => setShowPlayerLogos(false)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            !showPlayerLogos ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Hide
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Ring View Inspection Warning</p>
                        <p className="text-[10px] text-slate-500">Show pop-up warning in ring controls if competitor has not passed inspection</p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-lg">
                        <button 
                          onClick={() => setShowInspectionPopupSetting(true)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            showInspectionPopupSetting ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Enable
                        </button>
                        <button 
                          onClick={() => setShowInspectionPopupSetting(false)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            !showInspectionPopupSetting ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Disable
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Result Submission Confirmation</p>
                        <p className="text-[10px] text-slate-500">Require conformation pop-up when submitting a match winner result</p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-lg">
                        <button 
                          onClick={() => setConfirmResultSubmission(true)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            confirmResultSubmission ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Enable
                        </button>
                        <button 
                          onClick={() => setConfirmResultSubmission(false)}
                          className={cn(
                            "px-3 py-1 text-[10px] font-bold rounded-md transition-all",
                            !confirmResultSubmission ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                          )}
                        >
                          Disable
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-slate-700 font-sans">Winner Display Duration</p>
                        <p className="text-[10px] text-slate-500 font-sans">Set how many seconds to show the winner pop-up window after confirming a match winner</p>
                      </div>
                      <select
                        value={winnerDisplaySeconds}
                        onChange={(e) => setWinnerDisplaySeconds(Number(e.target.value))}
                        className="px-4 py-2 bg-white rounded-xl text-[10px] md:text-xs font-black text-slate-600 border border-slate-200 focus:ring-2 focus:ring-red-500 outline-none w-full sm:w-auto min-w-[200px] cursor-pointer"
                      >
                        <option value={0}>Off (Do Not Show)</option>
                        {[2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 30].map((sec) => (
                          <option key={sec} value={sec}>
                            {sec} seconds
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col gap-3 col-span-1 md:col-span-2">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-bold text-slate-700 font-sans flex items-center gap-2">
                            <Clock size={15} className="text-red-600" />
                            Poomsae / Match Timer Duration
                          </p>
                          <p className="text-[10px] text-slate-500 font-sans">
                            Set default countdown timing displayed on Poomsae Screen View and controlled by Ring Start/Stop buttons
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-sm sm:text-base font-black text-slate-900 bg-white px-3 py-1.5 rounded-xl border border-slate-200 tabular-nums">
                            {formatTimerMMSS(matchTimerSeconds)}
                          </span>
                          <div className="flex items-center gap-1 bg-white px-2.5 py-1.5 rounded-xl border border-slate-200">
                            <input
                              type="number"
                              min={0}
                              max={59}
                              aria-label="Timer Minutes"
                              value={Math.floor(matchTimerSeconds / 60)}
                              onChange={(e) => {
                                const mins = Math.max(0, Math.min(59, Number(e.target.value) || 0));
                                const secs = matchTimerSeconds % 60;
                                handleUpdateMatchTimerSetting(mins * 60 + secs);
                              }}
                              className="w-11 text-center font-black text-xs sm:text-sm text-slate-800 outline-none bg-transparent"
                            />
                            <span className="text-[10px] font-black text-slate-400 uppercase">min</span>
                            <span className="text-slate-300 font-black">:</span>
                            <input
                              type="number"
                              min={0}
                              max={59}
                              aria-label="Timer Seconds"
                              value={matchTimerSeconds % 60}
                              onChange={(e) => {
                                const secs = Math.max(0, Math.min(59, Number(e.target.value) || 0));
                                const mins = Math.floor(matchTimerSeconds / 60);
                                handleUpdateMatchTimerSetting(mins * 60 + secs);
                              }}
                              className="w-11 text-center font-black text-xs sm:text-sm text-slate-800 outline-none bg-transparent"
                            />
                            <span className="text-[10px] font-black text-slate-400 uppercase">sec</span>
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider mr-1">Quick Presets:</span>
                        {[30, 60, 90, 120, 150, 180, 300].map((presetSec) => (
                          <button
                            key={presetSec}
                            type="button"
                            onClick={() => handleUpdateMatchTimerSetting(presetSec)}
                            className={cn(
                              "px-2.5 py-1 rounded-lg text-[10px] font-black transition-all border cursor-pointer",
                              matchTimerSeconds === presetSec
                                ? "bg-red-600 text-white border-red-600 shadow-sm"
                                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-100"
                            )}
                          >
                            {formatTimerMMSS(presetSec)}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 col-span-1 md:col-span-2">
                      <div>
                        <p className="text-sm font-bold text-slate-700 font-sans flex items-center gap-2">
                          <Users2 size={15} className="text-red-600" />
                          Poomsae Screen 2 — Judges Panel Count
                        </p>
                        <p className="text-[10px] text-slate-500 font-sans">
                          3 Judges (Avg all 3) · 5 Judges (Drop 1 high &amp; 1 low, avg 3) · 7 Judges (Drop 1 high &amp; 1 low, avg 5)
                        </p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-xl shrink-0">
                        {([3, 5, 7] as const).map((cnt) => (
                          <button
                            key={cnt}
                            type="button"
                            onClick={() => setPoomsaeJudgeCount(cnt)}
                            className={cn(
                              "px-3.5 py-1.5 text-xs font-black rounded-lg transition-all cursor-pointer whitespace-nowrap",
                              poomsaeJudgeCount === cnt
                                ? "bg-slate-900 text-white shadow-sm"
                                : "text-slate-600 hover:text-slate-900"
                            )}
                          >
                            {cnt} Judges
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 col-span-1 md:col-span-2">
                      <div>
                        <p className="text-sm font-bold text-slate-700 font-sans flex items-center gap-2">
                          <Monitor size={15} className="text-red-600" />
                          Poomsae Screen 2 — Referee &amp; Judge Score Breakdown
                        </p>
                        <p className="text-[10px] text-slate-500 font-sans">
                          Show or hide the Referee and Judge 1–N accuracy &amp; presentation score table below Final Score
                        </p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-xl shrink-0">
                        <button
                          type="button"
                          onClick={() => setShowPoomsaeJudgeBreakdown(true)}
                          className={cn(
                            "px-4 py-1.5 text-xs font-black rounded-lg transition-all cursor-pointer",
                            showPoomsaeJudgeBreakdown
                              ? "bg-white text-slate-900 shadow-sm"
                              : "text-slate-500 hover:text-slate-800"
                          )}
                        >
                          Show
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowPoomsaeJudgeBreakdown(false)}
                          className={cn(
                            "px-4 py-1.5 text-xs font-black rounded-lg transition-all cursor-pointer",
                            !showPoomsaeJudgeBreakdown
                              ? "bg-white text-slate-900 shadow-sm"
                              : "text-slate-500 hover:text-slate-800"
                          )}
                        >
                          Hide
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 col-span-1 md:col-span-2">
                      <div>
                        <p className="text-sm font-bold text-slate-700 font-sans flex items-center gap-2">
                          <Clock size={15} className="text-red-600" />
                          Poomsae Screen 2 — Referee &amp; Judge Point Display Timing
                        </p>
                        <p className="text-[10px] text-slate-500 font-sans">
                          Choose whether points show one by one as each judge submits, or wait until the Referee &amp; all Judges have entered
                        </p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-xl shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setPoomsaeJudgeRevealMode('one_by_one');
                            setRingPoomsaeTargets((prev) => {
                              if (!prev) return prev;
                              const next = { ...prev };
                              Object.keys(next).forEach((k) => {
                                const rNum = Number(k);
                                if (next[rNum]) {
                                  next[rNum] = { ...next[rNum], judgeRevealMode: 'one_by_one', updatedAt: Date.now() };
                                }
                              });
                              return next;
                            });
                          }}
                          className={cn(
                            "px-3.5 py-1.5 text-xs font-black rounded-lg transition-all cursor-pointer whitespace-nowrap",
                            poomsaeJudgeRevealMode === 'one_by_one'
                              ? "bg-white text-slate-900 shadow-sm"
                              : "text-slate-500 hover:text-slate-800"
                          )}
                        >
                          One by One
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPoomsaeJudgeRevealMode('all_submitted');
                            setRingPoomsaeTargets((prev) => {
                              if (!prev) return prev;
                              const next = { ...prev };
                              Object.keys(next).forEach((k) => {
                                const rNum = Number(k);
                                if (next[rNum]) {
                                  next[rNum] = { ...next[rNum], judgeRevealMode: 'all_submitted', updatedAt: Date.now() };
                                }
                              });
                              return next;
                            });
                          }}
                          className={cn(
                            "px-3.5 py-1.5 text-xs font-black rounded-lg transition-all cursor-pointer whitespace-nowrap",
                            poomsaeJudgeRevealMode === 'all_submitted'
                              ? "bg-white text-slate-900 shadow-sm"
                              : "text-slate-500 hover:text-slate-800"
                          )}
                        >
                          After All Enter
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 col-span-1 md:col-span-2">
                      <div>
                        <p className="text-sm font-bold text-slate-700 font-sans flex items-center gap-2">
                          <Trophy size={15} className="text-red-600" />
                          Poomsae Scoring — 1 Poomsae or 2 Poomsae
                        </p>
                        <p className="text-[10px] text-slate-500 font-sans">
                          Choose whether final score is for 1 Poomsae (out of 10.00) or 2 Poomsae accumulated (P1 + P2 out of 20.00)
                        </p>
                      </div>
                      <div className="flex bg-slate-200 p-1 rounded-xl shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setPoomsaeScoringCount(1);
                            setRingPoomsaeTargets((prev) => {
                              if (!prev) return prev;
                              const next = { ...prev };
                              Object.keys(next).forEach((k) => {
                                const rNum = Number(k);
                                if (next[rNum]) {
                                  next[rNum] = { ...next[rNum], poomsaeCount: 1, activePoomsae: 1, updatedAt: Date.now() };
                                }
                              });
                              return next;
                            });
                          }}
                          className={cn(
                            "px-3.5 py-1.5 text-xs font-black rounded-lg transition-all cursor-pointer whitespace-nowrap",
                            poomsaeScoringCount === 1
                              ? "bg-white text-slate-900 shadow-sm"
                              : "text-slate-500 hover:text-slate-800"
                          )}
                        >
                          1 Poomsae
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPoomsaeScoringCount(2);
                            setRingPoomsaeTargets((prev) => {
                              if (!prev) return prev;
                              const next = { ...prev };
                              Object.keys(next).forEach((k) => {
                                const rNum = Number(k);
                                if (next[rNum]) {
                                  next[rNum] = { ...next[rNum], poomsaeCount: 2, updatedAt: Date.now() };
                                }
                              });
                              return next;
                            });
                          }}
                          className={cn(
                            "px-3.5 py-1.5 text-xs font-black rounded-lg transition-all cursor-pointer whitespace-nowrap",
                            poomsaeScoringCount === 2
                              ? "bg-white text-slate-900 shadow-sm"
                              : "text-slate-500 hover:text-slate-800"
                          )}
                        >
                          2 Poomsae (Accumulate)
                        </button>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 col-span-1 md:col-span-2">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Big LED Screen Font Sizing</p>
                        <p className="text-[10px] text-slate-500">Adjust active court athlete name, club name, and standby player font scaling across all LED boards and public views</p>
                      </div>
                      <AdminFontSizeControls
                        activeNameFontScale={activeNameFontScale}
                        setActiveNameFontScale={setActiveNameFontScale}
                        activeClubFontScale={activeClubFontScale}
                        setActiveClubFontScale={setActiveClubFontScale}
                        activeBoutFontScale={activeBoutFontScale}
                        setActiveBoutFontScale={setActiveBoutFontScale}
                        standbyNameFontScale={standbyNameFontScale}
                        setStandbyNameFontScale={setStandbyNameFontScale}
                        standbyClubFontScale={standbyClubFontScale}
                        setStandbyClubFontScale={setStandbyClubFontScale}
                        standbyBoutFontScale={standbyBoutFontScale}
                        setStandbyBoutFontScale={setStandbyBoutFontScale}
                        dark={false}
                      />
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">PDPA Privacy Mode</p>
                        <p className="text-[10px] text-slate-500">Global override for minors</p>
                      </div>
                      <div className="w-12 h-6 bg-red-600 rounded-full relative cursor-pointer">
                        <div className="absolute right-1 top-1 w-4 h-4 bg-white rounded-full" />
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-700">Multilingual Engine</p>
                        <p className="text-[10px] text-slate-500">English & Bahasa Melayu</p>
                      </div>
                      <CheckCircle2 className="text-green-500" size={20} />
                    </div>
                  </div>
                </div>
              </div>

              <DataUpdater setCategories={setCategories} setClubs={setClubs} />

              <EventManagement 
                events={events}
                onAdd={handleAddEvent}
                onDelete={handleDeleteEvent}
                onUpdate={handleUpdateEvent}
              />

              <UserManagement 
                accounts={accounts} 
                onAdd={handleAddAccount} 
                onDelete={handleDeleteAccount} 
                onEditPassword={handleEditPassword}
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <IntegrationCard 
                  title="Billplz" 
                  description="Malaysian Payment Gateway" 
                  icon={<CreditCard className="text-blue-600" />}
                />
                <IntegrationCard 
                  title="WhatsApp API" 
                  description="Coach Notifications" 
                  icon={<Bell className="text-green-600" />}
                />
              </div>

              <SponsorFooterBox isAdmin={true} />
            </div>
          )}
        </div>
      </main>

      {pendingWinnerSelection && (() => {
        const { ringNumber, boutNumber, winner, winType } = pendingWinnerSelection;
        const ring = rings.find(r => r.ringNumber === ringNumber);
        const currentBout = ring?.currentBout;
        
        let winnerName = '';
        let winnerColor = '';
        let winnerClass = '';
        let iconClass = 'bg-red-50 text-red-600';
        let btnColorClass = 'bg-red-600 hover:bg-red-700';
        
        if (winner === 'Blue') {
          winnerName = currentBout?.blue_name || 'Blue Competitor';
          winnerColor = 'Blue Corner';
          winnerClass = 'text-blue-600 bg-blue-50 border-blue-200';
          iconClass = 'bg-blue-50 text-blue-600';
          btnColorClass = 'bg-blue-600 hover:bg-blue-700';
        } else if (winner === 'Red') {
          winnerName = currentBout?.red_name || 'Red Competitor';
          winnerColor = 'Red Corner';
          winnerClass = 'text-red-500 bg-red-50 border-red-200';
          iconClass = 'bg-red-50 text-red-600';
          btnColorClass = 'bg-red-600 hover:bg-red-700';
        } else if (winner === 'No Winner') {
          winnerName = 'NO WINNER (BOTH DID NOT SHOW UP)';
          winnerColor = `Double ${winType || 'WDR'} — Next Round Slot: BYE`;
          winnerClass = 'text-amber-700 bg-amber-50 border-amber-200';
          iconClass = 'bg-amber-50 text-amber-600';
          btnColorClass = 'bg-amber-600 hover:bg-amber-700';
        } else {
          winnerName = 'Completed / Tie';
          winnerColor = 'Completed';
          winnerClass = 'text-slate-600 bg-slate-50 border-slate-200';
          iconClass = 'bg-slate-50 text-slate-600';
          btnColorClass = 'bg-slate-600 hover:bg-slate-700';
        }

        const ringLabel = ringNamingMode === 'alphabet' ? String.fromCharCode(64 + ringNumber) : `Ring ${ringNumber}`;

        return (
          <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl border border-slate-200 space-y-5 text-slate-800"
            >
              <div className="flex items-start gap-4">
                <div className={`p-3 rounded-xl ${iconClass}`}>
                  <AlertCircle size={24} />
                </div>
                <div className="flex-1 space-y-1">
                  <h3 className="text-lg font-bold text-slate-900">Confirm Winner Result</h3>
                  <p className="text-xs text-slate-500">
                    Are you sure you want to finalize this match and submit the result?
                  </p>
                </div>
              </div>

              <div className="bg-slate-50 rounded-xl p-4 border border-slate-100 space-y-3 text-sm">
                <div className="flex justify-between items-center text-xs text-slate-500 border-b border-dashed border-slate-200 pb-2">
                  <span className="font-semibold uppercase tracking-wider">{ringLabel}</span>
                  <span className="font-bold">Bout {boutNumber}</span>
                </div>
                
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-slate-400">CATEGORY</p>
                  <p className="font-bold text-slate-800">{currentBout?.category || 'General Class'}</p>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <span className="text-[10px] font-bold text-blue-500">BLUE</span>
                    <p className="font-bold truncate text-slate-700">{currentBout?.blue_name || '-'}</p>
                    <span className="text-[10px] text-slate-400">{currentBout?.blue_club || ''}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] font-bold text-red-500">RED</span>
                    <p className="font-bold truncate text-slate-700">{currentBout?.red_name || '-'}</p>
                    <span className="text-[10px] text-slate-400">{currentBout?.red_club || ''}</span>
                  </div>
                </div>

                <div className={`mt-2 p-3 rounded-lg border flex flex-col items-center justify-center text-center ${winnerClass}`}>
                  <span className="text-[10px] font-bold tracking-widest uppercase opacity-75">WINNER TO BE SENT</span>
                  <p className="text-base font-black uppercase mt-1">{winnerName}</p>
                  <p className="text-xs font-bold opacity-80">({winnerColor})</p>
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPendingWinnerSelection(null)}
                  className="flex-1 px-4 py-2.5 border border-slate-200 text-slate-700 hover:bg-slate-50 rounded-xl font-bold text-sm transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    executeWinnerSelect(ringNumber, boutNumber, winner, winType);
                    setPendingWinnerSelection(null);
                  }}
                  className={`flex-1 px-4 py-2.5 text-white rounded-xl font-bold text-sm shadow-sm transition-colors ${btnColorClass}`}
                >
                  Confirm & Submit
                </button>
              </div>
            </motion.div>
          </div>
        );
      })()}

      {confirmedWinnerPopup && activeTab !== 'poomsae_screen' && activeTab !== 'poomsae_screen_2' && (() => {
        const isRedWinner = confirmedWinnerPopup.winnerSide === 'Red';
        const isCompletedResult = confirmedWinnerPopup.winnerSide === 'Completed';
        const isNoWinnerResult = confirmedWinnerPopup.winnerSide === 'No Winner';
        const popupRingLabel = ringNamingMode === 'alphabet'
          ? String.fromCharCode(64 + confirmedWinnerPopup.ringNumber)
          : String(confirmedWinnerPopup.ringNumber);
        const popupBoutLabel = formatBoutNumber(confirmedWinnerPopup.ringNumber, confirmedWinnerPopup.boutNumber, boutNumberingMode);
        const winnerLogoDirect = isRedWinner
          ? confirmedWinnerPopup.redLogo
          : confirmedWinnerPopup.blueLogo;

        return (
          <div className="fixed inset-0 z-[260] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className={cn(
                'relative w-full max-w-2xl rounded-3xl border-2 p-6 sm:p-10 text-center text-white overflow-hidden shadow-[0_25px_90px_rgba(0,0,0,0.8)]',
                isNoWinnerResult
                  ? 'bg-gradient-to-b from-slate-700 via-slate-800 to-slate-950 border-amber-300/80 shadow-[0_0_60px_rgba(245,158,11,0.45)]'
                  : isRedWinner
                    ? 'bg-gradient-to-b from-[#ef4444] via-[#dc2626] to-[#7f1d1d] border-red-300/80 shadow-[0_0_60px_rgba(239,68,68,0.55)]'
                    : isCompletedResult
                      ? 'bg-gradient-to-b from-[#059669] via-[#047857] to-[#064e3b] border-emerald-300/80 shadow-[0_0_60px_rgba(16,185,129,0.55)]'
                      : 'bg-gradient-to-b from-[#0284c7] via-[#1d4ed8] to-[#1e3a8a] border-cyan-300/80 shadow-[0_0_60px_rgba(56,189,248,0.55)]'
              )}
            >
              <button
                type="button"
                onClick={() => setConfirmedWinnerPopup(null)}
                className="absolute top-3 right-3 p-2 rounded-xl bg-black/25 hover:bg-black/45 text-white/80 hover:text-white transition-colors cursor-pointer"
                title="Close"
              >
                <X size={18} />
              </button>

              <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-white/90 mb-4">
                <span>Ring {popupRingLabel}</span>
                <span aria-hidden="true">•</span>
                <span>Bout {popupBoutLabel}</span>
                {confirmedWinnerPopup.winType && (
                  <>
                    <span aria-hidden="true">•</span>
                    <span>{confirmedWinnerPopup.winType}</span>
                  </>
                )}
              </div>

              {confirmedWinnerPopup.category && (
                <p className="text-xs sm:text-sm font-bold uppercase tracking-wider text-white/85 mb-5 break-words whitespace-normal leading-snug">
                  {confirmedWinnerPopup.category}
                </p>
              )}

              <div className="flex flex-col items-center justify-center gap-4 my-2">
                {!isNoWinnerResult && (
                  <div className="flex items-center justify-center gap-3">
                    <PlayerLogoBadge
                      club={confirmedWinnerPopup.winnerClub}
                      name={confirmedWinnerPopup.winnerName}
                      customLogos={teamLogos}
                      directLogo={winnerLogoDirect}
                      size="xl"
                      showOverride={true}
                    />
                    <Trophy className="w-10 h-10 sm:w-12 sm:h-12 text-amber-300 drop-shadow-lg" />
                  </div>
                )}

                <div>
                  <p className="text-xs font-black uppercase tracking-[0.25em] text-amber-200 mb-1">
                    {isNoWinnerResult
                      ? 'Double No-Show'
                      : isCompletedResult
                        ? 'Match Completed'
                        : `${confirmedWinnerPopup.winnerSide} Winner`}
                  </p>
                  <h2 className="text-3xl sm:text-5xl font-black italic uppercase tracking-wide text-white drop-shadow-[0_4px_14px_rgba(0,0,0,0.6)] break-words leading-tight">
                    {isNoWinnerResult
                      ? 'NO WINNER'
                      : confirmedWinnerPopup.privacyMode
                        ? '---'
                        : `${confirmedWinnerPopup.winnerName}${isCompletedResult ? ' COMPLETE' : ' WIN'}`}
                  </h2>
                  {isNoWinnerResult ? (
                    <p className="mt-2 text-sm sm:text-base font-extrabold uppercase tracking-widest text-amber-200 drop-shadow">
                      Next Round Slot Set to BYE
                    </p>
                  ) : confirmedWinnerPopup.winnerClub ? (
                    <p className="mt-2 text-base sm:text-xl font-extrabold uppercase tracking-widest text-amber-200 drop-shadow">
                      {confirmedWinnerPopup.winnerClub}
                    </p>
                  ) : null}
                </div>
              </div>

              <p className="mt-6 text-[11px] font-bold uppercase tracking-widest text-white/80">
                Auto-closing in {winnerPopupSecondsLeft}s
              </p>

              {/* Configurable Countdown Bar */}
              <div className="absolute bottom-0 left-0 right-0 h-2 bg-black/30">
                <div
                  className="h-full bg-white/95 transition-all ease-linear"
                  style={{
                    width: winnerPopupProgressStarted ? '0%' : '100%',
                    transitionDuration: `${Math.max(1, Number(winnerDisplaySeconds) || 5) * 1000}ms`
                  }}
                />
              </div>
            </motion.div>
          </div>
        );
      })()}

      {showNewBoutModal && (
        <NewBoutModal 
          onClose={() => {
            setShowNewBoutModal(false);
            setNewBoutInitialRing(undefined);
          }}
          onSubmit={(ringNumber, data) => handleNewBoutSubmit(ringNumber, data)}
          categories={categories}
          clubs={clubs}
          rings={currentRings}
          queue={currentBoutQueue}
          user={user}
          initialRing={newBoutInitialRing}
          currentEventId={currentEventId}
          events={events}
          isSyncing={isSyncing}
          boutNumberingMode={boutNumberingMode}
          matchHistory={matchHistory}
        />
      )}


      {showEditResultModal && (
        <EditResultModal
          onClose={() => setShowEditResultModal(false)}
          onSubmit={(ringNumber, boutNumber, winner) => {
            // Find names for winner propagation
            let winName: string = winner;
            let winClub = '';
            let cat = '';
            
            const normalized = normalizeBoutNumber(boutNumber);
            let found: MatchData | null = null;
            const ring = rings.find(r => r.ringNumber === ringNumber);
            if (ring) {
              if (ring.currentBout && isBoutMatch(ring.currentBout.bout, normalized)) found = ring.currentBout;
              else if (ring.onDeck && isBoutMatch(ring.onDeck.bout, normalized)) found = ring.onDeck;
              else if (ring.inTheHole && isBoutMatch(ring.inTheHole.bout, normalized)) found = ring.inTheHole;
            }
            if (!found) {
              const queued = boutQueue.find(q => q.data.ring === ringNumber && isBoutMatch(q.data.bout, normalized));
              if (queued) found = queued.data;
            }
            if (!found && currentEventId) {
              const histId = `${currentEventId}_${normalized}`;
              const hist = matchHistory.find(h => h.id === histId || (h.bout === normalized && h.ring === ringNumber && h.eventId === currentEventId));
              if (hist) {
                found = {
                  ring: hist.ring || ringNumber,
                  bout: hist.bout,
                  category: hist.category || '',
                  blue_name: hist.blue_name || '',
                  blue_club: hist.blue_club || '',
                  red_name: hist.red_name || '',
                  red_club: hist.red_club || '',
                  eventId: hist.eventId,
                  privacy_mode: false
                };
              }
            }

            if (found) {
              if (winner === 'Completed') {
                winName = 'Completed';
                winClub = found.blue_club || '';
              } else {
                winName = winner === 'Blue' ? found.blue_name : found.red_name;
                winClub = winner === 'Blue' ? found.blue_club : found.red_club;
              }
              cat = found.category;
            }

            if (googleSheetUrl) {
              setIsSyncing(true);
              const targetSyncRing = found?.originalRing || ringNumber;
              const winnerClub = winner === 'Blue' ? found?.blue_club : (winner === 'Red' ? found?.red_club : '-');
              updateWinnerInGoogleSheets(
                googleSheetUrl,
                targetSyncRing,
                boutNumber,
                winName,
                getCurrentEventName(),
                winner,
                found?.blue_name,
                found?.red_name,
                found?.points,
                winnerClub,
                found?.blue_club,
                found?.red_club
              ).finally(() => setIsSyncing(false));
            }

            // Update match history
            if (currentEventId) {
              const historyItem: MatchHistoryItem = {
                id: `${currentEventId}_${normalizeBoutNumber(boutNumber)}`,
                bout: normalizeBoutNumber(boutNumber),
                category: cat,
                winner: winName,
                winnerClub: winClub,
                winnerSide: (winner === 'Blue' || winner === 'Red') ? winner : undefined,
                blue_name: found?.blue_name || '',
                blue_club: found?.blue_club || '',
                red_name: found?.red_name || '',
                red_club: found?.red_club || '',
                eventId: currentEventId,
                ring: Number(ringNumber),
                points: found?.points
              };
              
              setMatchHistory(prev => {
                const filtered = prev.filter(h => h.id !== historyItem.id);
                return [...filtered, historyItem];
              });

              // Firestore
              const toSave: any = {
                ...historyItem,
                syncedAt: serverTimestamp()
              };
              if (toSave.winnerSide === undefined) delete toSave.winnerSide;
              if (toSave.points === undefined) delete toSave.points;
              if (toSave.winnerClub === undefined) delete toSave.winnerClub;

              if (!isFirestoreQuotaExceeded) {
                setDoc(doc(db, 'matchHistory', historyItem.id), toSave).catch(err => {
                  console.error("Error updating history:", err);
                  if (err.code === 'resource-exhausted' || err.message?.toLowerCase().includes('quota')) {
                    handleGlobalQuotaTrigger();
                  }
                });
              }

              // Advancement
              checkAndGenerateNextBout(boutNumber, winName, winClub, cat);
            }
          }}
          rings={currentRings}
          queue={currentBoutQueue}
          user={user}
          boutNumberingMode={boutNumberingMode}
          events={events}
          currentEventId={currentEventId}
          matchHistory={matchHistory}
        />
      )}

      {showEditBoutDetailsModal && (
        <EditBoutDetailsModal
          onClose={() => setShowEditBoutDetailsModal(false)}
          rings={currentRings}
          queue={currentBoutQueue}
          user={user}
          boutNumberingMode={boutNumberingMode}
          events={events}
          currentEventId={currentEventId}
          matchHistory={matchHistory}
          onSubmit={(ringNumber, boutNumber, updates) => {
            // Check if bout already exists in rings or queue
            let exists = false;
            rings.forEach(r => {
              if (r.ringNumber === ringNumber) {
                if (r.currentBout && isBoutMatch(r.currentBout.bout, boutNumber)) exists = true;
                if (r.onDeck && isBoutMatch(r.onDeck.bout, boutNumber)) exists = true;
                if (r.inTheHole && isBoutMatch(r.inTheHole.bout, boutNumber)) exists = true;
              }
            });
            if (!exists) {
              const inQ = boutQueue.some(q => q.data.ring === ringNumber && isBoutMatch(q.data.bout, boutNumber));
              if (inQ) exists = true;
            }
            if (!exists && currentEventId) {
              const histId = `${currentEventId}_${normalizeBoutNumber(boutNumber)}`;
              const inHist = matchHistory.some(h => h.id === histId || (h.bout === normalizeBoutNumber(boutNumber) && h.ring === ringNumber && h.eventId === currentEventId));
              if (inHist) exists = true;
            }

            if (!exists) {
              // Creating a brand new bout!
              const targetNormalizedBout = normalizeBoutWithRing(boutNumber, ringNumber);
              const newMatchData: MatchData = {
                ring: ringNumber,
                bout: targetNormalizedBout,
                blue_name: updates.blue_name?.toUpperCase() || '',
                blue_club: updates.blue_club?.toUpperCase() || '',
                red_name: updates.red_name?.toUpperCase() || '',
                red_club: updates.red_club?.toUpperCase() || '',
                category: updates.category?.toUpperCase() || '',
                eventId: currentEventId || null,
                isManuallyEdited: true,
                privacy_mode: false,
                allowCompleted: true
              };
              
              if (newMatchData.category && !categories.includes(newMatchData.category)) {
                setCategories(prev => [...prev, newMatchData.category]);
              }
              if (newMatchData.blue_club && !clubs.includes(newMatchData.blue_club)) {
                setClubs(prev => [...prev, newMatchData.blue_club]);
              }
              if (newMatchData.red_club && !clubs.includes(newMatchData.red_club)) {
                setClubs(prev => [...prev, newMatchData.red_club]);
              }
              
              const queueItem = { 
                id: Math.random().toString(36).substr(2, 9), 
                data: newMatchData 
              };
              
              setBoutQueue(prev => [...prev, queueItem]);
              console.log("Adding non-existent bout to queue from EditBoutDetailsModal:", queueItem);

              const eventObj = events.find(e => e.id === currentEventId);
              const evName = eventObj?.name || getCurrentEventName();
              const evDate = eventObj?.eventDate || '';
              const evId = currentEventId || 'default';
              const boutNorm = normalizeBoutNumber(targetNormalizedBout);
              const overrideKey = `${evId}_${boutNorm}`;

              setAdminBoutOverrides(prev => ({
                ...prev,
                [overrideKey]: {
                  ...(prev[overrideKey] || {}),
                  id: overrideKey,
                  eventId: evId,
                  eventName: evName,
                  eventDate: evDate,
                  bout: boutNorm,
                  ring: ringNumber,
                  blue_name: newMatchData.blue_name,
                  blue_club: newMatchData.blue_club,
                  red_name: newMatchData.red_name,
                  red_club: newMatchData.red_club,
                  category: newMatchData.category,
                  isManuallyEdited: true,
                  updatedAt: Date.now()
                }
              }));

              // Sync to Google Sheets as a new bout
              if (googleSheetUrl) {
                setIsSyncing(true);
                syncToGoogleSheets(googleSheetUrl, newMatchData, getCurrentEventName())
                  .finally(() => setIsSyncing(false));
              }
            } else {
              // Record persistent override so background sync can never overwrite this edit
              const eventObj = events.find(e => e.id === currentEventId);
              const evName = eventObj?.name || getCurrentEventName();
              const evDate = eventObj?.eventDate || '';
              const evId = currentEventId || 'default';
              const boutNorm = normalizeBoutNumber(boutNumber);
              const overrideKey = `${evId}_${boutNorm}`;

              setAdminBoutOverrides(prev => {
                const existingOv = prev[overrideKey] || findBoutOverride(prev, boutNumber, evId);
                const effectiveRing = (existingOv && existingOv.isTransferred && existingOv.transferredToRing) 
                  ? existingOv.transferredToRing 
                  : ringNumber;

                return {
                  ...prev,
                  [overrideKey]: {
                    ...(existingOv || {}),
                    id: overrideKey,
                    eventId: evId,
                    eventName: evName,
                    eventDate: evDate,
                    bout: boutNorm,
                    ring: effectiveRing,
                    ...(existingOv?.isTransferred && {
                      isTransferred: true,
                      transferredToRing: effectiveRing,
                      originalRing: existingOv.originalRing
                    }),
                    blue_name: updates.blue_name?.toUpperCase() || '',
                    blue_club: updates.blue_club?.toUpperCase() || '',
                    red_name: updates.red_name?.toUpperCase() || '',
                    red_club: updates.red_club?.toUpperCase() || '',
                    category: updates.category?.toUpperCase() || '',
                    isManuallyEdited: true,
                    updatedAt: Date.now()
                  }
                };
              });

              // Update in backupData across all rings
              setBackupData(prev => {
                const next = { ...prev };
                let updatedBackup = false;
                Object.keys(next).forEach(groupKey => {
                  if (groupKey.startsWith(`${evId}_`)) {
                    const ringData = next[groupKey];
                    if (ringData && Array.isArray(ringData.matches)) {
                      const newMatches = ringData.matches.map(m => {
                        if (isBoutMatch(m.bout, boutNumber)) {
                          updatedBackup = true;
                          return {
                            ...m,
                            blue_name: updates.blue_name?.toUpperCase() || m.blue_name,
                            blue_club: updates.blue_club?.toUpperCase() || m.blue_club,
                            red_name: updates.red_name?.toUpperCase() || m.red_name,
                            red_club: updates.red_club?.toUpperCase() || m.red_club,
                            category: updates.category?.toUpperCase() || m.category,
                            isManuallyEdited: true
                          };
                        }
                        return m;
                      });
                      if (updatedBackup) {
                        next[groupKey] = { ...ringData, matches: newMatches };
                      }
                    }
                  }
                });
                if (updatedBackup) {
                  localStorage.setItem('tkd_backup_data_v3', JSON.stringify(next));
                  if (!isFirestoreQuotaExceeded) {
                    Object.keys(next).forEach(groupKey => {
                      if (groupKey.startsWith(`${evId}_`)) {
                        setDoc(doc(db, 'backup_data', groupKey), {
                          eventId: evId,
                          mappings: next[groupKey].mappings || [],
                          matches: next[groupKey].matches || [],
                          updatedAt: serverTimestamp()
                        }, { merge: true }).catch(() => {});
                      }
                    });
                  }
                }
                return next;
              });

              // Update in rings (all rings and all slots: current, onDeck, inTheHole, suspendedBouts)
              setRings(prev => prev.map(r => {
                let changed = false;
                const newRing = { ...r };

                if (r.currentBout && isBoutMatch(r.currentBout.bout, boutNumber)) {
                  newRing.currentBout = { ...r.currentBout, ...updates, isManuallyEdited: true };
                  changed = true;
                }
                if (r.onDeck && isBoutMatch(r.onDeck.bout, boutNumber)) {
                  newRing.onDeck = { ...r.onDeck, ...updates, isManuallyEdited: true };
                  changed = true;
                }
                if (r.inTheHole && isBoutMatch(r.inTheHole.bout, boutNumber)) {
                  newRing.inTheHole = { ...r.inTheHole, ...updates, isManuallyEdited: true };
                  changed = true;
                }
                if (Array.isArray(r.suspendedBouts)) {
                  const newSuspended = r.suspendedBouts.map(sb => {
                    if (isBoutMatch(sb.bout, boutNumber)) {
                      changed = true;
                      return { ...sb, ...updates, isManuallyEdited: true };
                    }
                    return sb;
                  });
                  if (changed) newRing.suspendedBouts = newSuspended;
                }

                return changed ? newRing : r;
              }));

              // Update in queue
              setBoutQueue(prev => prev.map(q => {
                if (isBoutMatch(q.data.bout, boutNumber)) {
                  return {
                    ...q,
                    data: { ...q.data, ...updates, isManuallyEdited: true }
                  };
                }
                return q;
              }));

              // Find match to determine originalRing
              let foundMatch: MatchData | null = null;
              const targetRingObj = rings.find(r => r.ringNumber === ringNumber);
              if (targetRingObj) {
                if (targetRingObj.currentBout && isBoutMatch(targetRingObj.currentBout.bout, boutNumber)) foundMatch = targetRingObj.currentBout;
                else if (targetRingObj.onDeck && isBoutMatch(targetRingObj.onDeck.bout, boutNumber)) foundMatch = targetRingObj.onDeck;
                else if (targetRingObj.inTheHole && isBoutMatch(targetRingObj.inTheHole.bout, boutNumber)) foundMatch = targetRingObj.inTheHole;
              }
              if (!foundMatch) {
                const qMatch = boutQueue.find(q => q.data.ring === ringNumber && isBoutMatch(q.data.bout, boutNumber));
                if (qMatch) foundMatch = qMatch.data;
              }
              const targetSyncRing = foundMatch?.originalRing || ringNumber;

              // Sync to Google Sheets
              if (googleSheetUrl) {
                setIsSyncing(true);
                updateBoutDetailsInGoogleSheets(
                  googleSheetUrl,
                  targetSyncRing,
                  boutNumber,
                  updates.blue_name || '',
                  updates.blue_club || '',
                  updates.red_name || '',
                  updates.red_club || '',
                  getCurrentEventName()
                ).finally(() => setIsSyncing(false));
              }
            }

            // Update match history if it already exists for this bout
            if (currentEventId) {
              const histId = `${currentEventId}_${normalizeBoutNumber(boutNumber)}`;
              const existingHist = matchHistory.find(h => h.id === histId);
              if (existingHist) {
                // Find old names to determine who was the winner
                let oldMatch: MatchData | null = null;
                const ring = rings.find(r => r.ringNumber === ringNumber);
                if (ring) {
                  if (ring.currentBout && isBoutMatch(ring.currentBout.bout, boutNumber)) oldMatch = ring.currentBout;
                  else if (ring.onDeck && isBoutMatch(ring.onDeck.bout, boutNumber)) oldMatch = ring.onDeck;
                  else if (ring.inTheHole && isBoutMatch(ring.inTheHole.bout, boutNumber)) oldMatch = ring.inTheHole;
                }
                if (!oldMatch) {
                  const q = boutQueue.find(qi => qi.data.ring === ringNumber && isBoutMatch(qi.data.bout, boutNumber));
                  if (q) oldMatch = q.data;
                }

                const side: 'Blue' | 'Red' = existingHist.winnerSide || (existingHist.winner === (oldMatch?.blue_name || existingHist.blue_name) ? 'Blue' : 'Red');
                const prevBlueName = oldMatch ? oldMatch.blue_name : (existingHist.blue_name || '');
                const prevBlueClub = oldMatch ? oldMatch.blue_club : (existingHist.blue_club || '');
                const prevRedName = oldMatch ? oldMatch.red_name : (existingHist.red_name || '');
                const prevRedClub = oldMatch ? oldMatch.red_club : (existingHist.red_club || '');

                const newBlueName = updates.blue_name !== undefined ? updates.blue_name : prevBlueName;
                const newBlueClub = updates.blue_club !== undefined ? updates.blue_club : prevBlueClub;
                const newRedName = updates.red_name !== undefined ? updates.red_name : prevRedName;
                const newRedClub = updates.red_club !== undefined ? updates.red_club : prevRedClub;

                const newWinName = side === 'Blue' ? newBlueName : newRedName;
                const newWinClub = side === 'Blue' ? newBlueClub : newRedClub;

                const updatedHistItem: MatchHistoryItem = { 
                  ...existingHist, 
                  winner: newWinName, 
                  winnerClub: newWinClub,
                  winnerSide: side,
                  blue_name: newBlueName,
                  blue_club: newBlueClub,
                  red_name: newRedName,
                  red_club: newRedClub,
                  category: updates.category !== undefined ? updates.category : (existingHist.category || ''),
                  ring: ringNumber
                };
                setMatchHistory(prev => prev.map(h => h.id === histId ? updatedHistItem : h));

                // Store to Firestore
                const toSave: any = {
                  ...updatedHistItem,
                  syncedAt: serverTimestamp()
                };
                if (toSave.winnerSide === undefined) delete toSave.winnerSide;
              if (toSave.points === undefined) delete toSave.points;
                if (toSave.winnerClub === undefined) delete toSave.winnerClub;

                if (!isFirestoreQuotaExceeded) {
                  setDoc(doc(db, 'matchHistory', histId), toSave).catch(err => {
                    console.error("Error updating history on name change:", err);
                    if (err.code === 'resource-exhausted' || err.message?.toLowerCase().includes('quota')) {
                      handleGlobalQuotaTrigger();
                    }
                  });
                }

                // RE-PROPAGATE to brackets!
                checkAndGenerateNextBout(boutNumber, newWinName, newWinClub, updates.category || oldMatch?.category || existingHist.category);
              }
            }
          }}
        />
      )}

      {!['standby', 'general', 'site_view'].includes(activeTab) && (
        <AnnouncementPopup announcement={activeAnnouncement} onClose={handleAnnouncementClose} />
      )}

      {/* Announcement Input Modal */}
      <AnimatePresence>
        {showAnnouncementInput && (
          <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-[110]">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-[2.5rem] shadow-2xl w-full max-w-lg overflow-hidden"
            >
              <div className="p-8 bg-slate-900 text-white flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 bg-red-600 rounded-2xl flex items-center justify-center shadow-lg shadow-red-900/20">
                    <Bell size={24} className="text-white" />
                  </div>
                  <div>
                    <h2 className="text-xl font-black uppercase tracking-tight italic">Broadcast Message</h2>
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mt-1">Send to all users instantly</p>
                  </div>
                </div>
                <button onClick={() => setShowAnnouncementInput(false)} className="p-2 hover:bg-white/10 rounded-xl transition-colors">
                  <X size={24} />
                </button>
              </div>
              
              {/* Tab selector */}
              <div className="flex border-b border-slate-100 bg-slate-50">
                <button
                  onClick={() => setBroadcastModalType('standard')}
                  className={cn(
                    "flex-1 py-4 text-[10px] font-black uppercase tracking-widest border-b-2 transition-all cursor-pointer",
                    broadcastModalType === 'standard'
                      ? "border-red-600 text-red-600 bg-white"
                      : "border-transparent text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                  )}
                >
                  Standard
                </button>
                <button
                  onClick={() => setBroadcastModalType('transfer')}
                  className={cn(
                    "flex-1 py-4 text-[10px] font-black uppercase tracking-widest border-b-2 transition-all cursor-pointer",
                    broadcastModalType === 'transfer'
                      ? "border-red-600 text-red-600 bg-white"
                      : "border-transparent text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                  )}
                >
                  Bout Transfer
                </button>
              </div>

              {broadcastModalType === 'standard' ? (
                <div className="p-8 space-y-6">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Target Audience</label>
                    <select
                      value={announcementTarget}
                      onChange={(e) => setAnnouncementTarget(e.target.value as 'all' | 'users')}
                      className="w-full px-6 py-4 bg-slate-50 border-2 border-slate-100 rounded-3xl text-sm font-bold text-slate-800 focus:border-red-600 focus:ring-0 outline-none transition-all"
                    >
                      <option value="all">Broadcast to All (Including Viewers)</option>
                      <option value="users">Ring Controllers Only</option>
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Announcement Text</label>
                    <textarea 
                      value={announcementText}
                      onChange={(e) => setAnnouncementText(e.target.value)}
                      placeholder="Enter your message here..."
                      className="w-full h-32 px-6 py-4 bg-slate-50 border-2 border-slate-100 rounded-3xl text-lg font-bold text-slate-800 focus:border-red-600 focus:ring-0 outline-none transition-all resize-none"
                    />
                  </div>
                  
                  <div className="flex gap-4">
                    <button 
                      onClick={() => {
                        setShowAnnouncementInput(false);
                        setBroadcastModalType('standard');
                      }}
                      className="flex-1 py-4 bg-slate-100 text-slate-600 rounded-2xl font-black uppercase tracking-widest hover:bg-slate-200 transition-all cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button 
                      onClick={handleSendAnnouncement}
                      disabled={!announcementText.trim()}
                      className="flex-2 py-4 bg-red-600 text-white rounded-2xl font-black uppercase tracking-widest hover:bg-red-700 disabled:bg-slate-200 disabled:text-slate-400 transition-all shadow-lg shadow-red-200 cursor-pointer"
                    >
                      Send Broadcast
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-8 space-y-6">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">From Ring</label>
                      <input 
                        type="text"
                        value={transferFromRing}
                        onChange={(e) => setTransferFromRing(e.target.value)}
                        placeholder="e.g. 1"
                        className="w-full px-6 py-4 bg-slate-50 border-2 border-slate-100 rounded-3xl text-base font-bold text-slate-800 focus:border-red-600 focus:ring-0 outline-none transition-all"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Transfer Ring</label>
                      <input 
                        type="text"
                        value={transferToRing}
                        onChange={(e) => setTransferToRing(e.target.value)}
                        placeholder="e.g. 2"
                        className="w-full px-6 py-4 bg-slate-50 border-2 border-slate-100 rounded-3xl text-base font-bold text-slate-800 focus:border-red-600 focus:ring-0 outline-none transition-all"
                      />
                    </div>
                  </div>
                  
                  <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Bout Number</label>
                    <input 
                      type="text"
                      value={transferBoutNumber}
                      onChange={(e) => setTransferBoutNumber(e.target.value)}
                      placeholder="e.g. A101"
                      className="w-full px-6 py-4 bg-slate-50 border-2 border-slate-100 rounded-3xl text-base font-bold text-slate-800 focus:border-red-600 focus:ring-0 outline-none transition-all"
                    />
                  </div>
                  
                  <div className="flex gap-4">
                    <button 
                      onClick={() => {
                        setShowAnnouncementInput(false);
                        setBroadcastModalType('standard');
                      }}
                      className="flex-1 py-4 bg-slate-100 text-slate-600 rounded-2xl font-black uppercase tracking-widest hover:bg-slate-200 transition-all cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button 
                      onClick={handleSendTransferBroadcast}
                      disabled={!transferFromRing.trim() || !transferToRing.trim() || !transferBoutNumber.trim()}
                      className="flex-2 py-4 bg-red-600 text-white rounded-2xl font-black uppercase tracking-widest hover:bg-red-700 disabled:bg-slate-200 disabled:text-slate-400 transition-all shadow-lg shadow-red-200 cursor-pointer"
                    >
                      Send &amp; Pin (30m)
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {showAddRingModal && (
        <AddRingModal
          onClose={() => setShowAddRingModal(false)}
          onAdd={addRing}
          existingRings={rings.filter(r => !r.isDeleted).map(r => r.ringNumber)}
          namingMode={ringNamingMode}
        />
      )}

      {showRebootModal && (
        <RebootConfirmModal
          onClose={handleCancelReboot}
          onConfirm={handleConfirmReboot}
          isAdmin={user?.role === 'admin'}
        />
      )}

      <TeamLogosManagerModal
        isOpen={isTeamLogosModalOpen}
        onClose={() => setIsTeamLogosModalOpen(false)}
        teamLogos={teamLogos}
        onSaveTeamLogo={handleSaveTeamLogo}
        onDeleteTeamLogo={handleDeleteTeamLogo}
        existingClubs={allExistingClubs}
      />


      {/* Mobile & iPad Bottom Navigation / Dashboard Bar */}
      <nav className={cn(
        "fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-md border-t border-slate-200 z-[60] shadow-[0_-4px_25px_rgba(0,0,0,0.08)]",
        (isRingOperator && isTouchOrTablet) ? "block" : (isRingOperator ? "xl:hidden" : "md:hidden")
      )}>
        {user?.role === 'user' ? (
          <div className="max-w-5xl mx-auto px-4 py-2 flex items-center justify-between gap-2">
            {/* Operator Ring Identity */}
            <div className="flex items-center gap-2 pr-2 border-r border-slate-200">
              <div className="w-9 h-9 rounded-xl bg-red-600 text-white font-black text-sm flex items-center justify-center shadow-md shadow-red-200 flex-shrink-0">
                {getRingName(Number(user?.assignedRing) || 1)}
              </div>
              <div className="hidden sm:block text-left">
                <p className="text-xs font-black text-slate-900 leading-tight">
                  Ring {getRingName(Number(user?.assignedRing) || 1)}
                </p>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">Controller</span>
                </div>
              </div>
            </div>

            {/* Operator Nav Controls */}
            <div className="flex items-center justify-around flex-1 gap-1 sm:gap-2">
              <button 
                onClick={() => {
                  setActiveTab('mats');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={cn(
                  "flex flex-col sm:flex-row items-center gap-1 sm:gap-2 px-3 py-1.5 rounded-xl transition-all font-bold text-xs min-h-[44px] justify-center",
                  activeTab === 'mats' 
                    ? "bg-red-50 text-red-600 shadow-sm" 
                    : "text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                )}
              >
                <div className="relative flex items-center justify-center">
                  <LayoutDashboard size={20} />
                  <span className="absolute -top-2 -right-2 bg-red-600 text-white text-[9px] font-black px-1.5 py-0.2 rounded-full shadow-sm">
                    {rings.find(r => r.ringNumber === Number(user?.assignedRing))?.totalBouts || 0}
                  </span>
                </div>
                <span className="text-[10px] sm:text-xs">Ring Control</span>
              </button>

              <button 
                onClick={() => {
                  setActiveTab('mats');
                  const el = document.getElementById('operator-upcoming-bouts');
                  if (el) {
                    el.scrollIntoView({ behavior: 'smooth' });
                  }
                }}
                className="flex flex-col sm:flex-row items-center gap-1 sm:gap-2 px-3 py-1.5 rounded-xl transition-all font-bold text-xs min-h-[44px] justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                title="Upcoming Bouts Queue"
              >
                <Layers size={20} />
                <span className="text-[10px] sm:text-xs">Queue</span>
              </button>

              <button 
                onClick={() => setActiveTab('search-winner')}
                className={cn(
                  "flex flex-col sm:flex-row items-center gap-1 sm:gap-2 px-3 py-1.5 rounded-xl transition-all font-bold text-xs min-h-[44px] justify-center",
                  activeTab === 'search-winner' 
                    ? "bg-red-50 text-red-600 shadow-sm" 
                    : "text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                )}
              >
                <Search size={20} />
                <span className="text-[10px] sm:text-xs">Search</span>
              </button>

              <button 
                onClick={() => {
                  setPoomsaeScreenRing(Number(user?.assignedRing) || 1);
                  setActiveTab('poomsae_screen');
                }}
                className={cn(
                  "flex flex-col sm:flex-row items-center gap-1 sm:gap-2 px-2.5 py-1.5 rounded-xl transition-all font-bold text-xs min-h-[44px] justify-center",
                  activeTab === 'poomsae_screen' 
                    ? "bg-blue-50 text-blue-600 shadow-sm" 
                    : "text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                )}
              >
                <Monitor size={20} />
                <span className="text-[10px] sm:text-xs whitespace-nowrap">Poomsae</span>
              </button>

              <button 
                onClick={() => {
                  setPoomsaeScreenRing(Number(user?.assignedRing) || 1);
                  setActiveTab('poomsae_screen_2');
                }}
                className={cn(
                  "flex flex-col sm:flex-row items-center gap-1 sm:gap-2 px-2.5 py-1.5 rounded-xl transition-all font-bold text-xs min-h-[44px] justify-center",
                  activeTab === 'poomsae_screen_2' 
                    ? "bg-red-50 text-red-600 shadow-sm" 
                    : "text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                )}
              >
                <Monitor size={20} />
                <span className="text-[10px] sm:text-xs whitespace-nowrap">Poomsae 2</span>
              </button>
            </div>

            {/* Operator Logout */}
            <div className="flex items-center gap-1 pl-2 border-l border-slate-200">
              <button 
                onClick={handleLogout}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors font-bold text-xs min-h-[44px]"
                title="Logout"
              >
                <LogOut size={18} />
                <span className="hidden sm:inline text-[11px]">Logout</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="px-6 py-3 flex items-center justify-between">
            {user?.role === 'admin' && (
              <>
                <button 
                  onClick={() => setActiveTab('dashboard')}
                  className={cn("flex flex-col items-center gap-1 transition-colors", activeTab === 'dashboard' ? "text-red-600" : "text-slate-400")}
                >
                  <LayoutDashboard size={20} />
                  <span className="text-[10px] font-bold">Home</span>
                </button>
                <button 
                  onClick={() => setActiveTab('mats')}
                  className={cn("flex flex-col items-center gap-1 transition-colors", activeTab === 'mats' ? "text-red-600" : "text-slate-400")}
                >
                  <Monitor size={20} />
                  <span className="text-[10px] font-bold">Rings</span>
                </button>

                <button 
                  onClick={() => setActiveTab('ai-setup')}
                  className={cn("flex flex-col items-center gap-1 transition-colors", activeTab === 'ai-setup' ? "text-red-600" : "text-slate-400")}
                >
                  <RefreshCw size={20} />
                  <span className="text-[10px] font-bold">AI Setup</span>
                </button>
                <button 
                  onClick={() => setActiveTab('search-winner')}
                  className={cn("flex flex-col items-center gap-1 transition-colors", activeTab === 'search-winner' ? "text-red-600" : "text-slate-400")}
                >
                  <Search size={20} />
                  <span className="text-[10px] font-bold">Search</span>
                </button>
                <button 
                  onClick={() => setActiveTab('settings')}
                  className={cn("flex flex-col items-center gap-1 transition-colors", activeTab === 'settings' ? "text-red-600" : "text-slate-400")}
                >
                  <Settings size={20} />
                  <span className="text-[10px] font-bold">System</span>
                </button>
              </>
            )}
            {user?.role === 'viewer' && (
              <>
                <button 
                  onClick={() => setActiveTab('general')}
                  className={cn("flex flex-col items-center gap-1 transition-colors", activeTab === 'general' ? "text-red-600" : "text-slate-400")}
                >
                  <Monitor size={24} />
                  <span className="text-[10px] font-bold">Onsite</span>
                </button>
                <button 
                  onClick={() => setActiveTab('standby')}
                  className={cn("flex flex-col items-center gap-1 transition-colors", activeTab === 'standby' ? "text-red-600" : "text-slate-400")}
                >
                  <LayoutDashboard size={24} />
                  <span className="text-[10px] font-bold">Standby</span>
                </button>
                <button 
                  onClick={() => setActiveTab('site_view')}
                  className={cn("flex flex-col items-center gap-1 transition-colors", activeTab === 'site_view' ? "text-red-600" : "text-slate-400")}
                >
                  <LayoutDashboard size={24} />
                  <span className="text-[10px] font-bold">Site</span>
                </button>
                <button 
                  onClick={() => setActiveTab('points')}
                  className={cn("flex flex-col items-center gap-1 transition-colors", activeTab === 'points' ? "text-red-600" : "text-slate-400")}
                >
                  <LayoutDashboard size={24} />
                  <span className="text-[10px] font-bold">Points</span>
                </button>
              </>
            )}
            {user?.role === 'ta' && (
              <>
                <button 
                  onClick={() => setActiveTab('inspection-logs')}
                  className={cn("flex flex-col items-center gap-1 transition-colors", activeTab === 'inspection-logs' ? "text-red-600" : "text-slate-400")}
                >
                  <ClipboardCheck size={24} />
                  <span className="text-[10px] font-bold">Logs</span>
                </button>
                <button 
                  onClick={() => setActiveTab('search-winner')}
                  className={cn("flex flex-col items-center gap-1 transition-colors", activeTab === 'search-winner' ? "text-red-600" : "text-slate-400")}
                >
                  <Search size={24} />
                  <span className="text-[10px] font-bold">Search</span>
                </button>
              </>
            )}
            {user?.role === 'report' && (
              <button 
                onClick={() => setActiveTab('report')}
                className={cn("flex flex-col items-center gap-1 transition-colors", activeTab === 'report' ? "text-red-600" : "text-slate-400")}
              >
                <Trophy size={24} />
                <span className="text-[10px] font-bold">Report</span>
              </button>
            )}
          </div>
        )}
      </nav>

      {/* 
      {user?.role === 'admin' && (
        <TournamentAssistant 
          currentEventId={currentEventId}
          events={events}
          rings={rings.filter(r => !r.isDeleted && r.ringNumber <= visibleRingsCount)}
          boutQueue={boutQueue}
          athletes={athletes}
          boutNumberingMode={boutNumberingMode}
        />
      )}
      */}
    </div>
  );
}

interface RebootConfirmModalProps {
  onClose: () => void;
  onConfirm: () => void;
  isAdmin: boolean;
}

function RebootConfirmModal({ onClose, onConfirm, isAdmin }: RebootConfirmModalProps) {
  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-[999]">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden border border-slate-100"
      >
        <div className="p-6 bg-amber-500 text-white flex items-center gap-4">
          <div className="w-12 h-12 bg-white/20 rounded-2xl flex items-center justify-center shrink-0">
            <RefreshCw size={24} className="animate-spin" style={{ animationDuration: '6s' }} />
          </div>
          <div>
            <h2 className="text-xl font-black tracking-tight text-white">System Reboot Request</h2>
            <p className="text-xs text-amber-100 font-bold uppercase tracking-widest">Confirmation Needed</p>
          </div>
        </div>
        
        <div className="p-8 space-y-6">
          <div className="space-y-3 text-center sm:text-left">
            <p className="text-slate-700 font-bold text-sm leading-relaxed">
              {isAdmin 
                ? "The system is requesting a page reload/reboot to refresh cloud database connections." 
                : "A system reboot is required to refresh database connections, which must be authorized by an Administrator."}
            </p>
            <p className="text-slate-500 text-xs leading-relaxed">
              {isAdmin 
                ? "As an Admin, do you want to reboot the system now to re-establish cloud database synchronization?" 
                : "Only an Administrator is authorized to confirm this reboot. Please contact an Admin to authorize this action."}
            </p>
          </div>
          
          <div className="flex gap-4">
            <button 
              onClick={onClose}
              className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-black text-xs uppercase tracking-widest transition-colors"
            >
              Cancel
            </button>
            {isAdmin && (
              <button 
                onClick={onConfirm}
                className="flex-1 py-3 bg-amber-500 hover:bg-amber-600 text-white rounded-xl font-black text-xs uppercase tracking-widest transition-colors shadow-lg shadow-amber-200"
              >
                Reboot Now
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}



function NavGroup({ icon, label, children, isActive = false }: { icon: React.ReactNode, label: string, children: React.ReactNode, isActive?: boolean }) {
  const [isOpen, setIsOpen] = useState(isActive);
  
  // Update state if isActive changes from outside
  useEffect(() => {
    if (isActive) setIsOpen(true);
  }, [isActive]);

  return (
    <div className="space-y-1">
      <button 
        onClick={() => setIsOpen(!isOpen)}
        className={cn(
          "w-full flex items-center justify-between px-4 py-3 rounded-xl text-sm font-bold transition-all duration-200",
          isOpen ? "bg-slate-100/50 text-slate-800" : "text-slate-600 hover:bg-slate-50 hover:text-slate-800"
        )}
      >
        <div className="flex items-center gap-3">
          {icon}
          {label}
        </div>
        <ChevronDown size={16} className={cn("transition-transform duration-200", isOpen && "rotate-180")} />
      </button>
      {isOpen && (
        <div className="pl-4 space-y-1">
          {children}
        </div>
      )}
    </div>
  );
}

function NavItem({ icon, label, active, onClick, badge }: { icon: React.ReactNode, label: string, active?: boolean, onClick: () => void, badge?: React.ReactNode }) {
  return (
    <button 
      onClick={onClick}
      className={cn(
        "w-full flex items-center justify-between px-4 py-3 rounded-xl text-sm font-bold transition-all duration-200",
        active 
          ? "bg-red-50 text-red-600 shadow-sm" 
          : "text-slate-500 hover:bg-slate-50 hover:text-slate-700"
      )}
    >
      <div className="flex items-center gap-3">
        {icon}
        {label}
      </div>
      {badge !== undefined && (
        <span className={cn(
          "px-2 py-0.5 rounded-full text-[10px] font-black",
          active ? "bg-red-100 text-red-600" : "bg-slate-200 text-slate-500"
        )}>
          {badge}
        </span>
      )}
    </button>
  );
}

function StatCard({ label, value, trend }: { label: string, value: string, trend: string }) {
  return (
    <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition-shadow">
      <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-1">{label}</p>
      <div className="flex items-baseline gap-2">
        <h4 className="text-3xl font-black text-slate-800">{value}</h4>
        <span className="text-[10px] font-bold text-green-600 bg-green-50 px-2 py-0.5 rounded-full">{trend}</span>
      </div>
    </div>
  );
}

interface RingCardProps {
  key?: React.Key;
  ring: RingStatus;
  namingMode: 'number' | 'alphabet';
  categories: string[];
  clubs: string[];
  queueCount?: number;
  onUpdate: (data: MatchData) => void;
  onPointsUpdate?: (points: any, boutNumber?: string | number) => void;
  onUpdateTotalBouts?: (total: number) => void;
  onStart?: () => void;
  onDelete?: () => void;
  onWinnerSelect?: (winner: string, winType?: string) => void;
  isAutoPull?: boolean;
  onToggleAutoPull?: () => void;
  user?: UserAccount | null;
  boutNumberingMode?: 'numeric' | 'alphanumeric';
  layout?: 'winner' | 'point';
  showInspectionPopupSetting?: boolean;
  onReturnToQueue?: () => void;
  onResumeSuspended?: (boutNumber: string | number) => void;
  onRemoveSuspended?: (boutNumber: string | number) => void;
  onSuspendCurrentBout?: () => void;
  transfers?: BoutTransferBroadcast[];
  activeNameFontScale?: number;
  activeClubFontScale?: number;
  onOpenPoomsaeScreen?: () => void;
  getStageForBout?: (boutId: string | number, categoryName: string) => string;
  timerState?: RingTimerState | null;
  defaultTimerSeconds?: number;
  onStartTimer?: () => void;
  onStopTimer?: () => void;
  onResetTimer?: () => void;
  controllerMode?: 'kyorugi' | 'poomsae';
  onChangeControllerMode?: (mode: 'kyorugi' | 'poomsae') => void;
  poomsaeSelection?: RingPoomsaeSelection | null;
  onChangePoomsaeSelection?: (field: 'poomsae1' | 'poomsae2', value: string) => void;
  defaultPoomsaeJudgeCount?: 3 | 5 | 7;
  defaultPoomsaeCount?: 1 | 2;
  defaultPoomsaeRevealMode?: 'one_by_one' | 'all_submitted';
  poomsaeScoringTarget?: RingPoomsaeScoringTarget | null;
  poomsaeJudgeScores?: PoomsaeJudgeScore[];
  poomsaeJudgePresence?: Record<string, PoomsaeJudgePresence>;
  onUpdatePoomsaeTarget?: (patch: Partial<RingPoomsaeScoringTarget>) => void;
  onClearPoomsaeScores?: (options?: { side?: 'blue' | 'red'; poomsaeNo?: 1 | 2 }) => void;
  onSubmitPoomsaeScore?: (score: PoomsaeJudgeScore) => Promise<void> | void;
  onUpdatePoomsaeScore?: (score: PoomsaeJudgeScore) => void;
  waychampMatStatus?: WaychampMatStatus | null;
}

interface EditResultModalProps {
  onClose: () => void;
  onSubmit: (ringNumber: number, boutNumber: string | number, winner: 'Blue' | 'Red' | 'Completed' | string) => void;
  rings: RingStatus[];
  queue: { id: string; data: MatchData }[];
  user: UserAccount | null;
  boutNumberingMode?: 'numeric' | 'alphanumeric';
  events: EventData[];
  currentEventId: string | null;
  matchHistory?: MatchHistoryItem[];
}

function EditResultModal({ onClose, onSubmit, rings, queue, user, boutNumberingMode = 'alphanumeric', events, currentEventId, matchHistory = [] }: EditResultModalProps) {
  const defaultRing = (user?.role === 'admin' || sessionStorage.getItem('user_role') === 'court_clerk' || user?.role === 'user') ? (rings[0]?.ringNumber || 1) : (Number(user?.assignedRing) || 1);
  
  const [formData, setFormData] = useState({
    eventId: currentEventId || '',
    ring: defaultRing,
    bout: '',
    winner: 'Blue' as 'Blue' | 'Red' | 'Completed'
  });

  const [activeBoutNames, setActiveBoutNames] = useState<{blue: string, red: string} | null>(null);
  const [isPoomsae, setIsPoomsae] = useState(false);

  useEffect(() => {
    if (!formData.bout) {
      setActiveBoutNames(null);
      setIsPoomsae(false);
      return;
    }
    const normalized = normalizeBoutNumber(formData.bout);
    // Find names
    let found: MatchData | null = null;
    const ring = rings.find(r => r.ringNumber === formData.ring);
    if (ring) {
      if (ring.currentBout && isBoutMatch(ring.currentBout.bout, normalized) && (ring.currentBout.eventId === formData.eventId || !formData.eventId)) found = ring.currentBout;
      else if (ring.onDeck && isBoutMatch(ring.onDeck.bout, normalized) && (ring.onDeck.eventId === formData.eventId || !formData.eventId)) found = ring.onDeck;
      else if (ring.inTheHole && isBoutMatch(ring.inTheHole.bout, normalized) && (ring.inTheHole.eventId === formData.eventId || !formData.eventId)) found = ring.inTheHole;
    }
    if (!found) {
      const queued = queue.find(q => q.data.ring === formData.ring && isBoutMatch(q.data.bout, normalized) && (q.data.eventId === formData.eventId || !formData.eventId));
      if (queued) found = queued.data;
    }
    if (!found && matchHistory) {
      const histId = `${formData.eventId || currentEventId}_${normalized}`;
      const hist = matchHistory.find(h => h.id === histId || (h.bout === normalized && h.ring === formData.ring && h.eventId === (formData.eventId || currentEventId)));
      if (hist) {
        found = {
          ring: hist.ring || formData.ring,
          bout: hist.bout,
          category: hist.category || '',
          blue_name: hist.blue_name || '',
          blue_club: hist.blue_club || '',
          red_name: hist.red_name || '',
          red_club: hist.red_club || '',
          eventId: hist.eventId,
          privacy_mode: false
        };
      }
    }

    if (found) {
      setActiveBoutNames({ blue: found.blue_name, red: found.red_name });
      const poomsaeMode = found.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || false;
      setIsPoomsae(poomsaeMode);
      if (poomsaeMode && formData.winner !== 'Completed') {
        setFormData(prev => ({ ...prev, winner: 'Completed' }));
      } else if (!poomsaeMode && formData.winner === 'Completed') {
        setFormData(prev => ({ ...prev, winner: 'Blue' }));
      }
    } else {
      setActiveBoutNames(null);
      setIsPoomsae(false);
    }
  }, [formData.ring, formData.bout, rings, queue, matchHistory]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.bout) return;
    onSubmit(formData.ring, formData.bout, formData.winner);
    onClose();
  };

  const availableRings = (user?.role === 'admin' || sessionStorage.getItem('user_role') === 'court_clerk' || user?.role === 'user') 
    ? rings 
    : rings.filter(r => r.ringNumber === Number(user?.assignedRing));

  const displayRings = availableRings.length > 0 
    ? availableRings 
    : (user?.assignedRing ? [{ ringNumber: Number(user.assignedRing) } as RingStatus] : rings);

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden"
      >
        <div className="p-6 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-600 rounded-xl flex items-center justify-center">
              <Edit2 size={20} />
            </div>
            <div>
              <h2 className="text-lg font-black tracking-tight">Edit Result</h2>
              <p className="text-xs text-slate-400 font-bold uppercase tracking-widest">Update Winner</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 hover:bg-white/10 rounded-lg transition-colors">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2 col-span-2">
              <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Event</label>
              <select 
                value={formData.eventId}
                onChange={(e) => setFormData({...formData, eventId: e.target.value})}
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold"
              >
                <option value="">All Events</option>
                {events.map((e, i) => (
                  <option key={`${e.id}-${i}`} value={e.id}>{e.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Ring</label>
              <select 
                value={formData.ring || ''}
                onChange={(e) => setFormData({...formData, ring: parseInt(e.target.value)})}
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold"
                required
              >
                <option value="" disabled>Select Ring</option>
                {displayRings.map(r => (
                  <option key={r.ringNumber} value={r.ringNumber}>Ring {r.ringNumber}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Bout Number</label>
              <input 
                type="text" 
                value={formData.bout}
                onChange={(e) => setFormData({...formData, bout: e.target.value})}
                onBlur={(e) => {
                  const formatted = formatBoutNumber(formData.ring, e.target.value, boutNumberingMode);
                  setFormData({...formData, bout: formatted});
                }}
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold"
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Winner</label>
            <select 
              value={formData.winner}
              onChange={(e) => setFormData({...formData, winner: e.target.value as 'Blue' | 'Red' | 'Completed'})}
              className={cn(
                "w-full px-4 py-3 border rounded-xl text-sm font-bold transition-colors",
                formData.winner === 'Blue' ? "bg-blue-50 border-blue-200 text-blue-700" : 
                formData.winner === 'Red' ? "bg-red-50 border-red-200 text-red-700" : 
                "bg-green-50 border-green-200 text-green-700"
              )}
              required
            >
              {isPoomsae ? (
                <option value="Completed">Completed {activeBoutNames ? `(${activeBoutNames.blue})` : ''}</option>
              ) : (
                <>
                  <option value="Blue">Blue Corner {activeBoutNames ? `(${activeBoutNames.blue})` : ''}</option>
                  <option value="Red">Red Corner {activeBoutNames ? `(${activeBoutNames.red})` : ''}</option>
                </>
              )}
            </select>
          </div>

          <button 
            type="submit"
            className="w-full py-4 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-black uppercase tracking-widest text-sm transition-all shadow-lg shadow-slate-200"
          >
            Update Result
          </button>
        </form>
      </motion.div>
    </div>
  );
}


interface NewBoutModalProps {
  onClose: () => void;
  onSubmit: (ringNumber: number, data: MatchData) => void;
  categories: string[];
  clubs: string[];
  rings: RingStatus[];
  queue: { id: string; data: MatchData }[];
  user: UserAccount | null;
  initialRing?: number;
  currentEventId: string | null;
  events: EventData[];
  isSyncing: boolean;
  boutNumberingMode?: 'numeric' | 'alphanumeric';
  matchHistory: MatchHistoryItem[];
}

function NewBoutModal({ onClose, onSubmit, categories, clubs, rings, queue, user, initialRing, currentEventId, events, isSyncing, boutNumberingMode = 'alphanumeric', matchHistory = [] }: NewBoutModalProps) {
  const defaultRing = initialRing || ((user?.role === 'admin' || sessionStorage.getItem('user_role') === 'court_clerk' || user?.role === 'user') ? (rings[0]?.ringNumber || 1) : (Number(user?.assignedRing) || 1));
  
  const getNextBoutNumber = (ringNum: number) => {
    let maxBout = ringNum * 1000;
    let foundAny = false;

    queue.forEach(q => {
      if (q.data.ring === ringNum && q.data.eventId === currentEventId) {
        const normalized = normalizeBoutWithRing(q.data.bout, ringNum);
        const boutNum = parseInt(normalized) || 0;
        if (boutNum > maxBout) {
          maxBout = boutNum;
          foundAny = true;
        }
      }
    });

    const ringStatus = rings.find(r => r.ringNumber === ringNum);
    if (ringStatus?.currentBout && ringStatus.currentBout.eventId === currentEventId) {
      const normalized = normalizeBoutWithRing(ringStatus.currentBout.bout, ringNum);
      const boutNum = parseInt(normalized) || 0;
      if (boutNum > maxBout) {
        maxBout = boutNum;
        foundAny = true;
      }
    }
    
    // Also check nextBoutNumber from ringStatus to ensure we don't reuse completed bouts
    if (ringStatus?.nextBoutNumber) {
      const nextBout = ringStatus.nextBoutNumber < 1000 ? (ringNum * 1000 + ringStatus.nextBoutNumber) : ringStatus.nextBoutNumber;
      if (nextBout > maxBout) {
        maxBout = nextBout - 1; // maxBout is the highest existing, so nextBout - 1
        foundAny = true;
      }
    }
    
    const nextNum = foundAny ? maxBout + 1 : ringNum * 1000 + 1;
    return formatBoutNumber(ringNum, nextNum, boutNumberingMode);
  };

  const [formData, setFormData] = useState<MatchData>(() => {
    return {
      eventId: currentEventId || null,
      ring: defaultRing,
      bout: getNextBoutNumber(defaultRing),
      category: '',
      blue_name: '',
      blue_club: '',
      red_name: '',
      red_club: '',
      privacy_mode: false
    };
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const isPoomsaeMode = formData.category?.toUpperCase().includes('INDIVIDUAL POOMSAE');

  const setPoomsaeMode = (checked: boolean) => {
    if (checked) {
      setFormData(prev => ({ ...prev, category: 'INDIVIDUAL POOMSAE' }));
    } else if (formData.category === 'INDIVIDUAL POOMSAE') {
      setFormData(prev => ({ ...prev, category: '' }));
    }
  };

  const handleRingChange = (newRing: number) => {
    setFormData(prev => ({
      ...prev,
      ring: newRing,
      bout: getNextBoutNumber(newRing)
    }));
  };

  const handleClearMemory = () => {
    setFormData(prev => ({
      ...prev,
      category: '',
      blue_club: '',
      red_club: ''
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    const targetBout = normalizeBoutWithRing(formData.bout, formData.ring);

    // Check if bout number already exists in queue or current bout for THIS event
    const inQueue = queue.find(q => 
      q.data.ring === formData.ring && 
      normalizeBoutWithRing(q.data.bout, q.data.ring) === targetBout &&
      q.data.eventId === formData.eventId
    );
    
    const inCurrent = rings.find(r => 
      r.ringNumber === formData.ring && 
      r.currentBout && 
      normalizeBoutWithRing(r.currentBout.bout, r.ringNumber) === targetBout &&
      r.currentBout.eventId === formData.eventId
    );
                       
    if (inQueue) {
      setErrorMsg(`Bout ${targetBout} is already in the Waiting Queue for Ring ${formData.ring}.`);
      return;
    }
    if (inCurrent) {
      setErrorMsg(`Bout ${targetBout} is currently the Active Match in Ring ${formData.ring}.`);
      return;
    }
    
    // Update formData with normalized bout number before submitting
    const finalData = { ...formData, bout: targetBout, eventId: formData.eventId || null, allowCompleted: true };
    
    onSubmit(formData.ring, finalData);
    onClose();
  };

  const availableRings = (user?.role === 'admin' || sessionStorage.getItem('user_role') === 'court_clerk' || user?.role === 'user') 
    ? rings 
    : rings.filter(r => r.ringNumber === Number(user?.assignedRing));

  const displayRings = availableRings.length > 0 
    ? availableRings 
    : (user?.assignedRing ? [{ ringNumber: Number(user.assignedRing) } as RingStatus] : rings);

  const targetBoutVal = normalizeBoutWithRing(formData.bout, formData.ring);
  const isAlreadyCompleted = matchHistory.some(h => {
    if (h.eventId !== currentEventId) return false;
    
    // Match 1: Using strict logic with ring combination
    if (normalizeBoutWithRing(h.bout, formData.ring) === targetBoutVal) return true;
    
    // Match 2: Direct raw equality removed to prevent overlapping false positives
    // if (normalizeBoutNumber(h.bout) === normalizeBoutNumber(formData.bout)) return true;
    
    return false;
  });

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="bg-white rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden"
      >
        <div className="p-6 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-red-600 rounded-xl flex items-center justify-center">
              <Plus size={20} />
            </div>
            <div>
              <h2 className="text-lg font-black tracking-tight">Create New Bout</h2>
              <p className="text-xs text-slate-400 font-bold uppercase tracking-widest">Manual Entry</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 hover:bg-white/10 rounded-lg transition-colors">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6" autoComplete="off">
          {errorMsg && (
            <div className="bg-red-50 text-red-600 p-3 rounded-xl text-sm font-bold border border-red-100">
              {errorMsg}
            </div>
          )}
          {isAlreadyCompleted && (
            <div className="bg-amber-50 text-amber-700 p-4 rounded-xl text-xs font-bold border border-amber-100 flex items-center gap-3">
              <AlertTriangle size={18} className="shrink-0 text-amber-500 animate-pulse" />
              <div>
                This bout is already marked as completed. Submitting will add it back to the standby queue to run again.
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2 col-span-2">
              <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Event</label>
              <select 
                value={formData.eventId || ''}
                onChange={(e) => setFormData({...formData, eventId: e.target.value})}
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold"
              >
                <option value="">All Events</option>
                {events.map((e, i) => (
                  <option key={`${e.id}-${i}`} value={e.id}>{e.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Ring</label>
              <select 
                value={isNaN(formData.ring) ? '' : formData.ring}
                onChange={(e) => handleRingChange(parseInt(e.target.value) || 1)}
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold"
                required
                autoComplete="off"
              >
                {displayRings.map(r => (
                  <option key={r.ringNumber} value={r.ringNumber}>Ring {r.ringNumber}</option>
                ))}
              </select>
            </div>
              <div className="flex items-end gap-2">
                <div className="flex-1 space-y-2">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Bout Number</label>
                  <input 
                    type="text" 
                    value={formData.bout || ''}
                    onChange={(e) => setFormData({...formData, bout: e.target.value})}
                    onBlur={(e) => {
                      const formatted = formatBoutNumber(formData.ring, e.target.value, boutNumberingMode);
                      setFormData({...formData, bout: formatted});
                    }}
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold"
                    required
                    autoComplete="off"
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const boutNumStr = formData.bout.toString();
                    if (!boutNumStr) return;
                    
                    if (isFirestoreQuotaExceeded) {
                      console.warn("Firestore quota exceeded, bypassing getting bracket.");
                      return;
                    }
                    try {
                      // Fetch bracket data from Firestore
                      const bracketRef = doc(db, 'tournaments', currentEventId || 'default', 'bracket', 'data');
                      const bracketSnap = await getDoc(bracketRef);
                      
                      if (bracketSnap.exists()) {
                        const bracketData = bracketSnap.data().matches;
                        if (bracketData && Array.isArray(bracketData)) {
                          const targetNormalized = normalizeBoutWithRing(boutNumStr, formData.ring);
                          const match = bracketData.find(m => normalizeBoutWithRing(m.bout, formData.ring) === targetNormalized);
                          if (match) {
                            setFormData(prev => ({
                              ...prev,
                              category: match.category || prev.category,
                              blue_name: match.blue_name || prev.blue_name,
                              blue_club: match.blue_club || prev.blue_club,
                              red_name: match.red_name || prev.red_name,
                              red_club: match.red_club || prev.red_club,
                            }));
                            setErrorMsg(null);
                          } else {
                            setErrorMsg(`Bout ${boutNumStr} not found in bracket data.`);
                          }
                        }
                      }
                    } catch (err) {
                      console.error("Error auto-filling bout:", err);
                      setErrorMsg("Failed to auto-fill bout data.");
                    }
                  }}
                  className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold text-xs transition-colors h-[46px] flex items-center justify-center"
                  title="Auto-fill from bracket data"
                >
                  <Search size={16} />
                </button>
              </div>
          </div>

          <div className="space-y-4">
            <div className="flex items-center gap-3 p-4 bg-slate-50 border border-slate-200 rounded-2xl transition-all hover:border-slate-300">
              <input 
                type="checkbox" 
                id="is-poomsae-modal"
                checked={isPoomsaeMode}
                onChange={(e) => setPoomsaeMode(e.target.checked)}
                className="w-5 h-5 rounded-lg border-slate-300 text-red-600 focus:ring-red-500 transition-all cursor-pointer"
              />
              <label htmlFor="is-poomsae-modal" className="flex flex-col cursor-pointer select-none">
                <span className="text-xs font-black text-slate-900 uppercase tracking-tight">Individual Poomsae Mode</span>
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Solo entry (No Red Corner)</span>
              </label>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Category / Weight</label>
              <input 
                type="text" 
                list="new-bout-cats"
                value={formData.category || ''}
                onChange={(e) => setFormData({...formData, category: e.target.value})}
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold"
                placeholder="Select or type category (e.g. -45kg)"
                required
                autoComplete="off"
              />
              <datalist id="new-bout-cats">
                {categories.map((cat, i) => <option key={`${cat}-${i}`} value={cat} />)}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            {/* Blue Corner */}
            <div className={cn(
              "p-4 bg-blue-50/50 rounded-2xl border border-blue-100 space-y-3 transition-all",
              isPoomsaeMode ? "col-span-2" : "col-span-1"
            )}>
              <div className="flex items-center gap-2 mb-2">
                <div className="w-2 h-2 bg-blue-600 rounded-full" />
                <span className="text-[10px] font-black text-blue-600 uppercase tracking-widest">
                  {isPoomsaeMode ? "Performer Details" : "Blue Corner"}
                </span>
              </div>
              <input 
                type="text" 
                value={formData.blue_name || ''}
                onChange={(e) => setFormData({...formData, blue_name: e.target.value})}
                className="w-full px-3 py-2 bg-white border border-blue-200 rounded-xl text-sm font-bold"
                placeholder={isPoomsaeMode ? "Performer Name" : "Player Name"}
                required
                autoComplete="off"
              />
              <input 
                type="text" 
                list="new-bout-clubs"
                value={formData.blue_club || ''}
                onChange={(e) => setFormData({...formData, blue_club: e.target.value})}
                className="w-full px-3 py-2 bg-white border border-blue-200 rounded-xl text-sm font-bold"
                placeholder="Club Name"
                required
                autoComplete="off"
              />
            </div>

            {/* Red Corner */}
            {!isPoomsaeMode && (
              <div className="p-4 bg-red-50/50 rounded-2xl border border-red-100 space-y-3">
                <div className="flex items-center gap-2 mb-2">
                  <div className="w-2 h-2 bg-red-600 rounded-full" />
                  <span className="text-[10px] font-black text-red-600 uppercase tracking-widest">Red Corner</span>
                </div>
                <input 
                  type="text" 
                  value={formData.red_name || ''}
                  onChange={(e) => setFormData({...formData, red_name: e.target.value})}
                  className="w-full px-3 py-2 bg-white border border-red-200 rounded-xl text-sm font-bold"
                  placeholder="Player Name"
                  required={!isPoomsaeMode}
                  autoComplete="off"
                />
                <input 
                  type="text" 
                  list="new-bout-clubs"
                  value={formData.red_club || ''}
                  onChange={(e) => setFormData({...formData, red_club: e.target.value})}
                  className="w-full px-3 py-2 bg-white border border-red-200 rounded-xl text-sm font-bold"
                  placeholder="Club Name"
                  required={!isPoomsaeMode}
                  autoComplete="off"
                />
              </div>
            )}
          </div>
          <datalist id="new-bout-clubs">
            {clubs.map((club, i) => <option key={`${club}-${i}`} value={club} />)}
          </datalist>

          <div className="pt-4 flex gap-3">
            <button 
              type="submit"
              className="flex-1 py-4 bg-red-600 hover:bg-red-700 text-white rounded-xl font-black text-xs uppercase tracking-widest shadow-lg shadow-red-200 transition-all flex items-center justify-center gap-2"
            >
              {isSyncing ? (
                <>
                  <RefreshCw size={16} className="animate-spin" />
                  Syncing to Cloud...
                </>
              ) : (
                "Create Bout & Sync"
              )}
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

interface AddRingModalProps {
  onClose: () => void;
  onAdd: (ringNumber: number) => void;
  existingRings: number[];
  namingMode: 'number' | 'alphabet';
}

function AddRingModal({ onClose, onAdd, existingRings, namingMode }: AddRingModalProps) {
  const availableRings = React.useMemo(() => {
    return Array.from({ length: 20 }, (_, i) => i + 1).filter(r => !existingRings.includes(r));
  }, [existingRings]);
  const [selectedRing, setSelectedRing] = useState<number>(availableRings[0] || 1);

  useEffect(() => {
    if (availableRings.length > 0 && !availableRings.includes(selectedRing)) {
      setSelectedRing(availableRings[0]);
    }
  }, [availableRings, selectedRing]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (availableRings.includes(selectedRing)) {
      onAdd(selectedRing);
      onClose();
    }
  };

  const getRingName = (num: number) => namingMode === 'number' ? num.toString() : String.fromCharCode(64 + num);

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden"
      >
        <div className="p-6 bg-slate-900 text-white flex items-center justify-between">
          <h2 className="text-xl font-black">Add New Ring</h2>
          <button type="button" onClick={onClose} className="p-2 hover:bg-slate-800 rounded-full transition-colors">
            <X size={20} />
          </button>
        </div>
        
        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          {availableRings.length === 0 ? (
            <p className="text-sm text-slate-500 text-center">All 20 rings are already active.</p>
          ) : (
            <div className="space-y-2">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Select Ring Number</label>
              <select 
                value={isNaN(selectedRing) ? '' : selectedRing}
                onChange={(e) => setSelectedRing(parseInt(e.target.value) || 1)}
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-700 outline-none focus:ring-2 focus:ring-red-500"
              >
                {availableRings.map((r, i) => (
                  <option key={`${r}-${i}`} value={r}>Ring {getRingName(r)}</option>
                ))}
              </select>
            </div>
          )}
          
          <div className="flex gap-3 pt-4">
            <button 
              type="button"
              onClick={onClose}
              className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-black text-xs uppercase tracking-widest transition-colors"
            >
              Cancel
            </button>
            <button 
              type="submit"
              disabled={availableRings.length === 0}
              className="flex-1 py-3 bg-red-600 hover:bg-red-700 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-xl font-black text-xs uppercase tracking-widest shadow-lg shadow-red-200 transition-all"
            >
              Add Ring
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

function RingCard({ ring, namingMode, categories, clubs, queueCount = 0, onUpdate, onPointsUpdate, onUpdateTotalBouts, onStart, onDelete, onWinnerSelect, currentEventId, onForceSync, isAutoPull, onToggleAutoPull, user, boutNumberingMode = 'alphanumeric', layout = 'winner', showInspectionPopupSetting = true, onReturnToQueue, onResumeSuspended, onRemoveSuspended, onSuspendCurrentBout, transfers = [], activeNameFontScale, activeClubFontScale, getStageForBout, timerState, defaultTimerSeconds = 90, onStartTimer, onStopTimer, onResetTimer, controllerMode = 'kyorugi', onChangeControllerMode, poomsaeSelection, onChangePoomsaeSelection, defaultPoomsaeJudgeCount = 5, defaultPoomsaeCount = 2, defaultPoomsaeRevealMode = 'one_by_one', poomsaeScoringTarget, poomsaeJudgeScores = [], poomsaeJudgePresence = {}, onUpdatePoomsaeTarget, onClearPoomsaeScores, onSubmitPoomsaeScore, waychampMatStatus }: RingCardProps & { currentEventId?: string | null, onForceSync?: (data: MatchData) => void }) {
  const ringPoomsaeCount: 1 | 2 = poomsaeScoringTarget?.poomsaeCount || defaultPoomsaeCount || 2;
  const [syncedNameScale] = useSyncedState<number>('tkd_active_name_font_scale', 100);
  const [syncedClubScale] = useSyncedState<number>('tkd_active_club_font_scale', 100);
  const effectiveNameScale = activeNameFontScale ?? syncedNameScale;
  const effectiveClubScale = activeClubFontScale ?? syncedClubScale;
  const [now, setNow] = useState(new Date());
  const [timerTickMs, setTimerTickMs] = useState<number>(() => Date.now());
  const [copiedJudgeTag, setCopiedJudgeTag] = useState<string | null>(null);
  const [presenceTickMs, setPresenceTickMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    setPresenceTickMs(Date.now());
    const id = setInterval(() => setPresenceTickMs(Date.now()), 5000);
    return () => clearInterval(id);
  }, [poomsaeJudgePresence]);

  const [editingJudge, setEditingJudge] = useState<{
    side: 'blue' | 'red';
    poomsaeNo: 1 | 2;
    judgeNumber: number;
    accuracy: string;
    presentation: string;
  } | null>(null);
  const [isSavingJudgeEdit, setIsSavingJudgeEdit] = useState(false);

  const handleSaveJudgeEdit = async () => {
    if (!editingJudge || !ring.currentBout || !onSubmitPoomsaeScore) return;
    setIsSavingJudgeEdit(true);
    try {
      const eventIdStr = String(ring.currentBout.eventId || currentEventId || 'default');
      const boutStr = String(ring.currentBout.bout);
      const accNum = clampAccuracy(parseFloat(editingJudge.accuracy) || 0);
      const presNum = clampPresentation(parseFloat(editingJudge.presentation) || 0);
      const docId = buildPoomsaeJudgeScoreDocId({
        ringNumber: ring.ringNumber,
        eventId: eventIdStr,
        boutNumber: boutStr,
        side: editingJudge.side,
        poomsaeNo: editingJudge.poomsaeNo,
        judgeNumber: editingJudge.judgeNumber,
      });
      const payload: PoomsaeJudgeScore = {
        id: docId,
        ringNumber: ring.ringNumber,
        eventId: eventIdStr,
        boutNumber: boutStr,
        boutKey: `${eventIdStr}_${boutStr}`,
        side: editingJudge.side,
        poomsaeNo: editingJudge.poomsaeNo,
        judgeNumber: editingJudge.judgeNumber,
        accuracy: accNum,
        presentation: presNum,
        total: round2(accNum + presNum),
        submittedAt: Date.now(),
      };
      await onSubmitPoomsaeScore(payload);
      setEditingJudge(null);
    } finally {
      setIsSavingJudgeEdit(false);
    }
  };

  const isJudgeConnected = (jNum: number): boolean => {
    const p = poomsaeJudgePresence?.[`r${ring.ringNumber}_j${jNum}`];
    if (!p || !p.online) return false;
    return Math.abs(presenceTickMs - p.lastSeenAt) <= 35000;
  };

  const currentBoutKeyForTimer = ring.currentBout ? `${ring.currentBout.eventId || ''}_${ring.currentBout.bout}` : 'idle';
  const isTimerForRingBout = !timerState?.boutKey || timerState.boutKey === 'idle' || timerState.boutKey === currentBoutKeyForTimer;
  const isRingTimerRunning = Boolean(timerState && isTimerForRingBout && timerState.isRunning && timerState.startedAt);

  useEffect(() => {
    if (!isRingTimerRunning) return;
    setTimerTickMs(Date.now());
    const id = setInterval(() => setTimerTickMs(Date.now()), 200);
    return () => clearInterval(id);
  }, [isRingTimerRunning]);

  const displayedRingTimerSeconds = (() => {
    const fallback = Math.max(1, Number(defaultTimerSeconds) || 90);
    if (!timerState || !isTimerForRingBout) return fallback;
    if (timerState.isRunning && timerState.startedAt) {
      const elapsedSec = (timerTickMs - timerState.startedAt) / 1000;
      return Math.max(0, Math.ceil(timerState.remainingSeconds - elapsedSec));
    }
    return Math.max(0, Math.ceil(timerState.remainingSeconds));
  })();

  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isFinalBoutSelection, setIsFinalBoutSelection] = useState(false);
  const [isSyncingLocal, setIsSyncingLocal] = useState(false);
  const [showInspectionWarning, setShowInspectionWarning] = useState(false);
  const [dismissedBouts, setDismissedBouts] = useState<string[]>([]);
  const [points, setPoints] = useState({ 
    r1Blue: '', r1Red: '', r2Blue: '', r2Red: '', r3Blue: '', r3Red: '',
    r1Winner: '' as 'Blue' | 'Red' | '',
    r2Winner: '' as 'Blue' | 'Red' | '',
    r3Winner: '' as 'Blue' | 'Red' | ''
  });
  const [selectedWinType, setSelectedWinType] = useState<string>('PTF');
  const [activeVoicePhase, setActiveVoicePhase] = useState<TaekwondoVoicePhase>(null);
  const onStartTimerRef = useRef(onStartTimer);
  const onStopTimerRef = useRef(onStopTimer);
  const isRingTimerRunningRef = useRef(isRingTimerRunning);
  onStartTimerRef.current = onStartTimer;
  onStopTimerRef.current = onStopTimer;
  isRingTimerRunningRef.current = isRingTimerRunning;

  useEffect(() => {
    return () => {
      stopTaekwondoVoice();
    };
  }, []);
  
  // Reset selected win type to PTF when bout changes
  useEffect(() => {
    setSelectedWinType('PTF');
  }, [ring.currentBout?.bout]);

  const pointsDebounceRef = React.useRef<NodeJS.Timeout>();
  const latestPointsRef = React.useRef(points);
  const activeBoutRef = React.useRef<string | number | undefined>(ring.currentBout?.bout);
  activeBoutRef.current = ring.currentBout?.bout;

  // Cancel any pending debounced point save when the active bout changes or component unmounts
  useEffect(() => {
    if (pointsDebounceRef.current) {
      clearTimeout(pointsDebounceRef.current);
      pointsDebounceRef.current = undefined;
    }
    return () => {
      if (pointsDebounceRef.current) {
        clearTimeout(pointsDebounceRef.current);
        pointsDebounceRef.current = undefined;
      }
    };
  }, [ring.currentBout?.bout]);

  // Use an effect to sync prop changes to local points ONLY if they differ, or upon mount/new bout
  useEffect(() => {
    if (ring.currentBout?.points) {
      const next = {
        r1Blue: ring.currentBout.points?.r1Blue || '',
        r1Red: ring.currentBout.points?.r1Red || '',
        r2Blue: ring.currentBout.points?.r2Blue || '',
        r2Red: ring.currentBout.points?.r2Red || '',
        r3Blue: ring.currentBout.points?.r3Blue || '',
        r3Red: ring.currentBout.points?.r3Red || '',
        r1Winner: (ring.currentBout.points?.r1Winner || '') as 'Blue' | 'Red' | '',
        r2Winner: (ring.currentBout.points?.r2Winner || '') as 'Blue' | 'Red' | '',
        r3Winner: (ring.currentBout.points?.r3Winner || '') as 'Blue' | 'Red' | ''
      };
      latestPointsRef.current = next;
      setPoints(prev => {
        // Don't update if same object to avoid jumpiness
        if (JSON.stringify(prev) === JSON.stringify(next)) return prev;
        return next;
      });
    } else {
      const emptyPts = {
        r1Blue: '', r1Red: '', r2Blue: '', r2Red: '', r3Blue: '', r3Red: '',
        r1Winner: '' as 'Blue' | 'Red' | '',
        r2Winner: '' as 'Blue' | 'Red' | '',
        r3Winner: '' as 'Blue' | 'Red' | ''
      };
      latestPointsRef.current = emptyPts;
      setPoints(emptyPts);
    }
  }, [ring.currentBout?.bout, ring.currentBout?.points]);

  useEffect(() => {
    latestPointsRef.current = points;
  }, [points]);

  const handlePointsUpdate = () => {
    if (pointsDebounceRef.current) clearTimeout(pointsDebounceRef.current);
    const targetBout = ring.currentBout?.bout;
    if (targetBout === undefined || targetBout === null || targetBout === '') return;
    const targetBoutObj = ring.currentBout;
    pointsDebounceRef.current = setTimeout(() => {
      if (activeBoutRef.current !== targetBout) return;
      if (onPointsUpdate) {
        onPointsUpdate(latestPointsRef.current, targetBout);
      } else if (targetBoutObj) {
        onUpdate({ ...targetBoutObj, points: latestPointsRef.current });
      }
    }, 250); // 250ms debounce to feel responsive while still protecting Google Sheets and Firestore writes from keypress spam
  };
  
  // Only show current bout if it belongs to the current event
  const current = ring.currentBout && ring.currentBout.eventId === currentEventId ? ring.currentBout : null;

  const isPoomsaeMode = current?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || 
                        current?.category?.toUpperCase().includes('FREESTYLE') ||
                        (current?.category?.toUpperCase().includes('POOMSAE') && !current.red_name && current.blue_name);

  useEffect(() => {
    if (current) {
      const boutKey = `${currentEventId || 'unknown'}_${ring.ringNumber}_${current.bout}`;
      // Respect user intent: if they already dismissed the warning for this bout, do not show it again
      if (dismissedBouts.includes(boutKey)) {
        setShowInspectionWarning(false);
        return;
      }

      if (isPoomsaeMode) {
        if (!current.blue_inspected) {
          setShowInspectionWarning(true);
        } else {
          setShowInspectionWarning(false);
        }
      } else {
        if (!current.blue_inspected || !current.red_inspected) {
          setShowInspectionWarning(true);
        } else {
          setShowInspectionWarning(false);
        }
      }
    } else {
      setShowInspectionWarning(false);
    }
  }, [current?.bout, current?.blue_inspected, current?.red_inspected, isPoomsaeMode, dismissedBouts, currentEventId, ring.ringNumber]);
  
  const ringName = namingMode === 'number' ? ring.ringNumber.toString() : String.fromCharCode(64 + ring.ringNumber);
  
  const activeTransfersForRing = (transfers || []).filter(t => {
    if (!t.isPinned) return false;
    const expiry = new Date(t.pinnedUntil);
    if (expiry <= now) return false;
    
    const ringNumStr = ring.ringNumber.toString().trim().toUpperCase();
    const ringNameNorm = ringName.trim().toUpperCase();
    const fromRingNorm = t.fromRing.trim().toUpperCase();
    const toRingNorm = t.toRing.trim().toUpperCase();
    
    return fromRingNorm === ringNumStr || fromRingNorm === ringNameNorm ||
           toRingNorm === ringNumStr || toRingNorm === ringNameNorm;
  });
  
  const progress = ring.totalBouts && current ? Math.min(100, (getBoutNumber(current.bout) / ring.totalBouts) * 100) : 0;

  // Compute round-by-round winners to determine any overall match winner
  const getRoundWinnerForPointLayout = (roundNum: 1 | 2 | 3) => {
    const winnerField = points[`r${roundNum}Winner` as 'r1Winner' | 'r2Winner' | 'r3Winner'];
    if (winnerField === 'Blue' || winnerField === 'Red') {
      return winnerField;
    }
    const blueValStr = points[`r${roundNum}Blue` as 'r1Blue' | 'r2Blue' | 'r3Blue'];
    const redValStr = points[`r${roundNum}Red` as 'r1Red' | 'r2Red' | 'r3Red'];
    if (blueValStr !== '' && redValStr !== '') {
      const b = parseInt(blueValStr);
      const r = parseInt(redValStr);
      if (!isNaN(b) && !isNaN(r)) {
        if (b > r) return 'Blue';
        if (r > b) return 'Red';
      }
    }
    return '';
  };

  const r1WinnerComputed = getRoundWinnerForPointLayout(1);
  const r2WinnerComputed = getRoundWinnerForPointLayout(2);
  const r3WinnerComputed = getRoundWinnerForPointLayout(3);

  let blueRoundsWonComputed = 0;
  let redRoundsWonComputed = 0;

  if (r1WinnerComputed === 'Blue') blueRoundsWonComputed++;
  if (r1WinnerComputed === 'Red') redRoundsWonComputed++;
  if (r2WinnerComputed === 'Blue') blueRoundsWonComputed++;
  if (r2WinnerComputed === 'Red') redRoundsWonComputed++;
  if (r3WinnerComputed === 'Blue') blueRoundsWonComputed++;
  if (r3WinnerComputed === 'Red') redRoundsWonComputed++;

  const isBlueMatchWinner = blueRoundsWonComputed >= 2;
  const isRedMatchWinner = redRoundsWonComputed >= 2;

  const isBlueWinDisabled = selectedWinType === 'PTF' ? !isBlueMatchWinner : false;
  const isRedWinDisabled = selectedWinType === 'PTF' ? !isRedMatchWinner : false;

  return (
    <div className="relative bg-white border border-slate-200 rounded-2xl sm:rounded-[2.5rem] overflow-hidden shadow-sm hover:border-red-200 transition-colors">
      <div className="px-3 py-2 sm:px-5 sm:py-3.5 bg-slate-900 flex items-center justify-between text-white border-b border-white/5">
        <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
          <div className="w-8 h-8 sm:w-10 sm:h-10 bg-red-600 rounded-lg sm:rounded-xl flex items-center justify-center font-black text-sm sm:text-lg shadow-md shrink-0">
            {ringName}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="font-bold text-xs sm:text-sm uppercase tracking-wider block leading-none truncate">Ring {ringName}</span>
              {current && (() => {
                const isTransferred = (() => {
                  if (!current?.bout) return false;
                  const s = current.bout.toString().toUpperCase().trim();
                  const match = s.match(/^([A-Z])/);
                  if (match) {
                    const boutPrefix = match[1];
                    const expectedPrefix = String.fromCharCode(64 + ring.ringNumber);
                    return boutPrefix !== expectedPrefix;
                  }
                  return false;
                })();
                const formBout = formatBoutNumber(ring.ringNumber, current.bout, boutNumberingMode);
                return (
                  <span className="text-lg sm:text-3xl font-black text-slate-200 uppercase tracking-wider border border-slate-700 bg-slate-800 rounded-md sm:rounded-lg px-2.5 sm:px-4 py-1 sm:py-1.5 leading-none shrink-0">
                    {formBout}
                    {!isTransferred && ring.totalBouts ? ` / ${formatBoutNumber(ring.ringNumber, ring.totalBouts, boutNumberingMode)}` : ''}
                  </span>
                );
              })()}
            </div>
            <div className="flex items-center gap-2 mt-1">
              {ring.totalBouts && (
                <span className="flex items-center gap-1">
                  {onUpdateTotalBouts && (
                    <button 
                      onClick={(e) => { e.stopPropagation(); onUpdateTotalBouts(ring.totalBouts! + 1); }}
                      className="p-0.5 bg-slate-800 hover:bg-slate-700 rounded text-slate-300 transition-colors"
                      title="Add 1 bout to total"
                    >
                      <Plus size={10} />
                    </button>
                  )}
                </span>
              )}
              {current && onForceSync && (
                <button 
                  onClick={async (e) => {
                    e.stopPropagation();
                    setIsSyncingLocal(true);
                    await onForceSync(current);
                    setIsSyncingLocal(false);
                  }}
                  disabled={isSyncingLocal}
                  className="text-[9px] font-black text-blue-400 hover:text-blue-300 uppercase tracking-widest flex items-center gap-1 disabled:opacity-50"
                  title="Force sync this bout to Google Sheets"
                >
                  <RefreshCw size={10} className={isSyncingLocal ? "animate-spin" : ""} />
                  {isSyncingLocal ? "Syncing..." : "Sync"}
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap justify-end">
          {onChangeControllerMode && (
            <div className="inline-flex items-center bg-slate-800 p-0.5 rounded-lg border border-slate-700" role="group" aria-label={`Ring ${ringName} Mode`}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onChangeControllerMode('kyorugi');
                }}
                className={cn(
                  "px-2 py-1 rounded-md text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer",
                  controllerMode === 'kyorugi'
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-300 hover:text-white"
                )}
              >
                Kyorugi
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onChangeControllerMode('poomsae');
                }}
                className={cn(
                  "px-2 py-1 rounded-md text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer",
                  controllerMode === 'poomsae'
                    ? "bg-red-600 text-white shadow-sm"
                    : "text-slate-300 hover:text-white"
                )}
              >
                Poomsae
              </button>
            </div>
          )}
          {current && onReturnToQueue && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onReturnToQueue();
              }}
              className="px-3.5 sm:px-4 py-1.5 min-w-[84px] sm:min-w-[96px] bg-amber-500/25 border border-amber-500/35 text-amber-400 hover:bg-amber-500/35 rounded text-[10px] font-black uppercase tracking-wider transition-all duration-200 flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer shadow-sm text-center"
              title="Return current active bout back to the upcoming bout standby queue"
            >
              <RotateCcw size={12} strokeWidth={2.5} />
              <span>Return</span>
            </button>
          )}
          {current && onSuspendCurrentBout && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onSuspendCurrentBout();
              }}
              className="px-3.5 sm:px-4 py-1.5 min-w-[88px] sm:min-w-[100px] bg-yellow-500/25 border border-yellow-500/35 text-yellow-500 hover:bg-yellow-500/35 rounded text-[10px] font-black uppercase tracking-wider transition-all duration-200 flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer shadow-sm text-center"
              title="Pause and suspend this match into the suspended list"
            >
              <Pause size={12} strokeWidth={2.5} />
              <span>Suspend</span>
            </button>
          )}
          {onToggleAutoPull && (
            <button
              onClick={onToggleAutoPull}
              className={`px-2 py-1 rounded text-[9px] sm:text-[10px] font-black uppercase tracking-wider transition-colors ${isAutoPull ? 'bg-green-500/20 text-green-400' : 'bg-slate-800 text-slate-400'}`}
              title={isAutoPull ? "Auto-pull is ON" : "Auto-pull is OFF"}
            >
              {isAutoPull ? "Auto" : "Manual"}
            </button>
          )}
          {onDelete && (
            <div className="flex items-center">
              {isConfirmingDelete ? (
                <div className="flex items-center gap-1 bg-red-600 rounded px-1 py-0.5 mr-1">
                  <button 
                    onClick={onDelete}
                    className="text-[8px] font-black uppercase hover:underline"
                  >
                    Confirm
                  </button>
                  <button 
                    onClick={() => setIsConfirmingDelete(false)}
                    className="text-[8px] font-black uppercase opacity-50 hover:opacity-100"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button 
                  onClick={() => setIsConfirmingDelete(true)}
                  className="p-1 hover:bg-red-500/20 text-slate-400 hover:text-red-500 rounded transition-colors mr-1"
                  title="Delete Ring"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          )}
          {!current && (
            <button 
              onClick={onStart}
              className="px-2.5 py-1 bg-green-600 hover:bg-green-700 rounded text-[9px] sm:text-[10px] font-bold uppercase transition-colors"
            >
              Start
            </button>
          )}
        </div>
      </div>

      {activeTransfersForRing.map(t => (
        <div 
          key={t.id} 
          className="bg-yellow-500 text-slate-950 px-4 py-2 flex items-center justify-between gap-2 font-bold text-xs uppercase border-b border-yellow-400"
        >
          <span className="flex items-center gap-1.5">
            <Bell size={13} className="shrink-0 text-slate-950 animate-bounce" />
            <span>Bout Transfer Notice: Ring {t.fromRing} ➡️ Ring {t.toRing} - Bout {t.boutNumber}</span>
          </span>
        </div>
      ))}

      {ring.totalBouts && (
        <div className="h-1 bg-slate-800 w-full relative z-10">
          <motion.div 
            initial={{ width: 0 }}
            animate={{ width: `${progress}%` }}
            className="h-full bg-red-600"
          />
        </div>
      )}
      
      <div className="px-3 sm:px-5 md:px-8 pb-3 sm:pb-5 md:pb-8 pt-1.5 space-y-2 sm:space-y-3">
        {current ? (
          <>
            {(() => {
              const boutStage = getStageForBout ? getStageForBout(current.bout, current.category || '') : '';
              return boutStage ? (
                <div className="flex justify-center">
                  <div className="px-5 py-1 bg-slate-900 text-amber-300 border border-slate-800 rounded-lg text-[11px] sm:text-xs font-black uppercase tracking-[0.2em] shadow-sm">
                    {boutStage}
                  </div>
                </div>
              ) : null;
            })()}
            <div className="space-y-2 sm:space-y-3">
              <div className="flex items-start justify-between pb-1 sm:pb-2">
                <div className="flex flex-col gap-1 min-w-0 pr-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Shield size={16} className={cn("shrink-0 mt-0.5", current.privacy_mode ? "text-red-500" : "text-green-500")} />
                    <span className="text-xs sm:text-sm md:text-[15px] font-bold text-slate-600 uppercase leading-snug break-words whitespace-normal">{cleanPlaceholder(current.category)}</span>
                  </div>
                  {current.privacy_mode && (
                    <span className="text-[9px] font-bold text-red-600 bg-red-50 px-1.5 py-0.5 rounded w-fit inline-block">PDPA ACTIVE</span>
                  )}
                </div>
                <span className="text-[9px] sm:text-[10px] font-bold text-red-600 bg-red-50 border border-red-100 px-2 py-0.5 rounded uppercase flex items-center gap-1.5 shadow-sm shrink-0">
                  Live <div className="w-1.5 h-1.5 bg-red-600 rounded-full animate-pulse" />
                </span>
              </div>
              
              <div className="flex items-start gap-2.5 sm:gap-4">
                <FighterSide color="blue" name={cleanPlaceholder(current.blue_name)} club={cleanPlaceholder(current.blue_club)} privacy={current.privacy_mode} inspected={current.blue_inspected} activeNameFontScale={effectiveNameScale} activeClubFontScale={effectiveClubScale} />
                {!isPoomsaeMode && (
                  <>
                    <div className="text-[10px] sm:text-xs font-black text-slate-300 italic mt-4 sm:mt-6 shrink-0">VS</div>
                    <FighterSide color="red" name={cleanPlaceholder(current.red_name)} club={cleanPlaceholder(current.red_club)} privacy={current.privacy_mode} inspected={current.red_inspected} activeNameFontScale={effectiveNameScale} activeClubFontScale={effectiveClubScale} />
                  </>
                )}
              </div>

              {/* Poomsae 1 & 2 Selection (Shown in Poomsae controller mode right on top of Match Timer) */}
              {controllerMode === 'poomsae' && onChangePoomsaeSelection && (() => {
                const isSelForCurrentBout =
                  !poomsaeSelection?.boutKey ||
                  poomsaeSelection.boutKey === 'idle' ||
                  poomsaeSelection.boutKey === currentBoutKeyForTimer;
                const valPoomsae1 = isSelForCurrentBout ? (poomsaeSelection?.poomsae1 || '') : '';
                const valPoomsae2 = isSelForCurrentBout ? (poomsaeSelection?.poomsae2 || '') : '';
                return (
                  <div className="pt-3 border-t border-slate-100">
                    <div className={cn("grid gap-2 sm:gap-3", ringPoomsaeCount === 2 ? "grid-cols-2" : "grid-cols-1")}>
                      <div className="space-y-1 min-w-0">
                        <label
                          htmlFor={`ring-${ring.ringNumber}-poomsae-1`}
                          className="block text-[9.5px] sm:text-xs font-black text-slate-600 uppercase tracking-wider px-0.5 truncate"
                        >
                          Selection for Poomsae 1
                        </label>
                        <select
                          id={`ring-${ring.ringNumber}-poomsae-1`}
                          value={valPoomsae1}
                          onChange={(e) => onChangePoomsaeSelection('poomsae1', e.target.value)}
                          className="w-full min-h-[40px] sm:min-h-[42px] px-2 sm:px-3 py-1.5 sm:py-2 bg-slate-50 hover:bg-white border border-slate-200 focus:border-blue-500 focus:bg-white rounded-xl text-xs sm:text-base font-bold text-slate-800 outline-none transition-colors cursor-pointer truncate"
                        >
                          <option value="">-- Select Poomsae 1 --</option>
                          {POOMSAE_FORMS.map((form) => (
                            <option key={form} value={form}>
                              {form}
                            </option>
                          ))}
                        </select>
                      </div>
                      {ringPoomsaeCount === 2 && (
                        <div className="space-y-1 min-w-0">
                          <label
                            htmlFor={`ring-${ring.ringNumber}-poomsae-2`}
                            className="block text-[9.5px] sm:text-xs font-black text-slate-600 uppercase tracking-wider px-0.5 truncate"
                          >
                            Selection for Poomsae 2
                          </label>
                          <select
                            id={`ring-${ring.ringNumber}-poomsae-2`}
                            value={valPoomsae2}
                            onChange={(e) => onChangePoomsaeSelection('poomsae2', e.target.value)}
                            className="w-full min-h-[40px] sm:min-h-[42px] px-2 sm:px-3 py-1.5 sm:py-2 bg-slate-50 hover:bg-white border border-slate-200 focus:border-red-500 focus:bg-white rounded-xl text-xs sm:text-base font-bold text-slate-800 outline-none transition-colors cursor-pointer truncate"
                          >
                            <option value="">-- Select Poomsae 2 --</option>
                            {POOMSAE_FORMS.map((form) => (
                              <option key={form} value={form}>
                                {form}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Match Timer Controls (Shown in Poomsae controller mode; Kyorugi controller is without timer) */}
              {controllerMode === 'poomsae' && (onStartTimer || onStopTimer) && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[9px] sm:text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                      <Clock size={12} className={isRingTimerRunning ? "text-emerald-600 animate-pulse" : "text-slate-400"} />
                      Match Timer
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "font-mono text-xs sm:text-sm font-black tabular-nums px-2.5 py-0.5 rounded-md border",
                          isRingTimerRunning
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : displayedRingTimerSeconds === 0
                              ? "bg-red-50 text-red-600 border-red-200 animate-pulse"
                              : "bg-slate-100 text-slate-800 border-slate-200"
                        )}
                      >
                        {formatTimerMMSS(displayedRingTimerSeconds)}
                      </span>
                      {onResetTimer && (
                        <button
                          type="button"
                          onClick={onResetTimer}
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-200 transition-colors cursor-pointer"
                          title="Reset timer to default duration"
                        >
                          <RotateCcw size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:gap-4">
                    <button
                      type="button"
                      onClick={onStartTimer}
                      disabled={isRingTimerRunning}
                      className={cn(
                        "min-h-[42px] sm:min-h-[46px] py-2 px-3 rounded-xl font-black text-xs sm:text-sm uppercase tracking-wider transition-all flex items-center justify-center gap-2 border-2 shadow-sm",
                        isRingTimerRunning
                          ? "bg-emerald-600 text-white border-emerald-600 cursor-default shadow-emerald-200"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-600 hover:text-white hover:border-emerald-600 active:scale-95 cursor-pointer"
                      )}
                    >
                      <Play size={14} fill="currentColor" />
                      <span>{isRingTimerRunning ? 'Running...' : 'Start Timer'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onStopTimer}
                      disabled={!isRingTimerRunning}
                      className={cn(
                        "min-h-[42px] sm:min-h-[46px] py-2 px-3 rounded-xl font-black text-xs sm:text-sm uppercase tracking-wider transition-all flex items-center justify-center gap-2 border-2 shadow-sm",
                        isRingTimerRunning
                          ? "bg-red-50 text-red-600 border-red-200 hover:bg-red-600 hover:text-white hover:border-red-600 active:scale-95 cursor-pointer"
                          : "bg-slate-50 text-slate-400 border-slate-200 opacity-60 cursor-not-allowed"
                      )}
                    >
                      <Square size={13} fill="currentColor" />
                      <span>Stop Timer</span>
                    </button>
                  </div>
                  {/* WT Poomsae Voice Command Buttons (Below Start Timer & Stop Timer) */}
                  {(() => {
                    const isSelValid =
                      !poomsaeSelection?.boutKey ||
                      poomsaeSelection.boutKey === 'idle' ||
                      poomsaeSelection.boutKey === currentBoutKeyForTimer;
                    const targetMatchesForVoice =
                      !poomsaeScoringTarget?.boutKey ||
                      poomsaeScoringTarget.boutKey === 'idle' ||
                      poomsaeScoringTarget.boutKey === currentBoutKeyForTimer;
                    const activePoomsaeNum: 1 | 2 =
                      ringPoomsaeCount === 1
                        ? 1
                        : ((targetMatchesForVoice ? poomsaeScoringTarget?.activePoomsae : undefined) || 1);
                    const selectedPoomsaeName = isSelValid
                      ? activePoomsaeNum === 2
                        ? (poomsaeSelection?.poomsae2 || poomsaeSelection?.poomsae1 || '')
                        : (poomsaeSelection?.poomsae1 || poomsaeSelection?.poomsae2 || '')
                      : '';
                    const shortPoomsaeLabel = selectedPoomsaeName.replace(/\s*\(\d+\)\s*$/, '').trim();

                    const isChooljeonActive = activeVoicePhase === 'chooljeon';
                    const isCharyeotActive =
                      activeVoicePhase === 'charyeot' || activeVoicePhase === 'kyeongrye';
                    const isJoombiBtnActive =
                      activeVoicePhase === 'poomsae' || activeVoicePhase === 'joombi';
                    const isShijakBtnActive = activeVoicePhase === 'shijak';
                    const isBarroBtnActive =
                      activeVoicePhase === 'barro' || activeVoicePhase === 'shore';
                    const isPyochulActive = activeVoicePhase === 'pyochul';
                    const isChungSeungActive = activeVoicePhase === 'chung_seung';
                    const isHongSeungActive = activeVoicePhase === 'hong_seung';
                    const isTaejangActive = activeVoicePhase === 'taejang';

                    return (
                      <div className="pt-1 space-y-1.5">
                        <div className="text-[9px] font-black text-slate-400 uppercase tracking-widest px-0.5">
                          WT Poomsae Voice Commands
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                          {/* 1. Chool-jeon */}
                          <button
                            type="button"
                            onClick={() => speakTaekwondoCommand('chooljeon', setActiveVoicePhase)}
                            className={cn(
                              "min-h-[38px] sm:min-h-[42px] py-1.5 px-2 rounded-xl font-black text-[10px] sm:text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-1 border-2 shadow-sm cursor-pointer active:scale-95",
                              isChooljeonActive
                                ? "bg-slate-800 text-white border-slate-800"
                                : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-800 hover:text-white hover:border-slate-800"
                            )}
                            title="Play Chool-jeon (Enter the mat)"
                          >
                            <Volume2 size={13} className={isChooljeonActive ? 'animate-pulse shrink-0' : 'shrink-0'} />
                            <span className="truncate">{isChooljeonActive ? 'Chool-jeon!' : '1. Chool-jeon'}</span>
                          </button>

                          {/* 2. Charyeot - Kyeongrye */}
                          <button
                            type="button"
                            onClick={() => speakTaekwondoCommand('charyeot_kyeongrye', setActiveVoicePhase)}
                            className={cn(
                              "min-h-[38px] sm:min-h-[42px] py-1.5 px-2 rounded-xl font-black text-[10px] sm:text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-1 border-2 shadow-sm cursor-pointer active:scale-95",
                              isCharyeotActive
                                ? "bg-indigo-600 text-white border-indigo-600"
                                : "bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-600 hover:text-white hover:border-indigo-600"
                            )}
                            title="Play Charyeot → 0.7s → Kyeong-rye (Attention & Bow)"
                          >
                            <Volume2 size={13} className={isCharyeotActive ? 'animate-pulse shrink-0' : 'shrink-0'} />
                            <span className="truncate">
                              {activeVoicePhase === 'charyeot'
                                ? 'Charyeot...'
                                : activeVoicePhase === 'kyeongrye'
                                  ? 'Kyeongrye!'
                                  : '2. Charyeot'}
                            </span>
                          </button>

                          {/* 3. Poomsae - Joombi */}
                          <button
                            type="button"
                            onClick={() =>
                              speakTaekwondoCommand(
                                'poomsae_joombi',
                                setActiveVoicePhase,
                                undefined,
                                { poomsaeName: selectedPoomsaeName }
                              )
                            }
                            className={cn(
                              "min-h-[38px] sm:min-h-[42px] py-1.5 px-2 rounded-xl font-black text-[10px] sm:text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-1 border-2 shadow-sm cursor-pointer active:scale-95",
                              isJoombiBtnActive
                                ? "bg-blue-600 text-white border-blue-600"
                                : "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-600 hover:text-white hover:border-blue-600"
                            )}
                            title={
                              shortPoomsaeLabel
                                ? `Read ${shortPoomsaeLabel} → 0.7s → Joombi`
                                : 'Read Selected Poomsae → 0.7s → Joombi'
                            }
                          >
                            <Volume2 size={13} className={isJoombiBtnActive ? 'animate-pulse shrink-0' : 'shrink-0'} />
                            <span className="truncate">
                              {activeVoicePhase === 'poomsae'
                                ? (shortPoomsaeLabel || 'Poomsae...')
                                : activeVoicePhase === 'joombi'
                                  ? 'Joombi!'
                                  : '3. Poomsae-Joombi'}
                            </span>
                          </button>

                          {/* 4. Shijak (Starts Timer) */}
                          <button
                            type="button"
                            onClick={() =>
                              speakTaekwondoCommand('shijak', setActiveVoicePhase, () => {
                                if (!isRingTimerRunningRef.current) {
                                  onStartTimerRef.current?.();
                                }
                              })
                            }
                            className={cn(
                              "min-h-[38px] sm:min-h-[42px] py-1.5 px-2 rounded-xl font-black text-[10px] sm:text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-1 border-2 shadow-sm cursor-pointer active:scale-95",
                              isShijakBtnActive
                                ? "bg-emerald-600 text-white border-emerald-600"
                                : "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-600 hover:text-white hover:border-emerald-600"
                            )}
                            title="Play Shijak! and start the match timer"
                          >
                            <Volume2 size={13} className={isShijakBtnActive ? 'animate-pulse shrink-0' : 'shrink-0'} />
                            <span className="truncate">{isShijakBtnActive ? 'Shijak!' : '4. Shijak'}</span>
                          </button>

                          {/* 5. Barro - Shore (Stops Timer immediately) */}
                          <button
                            type="button"
                            onClick={() => {
                              if (isRingTimerRunning || timerState?.isRunning) {
                                onStopTimer?.();
                              }
                              speakTaekwondoCommand('barro_shore', setActiveVoicePhase);
                            }}
                            className={cn(
                              "min-h-[38px] sm:min-h-[42px] py-1.5 px-2 rounded-xl font-black text-[10px] sm:text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-1 border-2 shadow-sm cursor-pointer active:scale-95",
                              isBarroBtnActive
                                ? "bg-amber-600 text-white border-amber-600"
                                : "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-600 hover:text-white hover:border-amber-600"
                            )}
                            title="Stop the match timer and play Barro → 0.6s → Shore!"
                          >
                            <Volume2 size={13} className={isBarroBtnActive ? 'animate-pulse shrink-0' : 'shrink-0'} />
                            <span className="truncate">
                              {activeVoicePhase === 'barro'
                                ? 'Barro...'
                                : activeVoicePhase === 'shore'
                                  ? 'Shore!'
                                  : '5. Barro-Shore'}
                            </span>
                          </button>

                          {/* 6. Pyo-chul (Display Scores) */}
                          <button
                            type="button"
                            onClick={() => speakTaekwondoCommand('pyochul', setActiveVoicePhase)}
                            className={cn(
                              "min-h-[38px] sm:min-h-[42px] py-1.5 px-2 rounded-xl font-black text-[10px] sm:text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-1 border-2 shadow-sm cursor-pointer active:scale-95",
                              isPyochulActive
                                ? "bg-purple-600 text-white border-purple-600"
                                : "bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-600 hover:text-white hover:border-purple-600"
                            )}
                            title="Play Pyo-chul (Display scores)"
                          >
                            <Volume2 size={13} className={isPyochulActive ? 'animate-pulse shrink-0' : 'shrink-0'} />
                            <span className="truncate">{isPyochulActive ? 'Pyo-chul!' : '6. Pyo-chul'}</span>
                          </button>

                          {/* 7. Chung Seung (Blue Wins) */}
                          <button
                            type="button"
                            onClick={() => speakTaekwondoCommand('chung_seung', setActiveVoicePhase)}
                            className={cn(
                              "min-h-[38px] sm:min-h-[42px] py-1.5 px-2 rounded-xl font-black text-[10px] sm:text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-1 border-2 shadow-sm cursor-pointer active:scale-95",
                              isChungSeungActive
                                ? "bg-[#0077c8] text-white border-[#0077c8]"
                                : "bg-sky-50 text-[#0077c8] border-sky-200 hover:bg-[#0077c8] hover:text-white hover:border-[#0077c8]"
                            )}
                            title="Play Chung Seung! (Blue Wins)"
                          >
                            <Volume2 size={13} className={isChungSeungActive ? 'animate-pulse shrink-0' : 'shrink-0'} />
                            <span className="truncate">{isChungSeungActive ? 'Chung Seung!' : 'Chung Seung'}</span>
                          </button>

                          {/* 8. Hong Seung (Red Wins) */}
                          <button
                            type="button"
                            onClick={() => speakTaekwondoCommand('hong_seung', setActiveVoicePhase)}
                            className={cn(
                              "min-h-[38px] sm:min-h-[42px] py-1.5 px-2 rounded-xl font-black text-[10px] sm:text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-1 border-2 shadow-sm cursor-pointer active:scale-95",
                              isHongSeungActive
                                ? "bg-[#d91e2a] text-white border-[#d91e2a]"
                                : "bg-rose-50 text-[#d91e2a] border-rose-200 hover:bg-[#d91e2a] hover:text-white hover:border-[#d91e2a]"
                            )}
                            title="Play Hong Seung! (Red Wins)"
                          >
                            <Volume2 size={13} className={isHongSeungActive ? 'animate-pulse shrink-0' : 'shrink-0'} />
                            <span className="truncate">{isHongSeungActive ? 'Hong Seung!' : 'Hong Seung'}</span>
                          </button>

                          {/* 9. Tae-jang (Exit Mat) */}
                          <button
                            type="button"
                            onClick={() => speakTaekwondoCommand('taejang', setActiveVoicePhase)}
                            className={cn(
                              "min-h-[38px] sm:min-h-[42px] py-1.5 px-2 rounded-xl font-black text-[10px] sm:text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-1 border-2 shadow-sm cursor-pointer active:scale-95",
                              isTaejangActive
                                ? "bg-slate-700 text-white border-slate-700"
                                : "bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-700 hover:text-white hover:border-slate-700"
                            )}
                            title="Play Tae-jang (Exit the mat)"
                          >
                            <Volume2 size={13} className={isTaejangActive ? 'animate-pulse shrink-0' : 'shrink-0'} />
                            <span className="truncate">{isTaejangActive ? 'Tae-jang!' : 'Tae-jang'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Poomsae Screen 2 — Live 3 / 5 / 7 Judge Panel */}
              {controllerMode === 'poomsae' && onUpdatePoomsaeTarget && (() => {
                const targetMatches =
                  !poomsaeScoringTarget?.boutKey ||
                  poomsaeScoringTarget.boutKey === 'idle' ||
                  poomsaeScoringTarget.boutKey === currentBoutKeyForTimer;
                const judgeCount: 3 | 5 | 7 =
                  (targetMatches ? poomsaeScoringTarget?.judgeCount : undefined) ||
                  defaultPoomsaeJudgeCount ||
                  5;
                const hasRedAthlete = Boolean(
                  current?.red_name &&
                    current.red_name.trim() !== '' &&
                    current.red_name.trim() !== '---' &&
                    current.red_name.trim().toUpperCase() !== 'BYE'
                );
                const activeSide: 'blue' | 'red' = !hasRedAthlete
                  ? 'blue'
                  : (targetMatches ? poomsaeScoringTarget?.activeSide : undefined) || 'blue';
                const activePoomsae: 1 | 2 =
                  ringPoomsaeCount === 1
                    ? 1
                    : ((targetMatches ? poomsaeScoringTarget?.activePoomsae : undefined) || 1);
                const showOnScreen2 =
                  targetMatches && poomsaeScoringTarget?.showFinalScoreOnScreen !== undefined
                    ? poomsaeScoringTarget.showFinalScoreOnScreen
                    : true;
                const judgeRevealMode: 'one_by_one' | 'all_submitted' =
                  poomsaeScoringTarget?.judgeRevealMode || defaultPoomsaeRevealMode || 'one_by_one';
                const clearedAt = targetMatches && poomsaeScoringTarget?.clearedAt ? poomsaeScoringTarget.clearedAt : 0;

                const boutJudgeScores = poomsaeJudgeScores.filter((s) => {
                  if (Number(s.ringNumber) !== Number(ring.ringNumber)) return false;
                  if (String(s.boutNumber) !== String(current.bout)) return false;
                  const evA = String(current.eventId || currentEventId || 'default');
                  const evB = String(s.eventId || 'default');
                  if (evA !== evB && current.eventId && s.eventId) return false;
                  if (clearedAt > 0 && s.submittedAt < clearedAt) return false;
                  return true;
                });

                const activeTargetScores = boutJudgeScores.filter(
                  (s) => s.side === activeSide && s.poomsaeNo === activePoomsae
                );
                const activePanelResult = calculatePoomsaePanelScore(activeTargetScores, judgeCount);

                const computeSideFinalDetails = (side: 'blue' | 'red') => {
                  const sScores = boutJudgeScores.filter((s) => s.side === side);
                  const p1R = calculatePoomsaePanelScore(sScores.filter((s) => s.poomsaeNo === 1), judgeCount);
                  const p2R = ringPoomsaeCount === 2
                    ? calculatePoomsaePanelScore(sScores.filter((s) => s.poomsaeNo === 2), judgeCount)
                    : calculatePoomsaePanelScore([], judgeCount);
                  const p1Val = p1R.isComplete ? p1R.totalScore : null;
                  const p2Val = ringPoomsaeCount === 2 && p2R.isComplete ? p2R.totalScore : null;
                  if (ringPoomsaeCount === 2 && p1Val !== null && p2Val !== null) {
                    return {
                      total: round2(p1Val + p2Val),
                      accuracy: round2(p1R.avgAccuracy + p2R.avgAccuracy),
                      presentation: round2(p1R.avgPresentation + p2R.avgPresentation),
                      p1Total: p1Val,
                      p2Total: p2Val,
                    };
                  }
                  if (p1Val !== null) {
                    return {
                      total: p1Val,
                      accuracy: p1R.avgAccuracy,
                      presentation: p1R.avgPresentation,
                      p1Total: p1Val,
                      p2Total: null,
                    };
                  }
                  if (ringPoomsaeCount === 2 && p2Val !== null) {
                    return {
                      total: p2Val,
                      accuracy: p2R.avgAccuracy,
                      presentation: p2R.avgPresentation,
                      p1Total: null,
                      p2Total: p2Val,
                    };
                  }
                  return { total: null, accuracy: null, presentation: null, p1Total: null, p2Total: null };
                };
                const blueFinalDetails = computeSideFinalDetails('blue');
                const redFinalDetails = hasRedAthlete
                  ? computeSideFinalDetails('red')
                  : { total: null, accuracy: null, presentation: null, p1Total: null, p2Total: null };
                const blueFinal = blueFinalDetails.total;
                const redFinal = redFinalDetails.total;

                const copyWithFeedback = (tag: string, url: string) => {
                  if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(url).then(() => {
                      setCopiedJudgeTag(tag);
                      setTimeout(() => setCopiedJudgeTag((curr) => (curr === tag ? null : curr)), 1800);
                    }).catch(() => {});
                  }
                };

                return (
                  <div className="pt-3 border-t border-slate-100 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-1.5">
                        <Users2 size={13} className="text-red-600" />
                        Poomsae Screen 2 — Judge Panels (Side-by-Side)
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200" title="Choose 1 Poomsae or 2 Poomsae (accumulated P1 + P2 points)">
                          {([1, 2] as const).map((pCnt) => (
                            <button
                              key={pCnt}
                              type="button"
                              onClick={() => onUpdatePoomsaeTarget({ poomsaeCount: pCnt, ...(pCnt === 1 ? { activePoomsae: 1 } : {}) })}
                              className={cn(
                                "px-2 py-1 text-[10px] font-black rounded-md transition-all cursor-pointer whitespace-nowrap",
                                ringPoomsaeCount === pCnt
                                  ? "bg-red-600 text-white shadow-sm"
                                  : "text-slate-600 hover:text-slate-900"
                              )}
                            >
                              {pCnt} Poomsae
                            </button>
                          ))}
                        </div>
                        <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                          {([3, 5, 7] as const).map((cnt) => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => onUpdatePoomsaeTarget({ judgeCount: cnt })}
                              className={cn(
                                "px-2 py-1 text-[10px] font-black rounded-md transition-all cursor-pointer",
                                judgeCount === cnt
                                  ? "bg-slate-900 text-white shadow-sm"
                                  : "text-slate-600 hover:text-slate-900"
                              )}
                            >
                              {cnt}J
                            </button>
                          ))}
                        </div>
                        <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200" title="Show Referee & Judge points One by One as entered, or After All judges enter">
                          <button
                            type="button"
                            onClick={() => onUpdatePoomsaeTarget({ judgeRevealMode: 'one_by_one' })}
                            className={cn(
                              "px-2 py-1 text-[10px] font-black uppercase rounded-md transition-all cursor-pointer",
                              judgeRevealMode === 'one_by_one'
                                ? "bg-blue-600 text-white shadow-sm"
                                : "text-slate-600 hover:text-slate-900"
                            )}
                          >
                            One by One
                          </button>
                          <button
                            type="button"
                            onClick={() => onUpdatePoomsaeTarget({ judgeRevealMode: 'all_submitted' })}
                            className={cn(
                              "px-2 py-1 text-[10px] font-black uppercase rounded-md transition-all cursor-pointer",
                              judgeRevealMode === 'all_submitted'
                                ? "bg-amber-400 text-slate-950 shadow-sm"
                                : "text-slate-600 hover:text-slate-900"
                            )}
                          >
                            After All
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => onUpdatePoomsaeTarget({ showFinalScoreOnScreen: !showOnScreen2 })}
                          className={cn(
                            "px-2.5 py-1 rounded-lg text-[10px] font-black uppercase border transition-colors cursor-pointer",
                            showOnScreen2
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-slate-100 text-slate-500 border-slate-200"
                          )}
                        >
                          {showOnScreen2 ? "Screen 2: ON" : "Screen 2: OFF"}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            copyWithFeedback(
                              'screen1',
                              `${window.location.origin}${window.location.pathname}?view=poomsae&ring=${ring.ringNumber}`
                            )
                          }
                          className="px-2.5 py-1 rounded-lg text-[10px] font-black uppercase bg-blue-700 text-white hover:bg-blue-600 flex items-center gap-1 cursor-pointer shadow-sm transition-colors"
                          title="Copy dedicated URL for Court Screen 1 monitor"
                        >
                          {copiedJudgeTag === 'screen1' ? <Check size={11} className="text-emerald-300" /> : <Copy size={11} />}
                          <span>{copiedJudgeTag === 'screen1' ? 'Copied' : 'Screen 1 URL'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            copyWithFeedback(
                              'screen2',
                              `${window.location.origin}${window.location.pathname}?view=poomsae2&ring=${ring.ringNumber}`
                            )
                          }
                          className="px-2.5 py-1 rounded-lg text-[10px] font-black uppercase bg-slate-900 text-white hover:bg-slate-800 flex items-center gap-1 cursor-pointer transition-colors"
                          title="Copy dedicated URL for Poomsae Screen 2 monitor"
                        >
                          {copiedJudgeTag === 'screen2' ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                          <span>{copiedJudgeTag === 'screen2' ? 'Copied' : 'Screen 2 URL'}</span>
                        </button>

                        {Array.from({ length: judgeCount }, (_, idx) => idx + 1).map((jNum) => {
                          const tag = `j_url_${jNum}`;
                          const isCopied = copiedJudgeTag === tag;
                          const isConnected = isJudgeConnected(jNum);
                          return (
                            <button
                              key={jNum}
                              type="button"
                              onClick={() =>
                                copyWithFeedback(
                                  tag,
                                  `${window.location.origin}${window.location.pathname}?view=judge&ring=${ring.ringNumber}&judge=${jNum}`
                                )
                              }
                              className={cn(
                                "px-2 py-1 rounded-lg text-[10px] font-black uppercase border transition-colors cursor-pointer flex items-center gap-1.5",
                                isCopied
                                  ? "bg-emerald-700 text-white border-emerald-700"
                                  : isConnected
                                    ? "bg-emerald-600 text-white border-emerald-500 hover:bg-emerald-700 shadow-sm"
                                    : "bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700"
                              )}
                              title={isConnected ? `Judge ${jNum} connected — click to copy URL` : `Copy Judge ${jNum} scoring URL`}
                            >
                              {isCopied ? (
                                <Check size={11} />
                              ) : isConnected ? (
                                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse shrink-0" />
                              ) : (
                                <Copy size={11} />
                              )}
                              <span>
                                {isCopied
                                  ? 'Copied'
                                  : isConnected
                                    ? `J${jNum} URL · Connected`
                                    : `J${jNum} URL`}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Poomsae Form Switcher (1 Poomsae vs P1 / P2) */}
                    <div className="flex items-center justify-between gap-2">
                      {ringPoomsaeCount === 1 ? (
                        <div className="inline-flex items-center gap-2 bg-slate-100 px-3 py-1 rounded-lg border border-slate-200">
                          <span className="text-xs font-black uppercase text-slate-900">Poomsae 1</span>
                          <span className="text-[10px] font-bold text-slate-500 uppercase">· Single Poomsae (Max 10.00)</span>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                            {([1, 2] as const).map((pNo) => (
                              <button
                                key={pNo}
                                type="button"
                                onClick={() => onUpdatePoomsaeTarget({ activePoomsae: pNo })}
                                className={cn(
                                  "px-3 py-1 rounded-md text-xs font-black uppercase transition-all cursor-pointer",
                                  activePoomsae === pNo ? "bg-amber-400 text-slate-950 shadow-sm" : "text-slate-600"
                                )}
                              >
                                Poomsae {pNo}
                              </button>
                            ))}
                          </div>
                          <span className="text-[10px] font-bold text-slate-500 uppercase">
                            2 Poomsae Accumulated (P1 + P2)
                          </span>
                        </div>
                      )}
                    </div>

                    {/* SIDE-BY-SIDE BLUE & RED JUDGE PANELS (ALWAYS SIDE-BY-SIDE ON HP & IPAD) */}
                    <div className={cn("grid gap-2.5 sm:gap-4", hasRedAthlete ? "grid-cols-2" : "grid-cols-1")}>
                      {/* BLUE (CHUNG) PANEL */}
                      {(() => {
                        const blueScores = boutJudgeScores.filter((s) => s.side === 'blue' && s.poomsaeNo === activePoomsae);
                        const blueRes = calculatePoomsaePanelScore(blueScores, judgeCount);
                        const blueCanReveal = judgeRevealMode === 'one_by_one' || blueRes.isComplete;
                        return (
                          <div className="bg-blue-950/20 border-2 border-blue-500/40 rounded-2xl p-3.5 space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-black uppercase text-[#00a2e8] flex items-center gap-1.5">
                                Chung (Blue) · P{activePoomsae}
                              </span>
                              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                                {!blueCanReveal && blueRes.submittedCount > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-black uppercase">
                                    Hidden until {judgeCount}/{judgeCount}
                                  </span>
                                )}
                                <span className="font-mono text-xs font-bold text-slate-700 tabular-nums">
                                  {blueRes.submittedCount}/{judgeCount} submitted
                                </span>
                                {onClearPoomsaeScores && (
                                  <button
                                    type="button"
                                    onClick={() => onClearPoomsaeScores({ side: 'blue', poomsaeNo: activePoomsae })}
                                    className="px-2 py-0.5 rounded text-[9px] font-bold uppercase bg-slate-100 hover:bg-red-50 text-slate-600 hover:text-red-600 border border-slate-200 transition-colors cursor-pointer"
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className={cn("grid gap-1", judgeCount === 3 ? "grid-cols-3" : judgeCount === 5 ? "grid-cols-5" : "grid-cols-7")}>
                              {Array.from({ length: judgeCount }, (_, idx) => idx + 1).map((jNum) => {
                                const scoreDoc = blueScores.find((s) => Number(s.judgeNumber) === jNum);
                                const isAccLow = blueCanReveal && blueRes.droppedAccuracyMinJudge === jNum;
                                const isAccHigh = blueCanReveal && blueRes.droppedAccuracyMaxJudge === jNum;
                                const isPresLow = blueCanReveal && blueRes.droppedPresentationMinJudge === jNum;
                                const isPresHigh = blueCanReveal && blueRes.droppedPresentationMaxJudge === jNum;
                                return (
                                  <button
                                    key={jNum}
                                    type="button"
                                    onClick={() =>
                                      setEditingJudge({
                                        side: 'blue',
                                        poomsaeNo: activePoomsae,
                                        judgeNumber: jNum,
                                        accuracy: scoreDoc ? scoreDoc.accuracy.toFixed(1) : '4.0',
                                        presentation: scoreDoc ? scoreDoc.presentation.toFixed(1) : '6.0',
                                      })
                                    }
                                    title={
                                      scoreDoc && !blueCanReveal
                                        ? `Judge ${jNum} entered (hidden until all ${judgeCount} judges enter) — click to edit`
                                        : `Click to edit Judge ${jNum} score for Blue`
                                    }
                                    className={cn(
                                      "p-1 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center min-h-[52px] hover:ring-2 hover:ring-blue-400",
                                      editingJudge?.side === 'blue' && editingJudge?.judgeNumber === jNum && editingJudge?.poomsaeNo === activePoomsae
                                        ? "bg-blue-100 border-blue-500 ring-2 ring-blue-500 text-slate-900"
                                        : scoreDoc
                                          ? "bg-emerald-50/80 border-emerald-300 text-slate-900"
                                          : "bg-white border-slate-200 text-slate-500"
                                    )}
                                  >
                                    <span className="text-[9px] font-black uppercase">J{jNum}</span>
                                    {scoreDoc ? (
                                      blueCanReveal ? (
                                        <>
                                          <span className="font-mono text-xs font-black text-slate-900 tabular-nums">
                                            {formatPoomsaeScore(scoreDoc.total)}
                                          </span>
                                          <span className="font-mono text-[8px] text-slate-500 tabular-nums">
                                            <span className={cn((isAccLow || isAccHigh) && "line-through text-red-500 font-bold")}>
                                              {scoreDoc.accuracy.toFixed(1)}
                                            </span>
                                            +
                                            <span className={cn((isPresLow || isPresHigh) && "line-through text-red-500 font-bold")}>
                                              {scoreDoc.presentation.toFixed(1)}
                                            </span>
                                          </span>
                                        </>
                                      ) : (
                                        <span className="flex flex-col items-center gap-0.5 text-emerald-700 mt-0.5">
                                          <Check size={12} className="text-emerald-600" />
                                          <span className="text-[8px] font-black uppercase leading-none">Sent</span>
                                        </span>
                                      )
                                    ) : (
                                      <span className="text-[9px] font-mono text-slate-400">--</span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>

                            {editingJudge && editingJudge.side === 'blue' && editingJudge.poomsaeNo === activePoomsae && (
                              <div className="bg-white border border-blue-300 rounded-xl p-2.5 space-y-2 shadow-sm">
                                <div className="flex items-center justify-between text-[10px] font-black uppercase text-blue-700">
                                  <span>Edit J{editingJudge.judgeNumber} (Blue · P{activePoomsae})</span>
                                  <span className="font-mono text-slate-900">
                                    Total: {round2(clampAccuracy(parseFloat(editingJudge.accuracy) || 0) + clampPresentation(parseFloat(editingJudge.presentation) || 0)).toFixed(2)}
                                  </span>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <label className="space-y-0.5">
                                    <span className="block text-[9px] font-bold uppercase text-slate-500">Accuracy (0–4.0)</span>
                                    <input
                                      type="number"
                                      step="0.1"
                                      min="0"
                                      max="4"
                                      value={editingJudge.accuracy}
                                      onChange={(e) => setEditingJudge({ ...editingJudge, accuracy: e.target.value })}
                                      className="w-full px-2 py-1 rounded-lg border border-slate-300 text-xs font-mono font-bold text-slate-900 outline-none focus:border-blue-500"
                                    />
                                  </label>
                                  <label className="space-y-0.5">
                                    <span className="block text-[9px] font-bold uppercase text-slate-500">Pres (0–6.0)</span>
                                    <input
                                      type="number"
                                      step="0.1"
                                      min="0"
                                      max="6"
                                      value={editingJudge.presentation}
                                      onChange={(e) => setEditingJudge({ ...editingJudge, presentation: e.target.value })}
                                      className="w-full px-2 py-1 rounded-lg border border-slate-300 text-xs font-mono font-bold text-slate-900 outline-none focus:border-blue-500"
                                    />
                                  </label>
                                </div>
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingJudge(null)}
                                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[10px] font-bold uppercase cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSavingJudgeEdit}
                                    onClick={handleSaveJudgeEdit}
                                    className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-black uppercase cursor-pointer disabled:opacity-50"
                                  >
                                    {isSavingJudgeEdit ? 'Saving...' : 'Save'}
                                  </button>
                                </div>
                              </div>
                            )}

                            <div className="bg-slate-900 text-white rounded-xl p-2.5 flex items-center justify-between text-xs font-mono">
                              {blueCanReveal ? (
                                <>
                                  <span>Acc {formatPoomsaeScore(blueRes.avgAccuracy)} + Pres {formatPoomsaeScore(blueRes.avgPresentation)}</span>
                                  <span className="text-amber-300 font-black text-sm">
                                    {blueRes.submittedCount > 0 ? formatPoomsaeScore(blueRes.totalScore) : '-.--'}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <span className="text-amber-200">Waiting all judges ({blueRes.submittedCount}/{judgeCount})</span>
                                  <span className="text-slate-400 font-black text-sm">-.--</span>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })()}

                      {/* RED (HONG) PANEL */}
                      {hasRedAthlete && (() => {
                        const redScores = boutJudgeScores.filter((s) => s.side === 'red' && s.poomsaeNo === activePoomsae);
                        const redRes = calculatePoomsaePanelScore(redScores, judgeCount);
                        const redCanReveal = judgeRevealMode === 'one_by_one' || redRes.isComplete;
                        return (
                          <div className="bg-red-950/20 border-2 border-red-500/40 rounded-2xl p-3.5 space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-black uppercase text-[#ed1c24] flex items-center gap-1.5">
                                Hong (Red) · P{activePoomsae}
                              </span>
                              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                                {!redCanReveal && redRes.submittedCount > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-black uppercase">
                                    Hidden until {judgeCount}/{judgeCount}
                                  </span>
                                )}
                                <span className="font-mono text-xs font-bold text-slate-700 tabular-nums">
                                  {redRes.submittedCount}/{judgeCount} submitted
                                </span>
                                {onClearPoomsaeScores && (
                                  <button
                                    type="button"
                                    onClick={() => onClearPoomsaeScores({ side: 'red', poomsaeNo: activePoomsae })}
                                    className="px-2 py-0.5 rounded text-[9px] font-bold uppercase bg-slate-100 hover:bg-red-50 text-slate-600 hover:text-red-600 border border-slate-200 transition-colors cursor-pointer"
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className={cn("grid gap-1", judgeCount === 3 ? "grid-cols-3" : judgeCount === 5 ? "grid-cols-5" : "grid-cols-7")}>
                              {Array.from({ length: judgeCount }, (_, idx) => idx + 1).map((jNum) => {
                                const scoreDoc = redScores.find((s) => Number(s.judgeNumber) === jNum);
                                const isAccLow = redCanReveal && redRes.droppedAccuracyMinJudge === jNum;
                                const isAccHigh = redCanReveal && redRes.droppedAccuracyMaxJudge === jNum;
                                const isPresLow = redCanReveal && redRes.droppedPresentationMinJudge === jNum;
                                const isPresHigh = redCanReveal && redRes.droppedPresentationMaxJudge === jNum;
                                return (
                                  <button
                                    key={jNum}
                                    type="button"
                                    onClick={() =>
                                      setEditingJudge({
                                        side: 'red',
                                        poomsaeNo: activePoomsae,
                                        judgeNumber: jNum,
                                        accuracy: scoreDoc ? scoreDoc.accuracy.toFixed(1) : '4.0',
                                        presentation: scoreDoc ? scoreDoc.presentation.toFixed(1) : '6.0',
                                      })
                                    }
                                    title={
                                      scoreDoc && !redCanReveal
                                        ? `Judge ${jNum} entered (hidden until all ${judgeCount} judges enter) — click to edit`
                                        : `Click to edit Judge ${jNum} score for Red`
                                    }
                                    className={cn(
                                      "p-1 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center min-h-[52px] hover:ring-2 hover:ring-red-400",
                                      editingJudge?.side === 'red' && editingJudge?.judgeNumber === jNum && editingJudge?.poomsaeNo === activePoomsae
                                        ? "bg-red-100 border-red-500 ring-2 ring-red-500 text-slate-900"
                                        : scoreDoc
                                          ? "bg-emerald-50/80 border-emerald-300 text-slate-900"
                                          : "bg-white border-slate-200 text-slate-500"
                                    )}
                                  >
                                    <span className="text-[9px] font-black uppercase">J{jNum}</span>
                                    {scoreDoc ? (
                                      redCanReveal ? (
                                        <>
                                          <span className="font-mono text-xs font-black text-slate-900 tabular-nums">
                                            {formatPoomsaeScore(scoreDoc.total)}
                                          </span>
                                          <span className="font-mono text-[8px] text-slate-500 tabular-nums">
                                            <span className={cn((isAccLow || isAccHigh) && "line-through text-red-500 font-bold")}>
                                              {scoreDoc.accuracy.toFixed(1)}
                                            </span>
                                            +
                                            <span className={cn((isPresLow || isPresHigh) && "line-through text-red-500 font-bold")}>
                                              {scoreDoc.presentation.toFixed(1)}
                                            </span>
                                          </span>
                                        </>
                                      ) : (
                                        <span className="flex flex-col items-center gap-0.5 text-emerald-700 mt-0.5">
                                          <Check size={12} className="text-emerald-600" />
                                          <span className="text-[8px] font-black uppercase leading-none">Sent</span>
                                        </span>
                                      )
                                    ) : (
                                      <span className="text-[9px] font-mono text-slate-400">--</span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>

                            {editingJudge && editingJudge.side === 'red' && editingJudge.poomsaeNo === activePoomsae && (
                              <div className="bg-white border border-red-300 rounded-xl p-2.5 space-y-2 shadow-sm">
                                <div className="flex items-center justify-between text-[10px] font-black uppercase text-red-700">
                                  <span>Edit J{editingJudge.judgeNumber} (Red · P{activePoomsae})</span>
                                  <span className="font-mono text-slate-900">
                                    Total: {round2(clampAccuracy(parseFloat(editingJudge.accuracy) || 0) + clampPresentation(parseFloat(editingJudge.presentation) || 0)).toFixed(2)}
                                  </span>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <label className="space-y-0.5">
                                    <span className="block text-[9px] font-bold uppercase text-slate-500">Accuracy (0–4.0)</span>
                                    <input
                                      type="number"
                                      step="0.1"
                                      min="0"
                                      max="4"
                                      value={editingJudge.accuracy}
                                      onChange={(e) => setEditingJudge({ ...editingJudge, accuracy: e.target.value })}
                                      className="w-full px-2 py-1 rounded-lg border border-slate-300 text-xs font-mono font-bold text-slate-900 outline-none focus:border-red-500"
                                    />
                                  </label>
                                  <label className="space-y-0.5">
                                    <span className="block text-[9px] font-bold uppercase text-slate-500">Pres (0–6.0)</span>
                                    <input
                                      type="number"
                                      step="0.1"
                                      min="0"
                                      max="6"
                                      value={editingJudge.presentation}
                                      onChange={(e) => setEditingJudge({ ...editingJudge, presentation: e.target.value })}
                                      className="w-full px-2 py-1 rounded-lg border border-slate-300 text-xs font-mono font-bold text-slate-900 outline-none focus:border-red-500"
                                    />
                                  </label>
                                </div>
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingJudge(null)}
                                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[10px] font-bold uppercase cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSavingJudgeEdit}
                                    onClick={handleSaveJudgeEdit}
                                    className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[10px] font-black uppercase cursor-pointer disabled:opacity-50"
                                  >
                                    {isSavingJudgeEdit ? 'Saving...' : 'Save'}
                                  </button>
                                </div>
                              </div>
                            )}

                            <div className="bg-slate-900 text-white rounded-xl p-2.5 flex items-center justify-between text-xs font-mono">
                              {redCanReveal ? (
                                <>
                                  <span>Acc {formatPoomsaeScore(redRes.avgAccuracy)} + Pres {formatPoomsaeScore(redRes.avgPresentation)}</span>
                                  <span className="text-amber-300 font-black text-sm">
                                    {redRes.submittedCount > 0 ? formatPoomsaeScore(redRes.totalScore) : '-.--'}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <span className="text-amber-200">Waiting all judges ({redRes.submittedCount}/{judgeCount})</span>
                                  <span className="text-slate-400 font-black text-sm">-.--</span>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {/* Final Calculated Match Score Output Bar */}
                    <div className="bg-slate-900 text-white rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 font-mono">
                      <div>
                        <div className="text-[9px] uppercase tracking-wider text-slate-400 font-bold">
                          Match Totals · {ringPoomsaeCount === 2 ? '2 Poomsae (P1 + P2 Accumulated)' : '1 Poomsae'}
                        </div>
                        <div className="text-xs text-slate-200">Official Poomsae Final Score Summary</div>
                      </div>
                      {(() => {
                        const winnerColor: 'BLUE' | 'RED' | 'TIE' | null = hasRedAthlete
                          ? blueFinal !== null && redFinal !== null
                            ? blueFinal > redFinal
                              ? 'BLUE'
                              : redFinal > blueFinal
                                ? 'RED'
                                : 'TIE'
                            : null
                          : blueFinal !== null
                            ? 'BLUE'
                            : null;

                        if (!winnerColor) return null;

                        if (winnerColor === 'BLUE') {
                          return (
                            <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-[#0077c8]/30 border border-cyan-400/60 shadow-sm">
                              <span className="w-2.5 h-2.5 rounded-full bg-[#00a2e8] shrink-0" />
                              <span className="text-xs sm:text-sm font-black tracking-wider uppercase text-cyan-300">
                                BLUE WINNER
                              </span>
                            </div>
                          );
                        }
                        if (winnerColor === 'RED') {
                          return (
                            <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-[#d91e2a]/30 border border-red-400/60 shadow-sm">
                              <span className="w-2.5 h-2.5 rounded-full bg-[#ff3b47] shrink-0" />
                              <span className="text-xs sm:text-sm font-black tracking-wider uppercase text-red-300">
                                RED WINNER
                              </span>
                            </div>
                          );
                        }
                        return (
                          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/60 shadow-sm">
                            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
                            <span className="text-xs sm:text-sm font-black tracking-wider uppercase text-amber-300">
                              TIE
                            </span>
                          </div>
                        );
                      })()}
                      <div className="flex items-center gap-4 text-right">
                        <div>
                          <div className="text-[9px] uppercase text-cyan-300 font-black">Blue Final</div>
                          <div className="text-base sm:text-lg font-black text-white">
                            {blueFinal !== null ? formatPoomsaeScore(blueFinal) : '-.--'}
                          </div>
                          {blueFinalDetails.accuracy !== null && blueFinalDetails.presentation !== null && (
                            <div className="text-[10px] font-bold tabular-nums flex items-center justify-end gap-1.5">
                              <span className="text-cyan-200">{formatPoomsaeScore(blueFinalDetails.accuracy)}</span>
                              <span className="text-slate-500">/</span>
                              <span className="text-amber-300">{formatPoomsaeScore(blueFinalDetails.presentation)}</span>
                            </div>
                          )}
                          {ringPoomsaeCount === 2 && (blueFinalDetails.p1Total !== null || blueFinalDetails.p2Total !== null) && (
                            <div className="text-[9px] text-cyan-200/80 tabular-nums">
                              P1: {blueFinalDetails.p1Total !== null ? formatPoomsaeScore(blueFinalDetails.p1Total) : '-.--'} + P2: {blueFinalDetails.p2Total !== null ? formatPoomsaeScore(blueFinalDetails.p2Total) : '-.--'}
                            </div>
                          )}
                        </div>
                        {hasRedAthlete && (
                          <div>
                            <div className="text-[9px] uppercase text-red-300 font-black">Red Final</div>
                            <div className="text-base sm:text-lg font-black text-white">
                              {redFinal !== null ? formatPoomsaeScore(redFinal) : '-.--'}
                            </div>
                            {redFinalDetails.accuracy !== null && redFinalDetails.presentation !== null && (
                              <div className="text-[10px] font-bold tabular-nums flex items-center justify-end gap-1.5">
                                <span className="text-red-100">{formatPoomsaeScore(redFinalDetails.accuracy)}</span>
                                <span className="text-slate-500">/</span>
                                <span className="text-amber-300">{formatPoomsaeScore(redFinalDetails.presentation)}</span>
                              </div>
                            )}
                            {ringPoomsaeCount === 2 && (redFinalDetails.p1Total !== null || redFinalDetails.p2Total !== null) && (
                              <div className="text-[9px] text-red-200/80 tabular-nums">
                                P1: {redFinalDetails.p1Total !== null ? formatPoomsaeScore(redFinalDetails.p1Total) : '-.--'} + P2: {redFinalDetails.p2Total !== null ? formatPoomsaeScore(redFinalDetails.p2Total) : '-.--'}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {onWinnerSelect && (
                <div className="pt-4 border-t border-slate-100">
                  {isPoomsaeMode ? (
                    <div className="space-y-4">
                      <p className="text-center text-[10px] font-black text-slate-400 uppercase tracking-widest">Poomsae Final Score</p>
                      
                      <div className="flex items-center justify-center gap-6">
                        <div className="flex flex-col items-center gap-2">
                          <span className="text-[10px] font-black uppercase text-[#00a2e8]">Blue Score</span>
                          <input 
                            type="number"
                            step="0.01"
                            className="w-32 h-20 text-center border-2 border-[#00a2e8] rounded-lg font-black text-3xl bg-[#0e1726] text-white focus:outline-none focus:ring-2 focus:ring-[#00a2e8]"
                            value={points.r1Blue || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setPoints(p => {
                                let winner = p.r1Winner;
                                if (val !== '' && p.r1Red !== '') {
                                  const b = parseFloat(val);
                                  const r = parseFloat(p.r1Red);
                                  if (!isNaN(b) && !isNaN(r)) {
                                    if (b > r) winner = 'Blue';
                                    else if (r > b) winner = 'Red';
                                  }
                                } else if (val === '' && p.r1Red === '') {
                                  winner = '';
                                }
                                return { ...p, r1Blue: val, r1Winner: winner };
                              });
                              handlePointsUpdate();
                            }}
                          />
                        </div>

                        {current?.red_name && current.red_name !== '---' && !current.red_name.includes('WINNER') && (
                          <div className="flex flex-col items-center gap-2">
                            <span className="text-[10px] font-black uppercase text-[#ed1c24]">Red Score</span>
                            <input 
                              type="number"
                              step="0.01"
                              className="w-32 h-20 text-center border-2 border-[#ed1c24] rounded-lg font-black text-3xl bg-[#0e1726] text-white focus:outline-none focus:ring-2 focus:ring-[#ed1c24]"
                              value={points.r1Red || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setPoints(p => {
                                  let winner = p.r1Winner;
                                  if (val !== '' && p.r1Blue !== '') {
                                    const r = parseFloat(val);
                                    const b = parseFloat(p.r1Blue);
                                    if (!isNaN(b) && !isNaN(r)) {
                                      if (b > r) winner = 'Blue';
                                      else if (r > b) winner = 'Red';
                                    }
                                  } else if (val === '' && p.r1Blue === '') {
                                    winner = '';
                                  }
                                  return { ...p, r1Red: val, r1Winner: winner };
                                });
                                handlePointsUpdate();
                              }}
                            />
                          </div>
                        )}
                      </div>

                      <button 
                        onClick={() => {
                          let winner = 'Completed';
                          if (current?.red_name && current.red_name !== '---' && !current.red_name.includes('WINNER') && points.r1Blue && points.r1Red) {
                            const b = parseFloat(points.r1Blue);
                            const r = parseFloat(points.r1Red);
                            if (!isNaN(b) && !isNaN(r)) {
                              if (b > r) winner = 'Blue';
                              else if (r > b) winner = 'Red';
                            }
                          }
                          onWinnerSelect(winner);
                        }}
                        className="w-full py-4 bg-green-600 hover:bg-green-700 text-white rounded-xl font-black text-xs uppercase tracking-widest shadow-lg shadow-green-200 transition-all active:scale-95 flex items-center justify-center gap-2"
                      >
                        <CheckCircle2 size={18} />
                        Submit Score & Complete
                      </button>
                    </div>
                  ) : (
                    (layout === 'point' && controllerMode !== 'poomsae') ? (
                      <>
                        {waychampMatStatus && (waychampMatStatus.timer !== undefined && waychampMatStatus.timer !== '') && (() => {
                          const rawTimer = String(waychampMatStatus.timer).trim();
                          const matchMmSs = rawTimer.match(/^(\d+):(\d+)/);
                          const baseSeconds = matchMmSs
                            ? parseInt(matchMmSs[1], 10) * 60 + parseInt(matchMmSs[2], 10)
                            : /^\d+(?:\.\d+)?$/.test(rawTimer)
                              ? Math.max(0, Math.floor(parseFloat(rawTimer)))
                              : null;
                          const evUpper = String(waychampMatStatus.eventType || waychampMatStatus.lastAction || '').toUpperCase();
                          const isClockRunning =
                            evUpper === 'START_ROUND' ||
                            evUpper === 'START_MATCH' ||
                            evUpper === 'RESUME' ||
                            evUpper === 'BLUE_BODY_POINT' ||
                            evUpper === 'RED_BODY_POINT' ||
                            evUpper === 'BLUE_HEAD_POINT' ||
                            evUpper === 'RED_HEAD_POINT' ||
                            evUpper === 'BLUE_BODY_TECH_POINT' ||
                            evUpper === 'RED_BODY_TECH_POINT' ||
                            evUpper === 'BLUE_HEAD_TECH_POINT' ||
                            evUpper === 'RED_HEAD_TECH_POINT' ||
                            evUpper === 'BLUE_PUNCH_POINT' ||
                            evUpper === 'RED_PUNCH_POINT';
                          const elapsedSinceSeen =
                            isClockRunning && waychampMatStatus.lastSeenAt
                              ? Math.max(0, Math.floor((now.getTime() - Date.parse(waychampMatStatus.lastSeenAt)) / 1000))
                              : 0;
                          const displaySeconds = baseSeconds !== null ? Math.max(0, baseSeconds - Math.min(elapsedSinceSeen, 15)) : null;
                          const displayClock =
                            displaySeconds !== null
                              ? `${Math.floor(displaySeconds / 60)}:${String(displaySeconds % 60).padStart(2, '0')}`
                              : rawTimer;
                          const statusBadge =
                            evUpper === 'MATCH_FINISHED'
                              ? 'FINISHED'
                              : evUpper === 'END_ROUND'
                                ? 'END ROUND'
                                : evUpper === 'TIMEOUT' || evUpper === 'PAUSE'
                                  ? 'PAUSED'
                                  : isClockRunning
                                    ? 'RUNNING'
                                    : evUpper || 'SYNCED';
                          return (
                            <div className="mb-4 flex items-center justify-between gap-3 px-4 py-2 rounded-xl bg-slate-900 text-white border border-slate-700">
                              <div className="flex items-center gap-2 min-w-0">
                                <Clock size={14} className={isClockRunning ? "text-emerald-400 animate-pulse" : "text-amber-400"} />
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-300">
                                  Round {waychampMatStatus.round ?? 1}
                                </span>
                                <span className={cn(
                                  "px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider",
                                  isClockRunning
                                    ? "bg-emerald-500/20 text-emerald-300"
                                    : evUpper === 'MATCH_FINISHED'
                                      ? "bg-blue-500/20 text-blue-300"
                                      : "bg-amber-500/20 text-amber-300"
                                )}>
                                  {statusBadge}
                                </span>
                              </div>
                              <span className="font-mono text-2xl font-black tabular-nums tracking-tight text-white">
                                {displayClock}
                              </span>
                            </div>
                          );
                        })()}
                        <p className="text-center text-[10px] font-black text-slate-400 uppercase tracking-widest mb-3">Round Points & Winners</p>
                        <div className="grid grid-cols-4 gap-x-12 gap-y-6 mb-4 items-center">
                          <div className="flex items-center justify-center font-bold text-slate-400"></div>
                          <div className="text-center text-[10px] font-black uppercase text-slate-500">R1</div>
                          <div className="text-center text-[10px] font-black uppercase text-slate-500">R2</div>
                          <div className="text-center text-[10px] font-black uppercase text-slate-500">R3</div>
                          
                          <div className="flex items-center justify-center font-black text-[#00a2e8] text-sm uppercase">Blue</div>
                          <input 
                            type="number" 
                            className={cn(
                              "w-full h-16 sm:h-20 text-center border-2 border-[#00a2e8] transition-all font-black text-2xl sm:text-3xl focus:outline-none focus:ring-2 focus:ring-[#00a2e8] mx-auto flex items-center justify-center rounded-lg", 
                              (points.r1Winner === 'Blue' || (points.r1Winner === '' && points.r1Blue !== '' && points.r1Red !== '' && parseInt(points.r1Blue) > parseInt(points.r1Red))) 
                                ? "bg-[#00a2e8] text-white scale-110 shadow-md ring-4 ring-blue-300 border-transparent" 
                                : "bg-white text-slate-800"
                            )} 
                            value={points.r1Blue || ''} 
                            onChange={(e) => { 
                              const val = e.target.value; 
                              setPoints(p => {
                                let winner = p.r1Winner;
                                if (val !== '' && p.r1Red !== '') {
                                  const b = parseInt(val);
                                  const r = parseInt(p.r1Red);
                                  if (!isNaN(b) && !isNaN(r)) {
                                    if (b > r) winner = 'Blue';
                                    else if (r > b) winner = 'Red';
                                  }
                                } else if (val === '' && p.r1Red === '') {
                                  winner = '';
                                }
                                return { ...p, r1Blue: val, r1Winner: winner };
                              }); 
                              handlePointsUpdate(); 
                            }} 
                          />
                          <input 
                            type="number" 
                            className={cn(
                              "w-full h-16 sm:h-20 text-center border-2 border-[#00a2e8] transition-all font-black text-2xl sm:text-3xl focus:outline-none focus:ring-2 focus:ring-[#00a2e8] mx-auto flex items-center justify-center rounded-lg", 
                              (points.r2Winner === 'Blue' || (points.r2Winner === '' && points.r2Blue !== '' && points.r2Red !== '' && parseInt(points.r2Blue) > parseInt(points.r2Red))) 
                                ? "bg-[#00a2e8] text-white scale-110 shadow-md ring-4 ring-blue-300 border-transparent" 
                                : "bg-white text-slate-800"
                            )} 
                            value={points.r2Blue || ''} 
                            onChange={(e) => { 
                              const val = e.target.value; 
                              setPoints(p => {
                                let winner = p.r2Winner;
                                if (val !== '' && p.r2Red !== '') {
                                  const b = parseInt(val);
                                  const r = parseInt(p.r2Red);
                                  if (!isNaN(b) && !isNaN(r)) {
                                    if (b > r) winner = 'Blue';
                                    else if (r > b) winner = 'Red';
                                  }
                                } else if (val === '' && p.r2Red === '') {
                                  winner = '';
                                }
                                return { ...p, r2Blue: val, r2Winner: winner };
                              }); 
                              handlePointsUpdate(); 
                            }} 
                          />
                          <input 
                            type="number" 
                            className={cn(
                              "w-full h-16 sm:h-20 text-center border-2 border-[#00a2e8] transition-all font-black text-2xl sm:text-3xl focus:outline-none focus:ring-2 focus:ring-[#00a2e8] mx-auto flex items-center justify-center rounded-lg", 
                              (points.r3Winner === 'Blue' || (points.r3Winner === '' && points.r3Blue !== '' && points.r3Red !== '' && parseInt(points.r3Blue) > parseInt(points.r3Red))) 
                                ? "bg-[#00a2e8] text-white scale-110 shadow-md ring-4 ring-blue-300 border-transparent" 
                                : "bg-white text-slate-800"
                            )} 
                            value={points.r3Blue || ''} 
                            onChange={(e) => { 
                              const val = e.target.value; 
                              setPoints(p => {
                                let winner = p.r3Winner;
                                if (val !== '' && p.r3Red !== '') {
                                  const b = parseInt(val);
                                  const r = parseInt(p.r3Red);
                                  if (!isNaN(b) && !isNaN(r)) {
                                    if (b > r) winner = 'Blue';
                                    else if (r > b) winner = 'Red';
                                  }
                                } else if (val === '' && p.r3Red === '') {
                                  winner = '';
                                }
                                return { ...p, r3Blue: val, r3Winner: winner };
                              }); 
                              handlePointsUpdate(); 
                            }} 
                          />
                          
                          <div className="flex items-center justify-center font-black text-[#ed1c24] text-sm uppercase">Red</div>
                          <input 
                            type="number" 
                            className={cn(
                              "w-full h-16 sm:h-20 text-center border-2 border-[#ed1c24] transition-all font-black text-2xl sm:text-3xl focus:outline-none focus:ring-2 focus:ring-[#ed1c24] mx-auto flex items-center justify-center rounded-lg", 
                              (points.r1Winner === 'Red' || (points.r1Winner === '' && points.r1Red !== '' && points.r1Blue !== '' && parseInt(points.r1Red) > parseInt(points.r1Blue))) 
                                ? "bg-[#ed1c24] text-white scale-110 shadow-md ring-4 ring-red-300 border-transparent" 
                                : "bg-white text-slate-800"
                            )} 
                            value={points.r1Red || ''} 
                            onChange={(e) => { 
                              const val = e.target.value; 
                              setPoints(p => {
                                let winner = p.r1Winner;
                                if (val !== '' && p.r1Blue !== '') {
                                  const r = parseInt(val);
                                  const b = parseInt(p.r1Blue);
                                  if (!isNaN(b) && !isNaN(r)) {
                                    if (b > r) winner = 'Blue';
                                    else if (r > b) winner = 'Red';
                                  }
                                } else if (val === '' && p.r1Blue === '') {
                                  winner = '';
                                }
                                return { ...p, r1Red: val, r1Winner: winner };
                              }); 
                              handlePointsUpdate(); 
                            }} 
                          />
                          <input 
                            type="number" 
                            className={cn(
                              "w-full h-16 sm:h-20 text-center border-2 border-[#ed1c24] transition-all font-black text-2xl sm:text-3xl focus:outline-none focus:ring-2 focus:ring-[#ed1c24] mx-auto flex items-center justify-center rounded-lg", 
                              (points.r2Winner === 'Red' || (points.r2Winner === '' && points.r2Red !== '' && points.r2Blue !== '' && parseInt(points.r2Red) > parseInt(points.r2Blue))) 
                                ? "bg-[#ed1c24] text-white scale-110 shadow-md ring-4 ring-red-300 border-transparent" 
                                : "bg-white text-slate-800"
                            )} 
                            value={points.r2Red || ''} 
                            onChange={(e) => { 
                              const val = e.target.value; 
                              setPoints(p => {
                                let winner = p.r2Winner;
                                if (val !== '' && p.r2Blue !== '') {
                                  const r = parseInt(val);
                                  const b = parseInt(p.r2Blue);
                                  if (!isNaN(b) && !isNaN(r)) {
                                    if (b > r) winner = 'Blue';
                                    else if (r > b) winner = 'Red';
                                  }
                                } else if (val === '' && p.r2Blue === '') {
                                  winner = '';
                                }
                                return { ...p, r2Red: val, r2Winner: winner };
                              }); 
                              handlePointsUpdate(); 
                            }} 
                          />
                          <input 
                            type="number" 
                            className={cn(
                              "w-full h-16 sm:h-20 text-center border-2 border-[#ed1c24] transition-all font-black text-2xl sm:text-3xl focus:outline-none focus:ring-2 focus:ring-[#ed1c24] mx-auto flex items-center justify-center rounded-lg", 
                              (points.r3Winner === 'Red' || (points.r3Winner === '' && points.r3Red !== '' && points.r3Blue !== '' && parseInt(points.r3Red) > parseInt(points.r3Blue))) 
                                ? "bg-[#ed1c24] text-white scale-110 shadow-md ring-4 ring-red-300 border-transparent" 
                                : "bg-white text-slate-800"
                            )} 
                            value={points.r3Red || ''} 
                            onChange={(e) => { 
                              const val = e.target.value; 
                              setPoints(p => {
                                let winner = p.r3Winner;
                                if (val !== '' && p.r3Blue !== '') {
                                  const r = parseInt(val);
                                  const b = parseInt(p.r3Blue);
                                  if (!isNaN(b) && !isNaN(r)) {
                                    if (b > r) winner = 'Blue';
                                    else if (r > b) winner = 'Red';
                                  }
                                } else if (val === '' && p.r3Blue === '') {
                                  winner = '';
                                }
                                return { ...p, r3Red: val, r3Winner: winner };
                              }); 
                              handlePointsUpdate(); 
                            }} 
                          />

                          {/* Round Winner Selectors Row */}
                          <div className="flex items-center justify-center font-black text-slate-400 text-[10px] uppercase text-center leading-tight">Winner</div>
                          {/* R1 Selector */}
                          <div className="flex justify-center items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                const newVal = points.r1Winner === 'Blue' ? '' : 'Blue';
                                setPoints(p => ({ ...p, r1Winner: newVal }));
                                handlePointsUpdate();
                              }}
                              className={cn(
                                "h-7 flex-1 text-[10px] font-black rounded-none transition-all flex items-center justify-center",
                                points.r1Winner === 'Blue'
                                  ? "bg-[#00a2e8] text-white shadow-md shadow-blue-500/20 ring-2 ring-blue-300"
                                  : "bg-slate-50 text-slate-500 hover:bg-blue-50 hover:text-[#00a2e8] border border-slate-200"
                              )}
                              title="Set Blue as R1 Winner"
                            >
                              B
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const newVal = points.r1Winner === 'Red' ? '' : 'Red';
                                setPoints(p => ({ ...p, r1Winner: newVal }));
                                handlePointsUpdate();
                              }}
                              className={cn(
                                "h-7 flex-1 text-[10px] font-black rounded-none transition-all flex items-center justify-center",
                                points.r1Winner === 'Red'
                                  ? "bg-[#ed1c24] text-white shadow-md shadow-red-500/20 ring-2 ring-red-300"
                                  : "bg-slate-50 text-slate-500 hover:bg-red-50 hover:text-[#ed1c24] border border-slate-200"
                              )}
                              title="Set Red as R1 Winner"
                            >
                              R
                            </button>
                          </div>
                          {/* R2 Selector */}
                          <div className="flex justify-center items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                const newVal = points.r2Winner === 'Blue' ? '' : 'Blue';
                                setPoints(p => ({ ...p, r2Winner: newVal }));
                                handlePointsUpdate();
                              }}
                              className={cn(
                                "h-7 flex-1 text-[10px] font-black rounded-none transition-all flex items-center justify-center",
                                points.r2Winner === 'Blue'
                                  ? "bg-[#00a2e8] text-white shadow-md shadow-blue-500/20 ring-2 ring-blue-300"
                                  : "bg-slate-50 text-slate-500 hover:bg-blue-50 hover:text-[#00a2e8] border border-slate-200"
                              )}
                              title="Set Blue as R2 Winner"
                            >
                              B
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const newVal = points.r2Winner === 'Red' ? '' : 'Red';
                                setPoints(p => ({ ...p, r2Winner: newVal }));
                                handlePointsUpdate();
                              }}
                              className={cn(
                                "h-7 flex-1 text-[10px] font-black rounded-none transition-all flex items-center justify-center",
                                points.r2Winner === 'Red'
                                  ? "bg-[#ed1c24] text-white shadow-md shadow-red-500/20 ring-2 ring-red-300"
                                  : "bg-slate-50 text-slate-500 hover:bg-red-50 hover:text-[#ed1c24] border border-slate-200"
                              )}
                              title="Set Red as R2 Winner"
                            >
                              R
                            </button>
                          </div>
                          {/* R3 Selector */}
                          <div className="flex justify-center items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                const newVal = points.r3Winner === 'Blue' ? '' : 'Blue';
                                setPoints(p => ({ ...p, r3Winner: newVal }));
                                handlePointsUpdate();
                              }}
                              className={cn(
                                "h-7 flex-1 text-[10px] font-black rounded-none transition-all flex items-center justify-center",
                                points.r3Winner === 'Blue'
                                  ? "bg-[#00a2e8] text-white shadow-md shadow-blue-500/20 ring-2 ring-blue-300"
                                  : "bg-slate-50 text-slate-500 hover:bg-blue-50 hover:text-[#00a2e8] border border-slate-200"
                              )}
                              title="Set Blue as R3 Winner"
                            >
                              B
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const newVal = points.r3Winner === 'Red' ? '' : 'Red';
                                setPoints(p => ({ ...p, r3Winner: newVal }));
                                handlePointsUpdate();
                              }}
                              className={cn(
                                "h-7 flex-1 text-[10px] font-black rounded-none transition-all flex items-center justify-center",
                                points.r3Winner === 'Red'
                                  ? "bg-[#ed1c24] text-white shadow-md shadow-red-500/20 ring-2 ring-red-300"
                                  : "bg-slate-50 text-slate-500 hover:bg-red-50 hover:text-[#ed1c24] border border-slate-200"
                              )}
                              title="Set Red as R3 Winner"
                            >
                              R
                            </button>
                          </div>
                        </div>
                        {!isPoomsaeMode && (
                          <button
                            type="button"
                            onClick={() => {
                              const noShowMethod = selectedWinType === 'DSQ' || selectedWinType === 'DQB' ? selectedWinType : 'WDR';
                              onWinnerSelect('No Winner', noShowMethod);
                            }}
                            className="w-full mt-2 mb-1 min-h-[38px] py-2 px-3 rounded-xl bg-amber-50 hover:bg-amber-500 text-amber-800 hover:text-white border border-amber-200 hover:border-amber-500 font-black text-[11px] sm:text-xs uppercase tracking-wider transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                            title="Use when neither competitor shows up — records No Winner and advances BYE to the next round"
                          >
                            <span>Double No-Show / No Winner ({selectedWinType === 'DSQ' || selectedWinType === 'DQB' ? selectedWinType : 'WDR'})</span>
                          </button>
                        )}
                        {!isPoomsaeMode && (
                          <div className="mt-2 mb-2 p-1.5 sm:p-2 bg-slate-50 border border-slate-200 rounded-xl">
                            <div className="flex items-center justify-between mb-1 px-1">
                              <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider">Win Method</span>
                              <span className="text-[9px] font-bold text-slate-700 bg-slate-200/80 px-1.5 py-0.5 rounded">
                                {selectedWinType === 'PTF' ? 'PTF (Final Score)' :
                                 selectedWinType === 'RSC' ? 'RSC (Referee Stop)' :
                                 selectedWinType === 'WDR' ? 'WDR (Withdrawal)' :
                                 selectedWinType === 'DSQ' ? 'DSQ (Disqualify)' : 'DQB (Unsportsmanlike)'}
                              </span>
                            </div>
                            <div className="grid grid-cols-5 gap-1">
                              {[
                                { code: 'PTF', short: 'PTF', label: 'Win by Final Score (PTF)' },
                                { code: 'RSC', short: 'RSC', label: 'Win by Referee Stops Contest (RSC)' },
                                { code: 'WDR', short: 'WDR', label: 'Win by Withdrawal (WDR)' },
                                { code: 'DSQ', short: 'DSQ', label: 'Win by Disqualification (DSQ)' },
                                { code: 'DQB', short: 'DQB', label: 'Win by Disqualification for unsportsmanlike behavior (DQB)' }
                              ].map((item) => (
                                <button
                                  key={item.code}
                                  type="button"
                                  onClick={() => setSelectedWinType(item.code)}
                                  className={cn(
                                    "py-1.5 px-0.5 font-bold rounded-lg transition-all text-center border text-[10px] sm:text-xs leading-none flex items-center justify-center min-h-[34px]",
                                    selectedWinType === item.code
                                      ? "bg-slate-900 border-slate-900 text-white shadow-sm font-black ring-1 ring-slate-400/40"
                                      : "bg-white border-slate-200 text-slate-700 hover:bg-slate-100"
                                  )}
                                  title={item.label}
                                >
                                  <span>{item.short}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        <div className="flex gap-2.5 sm:gap-4">
                          <button 
                            onClick={() => onWinnerSelect('Blue', selectedWinType)}
                            disabled={isBlueWinDisabled}
                            className={cn(
                              "flex-[1] min-h-[44px] sm:min-h-[48px] py-2 bg-[#00a2e8] text-white rounded-xl font-black text-xs sm:text-sm uppercase transition-all shadow-md px-2 break-words text-center flex items-center justify-center",
                              isBlueWinDisabled 
                                ? "opacity-30 cursor-not-allowed pointer-events-none" 
                                : "hover:shadow-[#00a2e8]/20 hover:shadow-lg active:scale-95"
                            )}
                          >
                            Mark {cleanPlaceholder(current.blue_name) || 'Blue'} Win
                          </button>
                          <button 
                            onClick={() => onWinnerSelect('Red', selectedWinType)}
                            disabled={isRedWinDisabled}
                            className={cn(
                              "flex-[1] min-h-[44px] sm:min-h-[48px] py-2 bg-[#ed1c24] text-white rounded-xl font-black text-xs sm:text-sm uppercase transition-all shadow-md px-2 break-words text-center flex items-center justify-center",
                              isRedWinDisabled 
                                ? "opacity-30 cursor-not-allowed pointer-events-none" 
                                : "hover:shadow-[#ed1c24]/20 hover:shadow-lg active:scale-95"
                            )}
                          >
                            Mark {cleanPlaceholder(current.red_name) || 'Red'} Win
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        {!isPoomsaeMode && controllerMode !== 'poomsae' && (
                          <button
                            type="button"
                            onClick={() => {
                              const noShowMethod = selectedWinType === 'DSQ' || selectedWinType === 'DQB' ? selectedWinType : 'WDR';
                              onWinnerSelect('No Winner', noShowMethod);
                            }}
                            className="w-full mb-2.5 min-h-[38px] py-2 px-3 rounded-xl bg-amber-50 hover:bg-amber-500 text-amber-800 hover:text-white border border-amber-200 hover:border-amber-500 font-black text-[11px] sm:text-xs uppercase tracking-wider transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                            title="Use when neither competitor shows up — records No Winner and advances BYE to the next round"
                          >
                            <span>Double No-Show / No Winner ({selectedWinType === 'DSQ' || selectedWinType === 'DQB' ? selectedWinType : 'WDR'})</span>
                          </button>
                        )}
                        {controllerMode !== 'poomsae' && (
                          <div className="flex items-center justify-between mb-1 sm:mb-1.5">
                            <p className="text-[9px] sm:text-[10px] font-black text-slate-400 uppercase tracking-widest">Select Winner</p>
                            <span className="text-[9px] font-bold text-slate-500 uppercase">
                              Method: <strong className="text-slate-800">{selectedWinType}</strong>
                            </span>
                          </div>
                        )}
                        {!isPoomsaeMode && controllerMode !== 'poomsae' && (
                          <div className="mt-1 mb-2 sm:mb-2.5 p-1.5 sm:p-2 bg-slate-50 border border-slate-200 rounded-xl">
                            <div className="flex items-center justify-between mb-1 px-1">
                              <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider">Win Method</span>
                              <span className="text-[9px] font-bold text-slate-700 bg-slate-200/80 px-1.5 py-0.5 rounded">
                                {selectedWinType === 'PTF' ? 'PTF (Final Score)' :
                                 selectedWinType === 'RSC' ? 'RSC (Referee Stop)' :
                                 selectedWinType === 'WDR' ? 'WDR (Withdrawal)' :
                                 selectedWinType === 'DSQ' ? 'DSQ (Disqualify)' : 'DQB (Unsportsmanlike)'}
                              </span>
                            </div>
                            <div className="grid grid-cols-5 gap-1">
                              {[
                                { code: 'PTF', short: 'PTF', label: 'Win by Final Score (PTF)' },
                                { code: 'RSC', short: 'RSC', label: 'Win by Referee Stops Contest (RSC)' },
                                { code: 'WDR', short: 'WDR', label: 'Win by Withdrawal (WDR)' },
                                { code: 'DSQ', short: 'DSQ', label: 'Win by Disqualification (DSQ)' },
                                { code: 'DQB', short: 'Win by Disqualification for unsportsmanlike behavior (DQB)' }
                              ].map((item) => (
                                <button
                                  key={item.code}
                                  type="button"
                                  onClick={() => setSelectedWinType(item.code)}
                                  className={cn(
                                    "py-1.5 px-0.5 font-bold rounded-lg transition-all text-center border text-[10px] sm:text-xs leading-none flex items-center justify-center min-h-[34px]",
                                    selectedWinType === item.code
                                      ? "bg-slate-900 border-slate-900 text-white shadow-sm font-black ring-1 ring-slate-400/40"
                                      : "bg-white border-slate-200 text-slate-700 hover:bg-slate-100"
                                  )}
                                  title={item.label}
                                >
                                  <span>{item.short}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        <div className="flex gap-2 sm:gap-4 mb-1 sm:mb-2">
                          <button 
                            onClick={() => onWinnerSelect('Blue', controllerMode === 'poomsae' ? undefined : selectedWinType)}
                            className="flex-[1.2] min-h-[100px] py-2 sm:py-3 bg-blue-50 text-[#00a2e8] hover:bg-[#00a2e8] hover:text-white rounded-xl sm:rounded-2xl font-black text-xs sm:text-base md:text-[18px] uppercase transition-all border-2 border-blue-200 hover:border-[#00a2e8] active:scale-95 px-2 sm:px-4 break-words whitespace-normal flex items-center justify-center text-center leading-tight shadow-sm hover:shadow-xl hover:shadow-blue-200/50"
                          >
                            <span>{cleanPlaceholder(current.blue_name) || 'Blue'} Wins</span>
                          </button>
                          <button 
                            onClick={() => onWinnerSelect('Red', controllerMode === 'poomsae' ? undefined : selectedWinType)}
                            className="flex-[1.2] min-h-[100px] py-2 sm:py-3 bg-red-50 text-[#ed1c24] hover:bg-[#ed1c24] hover:text-white rounded-xl sm:rounded-2xl font-black text-xs sm:text-base md:text-[18px] uppercase transition-all border-2 border-red-200 hover:border-[#ed1c24] active:scale-95 px-2 sm:px-4 break-words whitespace-normal flex items-center justify-center text-center leading-tight shadow-sm hover:shadow-xl hover:shadow-red-200/50"
                          >
                            <span>{cleanPlaceholder(current.red_name) || 'Red'} Wins</span>
                          </button>
                        </div>
                      </>
                    )
                  )}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="py-12 flex flex-col items-center justify-center text-center space-y-4">
            <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center text-slate-300">
              <Trophy size={32} />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-bold text-slate-800">Ring is currently inactive</p>
              <p className="text-xs text-slate-500">Set total bouts and start the session</p>
            </div>
            
            <div className="w-full max-w-[200px] space-y-4">
              <div className="space-y-1 text-left">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Total Bouts Today</label>
                {(() => {
                  const isSessionInProgress = ring.nextBoutNumber && ring.nextBoutNumber > 1 && ring.totalBouts && ring.nextBoutNumber <= ring.totalBouts;
                  return (
                    <>
                      <div className="flex items-center gap-2">
                        <input 
                          type="number" 
                          value={ring.totalBouts || ''}
                          onChange={(e) => onUpdateTotalBouts?.(parseInt(e.target.value) || 0)}
                          disabled={!!isSessionInProgress}
                          className={cn(
                            "w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-center",
                            isSessionInProgress && "opacity-50 cursor-not-allowed bg-slate-100"
                          )}
                          placeholder="e.g. 50"
                        />
                        {isSessionInProgress && (
                          <button 
                            type="button"
                            onClick={() => onUpdateTotalBouts?.((ring.totalBouts || 0) + 1)}
                            className="p-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl transition-colors flex-shrink-0"
                            title="Add 1 bout"
                          >
                            <Plus size={20} />
                          </button>
                        )}
                      </div>
                      {isSessionInProgress && (
                        <p className="text-[9px] text-red-500 font-bold uppercase mt-1 text-center">
                          Finish current session ({formatBoutNumber(ring.ringNumber, ring.nextBoutNumber - 1, boutNumberingMode)}/{formatBoutNumber(ring.ringNumber, ring.totalBouts, boutNumberingMode)}) to change
                        </p>
                      )}
                    </>
                  );
                })()}
              </div>
              
              {(!ring.totalBouts || ring.totalBouts < 3 || queueCount < 3) && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input 
                    type="checkbox" 
                    checked={isFinalBoutSelection}
                    onChange={(e) => setIsFinalBoutSelection(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-red-600 focus:ring-red-500"
                  />
                  <span className="text-xs font-bold text-slate-600">Final bout selection</span>
                </label>
              )}

              <button 
                onClick={onStart}
                disabled={false}
                className="w-full py-3 bg-red-600 hover:bg-red-700 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-xl font-black text-xs uppercase tracking-widest shadow-lg shadow-red-200 transition-all"
              >
                Start Ring Session
              </button>
            </div>

            {controllerMode === 'poomsae' && onUpdatePoomsaeTarget && (() => {
              const judgeCount: 3 | 5 | 7 = poomsaeScoringTarget?.judgeCount || defaultPoomsaeJudgeCount || 5;
              const showOnScreen2 = poomsaeScoringTarget?.showFinalScoreOnScreen !== undefined ? poomsaeScoringTarget.showFinalScoreOnScreen : true;
              const judgeRevealMode: 'one_by_one' | 'all_submitted' = poomsaeScoringTarget?.judgeRevealMode || defaultPoomsaeRevealMode || 'one_by_one';
              const copyIdleUrl = (tag: string, url: string) => {
                if (navigator.clipboard?.writeText) {
                  navigator.clipboard.writeText(url).then(() => {
                    setCopiedJudgeTag(tag);
                    setTimeout(() => setCopiedJudgeTag((curr) => (curr === tag ? null : curr)), 1800);
                  }).catch(() => {});
                }
              };
              return (
                <div className="w-full pt-4 mt-2 border-t border-slate-100 space-y-2.5 text-left">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-1.5">
                      <Users2 size={13} className="text-red-600" />
                      Poomsae Mode Quick Setup
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200" title="Choose 1 Poomsae or 2 Poomsae (accumulated P1 + P2 points)">
                        {([1, 2] as const).map((pCnt) => (
                          <button
                            key={pCnt}
                            type="button"
                            onClick={() => onUpdatePoomsaeTarget({ poomsaeCount: pCnt, ...(pCnt === 1 ? { activePoomsae: 1 } : {}) })}
                            className={cn(
                              "px-2 py-1 text-[10px] font-black rounded-md transition-all cursor-pointer whitespace-nowrap",
                              ringPoomsaeCount === pCnt
                                ? "bg-red-600 text-white shadow-sm"
                                : "text-slate-600 hover:text-slate-900"
                            )}
                          >
                            {pCnt} Poomsae
                          </button>
                        ))}
                      </div>
                      <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                        {([3, 5, 7] as const).map((cnt) => (
                          <button
                            key={cnt}
                            type="button"
                            onClick={() => onUpdatePoomsaeTarget({ judgeCount: cnt })}
                            className={cn(
                              "px-2 py-1 text-[10px] font-black rounded-md transition-all cursor-pointer",
                              judgeCount === cnt
                                ? "bg-slate-900 text-white shadow-sm"
                                : "text-slate-600 hover:text-slate-900"
                            )}
                          >
                            {cnt}J
                          </button>
                        ))}
                      </div>
                      <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200" title="Show Referee & Judge points One by One as entered, or After All judges enter">
                        <button
                          type="button"
                          onClick={() => onUpdatePoomsaeTarget({ judgeRevealMode: 'one_by_one' })}
                          className={cn(
                            "px-2 py-1 text-[10px] font-black uppercase rounded-md transition-all cursor-pointer",
                            judgeRevealMode === 'one_by_one'
                              ? "bg-blue-600 text-white shadow-sm"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          One by One
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdatePoomsaeTarget({ judgeRevealMode: 'all_submitted' })}
                          className={cn(
                            "px-2 py-1 text-[10px] font-black uppercase rounded-md transition-all cursor-pointer",
                            judgeRevealMode === 'all_submitted'
                              ? "bg-amber-400 text-slate-950 shadow-sm"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          After All
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onUpdatePoomsaeTarget({ showFinalScoreOnScreen: !showOnScreen2 })}
                        className={cn(
                          "px-2.5 py-1 rounded-lg text-[10px] font-black uppercase border transition-colors cursor-pointer",
                          showOnScreen2
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-slate-100 text-slate-500 border-slate-200"
                        )}
                      >
                        {showOnScreen2 ? "Screen 2: ON" : "Screen 2: OFF"}
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => copyIdleUrl('screen1', `${window.location.origin}${window.location.pathname}?view=poomsae&ring=${ring.ringNumber}`)}
                      className="px-2.5 py-1 rounded-lg text-[10px] font-black uppercase bg-blue-700 text-white hover:bg-blue-600 flex items-center gap-1 cursor-pointer shadow-sm transition-colors"
                    >
                      {copiedJudgeTag === 'screen1' ? <Check size={11} className="text-emerald-300" /> : <Copy size={11} />}
                      <span>{copiedJudgeTag === 'screen1' ? 'Copied' : 'Screen 1 URL'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => copyIdleUrl('screen2', `${window.location.origin}${window.location.pathname}?view=poomsae2&ring=${ring.ringNumber}`)}
                      className="px-2.5 py-1 rounded-lg text-[10px] font-black uppercase bg-slate-900 text-white hover:bg-slate-800 flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      {copiedJudgeTag === 'screen2' ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                      <span>{copiedJudgeTag === 'screen2' ? 'Copied' : 'Screen 2 URL'}</span>
                    </button>
                    {Array.from({ length: judgeCount }, (_, idx) => idx + 1).map((jNum) => {
                      const tag = `j_idle_${jNum}`;
                      const isCopied = copiedJudgeTag === tag;
                      const isConnected = isJudgeConnected(jNum);
                      return (
                        <button
                          key={jNum}
                          type="button"
                          onClick={() => copyIdleUrl(tag, `${window.location.origin}${window.location.pathname}?view=judge&ring=${ring.ringNumber}&judge=${jNum}`)}
                          className={cn(
                            "px-2 py-1 rounded-lg text-[10px] font-black uppercase border transition-colors cursor-pointer flex items-center gap-1.5",
                            isCopied
                              ? "bg-emerald-700 text-white border-emerald-700"
                              : isConnected
                                ? "bg-emerald-600 text-white border-emerald-500 hover:bg-emerald-700 shadow-sm"
                                : "bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700"
                          )}
                          title={isConnected ? `Judge ${jNum} connected — click to copy URL` : `Copy Judge ${jNum} scoring URL`}
                        >
                          {isCopied ? (
                            <Check size={11} />
                          ) : isConnected ? (
                            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse shrink-0" />
                          ) : (
                            <Copy size={11} />
                          )}
                          <span>
                            {isCopied
                              ? 'Copied'
                              : isConnected
                                ? `J${jNum} URL · Connected`
                                : `J${jNum} URL`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </div>

      {showInspectionPopupSetting && showInspectionWarning && (
        <div className="absolute inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-sm">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white rounded-2xl shadow-2xl overflow-hidden max-w-[280px] w-full"
          >
            <div className="p-4 text-center space-y-3">
              <div className="w-12 h-12 bg-amber-100 text-amber-600 rounded-full flex items-center justify-center mx-auto">
                <AlertTriangle size={24} />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-800 uppercase tracking-tight">Inspection Required</h3>
                <p className="text-[10px] font-bold text-slate-500 mt-1 leading-relaxed">
                  {isPoomsaeMode 
                    ? "The competitor has not passed inspection. Please ensure they are inspected before starting the bout."
                    : "One or both players have not passed inspection. Please ensure they are inspected before starting the bout."}
                </p>
              </div>
              <button
                onClick={() => {
                  setShowInspectionWarning(false);
                  if (current) {
                    const boutKey = `${currentEventId || 'unknown'}_${ring.ringNumber}_${current.bout}`;
                    setDismissedBouts(prev => [...prev, boutKey]);
                  }
                }}
                className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-black text-[10px] uppercase tracking-widest transition-colors"
              >
                Acknowledge
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {ring.suspendedBouts && ring.suspendedBouts.length > 0 && (
        <div className="p-5 bg-amber-50/60 border-t border-amber-100">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-black text-amber-800 uppercase tracking-wider flex items-center gap-1.5">
              <span className="flex h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
              Suspended Matches ({ring.suspendedBouts.length})
            </span>
          </div>
          <div className="space-y-3">
            {ring.suspendedBouts.map((bout, idx) => {
              const bNo = formatBoutNumber(ring.ringNumber, bout.bout, boutNumberingMode);
              return (
                <div 
                  key={`${bout.bout}_${idx}`} 
                  className="p-3 bg-white border border-amber-200/60 rounded-2xl flex items-center justify-between shadow-sm hover:border-amber-400 transition-colors"
                >
                  <div className="flex-1 min-w-0 pr-2 text-left">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] font-black uppercase text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded-md">
                        Bout {bNo}
                      </span>
                      <span className="text-[9px] font-black uppercase text-slate-500 truncate max-w-[150px]" title={bout.category}>
                        {bout.category}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-col gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <div className="w-1.5 h-1.5 rounded-full bg-[#00a2e8]" />
                        <span className="text-[11px] font-black text-slate-800 truncate">
                          {bout.privacy_mode ? "---" : cleanPlaceholder(bout.blue_name)}
                        </span>
                        <span className="text-[9px] font-black text-[#00a2e8] uppercase">
                          ({cleanPlaceholder(bout.blue_club)})
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="w-1.5 h-1.5 rounded-full bg-[#ed1c24]" />
                        <span className="text-[11px] font-black text-slate-800 truncate">
                          {bout.privacy_mode ? "---" : cleanPlaceholder(bout.red_name)}
                        </span>
                        <span className="text-[9px] font-black text-[#ed1c24] uppercase">
                          ({cleanPlaceholder(bout.red_club)})
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    {onResumeSuspended && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onResumeSuspended(bout.bout);
                        }}
                        className="p-2 bg-amber-500 text-white hover:bg-amber-600 rounded-xl transition-all active:scale-95 flex items-center justify-center cursor-pointer shadow-md shadow-amber-200"
                        title="Resume: Send back to Active Ring"
                      >
                        <Play size={12} className="fill-current text-white" strokeWidth={3} />
                      </button>
                    )}
                    {onRemoveSuspended && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveSuspended(bout.bout);
                        }}
                        className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition-all active:scale-95 flex items-center justify-center cursor-pointer"
                        title="Dismiss/Delete Suspended Bout"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function FighterSide({ color, name, club, privacy, inspected, activeNameFontScale = 100, activeClubFontScale = 100 }: { color: 'blue' | 'red', name: string, club: string, privacy: boolean, inspected?: boolean, activeNameFontScale?: number, activeClubFontScale?: number }) {
  const getDynamicFontSize = (name: string) => {
    const len = name.length;
    if (len <= 15) return 17;
    if (len <= 25) return 15;
    if (len <= 35) return 13;
    return 12;
  };
  const baseSize = getDynamicFontSize(privacy ? "---" : cleanPlaceholder(name));

  return (
    <div className="flex-1 space-y-0.5 sm:space-y-1 min-w-0">
      <div className={cn(
        "flex items-center justify-between text-[10px] sm:text-[11px] font-black uppercase tracking-wider mb-0.5 sm:mb-1",
        inspected 
          ? (color === 'blue' ? "text-[#00a2e8]" : "text-[#ed1c24]")
          : "text-slate-400"
      )}>
        <span className="flex items-center gap-1 truncate">
          INSPECTION {inspected ? <Check size={11} strokeWidth={4} /> : <X size={11} strokeWidth={4} />}
        </span>
      </div>
      <div className={cn(
        "h-1 w-full rounded-full mb-1 sm:mb-1.5",
        color === 'blue' ? "bg-[#00a2e8]" : "bg-[#ed1c24]"
      )} />
      <div className="flex items-start gap-1.5 sm:gap-2.5">
        <PlayerLogoBadge club={club} name={name} size="sm" className="shrink-0 mt-0.5 sm:w-10 sm:h-10" />
        <div className="min-w-0 flex-1">
          <p 
            className="font-black text-slate-800 leading-tight whitespace-normal break-words"
            style={{
              fontSize: `${baseSize * (activeNameFontScale / 100)}px`,
              lineHeight: 1.15
            }}
          >
            {privacy ? "---" : cleanPlaceholder(name)}
          </p>
          <p 
            className={cn(
              "font-bold uppercase whitespace-normal break-words",
              color === 'blue' ? "text-[#00a2e8]" : "text-[#ed1c24]"
            )}
            style={{
              fontSize: `${Math.min(14, 15 * (activeClubFontScale / 100))}px`,
              lineHeight: 1.15
            }}
          >
            {cleanPlaceholder(club)}
          </p>
        </div>
      </div>
    </div>
  );
}

function QueueItem({ label, data }: { label: string, data: MatchData | null }) {
  return (
    <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
      <p className="text-[9px] font-bold text-slate-400 uppercase mb-1">{label}</p>
      {data ? (
        <div className="space-y-0.5">
          <p className="text-[10px] font-bold text-slate-700 truncate">
            {data.privacy_mode ? "---" : data.blue_name} vs {data.privacy_mode ? "---" : data.red_name}
          </p>
          <p className="text-[8px] font-medium text-yellow-200 uppercase">{data.blue_club} / {data.red_club}</p>
        </div>
      ) : (
        <p className="text-[10px] font-medium text-slate-300">TBD</p>
      )}
    </div>
  );
}

function IntegrationCard({ title, description, icon }: { title: string, description: string, icon: React.ReactNode }) {
  return (
    <div className="bg-white p-6 rounded-2xl border border-slate-200 flex items-center gap-4 shadow-sm hover:shadow-md transition-all cursor-pointer">
      <div className="w-12 h-12 bg-slate-50 rounded-xl flex items-center justify-center">
        {icon}
      </div>
      <div>
        <h4 className="font-bold text-slate-800">{title}</h4>
        <p className="text-xs text-slate-500">{description}</p>
      </div>
      <ChevronRight className="ml-auto text-slate-300" size={20} />
    </div>
  );
}

interface AthleteRowProps {
  key?: React.Key;
  name: string;
  ic: string;
  club: string;
  category: string;
  status: 'Verified' | 'Pending';
}

function AthleteRow({ name, ic, club, category, status }: AthleteRowProps) {
  return (
    <tr className="group hover:bg-slate-50 transition-colors">
      <td className="py-4">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 font-bold text-xs">
            {name.charAt(0)}
          </div>
          <span className="font-bold text-slate-700">{name}</span>
        </div>
      </td>
      <td className="py-4 font-mono text-xs text-slate-500">{ic}</td>
      <td className="py-4 font-bold text-yellow-200">{club}</td>
      <td className="py-4 text-xs font-medium text-slate-500">{category}</td>
      <td className="py-4">
        <span className={cn(
          "px-2 py-1 rounded-full text-[10px] font-bold uppercase",
          status === 'Verified' ? "bg-green-50 text-green-600" : "bg-amber-50 text-amber-600"
        )}>
          {status}
        </span>
      </td>
      <td className="py-4 text-right">
        <button className="p-2 text-slate-300 hover:text-slate-600 transition-colors">
          <ChevronRight size={18} />
        </button>
      </td>
    </tr>
  );
}

interface SponsorFooterBoxProps {
  isAdmin: boolean;
}

function SponsorFooterBox({ isAdmin }: SponsorFooterBoxProps) {
  const [sponsorText, setSponsorText] = useSyncedState<string>('tkd_sponsor_text', '');
  const [sponsorLogo, setSponsorLogo] = useSyncedState<string>('tkd_sponsor_logo', '');
  const [sponsorLogos, setSponsorLogos] = useSyncedState<string[]>('tkd_sponsor_logos_list', []);
  const [showSponsorFooter] = useSyncedState<boolean>('tkd_show_sponsor_footer', true);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const allLogos = [...(sponsorLogo ? [sponsorLogo] : []), ...sponsorLogos];

  const handleFile = (file: File) => {
    if (file && file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = (e) => {
        if (e.target?.result) {
          const newLogoData = e.target.result as string;
          if (!sponsorLogo) {
            setSponsorLogo(newLogoData);
          } else {
            setSponsorLogos([...sponsorLogos, newLogoData]);
          }
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFile(e.target.files[0]);
    }
  };

  const handleRemoveLogo = (indexToRemove: number) => {
    if (indexToRemove === 0) {
      if (sponsorLogos.length > 0) {
        setSponsorLogo(sponsorLogos[0]);
        setSponsorLogos(sponsorLogos.slice(1));
      } else {
        setSponsorLogo('');
      }
    } else {
      const actualIndex = indexToRemove - 1;
      setSponsorLogos(sponsorLogos.filter((_, idx) => idx !== actualIndex));
    }
  };

  const handleClearAll = () => {
    if (window.confirm("Are you sure you want to clear the message and all logos?")) {
      setSponsorText('');
      setSponsorLogo('');
      setSponsorLogos([]);
    }
  };

  if (!isAdmin) {
    if (!showSponsorFooter) {
      return null;
    }
    return (
      <div className="w-full bg-black text-white px-8 py-8 rounded-[2rem] flex flex-col md:flex-row items-center justify-center md:justify-start gap-8 min-h-[120px] shadow-2xl mt-12 border border-slate-900 overflow-hidden">
        {sponsorText ? (
          <div className="text-center md:text-left min-w-0">
            <span className="text-lg sm:text-xl md:text-2xl font-black uppercase tracking-[0.2em] text-white leading-relaxed break-words">
              {sponsorText}
            </span>
          </div>
        ) : (
          <div className="text-center md:text-left">
            <span className="text-xs font-black uppercase tracking-[0.25em] text-slate-700/80 font-mono">
              OFFICIAL SPONSORS &amp; PARTNERS
            </span>
          </div>
        )}
        
        {allLogos.length > 0 && (
          <>
            <div className="hidden md:block h-8 w-[1px] bg-white/20 shrink-0" />
            <div className="flex flex-wrap items-center justify-center md:justify-start gap-6 shrink-0">
              {allLogos.map((logo, index) => (
                <img 
                  key={index}
                  src={logo} 
                  alt={`Sponsor Logo ${index + 1}`} 
                  className="max-h-16 max-w-[180px] object-contain select-none transition-transform hover:scale-105 duration-300"
                  referrerPolicy="no-referrer"
                />
              ))}
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="w-full bg-slate-900 border border-slate-800 rounded-[2.5rem] p-8 space-y-6 shadow-2xl mt-12 text-left">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h4 className="text-sm font-black text-white uppercase tracking-[0.2em] flex items-center gap-2">
            <Settings size={16} className="text-red-500" />
            Bottom Box Management (Admin Only)
          </h4>
          <p className="text-[11px] text-slate-400 font-bold uppercase tracking-wider mt-1">
            Configure typing message and upload multiple sponsor/event logos. Spectators will see a clean black background view.
          </p>
        </div>
        {(allLogos.length > 0 || sponsorText) && (
          <button
            onClick={handleClearAll}
            className="px-3 py-1.5 bg-red-600/10 hover:bg-red-600 text-red-500 hover:text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-all border border-red-500/20"
          >
            Clear All
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="space-y-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
              Typing Message Text
            </label>
            <input
              type="text"
              value={sponsorText}
              onChange={(e) => setSponsorText(e.target.value)}
              placeholder="TYPE EVENT SPONSOR, INSTRUCTIONS, OR BRANDING HERE..."
              className="bg-slate-950 border border-slate-800 focus:border-red-500 rounded-2xl px-5 py-3 text-sm text-white placeholder-slate-600 outline-none transition-colors w-full uppercase font-black tracking-wider"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
              Add Partner/Sponsor Logo (Click or Drag &amp; Drop to Add More)
            </label>
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                "border-2 border-dashed rounded-2xl p-6 flex flex-col items-center justify-center gap-3 cursor-pointer transition-all bg-slate-950/40 border-slate-800 hover:border-slate-700",
                isDragging && "border-red-500 bg-red-500/5"
              )}
            >
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileChange}
                accept="image/*"
                className="hidden"
              />
              <div className="flex flex-col items-center text-center gap-2">
                <Upload size={28} className="text-slate-500 hover:text-slate-400 animate-pulse" />
                <span className="text-[11px] font-black text-slate-300 uppercase tracking-widest">Select Image File</span>
                <span className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">Drag &amp; drop file here, or click to browse</span>
              </div>
            </div>
          </div>

          {allLogos.length > 0 && (
            <div className="flex flex-col gap-2">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                Manage Uploaded Logos ({allLogos.length})
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {allLogos.map((logo, index) => (
                  <div key={index} className="bg-slate-950 border border-slate-800 rounded-xl p-2 flex flex-col items-center gap-2 relative group overflow-hidden">
                    <img 
                      src={logo} 
                      alt={`Thumb ${index + 1}`} 
                      className="h-12 w-full object-contain select-none" 
                      referrerPolicy="no-referrer"
                    />
                    <button
                      onClick={() => handleRemoveLogo(index)}
                      className="px-2 py-1 bg-red-600/20 hover:bg-red-600 text-red-500 hover:text-white rounded text-[9px] font-black uppercase tracking-widest transition-all w-full text-center"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
              Live Preview (What Others See)
            </label>
            <p className="text-[9px] text-slate-500 font-bold uppercase tracking-wider mt-0.5">
              Rendered with logos aligned next to the message on high-contrast black background
            </p>
          </div>
          <div className="w-full bg-black text-white px-6 py-6 rounded-2xl flex flex-col sm:flex-row items-center justify-center sm:justify-start gap-6 min-h-[140px] shadow-inner border border-slate-950 overflow-hidden">
            {sponsorText ? (
              <div className="text-center sm:text-left min-w-0">
                <span className="text-sm sm:text-base md:text-lg font-black uppercase tracking-[0.2em] text-white leading-relaxed break-words">
                  {sponsorText}
                </span>
              </div>
            ) : (
              <div className="text-center sm:text-left">
                <span className="text-[10px] font-black uppercase tracking-[0.25em] text-slate-700/80 font-mono">
                  OFFICIAL SPONSORS &amp; PARTNERS
                </span>
              </div>
            )}
            
            {allLogos.length > 0 && (
              <>
                <div className="hidden sm:block h-6 w-[1px] bg-white/20 shrink-0" />
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-4 shrink-0 max-w-[240px]">
                  {allLogos.map((logo, index) => (
                    <img 
                      key={index}
                      src={logo} 
                      alt={`Logo Preview ${index + 1}`} 
                      className="max-h-12 max-w-[100px] object-contain select-none"
                      referrerPolicy="no-referrer"
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface EventNameGreenBoxProps {
  currentEventId: string | null;
  events: EventData[];
  isAdmin: boolean;
  displayEventName: string;
  onUpdateDisplayEventName: (name: string) => void;
}

function EventNameGreenBox({ currentEventId, events, isAdmin, displayEventName, onUpdateDisplayEventName }: EventNameGreenBoxProps) {
  const activeEvent = events.find(e => e.id === currentEventId);
  const [localName, setLocalName] = useState(displayEventName || activeEvent?.name || '');

  useEffect(() => {
    setLocalName(displayEventName || activeEvent?.name || '');
  }, [displayEventName, activeEvent?.name]);

  const handleSave = () => {
    const trimmed = localName.trim();
    if (trimmed && trimmed !== displayEventName) {
      onUpdateDisplayEventName(trimmed);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  const displayText = displayEventName || activeEvent?.name || '';

  if (!isAdmin) {
    if (!displayText) return null;
    return (
      <div className="bg-[#091b15]/60 border border-emerald-500/40 rounded-full h-[54px] px-8 shadow-[0_0_20px_rgba(16,185,129,0.2)] flex items-center justify-center gap-3 w-full mx-auto transition-all duration-300">
        <div className="w-2 h-2 bg-emerald-400 rounded-full shrink-0 shadow-[0_0_8px_rgba(52,211,153,0.8)] animate-pulse" />
        <span className="text-sm sm:text-base md:text-lg lg:text-xl font-black uppercase tracking-[0.25em] text-emerald-400 font-sans truncate text-center leading-none">
          {displayText}
        </span>
      </div>
    );
  }

  return (
    <div className="bg-[#091b15]/60 border border-emerald-500/50 rounded-full h-[54px] px-8 shadow-[0_0_20px_rgba(16,185,129,0.25)] flex items-center gap-3 w-full mx-auto transition-all duration-300 focus-within:border-emerald-400">
      <div className="w-2 h-2 bg-emerald-400 rounded-full shrink-0 shadow-[0_0_10px_rgba(52,211,153,0.9)] animate-pulse" />
      <input
        type="text"
        value={localName}
        onChange={(e) => setLocalName(e.target.value)}
        onBlur={handleSave}
        onKeyDown={handleKeyDown}
        className="bg-transparent text-emerald-400 placeholder-emerald-600/40 text-sm sm:text-base md:text-lg lg:text-xl font-black uppercase tracking-[0.25em] outline-none border-none focus:ring-0 w-full text-center p-0 font-sans leading-none"
        placeholder={activeEvent ? "EDIT DISPLAY TITLE..." : "ENTER EVENT NAME TO CREATE..."}
      />
    </div>
  );
}

interface PublicRingCardProps {
  key?: React.Key;
  ring: RingStatus;
  namingMode: 'number' | 'alphabet';
  queueCount?: number;
  showTotalBouts?: boolean;
  boutNumberingMode?: 'numeric' | 'alphanumeric';
  ringQueue?: {id: string, data: MatchData}[];
  showPublicStandbyQueue?: boolean;
  showEmptyBoutAsInactive?: boolean;
  publicViewLayout?: 'standard' | 'point';
  transfers?: BoutTransferBroadcast[];
  activeNameFontScale?: number;
  activeClubFontScale?: number;
  activeBoutFontScale?: number;
  standbyNameFontScale?: number;
  standbyClubFontScale?: number;
  standbyBoutFontScale?: number;
  getStageForBout?: (boutId: string | number, categoryName: string) => string;
}

function StandbyView({ 
  rings, 
  boutQueue, 
  namingMode, 
  activeAnnouncement, 
  onAnnouncementClose, 
  currentEventId, 
  boutNumberingMode = 'alphanumeric', 
  showOnlyActiveRings = false, 
  showEmptyBoutAsInactive = false, 
  isAdmin = false, 
  isAdminOnly = false,
  onUpdateInspection, 
  slideInterval = 15,
  boutTransfers = [],
  onDeleteTransfer = () => {},
  events = [],
  onUpdateEventName = () => {},
  displayEventName = '',
  onUpdateDisplayEventName = () => {},
  activeNameFontScale,
  setActiveNameFontScale,
  activeClubFontScale,
  setActiveClubFontScale,
  activeBoutFontScale,
  setActiveBoutFontScale,
  standbyNameFontScale,
  setStandbyNameFontScale,
  standbyClubFontScale,
  setStandbyClubFontScale,
  standbyBoutFontScale,
  setStandbyBoutFontScale,
  getStageForBout
}: { 
  rings: RingStatus[], 
  boutQueue: {id: string, data: MatchData}[], 
  namingMode: 'number' | 'alphabet', 
  activeAnnouncement?: { message: string, id: string } | null, 
  onAnnouncementClose?: () => void, 
  currentEventId: string | null, 
  boutNumberingMode?: 'numeric' | 'alphanumeric', 
  showOnlyActiveRings?: boolean, 
  showEmptyBoutAsInactive?: boolean, 
  isAdmin?: boolean, 
  isAdminOnly?: boolean,
  onUpdateInspection?: (ringNo: string, matchNo: string, color: 'blue' | 'red', inspected: boolean) => void, 
  slideInterval?: number,
  boutTransfers?: BoutTransferBroadcast[],
  onDeleteTransfer?: (id: string) => void,
  events?: EventData[],
  onUpdateEventName?: (name: string) => void,
  displayEventName?: string,
  onUpdateDisplayEventName?: (name: string) => void,
  activeNameFontScale?: number,
  setActiveNameFontScale?: (val: number | ((prev: number) => number)) => void,
  activeClubFontScale?: number,
  setActiveClubFontScale?: (val: number | ((prev: number) => number)) => void,
  activeBoutFontScale?: number,
  setActiveBoutFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyNameFontScale?: number,
  setStandbyNameFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyClubFontScale?: number,
  setStandbyClubFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyBoutFontScale?: number,
  setStandbyBoutFontScale?: (val: number | ((prev: number) => number)) => void,
  getStageForBout?: (boutId: string | number, categoryName: string) => string

}) {
  const [syncedNameFontScale, setSyncedNameFontScale] = useSyncedState<number>('tkd_active_name_font_scale', 100);
  const [syncedClubFontScale, setSyncedClubFontScale] = useSyncedState<number>('tkd_active_club_font_scale', 100);
  const [syncedBoutFontScale, setSyncedBoutFontScale] = useSyncedState<number>('tkd_active_bout_font_scale', 100);
  const [syncedStandbyNameFontScale, setSyncedStandbyNameFontScale] = useSyncedState<number>('tkd_standby_name_font_scale', 100);
  const [syncedStandbyClubFontScale, setSyncedStandbyClubFontScale] = useSyncedState<number>('tkd_standby_club_font_scale', 100);
  const [syncedStandbyBoutFontScale, setSyncedStandbyBoutFontScale] = useSyncedState<number>('tkd_standby_bout_font_scale', 100);
  const [teamLogos] = useSyncedState<Record<string, string>>('tkd_team_logos', {});
  const effectiveNameScale = activeNameFontScale ?? syncedNameFontScale;
  const effectiveSetNameScale = setActiveNameFontScale ?? setSyncedNameFontScale;
  const effectiveClubScale = activeClubFontScale ?? syncedClubFontScale;
  const effectiveSetClubScale = setActiveClubFontScale ?? setSyncedClubFontScale;
  const effectiveBoutScale = activeBoutFontScale ?? syncedBoutFontScale;
  const effectiveSetBoutScale = setActiveBoutFontScale ?? setSyncedBoutFontScale;
  const effectiveStandbyNameScale = standbyNameFontScale ?? syncedStandbyNameFontScale;
  const effectiveSetStandbyNameScale = setStandbyNameFontScale ?? setSyncedStandbyNameFontScale;
  const effectiveStandbyClubScale = standbyClubFontScale ?? syncedStandbyClubFontScale;
  const effectiveSetStandbyClubScale = setStandbyClubFontScale ?? setSyncedStandbyClubFontScale;
  const effectiveStandbyBoutScale = standbyBoutFontScale ?? syncedStandbyBoutFontScale;
  const effectiveSetStandbyBoutScale = setStandbyBoutFontScale ?? setSyncedStandbyBoutFontScale;

  const containerRef = React.useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [currentPage, setCurrentPage] = React.useState(0);
  const [ringsPerPage, setRingsPerPage] = useSyncedState<number>('tkd_standby_rings_per_page', 4);
  
  const effectiveRings = showOnlyActiveRings ? rings.filter(r => r.currentBout && hasPlayers(r.currentBout)) : rings;
  const totalPages = Math.ceil(effectiveRings.length / ringsPerPage);

  const toggleFullScreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen().catch(err => {
        console.error(`Error attempting to enable full-screen mode: ${err.message}`);
      });
    } else {
      document.exitFullscreen();
    }
  };

  React.useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
      if (!document.fullscreenElement) {
        setCurrentPage(0);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  React.useEffect(() => {
    let interval: NodeJS.Timeout;
    if (totalPages > 1) {
      interval = setInterval(() => {
        setCurrentPage((prev) => (prev + 1) % totalPages);
      }, slideInterval * 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [totalPages, slideInterval]);

  const displayedRings = effectiveRings.slice(currentPage * ringsPerPage, (currentPage + 1) * ringsPerPage);

  return (
    <div 
      ref={containerRef}
      className={cn(
        "bg-[#0a0e1a] min-h-full shadow-2xl border border-slate-800 transition-all duration-500 flex flex-col relative overflow-hidden",
        isFullscreen ? "rounded-none p-0" : "rounded-[2.5rem] p-6 space-y-8"
      )}
      style={{
        backgroundImage: `radial-gradient(circle at 2px 2px, rgba(255,255,255,0.03) 1px, transparent 0)`,
        backgroundSize: '4px 4px'
      }}
    >
      <PinnedTransferBanner 
        transfers={boutTransfers} 
        isAdmin={isAdminOnly} 
        onDelete={onDeleteTransfer} 
      />
      {/* Header */}
      <div className="relative flex flex-col md:flex-row md:items-center justify-between px-8 py-2 md:py-2.5 bg-[#1a2235]/50 border-b border-white/10 backdrop-blur-sm gap-4">
        <div className="flex items-center gap-4 z-10 shrink-0">
          <div className="w-12 h-12 bg-red-600 rounded-2xl flex items-center justify-center shadow-lg shadow-red-900/20">
            <Trophy size={24} className="text-white" />
          </div>
          <div>
            <h2 className="text-2xl font-black text-white uppercase tracking-tighter italic leading-none">Standby View</h2>
            <p className="text-[10px] font-black text-white uppercase tracking-[0.3em] mt-1">Live Tournament Standby Monitoring</p>
          </div>
        </div>
        <div className="md:absolute md:left-1/2 md:-translate-x-1/2 md:w-full md:max-w-[45%] w-full z-10 pointer-events-auto">
          <EventNameGreenBox 
            currentEventId={currentEventId}
            events={events}
            isAdmin={isAdminOnly}
            displayEventName={displayEventName}
            onUpdateDisplayEventName={onUpdateDisplayEventName}
          />
        </div>
        <div className="flex items-center gap-4 justify-end z-10 shrink-0">
          <button 
            onClick={toggleFullScreen}
            className="p-3 bg-slate-900 text-white hover:bg-slate-800 rounded-2xl border border-slate-800 transition-all group"
          >
            {isFullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
          </button>
        </div>
      </div>

      {/* Selection Controls Sub-bar */}
      {(isAdmin || totalPages > 1) && (
        <div className="flex flex-wrap items-center justify-between px-8 py-1.5 gap-4 flex-shrink-0 z-20">
          {/* Green Place on Left: Admin button to set how many rings to show */}
          <div>
            {isAdmin ? (
              <div className="flex items-center gap-2 bg-[#0d1526] text-white rounded-2xl border border-emerald-500/40 px-3.5 py-1.5 shadow-sm">
                <LayoutGrid size={15} className="text-emerald-400" />
                <span className="text-[11px] font-black uppercase text-emerald-400 tracking-[0.15em] leading-none select-none">
                  Show Layout:
                </span>
                <select
                  value={ringsPerPage === 999 ? 'all' : ringsPerPage}
                  onChange={(e) => {
                    const val = e.target.value === 'all' ? 999 : parseInt(e.target.value, 10);
                    setRingsPerPage(val);
                    setCurrentPage(0);
                  }}
                  className="bg-[#1a2235] text-white text-xs font-black outline-none border border-white/10 rounded-lg px-2.5 py-1 focus:ring-1 focus:ring-emerald-500 cursor-pointer"
                >
                  {[1, 2, 3, 4, 5, 6, 8].map(n => (
                    <option key={n} value={n} className="bg-[#1a2235] text-white font-bold">{n} Court{n > 1 ? 's' : ''}</option>
                  ))}
                  <option value="all" className="bg-[#1a2235] text-white font-bold">All Courts</option>
                </select>
              </div>
            ) : (
              totalPages > 1 && (
                <div className="flex items-center gap-2 px-1">
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    Showing {displayedRings.length} of {effectiveRings.length} Courts
                  </span>
                </div>
              )
            )}
          </div>

          {/* Right Side: Page Switcher & LED Font Controls */}
          <div className="flex items-center gap-4">
            {totalPages > 1 && (
              <div className="flex items-center gap-2 bg-[#0d1526] border border-white/10 px-3 py-1.5 rounded-2xl">
                <button
                  onClick={() => setCurrentPage(prev => (prev - 1 + totalPages) % totalPages)}
                  className="p-1 hover:bg-slate-800 text-white rounded transition-colors"
                  title="Previous Page"
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="text-[11px] font-black text-slate-400 uppercase tracking-widest px-1">
                  {currentPage + 1}/{totalPages}
                </span>
                <button
                  onClick={() => setCurrentPage(prev => (prev + 1) % totalPages)}
                  className="p-1 hover:bg-slate-800 text-white rounded transition-colors"
                  title="Next Page"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
            {isAdmin && (
              <AdminFontSizeControls
                activeNameFontScale={effectiveNameScale}
                setActiveNameFontScale={effectiveSetNameScale}
                activeClubFontScale={effectiveClubScale}
                setActiveClubFontScale={effectiveSetClubScale}
                activeBoutFontScale={effectiveBoutScale}
                setActiveBoutFontScale={effectiveSetBoutScale}
                standbyNameFontScale={effectiveStandbyNameScale}
                setStandbyNameFontScale={effectiveSetStandbyNameScale}
                standbyClubFontScale={effectiveStandbyClubScale}
                setStandbyClubFontScale={effectiveSetStandbyClubScale}
                standbyBoutFontScale={effectiveStandbyBoutScale}
                setStandbyBoutFontScale={effectiveSetStandbyBoutScale}
                dark={true}
              />
            )}
          </div>
        </div>
      )}

      <div className="flex-1 p-4 space-y-4">
        {displayedRings.map((ring, i) => {
          const activeTransfersForRing = (boutTransfers || []).filter(t => {
            if (!t.isPinned) return false;
            const expiry = new Date(t.pinnedUntil);
            const nowTime = new Date();
            if (expiry <= nowTime) return false;
            
            const ringNumStr = ring.ringNumber.toString().trim().toUpperCase();
            const ringNameNorm = (namingMode === 'number' ? ring.ringNumber.toString() : String.fromCharCode(64 + ring.ringNumber)).trim().toUpperCase();
            const fromRingNorm = t.fromRing.trim().toUpperCase();
            const toRingNorm = t.toRing.trim().toUpperCase();
            
            return fromRingNorm === ringNumStr || fromRingNorm === ringNameNorm ||
                   toRingNorm === ringNumStr || toRingNorm === ringNameNorm;
          });

          const ringQueueAll = (boutQueue || [])
            .filter(q => 
              q && q.data &&
              parseRingNumber(q.data.ring) === parseRingNumber(ring.ringNumber) && 
              ((!q.data.eventId && !currentEventId) || q.data.eventId === currentEventId)
            )
            .sort((a, b) => {
              const parseBout = (bout: any) => {
                if (bout === null || bout === undefined) return 0;
                const s = String(bout).replace(/\s+/g, '').toUpperCase().replace(/^([A-H])O+(\d+)([A-Z]*)$/, '$10$2$3');
                if (/^[A-Z]/.test(s)) return s;
                return parseInt(s.replace(/[^0-9]/g, '')) || 0;
              };
              const valA = parseBout(a?.data?.bout);
              const valB = parseBout(b?.data?.bout);
              if (typeof valA === 'number' && typeof valB === 'number') {
                if (valA !== valB) return valA - valB;
                return (a?.id || '').localeCompare(b?.id || '');
              }
              const comp = String(valA).localeCompare(String(valB), undefined, { numeric: true, sensitivity: 'base' });
              return comp !== 0 ? comp : (a?.id || '').localeCompare(b?.id || '');
            });

          const standbyRaw: typeof ringQueueAll = [];
          if (ring.onDeck && hasPlayers(ring.onDeck)) {
            standbyRaw.push({ id: `ondeck-${ring.ringNumber}`, data: ring.onDeck });
          }
          if (ring.inTheHole && hasPlayers(ring.inTheHole)) {
            standbyRaw.push({ id: `inthehole-${ring.ringNumber}`, data: ring.inTheHole });
          }
          ringQueueAll.forEach(q => {
            if (!q || !q.data) return;
            const isAlreadyCurrent = ring.currentBout && ring.currentBout.bout && q.data.bout && isBoutMatch(q.data.bout, ring.currentBout.bout);
            const isAlreadyOnDeck = ring.onDeck && ring.onDeck.bout && q.data.bout && isBoutMatch(q.data.bout, ring.onDeck.bout);
            const isAlreadyInTheHole = ring.inTheHole && ring.inTheHole.bout && q.data.bout && isBoutMatch(q.data.bout, ring.inTheHole.bout);
            if (!isAlreadyCurrent && !isAlreadyOnDeck && !isAlreadyInTheHole) {
              standbyRaw.push(q);
            }
          });
          const standby = standbyRaw.slice(0, 3);
          const current = ring.currentBout;
          const ringName = namingMode === 'number' ? ring.ringNumber.toString() : String.fromCharCode(64 + ring.ringNumber);
          const isPoomsaeModeCurrent = current?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || 
                               current?.category?.toUpperCase().includes('FREESTYLE') ||
                               (current?.category?.toUpperCase().includes('POOMSAE') && !current.red_name);
          return (
            <div key={`${ring.ringNumber}-${i}`} className="flex gap-1 h-48">
              {/* Left: Current Match */}
              <div className="flex-[5.7] flex flex-col bg-[#0d1526] border border-white/10 rounded-lg overflow-hidden">
                {/* Header */}
                <div className="grid grid-cols-12 bg-[#1a2235] border-b border-white/10 py-2 px-4">
                  <div className="col-span-2 bg-lime-500 text-slate-950 text-[12px] xl:text-[14px] leading-tight text-center font-black px-1 xl:px-3 py-1 rounded flex items-center justify-center mr-4">
                    {getStageForBout && current ? (getStageForBout(current.bout.toString(), current.category || "") || `Ring ${ringName}`) : `Ring ${ringName}`}
                  </div>
                  <div className="col-span-10 text-white text-[18px] font-bold flex items-center">
                    {cleanPlaceholder(current?.category || "")}
                  </div>
                </div>
                {activeTransfersForRing.map(t => (
                  <div 
                     key={t.id} 
                     className="bg-yellow-500 text-slate-950 font-black text-xs uppercase px-4 py-1.5 flex items-center gap-2 border-b border-yellow-400 shrink-0"
                  >
                    <Bell size={12} className="shrink-0 animate-bounce" />
                    <span>BOUT TRANSFER: Court {t.fromRing} ➡️ Court {t.toRing} - Bout {t.boutNumber}</span>
                  </div>
                ))}
                {/* Content */}
                <div className="flex-1 grid grid-cols-12">
                  {(!current || !hasPlayers(current)) && showEmptyBoutAsInactive ? (
                    <div className="col-span-12 flex flex-col items-center justify-center text-slate-500/50 space-y-4 py-8">
                      <AlertCircle size={32} />
                      <p className="text-xl font-black uppercase tracking-[0.3em]">Ring Inactive</p>
                    </div>
                  ) : (
                    <>
                      {/* Bout Num */}
                      <div
                        className="col-span-2 flex items-center justify-center text-3xl sm:text-4xl font-black text-white border-r border-white/10 bg-[#161f33] overflow-hidden px-1 whitespace-nowrap"
                        style={effectiveBoutScale !== 100 ? { fontSize: `calc(36px * ${effectiveBoutScale / 100})`, lineHeight: 1 } : undefined}
                      >
                        {current ? formatBoutNumber(ring.ringNumber, current.bout, boutNumberingMode) : "---"}
                      </div>
                      {/* Players */}
                      <div className="col-span-10 flex flex-col">
                        <div className={cn(
                          "flex-1 bg-blue-600/90 flex items-center px-4 relative gap-3 min-w-0",
                          !isPoomsaeModeCurrent && "border-b border-white/10"
                        )}>
                          <PlayerLogoBadge
                            club={current?.blue_club}
                            name={current?.blue_name}
                            customLogos={teamLogos}
                            directLogo={current?.blue_logo || current?.blue_flag}
                            size="md"
                          />
                          <div className="flex-1 min-w-0 flex flex-col justify-center">
                            <p 
                              className="text-[14px] font-bold text-white uppercase leading-none mb-1 truncate"
                              style={effectiveClubScale !== 100 ? { fontSize: `calc(14px * ${effectiveClubScale / 100})`, lineHeight: 1.15 } : undefined}
                            >
                              {current ? cleanPlaceholder(current.blue_club || "") : "---"}
                            </p>
                            <h4 
                              className="text-[27px] font-black text-white uppercase leading-none truncate"
                              style={effectiveNameScale !== 100 ? { fontSize: `calc(27px * ${effectiveNameScale / 100})`, lineHeight: 1.15 } : undefined}
                            >
                              {current ? cleanPlaceholder(current.blue_name || "") : "---"}
                            </h4>
                          </div>
                        </div>
                        {!isPoomsaeModeCurrent && (
                          <div className="flex-1 bg-red-600/90 flex items-center px-4 relative gap-3 min-w-0">
                            <PlayerLogoBadge
                              club={current?.red_club}
                              name={current?.red_name}
                              customLogos={teamLogos}
                              directLogo={current?.red_logo || current?.red_flag}
                              size="md"
                            />
                            <div className="flex-1 min-w-0 flex flex-col justify-center">
                              <p 
                                className="text-[14px] font-bold text-white uppercase leading-none mb-1 truncate"
                                style={effectiveClubScale !== 100 ? { fontSize: `calc(14px * ${effectiveClubScale / 100})`, lineHeight: 1.15 } : undefined}
                              >
                                {current ? cleanPlaceholder(current.red_club || "") : "---"}
                              </p>
                              <h4 
                                className="text-[27px] font-black text-white uppercase leading-none truncate"
                                style={effectiveNameScale !== 100 ? { fontSize: `calc(27px * ${effectiveNameScale / 100})`, lineHeight: 1.15 } : undefined}
                              >
                                {current ? cleanPlaceholder(current.red_name || "") : "---"}
                              </h4>
                            </div>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Middle: Ring Num */}
              <div className="flex-[0.3] flex flex-col items-center justify-center mx-[10px]">
                <span className="text-[50px] font-black text-white italic tracking-tighter leading-none">{ringName}</span>
                <span className="text-[7px] font-black text-white uppercase tracking-[0.5em] mt-2">COURT</span>
              </div>

              {/* Right: Standby Queue */}
              <div className="flex-[4] flex flex-col gap-1">
                {[0, 1, 2].map((idx) => {
                  const b = standby[idx];
                  const isPoomsaeItem = b?.data?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || 
                                        b?.data?.category?.toUpperCase().includes('FREESTYLE') ||
                                        (b?.data?.category?.toUpperCase().includes('POOMSAE') && !b?.data?.red_name);
                  const isRingInactive = showEmptyBoutAsInactive && (!current || !hasPlayers(current));
                  return (
                    <div key={idx} className="flex-1 grid grid-cols-12 bg-[#0d1526] border border-white/10 rounded overflow-hidden">
                      <div
                        className="col-span-2 flex items-center justify-center text-xl font-black text-white bg-[#161f33] border-r border-white/10 overflow-hidden px-1 whitespace-nowrap"
                        style={effectiveStandbyBoutScale !== 100 ? { fontSize: `calc(20px * ${effectiveStandbyBoutScale / 100})`, lineHeight: 1 } : undefined}
                      >
                        {b?.data?.bout ? formatBoutNumber(ring.ringNumber, b.data.bout, boutNumberingMode) : "---"}
                      </div>
                      <div className={cn(
                        "flex items-center px-3 relative gap-2 min-w-0",
                        isPoomsaeItem ? "col-span-10" : "col-span-5 border-r border-white/10",
                        isRingInactive ? "bg-slate-800" : "bg-blue-600/80"
                      )}>
                        <PlayerLogoBadge
                          club={b?.data.blue_club}
                          name={b?.data.blue_name}
                          customLogos={teamLogos}
                          directLogo={b?.data.blue_logo || b?.data.blue_flag}
                          size="sm"
                        />
                        <div className="flex-1 min-w-0 flex flex-col justify-center">
                          <span 
                            style={effectiveStandbyClubScale !== 100 ? { fontSize: `calc(13px * ${effectiveStandbyClubScale / 100})`, lineHeight: 1.15 } : undefined}
                            className="text-[13px] font-bold text-white uppercase leading-tight truncate w-full"
                          >
                            {cleanPlaceholder(b?.data.blue_club || "")}
                          </span>
                          <span 
                            style={effectiveStandbyNameScale !== 100 ? { fontSize: `calc(16px * ${effectiveStandbyNameScale / 100})`, lineHeight: 1.15 } : undefined}
                            className={cn(
                              "text-[16px] font-black uppercase leading-tight truncate w-full mt-0.5",
                              isRingInactive ? "text-slate-400" : "text-white"
                            )}
                          >
                            {cleanPlaceholder(b?.data.blue_name || "")}
                          </span>
                        </div>
                        {b?.data.blue_inspected ? (
                          <div className="absolute bottom-1 right-2 z-10">
                            <span 
                              onClick={isAdmin && onUpdateInspection ? () => onUpdateInspection(ring.ringNumber.toString(), b!.data.bout.toString(), 'blue', false) : undefined}
                              className={cn(
                                "text-[10px] font-black uppercase tracking-tighter",
                                isRingInactive ? "text-slate-600" : "text-green-400",
                                isAdmin && onUpdateInspection ? "cursor-pointer hover:opacity-80 transition-opacity" : ""
                              )}>INSPECTED</span>
                          </div>
                        ) : (
                          isAdmin && hasPlayers(b?.data) && onUpdateInspection && (
                            <div className="absolute bottom-1 right-2 z-10">
                              <button 
                                onClick={() => onUpdateInspection(ring.ringNumber.toString(), b!.data.bout.toString(), 'blue', true)}
                                className={cn(
                                  "text-[10px] font-black uppercase tracking-tighter underline hover:text-white transition-colors",
                                  isRingInactive ? "text-slate-600" : "text-white/60"
                                )}>
                                UNINSPECTED
                              </button>
                            </div>
                          )
                        )}
                      </div>
                      {!isPoomsaeItem && (
                        <div className={cn(
                          "col-span-5 flex items-center px-3 relative gap-2 min-w-0",
                          isRingInactive ? "bg-slate-800" : "bg-red-600/80"
                        )}>
                          <PlayerLogoBadge
                            club={b?.data.red_club}
                            name={b?.data.red_name}
                            customLogos={teamLogos}
                            directLogo={b?.data.red_logo || b?.data.red_flag}
                            size="sm"
                          />
                          <div className="flex-1 min-w-0 flex flex-col justify-center">
                            <span 
                              style={effectiveStandbyClubScale !== 100 ? { fontSize: `calc(13px * ${effectiveStandbyClubScale / 100})`, lineHeight: 1.15 } : undefined}
                              className="text-[13px] font-bold text-white uppercase leading-tight truncate w-full"
                            >
                              {cleanPlaceholder(b?.data.red_club || "")}
                            </span>
                            <span 
                              style={effectiveStandbyNameScale !== 100 ? { fontSize: `calc(16px * ${effectiveStandbyNameScale / 100})`, lineHeight: 1.15 } : undefined}
                              className={cn(
                                "text-[16px] font-black uppercase leading-tight truncate w-full mt-0.5",
                                isRingInactive ? "text-slate-400" : "text-white"
                              )}
                            >
                              {cleanPlaceholder(b?.data.red_name || "")}
                            </span>
                          </div>
                          {b?.data.red_inspected ? (
                            <div className="absolute bottom-1 right-2 z-10">
                              <span 
                                onClick={isAdmin && onUpdateInspection ? () => onUpdateInspection(ring.ringNumber.toString(), b!.data.bout.toString(), 'red', false) : undefined}
                                className={cn(
                                  "text-[10px] font-black uppercase tracking-tighter",
                                  isRingInactive ? "text-slate-600" : "text-green-400",
                                  isAdmin && onUpdateInspection ? "cursor-pointer hover:opacity-80 transition-opacity" : ""
                                )}>INSPECTED</span>
                            </div>
                          ) : (
                            isAdmin && hasPlayers(b?.data) && onUpdateInspection && (
                              <div className="absolute bottom-1 right-2 z-10">
                                <button 
                                  onClick={() => onUpdateInspection(ring.ringNumber.toString(), b!.data.bout.toString(), 'red', true)}
                                  className={cn(
                                    "text-[10px] font-black uppercase tracking-tighter underline hover:text-white transition-colors",
                                    isRingInactive ? "text-slate-600" : "text-white/60"
                                  )}>
                                  UNINSPECTED
                                </button>
                              </div>
                            )
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <SponsorFooterBox isAdmin={isAdminOnly} />
      <AnnouncementPopup announcement={activeAnnouncement || null} onClose={onAnnouncementClose || (() => {})} size={isFullscreen ? 'large' : 'normal'} />
    </div>
  );
}

function SiteView({ 
  rings, 
  boutQueue, 
  namingMode, 
  activeAnnouncement, 
  onAnnouncementClose, 
  currentEventId, 
  boutNumberingMode = 'alphanumeric', 
  showOnlyActiveRings = false, 
  showEmptyBoutAsInactive = false, 
  isAdmin = false, 
  isAdminOnly = false,
  onUpdateInspection, 
  slideInterval = 15,
  boutTransfers = [],
  onDeleteTransfer = () => {},
  events = [],
  onUpdateEventName = () => {},
  displayEventName = '',
  onUpdateDisplayEventName = () => {},
  activeNameFontScale,
  setActiveNameFontScale,
  activeClubFontScale,
  setActiveClubFontScale,
  activeBoutFontScale,
  setActiveBoutFontScale,
  standbyNameFontScale,
  setStandbyNameFontScale,
  standbyClubFontScale,
  setStandbyClubFontScale,
  standbyBoutFontScale,
  setStandbyBoutFontScale,
  getStageForBout
}: { 
  rings: RingStatus[], 
  boutQueue: {id: string, data: MatchData}[], 
  namingMode: 'number' | 'alphabet', 
  activeAnnouncement?: { message: string, id: string } | null, 
  onAnnouncementClose?: () => void, 
  currentEventId: string | null, 
  boutNumberingMode?: 'numeric' | 'alphanumeric', 
  showOnlyActiveRings?: boolean, 
  showEmptyBoutAsInactive?: boolean, 
  isAdmin?: boolean, 
  isAdminOnly?: boolean,
  onUpdateInspection?: (ringNo: string, matchNo: string, color: 'blue' | 'red', inspected: boolean) => void, 
  slideInterval?: number,
  boutTransfers?: BoutTransferBroadcast[],
  onDeleteTransfer?: (id: string) => void,
  events?: EventData[],
  onUpdateEventName?: (name: string) => void,
  displayEventName?: string,
  onUpdateDisplayEventName?: (name: string) => void,
  activeNameFontScale?: number,
  setActiveNameFontScale?: (val: number | ((prev: number) => number)) => void,
  activeClubFontScale?: number,
  setActiveClubFontScale?: (val: number | ((prev: number) => number)) => void,
  activeBoutFontScale?: number,
  setActiveBoutFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyNameFontScale?: number,
  setStandbyNameFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyClubFontScale?: number,
  setStandbyClubFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyBoutFontScale?: number,
  setStandbyBoutFontScale?: (val: number | ((prev: number) => number)) => void,
  getStageForBout?: (boutId: string | number, categoryName: string) => string

}) {
  const [syncedNameFontScale, setSyncedNameFontScale] = useSyncedState<number>('tkd_active_name_font_scale', 100);
  const [syncedClubFontScale, setSyncedClubFontScale] = useSyncedState<number>('tkd_active_club_font_scale', 100);
  const [syncedBoutFontScale, setSyncedBoutFontScale] = useSyncedState<number>('tkd_active_bout_font_scale', 100);
  const [syncedStandbyNameFontScale, setSyncedStandbyNameFontScale] = useSyncedState<number>('tkd_standby_name_font_scale', 100);
  const [syncedStandbyClubFontScale, setSyncedStandbyClubFontScale] = useSyncedState<number>('tkd_standby_club_font_scale', 100);
  const [syncedStandbyBoutFontScale, setSyncedStandbyBoutFontScale] = useSyncedState<number>('tkd_standby_bout_font_scale', 100);
  const [teamLogos] = useSyncedState<Record<string, string>>('tkd_team_logos', {});
  const effectiveNameScale = activeNameFontScale ?? syncedNameFontScale;
  const effectiveSetNameScale = setActiveNameFontScale ?? setSyncedNameFontScale;
  const effectiveClubScale = activeClubFontScale ?? syncedClubFontScale;
  const effectiveSetClubScale = setActiveClubFontScale ?? setSyncedClubFontScale;
  const effectiveBoutScale = activeBoutFontScale ?? syncedBoutFontScale;
  const effectiveSetBoutScale = setActiveBoutFontScale ?? setSyncedBoutFontScale;
  const effectiveStandbyNameScale = standbyNameFontScale ?? syncedStandbyNameFontScale;
  const effectiveSetStandbyNameScale = setStandbyNameFontScale ?? setSyncedStandbyNameFontScale;
  const effectiveStandbyClubScale = standbyClubFontScale ?? syncedStandbyClubFontScale;
  const effectiveSetStandbyClubScale = setStandbyClubFontScale ?? setSyncedStandbyClubFontScale;
  const effectiveStandbyBoutScale = standbyBoutFontScale ?? syncedStandbyBoutFontScale;
  const effectiveSetStandbyBoutScale = setStandbyBoutFontScale ?? setSyncedStandbyBoutFontScale;

  const containerRef = React.useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [currentPage, setCurrentPage] = React.useState(0);
  const [ringsPerPage, setRingsPerPage] = useSyncedState<number>('tkd_site_rings_per_page', 4);
  
  const effectiveRings = showOnlyActiveRings ? rings.filter(r => r.currentBout && hasPlayers(r.currentBout)) : rings;
  const totalPages = Math.ceil(effectiveRings.length / ringsPerPage);

  const toggleFullScreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen().catch(err => {
        console.error(`Error attempting to enable full-screen mode: ${err.message}`);
      });
    } else {
      document.exitFullscreen();
    }
  };

  React.useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
      if (!document.fullscreenElement) {
        setCurrentPage(0);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  React.useEffect(() => {
    let interval: NodeJS.Timeout;
    if (totalPages > 1) {
      interval = setInterval(() => {
        setCurrentPage((prev) => (prev + 1) % totalPages);
      }, slideInterval * 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [totalPages, slideInterval]);

  const displayedRings = effectiveRings.slice(currentPage * ringsPerPage, (currentPage + 1) * ringsPerPage);

  return (
    <div 
      ref={containerRef}
      className={cn(
        "bg-[#0a0e1a] min-h-full shadow-2xl border border-slate-800 transition-all duration-500 flex flex-col relative overflow-hidden",
        isFullscreen ? "rounded-none p-0" : "rounded-[2.5rem] p-6 space-y-8"
      )}
      style={{
        backgroundImage: `radial-gradient(circle at 2px 2px, rgba(255,255,255,0.03) 1px, transparent 0)`,
        backgroundSize: '4px 4px'
      }}
    >
      <PinnedTransferBanner 
        transfers={boutTransfers} 
        isAdmin={isAdminOnly} 
        onDelete={onDeleteTransfer} 
      />
      {/* Header */}
      <div className="relative flex flex-col md:flex-row md:items-center justify-between px-8 py-2 md:py-2.5 bg-[#1a2235]/50 border-b border-white/10 backdrop-blur-sm gap-4">
        <div className="flex items-center gap-4 z-10 shrink-0">
          <div className="w-12 h-12 bg-red-600 rounded-2xl flex items-center justify-center shadow-lg shadow-red-900/20">
            <Trophy size={24} className="text-white" />
          </div>
          <div>
            <h2 className="text-2xl font-black text-white uppercase tracking-tighter italic leading-none">Site View</h2>
            <p className="text-[10px] font-black text-white uppercase tracking-[0.3em] mt-1">Live Tournament Site Monitoring</p>
          </div>
        </div>
        <div className="md:absolute md:left-1/2 md:-translate-x-1/2 md:w-full md:max-w-[45%] w-full z-10 pointer-events-auto">
          <EventNameGreenBox 
            currentEventId={currentEventId}
            events={events}
            isAdmin={isAdminOnly}
            displayEventName={displayEventName}
            onUpdateDisplayEventName={onUpdateDisplayEventName}
          />
        </div>
        <div className="flex items-center gap-4 justify-end z-10 shrink-0">
          <button 
            onClick={toggleFullScreen}
            className="p-3 bg-slate-900 text-white hover:bg-slate-800 rounded-2xl border border-slate-800 transition-all group"
          >
            {isFullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
          </button>
        </div>
      </div>

      {/* Selection Controls Sub-bar */}
      {(isAdmin || totalPages > 1) && (
        <div className="flex flex-wrap items-center justify-between px-8 py-1.5 gap-4 flex-shrink-0 z-20">
          {/* Green Place on Left: Admin button to set how many rings to show */}
          <div>
            {isAdmin ? (
              <div className="flex items-center gap-2 bg-[#0d1526] text-white rounded-2xl border border-emerald-500/40 px-3.5 py-1.5 shadow-sm">
                <LayoutGrid size={15} className="text-emerald-400" />
                <span className="text-[11px] font-black uppercase text-emerald-400 tracking-[0.15em] leading-none select-none">
                  Show Layout:
                </span>
                <select
                  value={ringsPerPage === 999 ? 'all' : ringsPerPage}
                  onChange={(e) => {
                    const val = e.target.value === 'all' ? 999 : parseInt(e.target.value, 10);
                    setRingsPerPage(val);
                    setCurrentPage(0);
                  }}
                  className="bg-[#1a2235] text-white text-xs font-black outline-none border border-white/10 rounded-lg px-2.5 py-1 focus:ring-1 focus:ring-emerald-500 cursor-pointer"
                >
                  {[1, 2, 3, 4, 5, 6, 8].map(n => (
                    <option key={n} value={n} className="bg-[#1a2235] text-white font-bold">{n} Court{n > 1 ? 's' : ''}</option>
                  ))}
                  <option value="all" className="bg-[#1a2235] text-white font-bold">All Courts</option>
                </select>
              </div>
            ) : (
              totalPages > 1 && (
                <div className="flex items-center gap-2 px-1">
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    Showing {displayedRings.length} of {effectiveRings.length} Courts
                  </span>
                </div>
              )
            )}
          </div>

          {/* Right Side: Page Switcher & LED Font Controls */}
          <div className="flex items-center gap-4">
            {totalPages > 1 && (
              <div className="flex items-center gap-2 bg-[#0d1526] border border-white/10 px-3 py-1.5 rounded-2xl">
                <button
                  onClick={() => setCurrentPage(prev => (prev - 1 + totalPages) % totalPages)}
                  className="p-1 hover:bg-slate-800 text-white rounded transition-colors"
                  title="Previous Page"
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="text-[11px] font-black text-slate-400 uppercase tracking-widest px-1">
                  {currentPage + 1}/{totalPages}
                </span>
                <button
                  onClick={() => setCurrentPage(prev => (prev + 1) % totalPages)}
                  className="p-1 hover:bg-slate-800 text-white rounded transition-colors"
                  title="Next Page"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
            {isAdmin && (
              <AdminFontSizeControls
                activeNameFontScale={effectiveNameScale}
                setActiveNameFontScale={effectiveSetNameScale}
                activeClubFontScale={effectiveClubScale}
                setActiveClubFontScale={effectiveSetClubScale}
                activeBoutFontScale={effectiveBoutScale}
                setActiveBoutFontScale={effectiveSetBoutScale}
                standbyNameFontScale={effectiveStandbyNameScale}
                setStandbyNameFontScale={effectiveSetStandbyNameScale}
                standbyClubFontScale={effectiveStandbyClubScale}
                setStandbyClubFontScale={effectiveSetStandbyClubScale}
                standbyBoutFontScale={effectiveStandbyBoutScale}
                setStandbyBoutFontScale={effectiveSetStandbyBoutScale}
                dark={true}
              />
            )}
          </div>
        </div>
      )}

      <div className="flex-1 p-4 space-y-4">
        {displayedRings.map((ring, i) => {
          const ringQueueAll = (boutQueue || [])
            .filter(q => 
              q && q.data &&
              parseRingNumber(q.data.ring) === parseRingNumber(ring.ringNumber) && 
              ((!q.data.eventId && !currentEventId) || q.data.eventId === currentEventId)
            )
            .sort((a, b) => {
              const parseBout = (bout: any) => {
                if (bout === null || bout === undefined) return 0;
                const s = String(bout).replace(/\s+/g, '').toUpperCase().replace(/^([A-H])O+(\d+)([A-Z]*)$/, '$10$2$3');
                if (/^[A-Z]/.test(s)) return s;
                return parseInt(s.replace(/[^0-9]/g, '')) || 0;
              };
              const valA = parseBout(a?.data?.bout);
              const valB = parseBout(b?.data?.bout);
              if (typeof valA === 'number' && typeof valB === 'number') {
                if (valA !== valB) return valA - valB;
                return (a?.id || '').localeCompare(b?.id || '');
              }
              const comp = String(valA).localeCompare(String(valB), undefined, { numeric: true, sensitivity: 'base' });
              return comp !== 0 ? comp : (a?.id || '').localeCompare(b?.id || '');
            });

          const standbyRaw: typeof ringQueueAll = [];
          if (ring.onDeck && hasPlayers(ring.onDeck)) {
            standbyRaw.push({ id: `ondeck-${ring.ringNumber}`, data: ring.onDeck });
          }
          if (ring.inTheHole && hasPlayers(ring.inTheHole)) {
            standbyRaw.push({ id: `inthehole-${ring.ringNumber}`, data: ring.inTheHole });
          }
          ringQueueAll.forEach(q => {
            if (!q || !q.data) return;
            const isAlreadyCurrent = ring.currentBout && ring.currentBout.bout && q.data.bout && isBoutMatch(q.data.bout, ring.currentBout.bout);
            const isAlreadyOnDeck = ring.onDeck && ring.onDeck.bout && q.data.bout && isBoutMatch(q.data.bout, ring.onDeck.bout);
            const isAlreadyInTheHole = ring.inTheHole && ring.inTheHole.bout && q.data.bout && isBoutMatch(q.data.bout, ring.inTheHole.bout);
            if (!isAlreadyCurrent && !isAlreadyOnDeck && !isAlreadyInTheHole) {
              standbyRaw.push(q);
            }
          });
          const standby = standbyRaw.slice(0, 3);
          const current = ring.currentBout;
          const ringName = namingMode === 'number' ? ring.ringNumber.toString() : String.fromCharCode(64 + ring.ringNumber);
          const isPoomsaeModeCurrent = current?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || 
                               current?.category?.toUpperCase().includes('FREESTYLE') ||
                               (current?.category?.toUpperCase().includes('POOMSAE') && !current.red_name);
          
          return (
            <div key={`${ring.ringNumber}-${i}`} className="flex gap-1 h-48">
              {/* Left: Current Match */}
              <div className="flex-[5.7] flex flex-col bg-[#0d1526] border border-white/10 rounded-lg overflow-hidden">
                {/* Header */}
                <div className="grid grid-cols-12 bg-[#1a2235] border-b border-white/10 py-2 px-4">
                  <div className="col-span-2 bg-lime-500 text-slate-950 text-[12px] xl:text-[14px] leading-tight text-center font-black px-1 xl:px-3 py-1 rounded flex items-center justify-center mr-4">
                    {getStageForBout && current ? (getStageForBout(current.bout.toString(), current.category || "") || `Ring ${ringName}`) : `Ring ${ringName}`}
                  </div>
                  <div className="col-span-10 text-white text-[18px] font-bold flex items-center">
                    {cleanPlaceholder(current?.category || "")}
                  </div>
                </div>
                {/* Content */}
                <div className="flex-1 grid grid-cols-12">
                  {(!current || !hasPlayers(current)) && showEmptyBoutAsInactive ? (
                    <div className="col-span-12 flex flex-col items-center justify-center text-slate-500/50 space-y-4 py-8">
                      <AlertCircle size={32} />
                      <p className="text-xl font-black uppercase tracking-[0.3em]">Ring Inactive</p>
                    </div>
                  ) : (
                    <>
                      {/* Bout Num */}
                      <div
                        className="col-span-2 flex items-center justify-center text-3xl sm:text-4xl font-black text-white border-r border-[#1a1f2e] bg-[#161f33] overflow-hidden px-1 whitespace-nowrap"
                        style={effectiveBoutScale !== 100 ? { fontSize: `calc(36px * ${effectiveBoutScale / 100})`, lineHeight: 1 } : undefined}
                      >
                        {current ? formatBoutNumber(ring.ringNumber, current.bout, boutNumberingMode) : "---"}
                      </div>
                      {/* Players */}
                      <div className="col-span-10 flex flex-col">
                        <div className={cn(
                          "flex-1 bg-blue-600/90 flex items-center px-4 relative gap-3 min-w-0",
                          !isPoomsaeModeCurrent && "border-b border-white/10"
                        )}>
                          <PlayerLogoBadge
                            club={current?.blue_club}
                            name={current?.blue_name}
                            customLogos={teamLogos}
                            directLogo={current?.blue_logo || current?.blue_flag}
                            size="md"
                          />
                          <div className="flex-1 min-w-0 flex flex-col justify-center">
                            <p 
                              className="text-[14px] font-bold text-[#ffd700] uppercase leading-none mb-1 truncate"
                              style={effectiveClubScale !== 100 ? { fontSize: `calc(14px * ${effectiveClubScale / 100})`, lineHeight: 1.15 } : undefined}
                            >
                              {current ? cleanPlaceholder(current.blue_club || "") : "---"}
                            </p>
                            <h4 
                              className="text-[27px] font-black text-white uppercase leading-none truncate"
                              style={effectiveNameScale !== 100 ? { fontSize: `calc(27px * ${effectiveNameScale / 100})`, lineHeight: 1.15 } : undefined}
                            >
                              {current ? cleanPlaceholder(current.blue_name || "") : "---"}
                            </h4>
                          </div>
                        </div>
                        {!isPoomsaeModeCurrent && (
                          <div className="flex-1 bg-red-600/90 flex items-center px-4 relative gap-3 min-w-0">
                            <PlayerLogoBadge
                              club={current?.red_club}
                              name={current?.red_name}
                              customLogos={teamLogos}
                              directLogo={current?.red_logo || current?.red_flag}
                              size="md"
                            />
                            <div className="flex-1 min-w-0 flex flex-col justify-center">
                              <p 
                                className="text-[14px] font-bold text-[#ffd700] uppercase leading-none mb-1 truncate"
                                style={effectiveClubScale !== 100 ? { fontSize: `calc(14px * ${effectiveClubScale / 100})`, lineHeight: 1.15 } : undefined}
                              >
                                {current ? cleanPlaceholder(current.red_club || "") : "---"}
                              </p>
                              <h4 
                                className="text-[27px] font-black text-white uppercase leading-none truncate"
                                style={effectiveNameScale !== 100 ? { fontSize: `calc(27px * ${effectiveNameScale / 100})`, lineHeight: 1.15 } : undefined}
                              >
                                {current ? cleanPlaceholder(current.red_name || "") : "---"}
                              </h4>
                            </div>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Middle: Ring Num */}
              <div className="flex-[0.3] flex flex-col items-center justify-center mx-[10px]">
                <span className="text-[50px] font-black text-white italic tracking-tighter leading-none">{ringName}</span>
                <span className="text-[7px] font-black text-white uppercase tracking-[0.5em] mt-2">COURT</span>
              </div>

              {/* Right: Standby Queue */}
              <div className="flex-[4] flex flex-col gap-1">
                {[0, 1, 2].map((idx) => {
                  const b = standby[idx];
                  const isPoomsaeItem = b?.data?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || 
                                        b?.data?.category?.toUpperCase().includes('FREESTYLE') ||
                                        (b?.data?.category?.toUpperCase().includes('POOMSAE') && !b?.data?.red_name);
                  const isRingInactive = showEmptyBoutAsInactive && (!current || !hasPlayers(current));
                  return (
                    <div key={idx} className="flex-1 grid grid-cols-12 bg-[#0d1526] border border-white/10 rounded overflow-hidden">
                      <div
                        className="col-span-2 flex items-center justify-center text-xl font-black text-white bg-[#161f33] border-r border-[#1a1f2e] overflow-hidden px-1 whitespace-nowrap"
                        style={effectiveStandbyBoutScale !== 100 ? { fontSize: `calc(20px * ${effectiveStandbyBoutScale / 100})`, lineHeight: 1 } : undefined}
                      >
                        {b?.data?.bout ? formatBoutNumber(ring.ringNumber, b.data.bout, boutNumberingMode) : "---"}
                      </div>
                      <div className={cn(
                        "flex items-center px-3 relative gap-2 min-w-0",
                        isPoomsaeItem ? "col-span-10" : "col-span-5 border-r border-white/10",
                        isRingInactive ? "bg-slate-800" : "bg-blue-600/80"
                      )}>
                        <PlayerLogoBadge
                          club={b?.data.blue_club}
                          name={b?.data.blue_name}
                          customLogos={teamLogos}
                          directLogo={b?.data.blue_logo || b?.data.blue_flag}
                          size="sm"
                        />
                        <div className="flex-1 min-w-0 flex flex-col justify-center">
                          <span 
                            style={effectiveStandbyClubScale !== 100 ? { fontSize: `calc(13px * ${effectiveStandbyClubScale / 100})`, lineHeight: 1.15 } : undefined}
                            className="text-[13px] font-bold text-[#ffd700] uppercase leading-tight truncate w-full"
                          >
                            {cleanPlaceholder(b?.data.blue_club || "")}
                          </span>
                          <span 
                            style={effectiveStandbyNameScale !== 100 ? { fontSize: `calc(16px * ${effectiveStandbyNameScale / 100})`, lineHeight: 1.15 } : undefined}
                            className={cn(
                              "text-[16px] font-black uppercase leading-tight truncate w-full mt-0.5",
                              isRingInactive ? "text-slate-400" : "text-white"
                            )}
                          >
                            {cleanPlaceholder(b?.data.blue_name || "")}
                          </span>
                        </div>
                      </div>
                      {!isPoomsaeItem && (
                        <div className={cn(
                          "col-span-5 flex items-center px-3 relative gap-2 min-w-0",
                          isRingInactive ? "bg-slate-800" : "bg-red-600/80"
                        )}>
                          <PlayerLogoBadge
                            club={b?.data.red_club}
                            name={b?.data.red_name}
                            customLogos={teamLogos}
                            directLogo={b?.data.red_logo || b?.data.red_flag}
                            size="sm"
                          />
                          <div className="flex-1 min-w-0 flex flex-col justify-center">
                            <span 
                              style={effectiveStandbyClubScale !== 100 ? { fontSize: `calc(13px * ${effectiveStandbyClubScale / 100})`, lineHeight: 1.15 } : undefined}
                              className="text-[13px] font-bold text-[#ffd700] uppercase leading-tight truncate w-full"
                            >
                              {cleanPlaceholder(b?.data.red_club || "")}
                            </span>
                            <span 
                              style={effectiveStandbyNameScale !== 100 ? { fontSize: `calc(16px * ${effectiveStandbyNameScale / 100})`, lineHeight: 1.15 } : undefined}
                              className={cn(
                                "text-[16px] font-black uppercase leading-tight truncate w-full mt-0.5",
                                isRingInactive ? "text-slate-400" : "text-white"
                              )}
                            >
                              {cleanPlaceholder(b?.data.red_name || "")}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <SponsorFooterBox isAdmin={isAdminOnly} />
      <AnnouncementPopup announcement={activeAnnouncement || null} onClose={onAnnouncementClose || (() => {})} size={isFullscreen ? 'large' : 'normal'} />
    </div>
  );
}

function PointsView({ 
  rings, 
  boutQueue, 
  namingMode, 
  activeAnnouncement, 
  onAnnouncementClose, 
  currentEventId, 
  boutNumberingMode = 'alphanumeric', 
  showOnlyActiveRings = false, 
  showEmptyBoutAsInactive = false, 
  isAdmin = false, 
  isAdminOnly = false,
  slideInterval = 15,
  boutTransfers = [],
  onDeleteTransfer = () => {},
  events = [],
  onUpdateEventName = () => {},
  displayEventName = '',
  onUpdateDisplayEventName = () => {},
  activeNameFontScale,
  setActiveNameFontScale,
  activeClubFontScale,
  setActiveClubFontScale,
  activeBoutFontScale,
  setActiveBoutFontScale,
  standbyNameFontScale,
  setStandbyNameFontScale,
  standbyClubFontScale,
  setStandbyClubFontScale,
  standbyBoutFontScale,
  setStandbyBoutFontScale,
  getStageForBout
}: { 
  rings: RingStatus[], 
  boutQueue: {id: string, data: MatchData}[], 
  namingMode: 'number' | 'alphabet', 
  activeAnnouncement?: { message: string, id: string } | null, 
  onAnnouncementClose?: () => void, 
  currentEventId: string | null, 
  boutNumberingMode?: 'numeric' | 'alphanumeric', 
  showOnlyActiveRings?: boolean, 
  showEmptyBoutAsInactive?: boolean, 
  isAdmin?: boolean, 
  isAdminOnly?: boolean,
  slideInterval?: number,
  boutTransfers?: BoutTransferBroadcast[],
  onDeleteTransfer?: (id: string) => void,
  events?: EventData[],
  onUpdateEventName?: (name: string) => void,
  displayEventName?: string,
  onUpdateDisplayEventName?: (name: string) => void,
  activeNameFontScale?: number,
  setActiveNameFontScale?: (val: number | ((prev: number) => number)) => void,
  activeClubFontScale?: number,
  setActiveClubFontScale?: (val: number | ((prev: number) => number)) => void,
  activeBoutFontScale?: number,
  setActiveBoutFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyNameFontScale?: number,
  setStandbyNameFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyClubFontScale?: number,
  setStandbyClubFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyBoutFontScale?: number,
  setStandbyBoutFontScale?: (val: number | ((prev: number) => number)) => void,
  getStageForBout?: (boutId: string | number, categoryName: string) => string

}) {
  const [syncedNameFontScale, setSyncedNameFontScale] = useSyncedState<number>('tkd_active_name_font_scale', 100);
  const [syncedClubFontScale, setSyncedClubFontScale] = useSyncedState<number>('tkd_active_club_font_scale', 100);
  const [syncedBoutFontScale, setSyncedBoutFontScale] = useSyncedState<number>('tkd_active_bout_font_scale', 100);
  const [syncedStandbyNameFontScale, setSyncedStandbyNameFontScale] = useSyncedState<number>('tkd_standby_name_font_scale', 100);
  const [syncedStandbyClubFontScale, setSyncedStandbyClubFontScale] = useSyncedState<number>('tkd_standby_club_font_scale', 100);
  const [syncedStandbyBoutFontScale, setSyncedStandbyBoutFontScale] = useSyncedState<number>('tkd_standby_bout_font_scale', 100);
  const [teamLogos] = useSyncedState<Record<string, string>>('tkd_team_logos', {});
  const effectiveNameScale = activeNameFontScale ?? syncedNameFontScale;
  const effectiveSetNameScale = setActiveNameFontScale ?? setSyncedNameFontScale;
  const effectiveClubScale = activeClubFontScale ?? syncedClubFontScale;
  const effectiveSetClubScale = setActiveClubFontScale ?? setSyncedClubFontScale;
  const effectiveBoutScale = activeBoutFontScale ?? syncedBoutFontScale;
  const effectiveSetBoutScale = setActiveBoutFontScale ?? setSyncedBoutFontScale;
  const effectiveStandbyNameScale = standbyNameFontScale ?? syncedStandbyNameFontScale;
  const effectiveSetStandbyNameScale = setStandbyNameFontScale ?? setSyncedStandbyNameFontScale;
  const effectiveStandbyClubScale = standbyClubFontScale ?? syncedStandbyClubFontScale;
  const effectiveSetStandbyClubScale = setStandbyClubFontScale ?? setSyncedStandbyClubFontScale;
  const effectiveStandbyBoutScale = standbyBoutFontScale ?? syncedStandbyBoutFontScale;
  const effectiveSetStandbyBoutScale = setStandbyBoutFontScale ?? setSyncedStandbyBoutFontScale;

  const containerRef = React.useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [currentPage, setCurrentPage] = React.useState(0);
  const [ringsPerPage, setRingsPerPage] = useSyncedState<number>('tkd_points_rings_per_page', 4);
  
  const effectiveRings = showOnlyActiveRings ? rings.filter(r => r.currentBout && hasPlayers(r.currentBout)) : rings;
  const totalPages = Math.ceil(effectiveRings.length / ringsPerPage);

  const toggleFullScreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen().catch(err => {
        console.error(`Error attempting to enable full-screen mode: ${err.message}`);
      });
    } else {
      document.exitFullscreen();
    }
  };

  React.useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
      if (!document.fullscreenElement) {
        setCurrentPage(0);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  React.useEffect(() => {
    let interval: NodeJS.Timeout;
    if (totalPages > 1) {
      interval = setInterval(() => {
        setCurrentPage((prev) => (prev + 1) % totalPages);
      }, slideInterval * 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [totalPages, slideInterval]);

  const displayedRings = effectiveRings.slice(currentPage * ringsPerPage, (currentPage + 1) * ringsPerPage);

  return (
    <div 
      ref={containerRef}
      className={cn(
        "bg-[#0a0e1a] min-h-full shadow-2xl border border-slate-800 transition-all duration-500 flex flex-col relative overflow-hidden",
        isFullscreen ? "rounded-none p-0" : "rounded-[2.5rem] p-6 space-y-8"
      )}
      style={{
        backgroundImage: `radial-gradient(circle at 2px 2px, rgba(255,255,255,0.03) 1px, transparent 0)`,
        backgroundSize: '4px 4px'
      }}
    >
      <PinnedTransferBanner 
        transfers={boutTransfers} 
        isAdmin={isAdminOnly} 
        onDelete={onDeleteTransfer} 
      />
      {/* Header */}
      <div className="relative flex flex-col md:flex-row md:items-center justify-between px-8 py-2 md:py-2.5 bg-[#1a2235]/50 border-b border-white/10 backdrop-blur-sm gap-4">
        <div className="flex items-center gap-4 z-10 shrink-0">
          <div className="w-12 h-12 bg-red-600 rounded-2xl flex items-center justify-center shadow-lg shadow-red-900/20">
            <Trophy size={24} className="text-white" />
          </div>
          <div>
            <h2 className="text-2xl font-black text-white uppercase tracking-tighter italic leading-none">LIVE VIEW</h2>
            <p className="text-[10px] font-black text-white uppercase tracking-[0.3em] mt-1">Live Tournament Points Monitoring</p>
          </div>
        </div>
        <div className="md:absolute md:left-1/2 md:-translate-x-1/2 md:w-full md:max-w-[45%] w-full z-10 pointer-events-auto">
          <EventNameGreenBox 
            currentEventId={currentEventId}
            events={events}
            isAdmin={isAdminOnly}
            displayEventName={displayEventName}
            onUpdateDisplayEventName={onUpdateDisplayEventName}
          />
        </div>
        <div className="flex items-center gap-4 justify-end z-10 shrink-0">
          <button 
            onClick={toggleFullScreen}
            className="p-3 bg-slate-900 text-white hover:bg-slate-800 rounded-2xl border border-slate-800 transition-all group"
          >
            {isFullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
          </button>
        </div>
      </div>

      {/* Selection Controls Sub-bar */}
      {(isAdmin || totalPages > 1) && (
        <div className="flex flex-wrap items-center justify-between px-8 py-1.5 gap-4 flex-shrink-0 z-20">
          {/* Green Place on Left: Admin button to set how many rings to show */}
          <div>
            {isAdmin ? (
              <div className="flex items-center gap-2 bg-[#0d1526] text-white rounded-2xl border border-emerald-500/40 px-3.5 py-1.5 shadow-sm">
                <LayoutGrid size={15} className="text-emerald-400" />
                <span className="text-[11px] font-black uppercase text-emerald-400 tracking-[0.15em] leading-none select-none">
                  Show Layout:
                </span>
                <select
                  value={ringsPerPage === 999 ? 'all' : ringsPerPage}
                  onChange={(e) => {
                    const val = e.target.value === 'all' ? 999 : parseInt(e.target.value, 10);
                    setRingsPerPage(val);
                    setCurrentPage(0);
                  }}
                  className="bg-[#1a2235] text-white text-xs font-black outline-none border border-white/10 rounded-lg px-2.5 py-1 focus:ring-1 focus:ring-emerald-500 cursor-pointer"
                >
                  {[1, 2, 3, 4, 5, 6, 8].map(n => (
                    <option key={n} value={n} className="bg-[#1a2235] text-white font-bold">{n} Ring{n > 1 ? 's' : ''}</option>
                  ))}
                  <option value="all" className="bg-[#1a2235] text-white font-bold">All Rings</option>
                </select>
              </div>
            ) : (
              totalPages > 1 && (
                <div className="flex items-center gap-2 px-1">
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    Showing {displayedRings.length} of {effectiveRings.length} Rings
                  </span>
                </div>
              )
            )}
          </div>

          {/* Right Side: Page Switcher & LED Font Controls */}
          <div className="flex items-center gap-4">
            {totalPages > 1 && (
              <div className="flex items-center gap-2 bg-[#0d1526] border border-white/10 px-3 py-1.5 rounded-2xl">
                <button
                  onClick={() => setCurrentPage(prev => (prev - 1 + totalPages) % totalPages)}
                  className="p-1 hover:bg-slate-800 text-white rounded transition-colors"
                  title="Previous Page"
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="text-[11px] font-black text-slate-400 uppercase tracking-widest px-1">
                  {currentPage + 1}/{totalPages}
                </span>
                <button
                  onClick={() => setCurrentPage(prev => (prev + 1) % totalPages)}
                  className="p-1 hover:bg-slate-800 text-white rounded transition-colors"
                  title="Next Page"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
            {isAdmin && (
              <AdminFontSizeControls
                activeNameFontScale={effectiveNameScale}
                setActiveNameFontScale={effectiveSetNameScale}
                activeClubFontScale={effectiveClubScale}
                setActiveClubFontScale={effectiveSetClubScale}
                activeBoutFontScale={effectiveBoutScale}
                setActiveBoutFontScale={effectiveSetBoutScale}
                standbyNameFontScale={effectiveStandbyNameScale}
                setStandbyNameFontScale={effectiveSetStandbyNameScale}
                standbyClubFontScale={effectiveStandbyClubScale}
                setStandbyClubFontScale={effectiveSetStandbyClubScale}
                standbyBoutFontScale={effectiveStandbyBoutScale}
                setStandbyBoutFontScale={effectiveSetStandbyBoutScale}
                dark={true}
              />
            )}
          </div>
        </div>
      )}

      <div className="flex-1 p-4 space-y-4">
        {displayedRings.map((ring, i) => {
          const ringQueue = boutQueue
            .filter(q => 
              parseRingNumber(q.data.ring) === parseRingNumber(ring.ringNumber) && 
              (!q.data.eventId || !currentEventId || q.data.eventId === currentEventId)
            )
            .sort((a, b) => {
              const parseBout = (bout: string | number) => {
                const s = bout.toString().replace(/\s+/g, '').toUpperCase().replace(/^([A-H])O+(\d+)([A-Z]*)$/, '$10$2$3');
                if (/^[A-Z]/.test(s)) return s;
                return parseInt(s.replace(/[^0-9]/g, '')) || 0;
              };
              const valA = parseBout(a.data.bout);
              const valB = parseBout(b.data.bout);
              if (typeof valA === 'number' && typeof valB === 'number') {
                if (valA !== valB) return valA - valB;
                return (a.id || '').localeCompare(b.id || '');
              }
              const comp = String(valA).localeCompare(String(valB), undefined, { numeric: true, sensitivity: 'base' });
              return comp !== 0 ? comp : (a.id || '').localeCompare(b.id || '');
            })
            .slice(0, 3);
          const current = ring.currentBout;
          const standby = ringQueue;
          const ringName = namingMode === 'number' ? ring.ringNumber.toString() : String.fromCharCode(64 + ring.ringNumber);
          const isPoomsaeModeCurrent = current?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || 
                               current?.category?.toUpperCase().includes('FREESTYLE') ||
                               (current?.category?.toUpperCase().includes('POOMSAE') && !current.red_name);
          
          return (
            <div key={`${ring.ringNumber}-${i}`} className="flex gap-1 h-48">
              {/* Left: Current Match */}
              <div className="flex-[3.6] flex flex-col bg-[#0d1526] border border-white/10 rounded-lg overflow-hidden">
                {/* Header */}
                <div className="grid grid-cols-12 bg-[#1a2235] border-b border-white/10 py-2 px-4">
                  <div className="col-span-2 bg-lime-500 text-slate-950 text-[12px] xl:text-[14px] leading-tight text-center font-black px-1 xl:px-3 py-1 rounded flex items-center justify-center mr-4">
                    {getStageForBout && current ? (getStageForBout(current.bout.toString(), current.category || "") || `Ring ${ringName}`) : `Ring ${ringName}`}
                  </div>
                  <div className="col-span-10 grid grid-cols-12 items-center">
                    <div className={cn(
                      "text-white text-[18px] font-bold flex items-center truncate",
                      isPoomsaeModeCurrent ? "col-span-12" : "col-span-8"
                    )}>
                      {cleanPlaceholder(current?.category || "")}
                    </div>
                    {!isPoomsaeModeCurrent && (
                      <div className="col-span-4 grid grid-cols-3 text-white text-center opacity-60 text-[18px] font-bold italic tracking-widest uppercase">
                        <div>R1</div>
                        <div>R2</div>
                        <div>R3</div>
                      </div>
                    )}
                  </div>
                </div>
                {/* Content */}
                <div className="flex-1 grid grid-cols-12">
                  {(!current || !hasPlayers(current)) && showEmptyBoutAsInactive ? (
                    <div className="col-span-12 flex flex-col items-center justify-center text-slate-500/50 space-y-4 py-8">
                      <AlertCircle size={32} />
                      <p className="text-xl font-black uppercase tracking-[0.3em]">Ring Inactive</p>
                    </div>
                  ) : (
                    <>
                      {/* Bout Num */}
                      <div
                        className="col-span-2 flex items-center justify-center text-3xl sm:text-4xl font-black text-white border-r border-white/10 bg-[#161f33] overflow-hidden px-1 whitespace-nowrap"
                        style={effectiveBoutScale !== 100 ? { fontSize: `calc(36px * ${effectiveBoutScale / 100})`, lineHeight: 1 } : undefined}
                      >
                        {current ? formatBoutNumber(ring.ringNumber, current.bout, boutNumberingMode) : "---"}
                      </div>
                      {/* Players & Points */}
                      <div className="col-span-10 grid grid-cols-12 h-full">
                        <div className={isPoomsaeModeCurrent ? "col-span-12 flex flex-col" : "col-span-8 flex flex-col"}>
                          <div className={cn(
                            "flex-1 bg-blue-600/90 flex items-center px-4 relative gap-3 min-w-0",
                            !isPoomsaeModeCurrent && "border-b border-white/10"
                          )}>
                            <PlayerLogoBadge
                              club={current?.blue_club}
                              name={current?.blue_name}
                              customLogos={teamLogos}
                              directLogo={current?.blue_logo || current?.blue_flag}
                              size="md"
                            />
                            <div className="flex-1 min-w-0 flex flex-col justify-center">
                              <p 
                                className="text-[15px] font-bold text-[#ffd700] uppercase leading-none mb-1 truncate"
                                style={effectiveClubScale !== 100 ? { fontSize: `calc(15px * ${effectiveClubScale / 100})`, lineHeight: 1.15 } : undefined}
                              >
                                {current ? cleanPlaceholder(current.blue_club || "") : "---"}
                              </p>
                              <h4 
                                className="text-[23px] font-black text-white uppercase leading-none truncate"
                                style={effectiveNameScale !== 100 ? { fontSize: `calc(23px * ${effectiveNameScale / 100})`, lineHeight: 1.15 } : undefined}
                              >
                                {current ? cleanPlaceholder(current.blue_name || "") : "---"}
                              </h4>
                            </div>
                          </div>
                          {!isPoomsaeModeCurrent && (
                            <div className="flex-1 bg-red-600/90 flex items-center px-4 relative gap-3 min-w-0">
                              <PlayerLogoBadge
                                club={current?.red_club}
                                name={current?.red_name}
                                customLogos={teamLogos}
                                directLogo={current?.red_logo || current?.red_flag}
                                size="md"
                              />
                              <div className="flex-1 min-w-0 flex flex-col justify-center">
                                <p 
                                  className="text-[15px] font-bold text-[#ffd700] uppercase leading-none mb-1 truncate"
                                  style={effectiveClubScale !== 100 ? { fontSize: `calc(15px * ${effectiveClubScale / 100})`, lineHeight: 1.15 } : undefined}
                                >
                                  {current ? cleanPlaceholder(current.red_club || "") : "---"}
                                </p>
                                <h4 
                                  className="text-[23px] font-black text-white uppercase leading-none truncate"
                                  style={effectiveNameScale !== 100 ? { fontSize: `calc(23px * ${effectiveNameScale / 100})`, lineHeight: 1.15 } : undefined}
                                >
                                  {current ? cleanPlaceholder(current.red_name || "") : "---"}
                                </h4>
                              </div>
                            </div>
                          )}
                        </div>
                        {!isPoomsaeModeCurrent && (() => {
                          const getRoundWinnerSpec = (roundNum: number) => {
                            const pt = current?.points;
                            if (!pt) return '';
                            const winKey = `r${roundNum}Winner`;
                            const explicitVal = pt[winKey as 'r1Winner' | 'r2Winner' | 'r3Winner'];
                            if (explicitVal === 'Blue' || explicitVal === 'Red') return explicitVal;
                            
                            const blueVal = pt[`r${roundNum}Blue` as 'r1Blue' | 'r2Blue' | 'r3Blue'] !== undefined && pt[`r${roundNum}Blue` as 'r1Blue' | 'r2Blue' | 'r3Blue'] !== null ? parseFloat(pt[`r${roundNum}Blue` as 'r1Blue' | 'r2Blue' | 'r3Blue'] || '') : NaN;
                            const redVal = pt[`r${roundNum}Red` as 'r1Red' | 'r2Red' | 'r3Red'] !== undefined && pt[`r${roundNum}Red` as 'r1Red' | 'r2Red' | 'r3Red'] !== null ? parseFloat(pt[`r${roundNum}Red` as 'r1Red' | 'r2Red' | 'r3Red'] || '') : NaN;
                            if (!isNaN(blueVal) && !isNaN(redVal)) {
                              if (blueVal > redVal) return 'Blue';
                              if (redVal > blueVal) return 'Red';
                            }
                            return '';
                          };
                          const r1Win = getRoundWinnerSpec(1);
                          const r2Win = getRoundWinnerSpec(2);
                          const r3Win = getRoundWinnerSpec(3);

                          return (
                            <div className="col-span-4 flex flex-col border-l border-white/10 bg-[#0d1526]">
                              {/* Point columns */}
                              <div className="flex-1 flex flex-col border-b border-white/10">
                                <div className="flex-1 grid grid-cols-3 divide-x divide-white/10">
                                  <div className="flex items-center justify-center">
                                    <span className={cn(
                                      "w-12 h-12 flex items-center justify-center font-black text-[28px] transition-all text-[#00a2e8]",
                                      r1Win === 'Blue' && "rounded-full border-4 border-[#00a2e8] bg-[#00a2e8]/15 shadow-[0_0_12px_rgba(0,162,232,0.5)] scale-105" 
                                    )}>
                                      {current?.points?.r1Blue || ''}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-center">
                                    <span className={cn(
                                      "w-12 h-12 flex items-center justify-center font-black text-[28px] transition-all text-[#00a2e8]",
                                      r2Win === 'Blue' && "rounded-full border-4 border-[#00a2e8] bg-[#00a2e8]/15 shadow-[0_0_12px_rgba(0,162,232,0.5)] scale-105" 
                                    )}>
                                      {current?.points?.r2Blue || ''}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-center">
                                    <span className={cn(
                                      "w-12 h-12 flex items-center justify-center font-black text-[28px] transition-all text-[#00a2e8]",
                                      r3Win === 'Blue' && "rounded-full border-4 border-[#00a2e8] bg-[#00a2e8]/15 shadow-[0_0_12px_rgba(0,162,232,0.5)] scale-105" 
                                    )}>
                                      {current?.points?.r3Blue || ''}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              {!isPoomsaeModeCurrent && (
                                <div className="flex-1 flex flex-col">
                                  <div className="flex-1 grid grid-cols-3 divide-x divide-white/10">
                                    <div className="flex items-center justify-center">
                                      <span className={cn(
                                        "w-12 h-12 flex items-center justify-center font-black text-[28px] transition-all text-[#ed1c24]",
                                        r1Win === 'Red' && "rounded-full border-4 border-[#ed1c24] bg-[#ed1c24]/15 shadow-[0_0_12px_rgba(237,28,36,0.5)] scale-105" 
                                      )}>
                                        {current?.points?.r1Red || ''}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-center">
                                      <span className={cn(
                                        "w-12 h-12 flex items-center justify-center font-black text-[28px] transition-all text-[#ed1c24]",
                                        r2Win === 'Red' && "rounded-full border-4 border-[#ed1c24] bg-[#ed1c24]/15 shadow-[0_0_12px_rgba(237,28,36,0.5)] scale-105" 
                                      )}>
                                        {current?.points?.r2Red || ''}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-center">
                                      <span className={cn(
                                        "w-12 h-12 flex items-center justify-center font-black text-[28px] transition-all text-[#ed1c24]",
                                        r3Win === 'Red' && "rounded-full border-4 border-[#ed1c24] bg-[#ed1c24]/15 shadow-[0_0_12px_rgba(237,28,36,0.5)] scale-105" 
                                      )}>
                                        {current?.points?.r3Red || ''}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Middle: Ring Num */}
              <div className="flex-[0.3] flex flex-col items-center justify-center mx-[10px]">
                <span className="text-[49px] font-black text-white italic tracking-tighter leading-none">{ringName}</span>
                <span className="text-[6px] font-black text-white uppercase tracking-[0.5em] mt-2">COURT</span>
              </div>

              {/* Right: Standby Queue */}
              <div className="flex-[2.1] flex flex-col gap-1">
                {[0, 1, 2].map((idx) => {
                  const b = standby[idx];
                  const isPoomsaeItem = b?.data?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || 
                                        b?.data?.category?.toUpperCase().includes('FREESTYLE') ||
                                        (b?.data?.category?.toUpperCase().includes('POOMSAE') && !b?.data?.red_name);
                  const isRingInactive = showEmptyBoutAsInactive && (!current || !hasPlayers(current));
                  return (
                    <div key={idx} className="flex-1 grid grid-cols-12 bg-[#0d1526] border border-white/10 rounded overflow-hidden">
                      <div
                        className="col-span-3 flex items-center justify-center text-xl font-black text-white bg-[#161f33] border-r border-white/10 overflow-hidden px-1 whitespace-nowrap"
                        style={effectiveStandbyBoutScale !== 100 ? { fontSize: `calc(20px * ${effectiveStandbyBoutScale / 100})`, lineHeight: 1 } : undefined}
                      >
                        {b?.data?.bout ? formatBoutNumber(ring.ringNumber, b.data.bout, boutNumberingMode) : "---"}
                      </div>
                      <div className={cn(
                        "flex flex-col justify-center px-3 relative",
                        isPoomsaeItem ? "col-span-9" : "col-span-5 border-r border-white/10",
                        isRingInactive ? "bg-slate-800" : "bg-blue-600/80"
                      )}>
                        <div className="flex items-center gap-2 min-w-0">
                          <PlayerLogoBadge club={b?.data.blue_club} name={b?.data.blue_name} size="sm" />
                          <div className="flex flex-col min-w-0 flex-1">
                            <span 
                              style={effectiveStandbyClubScale !== 100 ? { fontSize: `calc(13px * ${effectiveStandbyClubScale / 100})`, lineHeight: 1.15 } : undefined}
                              className="text-[13px] font-bold text-[#ffd700] uppercase leading-none truncate"
                            >
                              {cleanPlaceholder(b?.data.blue_club || "")}
                            </span>
                            <span 
                              style={effectiveStandbyNameScale !== 100 ? { fontSize: `calc(15px * ${effectiveStandbyNameScale / 100})`, lineHeight: 1.15 } : undefined}
                              className={cn(
                                "text-[15px] font-black uppercase truncate leading-tight",
                                isRingInactive ? "text-slate-400" : "text-white"
                              )}
                            >
                              {cleanPlaceholder(b?.data.blue_name || "")}
                            </span>
                          </div>
                        </div>
                      </div>
                      {!isPoomsaeItem && (
                        <div className={cn(
                          "col-span-4 flex flex-col justify-center px-3 relative",
                          isRingInactive ? "bg-slate-800" : "bg-red-600/80"
                        )}>
                          <div className="flex items-center gap-2 min-w-0">
                            <PlayerLogoBadge club={b?.data.red_club} name={b?.data.red_name} size="sm" />
                            <div className="flex flex-col min-w-0 flex-1">
                              <span 
                                style={effectiveStandbyClubScale !== 100 ? { fontSize: `calc(13px * ${effectiveStandbyClubScale / 100})`, lineHeight: 1.15 } : undefined}
                                className="text-[13px] font-bold text-[#ffd700] uppercase leading-none truncate"
                              >
                                {cleanPlaceholder(b?.data.red_club || "")}
                              </span>
                              <span 
                                style={effectiveStandbyNameScale !== 100 ? { fontSize: `calc(15px * ${effectiveStandbyNameScale / 100})`, lineHeight: 1.15 } : undefined}
                                className={cn(
                                  "text-[15px] font-black uppercase truncate leading-tight",
                                  isRingInactive ? "text-slate-400" : "text-white"
                                )}
                              >
                                {cleanPlaceholder(b?.data.red_name || "")}
                              </span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <SponsorFooterBox isAdmin={isAdminOnly} />
      <AnnouncementPopup announcement={activeAnnouncement || null} onClose={onAnnouncementClose || (() => {})} size={isFullscreen ? 'large' : 'normal'} />
    </div>
  );
}



function OnsiteView({ 
  rings, 
  boutQueue, 
  namingMode, 
  activeAnnouncement, 
  onAnnouncementClose, 
  currentEventId, 
  boutNumberingMode = 'alphanumeric', 
  showOnlyActiveRings = false, 
  showEmptyBoutAsInactive = false, 
  isAdmin = false, 
  isAdminOnly = false,
  slideInterval = 15,
  boutTransfers = [],
  onDeleteTransfer = () => {},
  events = [],
  onUpdateEventName = () => {},
  displayEventName = '',
  onUpdateDisplayEventName = () => {},
  activeNameFontScale,
  setActiveNameFontScale,
  activeClubFontScale,
  setActiveClubFontScale,
  activeBoutFontScale,
  setActiveBoutFontScale,
  standbyNameFontScale,
  setStandbyNameFontScale,
  standbyClubFontScale,
  setStandbyClubFontScale,
  standbyBoutFontScale,
  setStandbyBoutFontScale,
  getStageForBout
}: { 
  rings: RingStatus[], 
  boutQueue: {id: string, data: MatchData}[], 
  namingMode: 'number' | 'alphabet', 
  activeAnnouncement?: { message: string, id: string } | null, 
  onAnnouncementClose?: () => void, 
  currentEventId: string | null, 
  boutNumberingMode?: 'numeric' | 'alphanumeric', 
  showOnlyActiveRings?: boolean, 
  showEmptyBoutAsInactive?: boolean, 
  isAdmin?: boolean, 
  isAdminOnly?: boolean,
  slideInterval?: number,
  boutTransfers?: BoutTransferBroadcast[],
  onDeleteTransfer?: (id: string) => void,
  events?: EventData[],
  onUpdateEventName?: (name: string) => void,
  displayEventName?: string,
  onUpdateDisplayEventName?: (name: string) => void,
  activeNameFontScale?: number,
  setActiveNameFontScale?: (val: number | ((prev: number) => number)) => void,
  activeClubFontScale?: number,
  setActiveClubFontScale?: (val: number | ((prev: number) => number)) => void,
  activeBoutFontScale?: number,
  setActiveBoutFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyNameFontScale?: number,
  setStandbyNameFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyClubFontScale?: number,
  setStandbyClubFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyBoutFontScale?: number,
  setStandbyBoutFontScale?: (val: number | ((prev: number) => number)) => void,
  getStageForBout?: (boutId: string | number, categoryName: string) => string

}) {
  const [syncedNameFontScale, setSyncedNameFontScale] = useSyncedState<number>('tkd_active_name_font_scale', 100);
  const [syncedClubFontScale, setSyncedClubFontScale] = useSyncedState<number>('tkd_active_club_font_scale', 100);
  const [syncedBoutFontScale, setSyncedBoutFontScale] = useSyncedState<number>('tkd_active_bout_font_scale', 100);
  const [syncedStandbyNameFontScale, setSyncedStandbyNameFontScale] = useSyncedState<number>('tkd_standby_name_font_scale', 100);
  const [syncedStandbyClubFontScale, setSyncedStandbyClubFontScale] = useSyncedState<number>('tkd_standby_club_font_scale', 100);
  const [syncedStandbyBoutFontScale, setSyncedStandbyBoutFontScale] = useSyncedState<number>('tkd_standby_bout_font_scale', 100);
  const [teamLogos] = useSyncedState<Record<string, string>>('tkd_team_logos', {});
  const effectiveNameScale = activeNameFontScale ?? syncedNameFontScale;
  const effectiveSetNameScale = setActiveNameFontScale ?? setSyncedNameFontScale;
  const effectiveClubScale = activeClubFontScale ?? syncedClubFontScale;
  const effectiveSetClubScale = setActiveClubFontScale ?? setSyncedClubFontScale;
  const effectiveBoutScale = activeBoutFontScale ?? syncedBoutFontScale;
  const effectiveSetBoutScale = setActiveBoutFontScale ?? setSyncedBoutFontScale;
  const effectiveStandbyNameScale = standbyNameFontScale ?? syncedStandbyNameFontScale;
  const effectiveSetStandbyNameScale = setStandbyNameFontScale ?? setSyncedStandbyNameFontScale;
  const effectiveStandbyClubScale = standbyClubFontScale ?? syncedStandbyClubFontScale;
  const effectiveSetStandbyClubScale = setStandbyClubFontScale ?? setSyncedStandbyClubFontScale;
  const effectiveStandbyBoutScale = standbyBoutFontScale ?? syncedStandbyBoutFontScale;
  const effectiveSetStandbyBoutScale = setStandbyBoutFontScale ?? setSyncedStandbyBoutFontScale;

  const containerRef = React.useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [currentPage, setCurrentPage] = React.useState(0);
  const [ringsPerPage, setRingsPerPage] = useSyncedState<number>('tkd_onsite_rings_per_page', 3);

  const effectiveRings = showOnlyActiveRings ? rings.filter(r => r.currentBout && hasPlayers(r.currentBout)) : rings;
  const totalPages = Math.ceil(effectiveRings.length / ringsPerPage);

  const toggleFullScreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen().catch(err => {
        console.error(`Error attempting to enable full-screen mode: ${err.message}`);
      });
    } else {
      document.exitFullscreen();
    }
  };

  React.useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
      if (!document.fullscreenElement) {
        setCurrentPage(0);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Auto-scroll logic for fullscreen mode
  React.useEffect(() => {
    let interval: NodeJS.Timeout;
    if (totalPages > 1) {
      interval = setInterval(() => {
        setCurrentPage((prev) => (prev + 1) % totalPages);
      }, slideInterval * 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [totalPages, slideInterval]);

  const displayedRings = effectiveRings.slice(currentPage * ringsPerPage, (currentPage + 1) * ringsPerPage);

  const getDynamicFontSize = (name: string) => {
    const len = name.length;
    if (len <= 15) return isFullscreen ? 'text-[52px] tracking-[2px]' : 'text-[34px] tracking-[1px]';
    if (len <= 25) return isFullscreen ? 'text-[38px] tracking-[1px]' : 'text-[26px] tracking-normal';
    if (len <= 35) return isFullscreen ? 'text-[28px] tracking-tight' : 'text-[20px] tracking-tight';
    if (len <= 45) return isFullscreen ? 'text-[22px] tracking-tighter' : 'text-[16px] tracking-tighter';
    return isFullscreen ? 'text-[18px] tracking-tighter' : 'text-[12px] tracking-tighter';
  };

  const getStandbyDynamicFontSize = (name: string) => {
    const len = name.length;
    if (len <= 15) return 'text-[15px]';
    if (len <= 25) return 'text-[13px]';
    if (len <= 35) return 'text-[11px]';
    return 'text-[9px]';
  };

  return (
    <div 
      ref={containerRef}
      className={cn(
        "bg-slate-950 min-h-full shadow-2xl border border-slate-800 transition-all duration-500 flex flex-col relative",
        isFullscreen ? "rounded-none px-12 py-6 overflow-hidden" : "rounded-[2.5rem] p-6 space-y-8"
      )}
    >
      <PinnedTransferBanner 
        transfers={boutTransfers} 
        isAdmin={isAdminOnly} 
        onDelete={onDeleteTransfer} 
      />
      {!isFullscreen && (
        <>
          <div className="relative flex flex-col md:flex-row md:items-center justify-between px-4 py-1.5 md:py-2 flex-shrink-0 gap-4">
            <div className="flex items-center gap-4 z-10 shrink-0">
              <div className="w-12 h-12 bg-red-600 rounded-2xl flex items-center justify-center shadow-lg shadow-red-900/20">
                <Trophy size={24} className="text-white" />
              </div>
              <div>
                <h2 className="text-2xl font-black text-white uppercase tracking-tighter italic leading-none">Onsite Tournament Overview</h2>
                <p className="text-[10px] font-black text-white uppercase tracking-[0.3em] mt-1">Live Multi-Court Monitoring System</p>
              </div>
            </div>
            <div className="md:absolute md:left-1/2 md:-translate-x-1/2 md:w-full md:max-w-[45%] w-full z-10 pointer-events-auto">
              <EventNameGreenBox 
                currentEventId={currentEventId}
                events={events}
                isAdmin={isAdminOnly}
                displayEventName={displayEventName}
                onUpdateDisplayEventName={onUpdateDisplayEventName}
              />
            </div>
            <div className="flex items-center gap-4 justify-end z-10 shrink-0">
              <div className="flex flex-col items-end">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                  <span className="text-xs font-black text-green-500 uppercase tracking-widest">System Live</span>
                </div>
                <p className="text-[9px] font-bold text-white uppercase tracking-widest mt-1">Real-time Data Sync</p>
              </div>
              <button 
                onClick={toggleFullScreen}
                className="p-3 bg-slate-900 text-white hover:text-white hover:bg-slate-800 rounded-2xl border border-slate-800 transition-all group"
                title="Enter Fullscreen"
              >
                <Maximize size={20} className="group-hover:scale-110 transition-transform" />
              </button>
            </div>
          </div>

          {/* Selection Controls Sub-bar */}
          {(isAdmin || totalPages > 1) && (
            <div className="flex flex-wrap items-center justify-between px-4 py-1.5 gap-4 flex-shrink-0 z-20">
              {/* Green Place on Left: Admin button to set how many rings to show */}
              <div>
                {isAdmin ? (
                  <div className="flex items-center gap-2 bg-[#0d1526] text-white rounded-2xl border border-emerald-500/40 px-3.5 py-1.5 shadow-sm">
                    <LayoutGrid size={15} className="text-emerald-400" />
                    <span className="text-[11px] font-black uppercase text-emerald-400 tracking-[0.15em] leading-none select-none">
                      Show Layout:
                    </span>
                    <select
                      value={ringsPerPage === 999 ? 'all' : ringsPerPage}
                      onChange={(e) => {
                        const val = e.target.value === 'all' ? 999 : parseInt(e.target.value, 10);
                        setRingsPerPage(val);
                        setCurrentPage(0);
                      }}
                      className="bg-[#1a2235] text-white text-xs font-black outline-none border border-white/10 rounded-lg px-2.5 py-1 focus:ring-1 focus:ring-emerald-500 cursor-pointer"
                    >
                      {[1, 2, 3, 4, 5, 6, 8].map(n => (
                        <option key={n} value={n} className="bg-[#1a2235] text-white font-bold">{n} Court{n > 1 ? 's' : ''}</option>
                      ))}
                      <option value="all" className="bg-[#1a2235] text-white font-bold">All Courts</option>
                    </select>
                  </div>
                ) : (
                  totalPages > 1 && (
                    <div className="flex items-center gap-2 px-1">
                      <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                        Showing {displayedRings.length} of {effectiveRings.length} Courts
                      </span>
                    </div>
                  )
                )}
              </div>

              {/* Right Side: Page Switcher & LED Font Controls */}
              <div className="flex items-center gap-4">
                {totalPages > 1 && (
                  <div className="flex items-center gap-2 bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-2xl">
                    <button
                      onClick={() => setCurrentPage(prev => (prev - 1 + totalPages) % totalPages)}
                      className="p-1 hover:bg-slate-800 text-white rounded transition-colors"
                      title="Previous Page"
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <span className="text-[11px] font-black text-slate-400 uppercase tracking-widest px-1">
                      {currentPage + 1}/{totalPages}
                    </span>
                    <button
                      onClick={() => setCurrentPage(prev => (prev + 1) % totalPages)}
                      className="p-1 hover:bg-slate-800 text-white rounded transition-colors"
                      title="Next Page"
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                )}
                {isAdmin && (
                  <AdminFontSizeControls
                    activeNameFontScale={effectiveNameScale}
                    setActiveNameFontScale={effectiveSetNameScale}
                    activeClubFontScale={effectiveClubScale}
                    setActiveClubFontScale={effectiveSetClubScale}
                    activeBoutFontScale={effectiveBoutScale}
                    setActiveBoutFontScale={effectiveSetBoutScale}
                    standbyNameFontScale={effectiveStandbyNameScale}
                    setStandbyNameFontScale={effectiveSetStandbyNameScale}
                    standbyClubFontScale={effectiveStandbyClubScale}
                    setStandbyClubFontScale={effectiveSetStandbyClubScale}
                    standbyBoutFontScale={effectiveStandbyBoutScale}
                    setStandbyBoutFontScale={effectiveSetStandbyBoutScale}
                    dark={true}
                  />
                )}
              </div>
            </div>
          )}
        </>
      )}

      {isFullscreen && (
        <>
          <div className="absolute top-6 left-12 flex items-center gap-4 z-50">
            <div className="w-12 h-12 bg-red-600 rounded-2xl flex items-center justify-center shadow-lg shadow-red-900/20">
              <Trophy size={24} className="text-white" />
            </div>
            <div>
              <h2 className="text-2xl font-black text-white uppercase tracking-tighter italic leading-none">Onsite Tournament Overview</h2>
              <p className="text-[10px] font-black text-white uppercase tracking-[0.3em] mt-1">Live Multi-Court Monitoring System</p>
            </div>
          </div>
          {isAdmin && (
            <div className="absolute top-6 right-20 z-50">
              <AdminFontSizeControls
                activeNameFontScale={effectiveNameScale}
                setActiveNameFontScale={effectiveSetNameScale}
                activeClubFontScale={effectiveClubScale}
                setActiveClubFontScale={effectiveSetClubScale}
                activeBoutFontScale={effectiveBoutScale}
                setActiveBoutFontScale={effectiveSetBoutScale}
                standbyNameFontScale={effectiveStandbyNameScale}
                setStandbyNameFontScale={effectiveSetStandbyNameScale}
                standbyClubFontScale={effectiveStandbyClubScale}
                setStandbyClubFontScale={effectiveSetStandbyClubScale}
                standbyBoutFontScale={effectiveStandbyBoutScale}
                setStandbyBoutFontScale={effectiveSetStandbyBoutScale}
                dark={true}
              />
            </div>
          )}
          <button 
            onClick={toggleFullScreen}
            className="absolute top-6 right-6 p-3 bg-slate-900/50 hover:bg-slate-800 text-slate-400 hover:text-white rounded-2xl border border-slate-800 transition-all z-50 opacity-0 hover:opacity-100"
            title="Exit Fullscreen"
          >
            <Minimize size={20} />
          </button>
        </>
      )}

      <div className={cn(
        "flex-1 overflow-y-auto custom-scrollbar px-4",
        isFullscreen ? "flex flex-col justify-around pt-24 pb-4 gap-y-8" : "space-y-24 py-12"
      )}>
        {displayedRings.map((ring, i) => {
          const ringQueueAll = (boutQueue || [])
            .filter(q => 
              q && q.data &&
              parseRingNumber(q.data.ring) === parseRingNumber(ring.ringNumber) && 
              (!q.data.eventId || !currentEventId || q.data.eventId === currentEventId)
            )
            .sort((a, b) => {
              const parseBout = (bout: any) => {
                if (bout === null || bout === undefined) return 0;
                const s = String(bout).replace(/\s+/g, '').toUpperCase().replace(/^([A-H])O+(\d+)([A-Z]*)$/, '$10$2$3');
                if (/^[A-Z]/.test(s)) return s;
                return parseInt(s.replace(/[^0-9]/g, '')) || 0;
              };
              const valA = parseBout(a?.data?.bout);
              const valB = parseBout(b?.data?.bout);
              if (typeof valA === 'number' && typeof valB === 'number') {
                if (valA !== valB) return valA - valB;
                return (a?.id || '').localeCompare(b?.id || '');
              }
              const comp = String(valA).localeCompare(String(valB), undefined, { numeric: true, sensitivity: 'base' });
              return comp !== 0 ? comp : (a?.id || '').localeCompare(b?.id || '');
            });

          const standbyRaw: typeof ringQueueAll = [];
          if (ring.onDeck && hasPlayers(ring.onDeck)) {
            standbyRaw.push({ id: `ondeck-${ring.ringNumber}`, data: ring.onDeck });
          }
          if (ring.inTheHole && hasPlayers(ring.inTheHole)) {
            standbyRaw.push({ id: `inthehole-${ring.ringNumber}`, data: ring.inTheHole });
          }
          ringQueueAll.forEach(q => {
            if (!q || !q.data) return;
            const isAlreadyCurrent = ring.currentBout && ring.currentBout.bout && q.data.bout && isBoutMatch(q.data.bout, ring.currentBout.bout);
            const isAlreadyOnDeck = ring.onDeck && ring.onDeck.bout && q.data.bout && isBoutMatch(q.data.bout, ring.onDeck.bout);
            const isAlreadyInTheHole = ring.inTheHole && ring.inTheHole.bout && q.data.bout && isBoutMatch(q.data.bout, ring.inTheHole.bout);
            if (!isAlreadyCurrent && !isAlreadyOnDeck && !isAlreadyInTheHole) {
              standbyRaw.push(q);
            }
          });
          const ringQueue = standbyRaw.slice(0, 3);
          const current = ring.currentBout;
          const ringName = namingMode === 'number' ? ring.ringNumber.toString() : String.fromCharCode(64 + ring.ringNumber);
          const isPoomsaeModeCurrent = current?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || 
                               current?.category?.toUpperCase().includes('FREESTYLE') ||
                               (current?.category?.toUpperCase().includes('POOMSAE') && !current.red_name);
          
          return (
            <div key={`${ring.ringNumber}-${i}`} className="grid grid-cols-12 gap-8 items-center">
              {/* Ring Number */}
              <div className="col-span-1 flex flex-col items-center justify-center">
                <div className="text-7xl font-black text-white italic leading-none tracking-tighter">{ringName}</div>
                <div className="text-[10px] font-black text-white uppercase tracking-[0.4em] mt-2 ml-1">Court</div>
              </div>

              {/* Active Match Capsule */}
              <div className="col-span-8">
                <div className="relative">
                  <div className="absolute -top-8 left-1/2 -translate-x-1/2 flex items-center gap-3">
                    <div className="h-[1px] w-12 bg-slate-800" />
                    <div className="bg-yellow-400 text-slate-950 px-6 py-1 rounded-full text-[13px] font-black uppercase tracking-[0.2em] whitespace-nowrap shadow-lg shadow-yellow-900/20">
                      {cleanPlaceholder(current?.category || "")}
                    </div>
                    <div className="h-[1px] w-12 bg-slate-800" />
                  </div>
                  
                  <div className={cn(
                    "flex items-center bg-slate-900 rounded-[3rem] border-4 border-slate-800 shadow-[0_20px_50px_rgba(0,0,0,0.5)] overflow-hidden transition-all duration-500",
                    isFullscreen ? "h-36" : "h-40"
                  )}>
                    {(!current || !hasPlayers(current)) && showEmptyBoutAsInactive ? (
                      <div className="flex-1 flex flex-col items-center justify-center text-slate-500/50 space-y-4 py-8">
                        <AlertCircle size={48} />
                        <p className="text-2xl font-black uppercase tracking-[0.3em]">Ring Inactive</p>
                      </div>
                    ) : (
                      <>
                        {/* Blue Side */}
                        <div className={cn(
                          "flex-1 h-full bg-blue-600 flex items-center px-8 relative overflow-hidden group transition-all duration-500 gap-4",
                          isPoomsaeModeCurrent ? "flex-[10]" : "flex-1"
                        )}>
                          <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-br from-white/20 to-transparent pointer-events-none" />
                          <div className="absolute -right-4 top-1/2 -translate-y-1/2 text-8xl font-black text-white/5 italic select-none">{(!current || !hasPlayers(current)) ? 'BLURRED' : 'BLUE'}</div>
                          <PlayerLogoBadge
                            club={current?.blue_club}
                            name={current?.blue_name}
                            customLogos={teamLogos}
                            directLogo={current?.blue_logo || current?.blue_flag}
                            size="lg"
                            className="z-10 shrink-0"
                          />
                          <div className="flex-1 min-w-0 flex flex-col justify-center">
                            <p 
                              className="text-[16px] font-black text-yellow-400 uppercase tracking-[0.2em] mb-1 relative z-10 truncate w-full"
                              style={effectiveClubScale !== 100 ? { fontSize: `calc(16px * ${effectiveClubScale / 100})`, lineHeight: 1.15 } : undefined}
                            >
                              {current ? cleanPlaceholder(current.blue_club || "") : "---"}
                            </p>
                            <h4 
                              className="font-black text-white uppercase relative z-10 leading-tight text-[25px] break-words whitespace-normal w-full"
                              style={effectiveNameScale !== 100 ? { fontSize: `calc(25px * ${effectiveNameScale / 100})`, lineHeight: 1.15 } : undefined}
                            >
                              {current?.privacy_mode || !current?.blue_name ? "---" : cleanPlaceholder(current.blue_name)}
                            </h4>
                          </div>
                        </div>

                        {/* Bout Number Circle */}
                        <div className={cn(
                          "z-20 w-[120px] h-[120px] bg-white rounded-full border-[10px] border-slate-800 flex items-center justify-center shadow-2xl transform hover:scale-105 transition-all",
                          isPoomsaeModeCurrent ? "ml-auto mr-10" : "-mx-10"
                        )}>
                          <span
                            className="text-[36px] font-black text-slate-900 leading-none"
                            style={effectiveBoutScale !== 100 ? { fontSize: `calc(36px * ${effectiveBoutScale / 100})`, lineHeight: 1 } : undefined}
                          >
                            {current ? formatBoutNumber(ring.ringNumber, current.bout, boutNumberingMode) : "---"}
                          </span>
                        </div>

                        {/* Red Side */}
                        {!isPoomsaeModeCurrent && (
                          <div className="flex-1 h-full bg-red-600 flex items-center px-8 text-right relative overflow-hidden group gap-4">
                            <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-bl from-white/20 to-transparent pointer-events-none" />
                            <div className="absolute -left-4 top-1/2 -translate-y-1/2 text-8xl font-black text-white/5 italic select-none">{(!current || !hasPlayers(current)) ? 'BLURRED' : 'RED'}</div>
                            <div className="flex-1 min-w-0 flex flex-col justify-center">
                              <p 
                                className="text-[16px] font-black text-yellow-400 uppercase tracking-[0.2em] mb-1 relative z-10 truncate w-full text-right"
                                style={effectiveClubScale !== 100 ? { fontSize: `calc(16px * ${effectiveClubScale / 100})`, lineHeight: 1.15 } : undefined}
                              >
                                {current ? cleanPlaceholder(current.red_club || "") : "---"}
                              </p>
                              <h4 
                                className="font-black text-white uppercase relative z-10 leading-tight text-[25px] break-words whitespace-normal w-full text-right"
                                style={effectiveNameScale !== 100 ? { fontSize: `calc(25px * ${effectiveNameScale / 100})`, lineHeight: 1.15 } : undefined}
                              >
                                {current?.privacy_mode || !current?.red_name ? "---" : cleanPlaceholder(current.red_name)}
                              </h4>
                            </div>
                            <PlayerLogoBadge
                              club={current?.red_club}
                              name={current?.red_name}
                              customLogos={teamLogos}
                              directLogo={current?.red_logo || current?.red_flag}
                              size="lg"
                              className="z-10 shrink-0"
                            />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Standby Queue */}
              <div className={cn(
                "col-span-3 transition-all duration-500",
                isFullscreen ? "space-y-2" : "space-y-3"
              )}>
                <div className="flex items-center justify-between px-2">
                  <div className="text-[10px] font-black text-white uppercase tracking-[0.2em] flex items-center gap-2">
                    <div className="w-1.5 h-1.5 bg-red-600 rounded-full" />
                    Ring {ringName}
                  </div>
                  <div className="text-[9px] font-bold text-white uppercase tracking-widest">Next 3 Bouts</div>
                </div>
                <div className={cn(
                  "transition-all duration-500",
                  isFullscreen ? "space-y-1.5" : "space-y-2.5"
                )}>
                      {[0, 1, 2].map((idx) => {
                        const bout = ringQueue[idx];
                    const isPoomsaeItem = bout?.data?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || 
                                          bout?.data?.category?.toUpperCase().includes('FREESTYLE') ||
                                          (bout?.data?.category?.toUpperCase().includes('POOMSAE') && !bout?.data?.red_name);
                    const isRingInactive = showEmptyBoutAsInactive && (!current || !hasPlayers(current));
                    return (
                      <div key={idx} className="flex items-center bg-slate-900 rounded-full border border-slate-800 overflow-hidden min-h-[2.5rem] py-1 shadow-lg group hover:border-slate-600 transition-colors">
                        {/* Blue Side */}
                        <div className={cn(
                          "self-stretch flex items-center px-3 min-w-0 relative transition-all duration-500 gap-1.5",
                          isPoomsaeItem ? "flex-[10]" : "flex-1",
                          isRingInactive ? "bg-slate-800" : "bg-blue-600/90"
                        )}>
                          {!isRingInactive && <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-br from-white/10 to-transparent pointer-events-none" />}
                          <PlayerLogoBadge
                            club={bout?.data.blue_club}
                            name={bout?.data.blue_name}
                            customLogos={teamLogos}
                            directLogo={bout?.data.blue_logo || bout?.data.blue_flag}
                            size="xs"
                            className="z-10 shrink-0"
                          />
                          <div className="flex-1 min-w-0 flex flex-col justify-center">
                            <p 
                              className="text-[9px] font-bold text-yellow-400 uppercase leading-none mb-0.5 relative z-10 truncate"
                              style={effectiveStandbyClubScale !== 100 ? { fontSize: `calc(9px * ${effectiveStandbyClubScale / 100})`, lineHeight: 1.15 } : undefined}
                            >
                              {bout ? cleanPlaceholder(bout.data.blue_club) : ""}
                            </p>
                            <p 
                              className={cn(
                                "font-black uppercase tracking-[1px] relative z-10 leading-tight line-clamp-2 whitespace-normal break-words",
                                effectiveStandbyNameScale === 100 && getStandbyDynamicFontSize(bout?.data.blue_name || ""),
                                isRingInactive ? "text-slate-400" : "text-white"
                              )}
                              style={effectiveStandbyNameScale !== 100 ? { fontSize: `calc(11px * ${effectiveStandbyNameScale / 100})`, lineHeight: 1.15 } : undefined}
                            >
                              {bout ? (bout.data.privacy_mode ? "---" : cleanPlaceholder(bout.data.blue_name)) : ""}
                            </p>
                          </div>
                        </div>
                        
                        {/* Bout Number */}
                        <div className={cn(
                           "z-10 w-10 h-10 bg-white rounded-full border-4 border-slate-900 flex items-center justify-center flex-shrink-0 shadow-xl group-hover:scale-110 transition-transform",
                           isPoomsaeItem ? "ml-auto mr-1" : "-mx-4"
                        )}>
                          <span
                            className="text-[10px] font-black text-slate-900"
                            style={effectiveStandbyBoutScale !== 100 ? { fontSize: `calc(10px * ${effectiveStandbyBoutScale / 100})`, lineHeight: 1 } : undefined}
                          >
                            {bout?.data?.bout ? formatBoutNumber(ring.ringNumber, bout.data.bout, boutNumberingMode) : "---"}
                          </span>
                        </div>

                        {/* Red Side */}
                        {!isPoomsaeItem && (
                          <div className={cn(
                            "flex-1 self-stretch flex items-center px-3 min-w-0 text-right relative gap-1.5",
                            isRingInactive ? "bg-slate-800" : "bg-red-600/90"
                          )}>
                            {!isRingInactive && <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-bl from-white/10 to-transparent pointer-events-none" />}
                            <div className="flex-1 min-w-0 flex flex-col justify-center">
                              <p 
                                className="text-[9px] font-bold text-yellow-400 uppercase leading-none mb-0.5 relative z-10 truncate text-right"
                                style={effectiveStandbyClubScale !== 100 ? { fontSize: `calc(9px * ${effectiveStandbyClubScale / 100})`, lineHeight: 1.15 } : undefined}
                              >
                                {bout ? cleanPlaceholder(bout.data.red_club) : ""}
                              </p>
                              <p 
                                className={cn(
                                  "font-black uppercase tracking-[1px] relative z-10 leading-tight line-clamp-2 whitespace-normal break-words text-right",
                                  effectiveStandbyNameScale === 100 && getStandbyDynamicFontSize(bout?.data.red_name || ""),
                                  isRingInactive ? "text-slate-400" : "text-white"
                                )}
                                style={effectiveStandbyNameScale !== 100 ? { fontSize: `calc(11px * ${effectiveStandbyNameScale / 100})`, lineHeight: 1.15 } : undefined}
                              >
                                {bout ? (bout.data.privacy_mode ? "---" : cleanPlaceholder(bout.data.red_name)) : ""}
                              </p>
                            </div>
                            <PlayerLogoBadge
                              club={bout?.data.red_club}
                              name={bout?.data.red_name}
                              customLogos={teamLogos}
                              directLogo={bout?.data.red_logo || bout?.data.red_flag}
                              size="xs"
                              className="z-10 shrink-0"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <SponsorFooterBox isAdmin={isAdminOnly} />

      {isFullscreen && totalPages > 1 && (
        <div className="flex justify-center gap-3 py-4 flex-shrink-0">
          {Array.from({ length: totalPages }).map((_, i) => (
            <button
              key={i}
              onClick={() => setCurrentPage(i)}
              className={cn(
                "w-3 h-3 rounded-full transition-all duration-300",
                currentPage === i 
                  ? "bg-red-600 w-8 shadow-[0_0_15px_rgba(220,38,38,0.5)]" 
                  : "bg-slate-800 hover:bg-slate-700"
              )}
            />
          ))}
        </div>
      )}
      <AnnouncementPopup announcement={activeAnnouncement || null} onClose={onAnnouncementClose || (() => {})} size={isFullscreen ? 'large' : 'normal'} />
    </div>
  );
}

function PublicDashboardView({ 
  rings, 
  boutQueue, 
  namingMode, 
  onBack, 
  isSpectator, 
  showTotalBouts = true, 
  boutNumberingMode = 'alphanumeric', 
  showOnlyActiveRings = false, 
  showEmptyBoutAsInactive = false, 
  showPublicStandbyQueue = true, 
  publicStandbyQueueCount,
  setPublicStandbyQueueCount,
  publicStandbyQueuePoomsaeCount,
  setPublicStandbyQueuePoomsaeCount,
  publicViewLayout = 'standard', 
  selectedEventName = '',
  boutTransfers = [],
  isAdmin = false,
  onDeleteTransfer = () => {},
  currentEventId = null,
  events = [],
  onUpdateEventName = () => {},
  displayEventName = '',
  onUpdateDisplayEventName = () => {},
  activeNameFontScale,
  setActiveNameFontScale,
  activeClubFontScale,
  setActiveClubFontScale,
  activeBoutFontScale,
  setActiveBoutFontScale,
  standbyNameFontScale,
  setStandbyNameFontScale,
  standbyClubFontScale,
  setStandbyClubFontScale,
  standbyBoutFontScale,
  setStandbyBoutFontScale,
  getStageForBout
}: { 
  rings: RingStatus[], 
  boutQueue: {id: string, data: MatchData}[], 
  namingMode: 'number' | 'alphabet', 
  onBack: () => void, 
  isSpectator?: boolean, 
  showTotalBouts?: boolean, 
  boutNumberingMode?: 'numeric' | 'alphanumeric', 
  showOnlyActiveRings?: boolean, 
  showEmptyBoutAsInactive?: boolean, 
  showPublicStandbyQueue?: boolean, 
  publicStandbyQueueCount?: number,
  setPublicStandbyQueueCount?: (count: number) => void,
  publicStandbyQueuePoomsaeCount?: number,
  setPublicStandbyQueuePoomsaeCount?: (count: number) => void,
  publicViewLayout?: 'standard' | 'point', 
  selectedEventName?: string,
  boutTransfers?: BoutTransferBroadcast[],
  isAdmin?: boolean,
  onDeleteTransfer?: (id: string) => void,
  currentEventId?: string | null,
  events?: EventData[],
  onUpdateEventName?: (name: string) => void,
  displayEventName?: string,
  onUpdateDisplayEventName?: (name: string) => void,
  activeNameFontScale?: number,
  setActiveNameFontScale?: (scale: number | ((prev: number) => number)) => void,
  activeClubFontScale?: number,
  setActiveClubFontScale?: (scale: number | ((prev: number) => number)) => void,
  activeBoutFontScale?: number,
  setActiveBoutFontScale?: (scale: number | ((prev: number) => number)) => void,
  standbyNameFontScale?: number,
  setStandbyNameFontScale?: (scale: number | ((prev: number) => number)) => void,
  standbyClubFontScale?: number,
  setStandbyClubFontScale?: (val: number | ((prev: number) => number)) => void,
  standbyBoutFontScale?: number,
  setStandbyBoutFontScale?: (val: number | ((prev: number) => number)) => void,
  getStageForBout?: (boutId: string | number, categoryName: string) => string
}) {
  const [syncedNameScale, setSyncedNameScale] = useSyncedState<number>('tkd_active_name_font_scale', 100);
  const [syncedClubScale, setSyncedClubScale] = useSyncedState<number>('tkd_active_club_font_scale', 100);
  const [syncedBoutScale, setSyncedBoutScale] = useSyncedState<number>('tkd_active_bout_font_scale', 100);
  const [syncedStandbyNameScale, setSyncedStandbyNameScale] = useSyncedState<number>('tkd_standby_name_font_scale', 100);
  const [syncedStandbyClubScale, setSyncedStandbyClubScale] = useSyncedState<number>('tkd_standby_club_font_scale', 100);
  const [syncedStandbyBoutScale, setSyncedStandbyBoutScale] = useSyncedState<number>('tkd_standby_bout_font_scale', 100);
  const [syncedPublicQueueCount, setSyncedPublicQueueCount] = useSyncedState<number>('tkd_public_standby_queue_count', 3);
  const [syncedPublicPoomsaeQueueCount, setSyncedPublicPoomsaeQueueCount] = useSyncedState<number>('tkd_public_standby_queue_poomsae_count', 8);
  const effectivePublicQueueCount = publicStandbyQueueCount ?? syncedPublicQueueCount;
  const effectiveSetPublicQueueCount = setPublicStandbyQueueCount ?? setSyncedPublicQueueCount;
  const effectivePublicPoomsaeQueueCount = publicStandbyQueuePoomsaeCount ?? syncedPublicPoomsaeQueueCount;
  const effectiveSetPublicPoomsaeQueueCount = setPublicStandbyQueuePoomsaeCount ?? setSyncedPublicPoomsaeQueueCount;
  const effectiveNameScale = activeNameFontScale ?? syncedNameScale;
  const effectiveSetNameScale = setActiveNameFontScale ?? setSyncedNameScale;
  const effectiveClubScale = activeClubFontScale ?? syncedClubScale;
  const effectiveSetClubScale = setActiveClubFontScale ?? setSyncedClubScale;
  const effectiveBoutScale = activeBoutFontScale ?? syncedBoutScale;
  const effectiveSetBoutScale = setActiveBoutFontScale ?? setSyncedBoutScale;
  const effectiveStandbyNameScale = standbyNameFontScale ?? syncedStandbyNameScale;
  const effectiveSetStandbyNameScale = setStandbyNameFontScale ?? setSyncedStandbyNameScale;
  const effectiveStandbyClubScale = standbyClubFontScale ?? syncedStandbyClubScale;
  const effectiveSetStandbyClubScale = setStandbyClubFontScale ?? setSyncedStandbyClubScale;
  const effectiveStandbyBoutScale = standbyBoutFontScale ?? syncedStandbyBoutScale;
  const effectiveSetStandbyBoutScale = setStandbyBoutFontScale ?? setSyncedStandbyBoutScale;
  const [logoClicks, setLogoClicks] = React.useState(0);
  const clickTimer = React.useRef<NodeJS.Timeout | null>(null);
  const [isQuotaExceeded, setIsQuotaExceeded] = React.useState(false);
  const [courtsPerRow, setCourtsPerRow] = useSyncedState<number>('tkd_public_courts_per_row', 4);

  React.useEffect(() => {
    const handleQuotaExceeded = () => {
      setIsQuotaExceeded(true);
    };
    window.addEventListener('firestore-quota-exceeded', handleQuotaExceeded);
    return () => {
      window.removeEventListener('firestore-quota-exceeded', handleQuotaExceeded);
    };
  }, []);

  const isStrictPublic = import.meta.env.VITE_APP_MODE === 'PUBLIC' || new URLSearchParams(window.location.search).get('view') === 'public';

  const handleLogoClick = () => {
    setLogoClicks(prev => prev + 1);
    if (clickTimer.current) clearTimeout(clickTimer.current);
    clickTimer.current = setTimeout(() => setLogoClicks(0), 1000);
    
    if (logoClicks >= 2) { // 3rd click
      // Only allow exiting if not in strict public mode
      if (!isStrictPublic) {
        onBack();
      }
      setLogoClicks(0);
    }
  };

  const fallbackRings = React.useMemo(() => {
    if (rings && rings.length > 0) return rings;
    return Array.from({ length: 4 }, (_, i) => ({
      ringNumber: i + 1,
      currentBout: null,
      onDeck: null,
      inTheHole: null
    }));
  }, [rings]);

  const displayedRings = React.useMemo(() => {
    if (showOnlyActiveRings) {
      const active = fallbackRings.filter(r => r && r.currentBout && hasPlayers(r.currentBout));
      if (active.length > 0) return active;
    }
    return fallbackRings;
  }, [fallbackRings, showOnlyActiveRings]);

  const gridColsClass = courtsPerRow === 1 ? 'lg:grid-cols-1' :
                         courtsPerRow === 2 ? 'lg:grid-cols-2' :
                         courtsPerRow === 3 ? 'lg:grid-cols-3' :
                         courtsPerRow === 5 ? 'lg:grid-cols-5' :
                         courtsPerRow === 6 ? 'lg:grid-cols-6' :
                         courtsPerRow === 8 ? 'lg:grid-cols-8' :
                         'lg:grid-cols-4';

  return (
    <div className="min-h-[100dvh] bg-slate-900 text-white font-sans overflow-x-hidden flex flex-col">
      {isQuotaExceeded && (
        <div className="bg-gradient-to-r from-red-600 to-amber-600 text-white px-4 py-3 text-center text-xs md:text-sm font-bold flex flex-col sm:flex-row items-center justify-center gap-2 relative z-[100] border-b border-red-700 shadow-md">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 animate-bounce" />
            <span>
              <strong>Firestore Daily Quota Limit Reached!</strong> Real-time cloud syncing is temporarily paused. Your scoreboard operations remain 100% active locally (offline-first mode) and will automatically sync when quota resets tomorrow.
            </span>
          </div>
          <div className="flex gap-4 items-center shrink-0 mt-2 sm:mt-0">
            <a 
              href="https://console.firebase.google.com/project/vocal-vigil-452005-p0/firestore/databases/ai-studio-e1347685-6c03-4b4d-bc4e-0dc0bfd5b849/data?openUpgradeDialog=true" 
              target="_blank" 
              rel="noopener noreferrer" 
              className="bg-white text-red-700 px-3 py-1 rounded-lg hover:bg-slate-100 transition-colors text-xs font-black uppercase tracking-wider"
            >
              Check Database Quota / Upgrade
            </a>
            <button 
              onClick={() => setIsQuotaExceeded(false)}
              className="text-white hover:text-slate-200 underline text-xs font-bold font-mono py-1 select-none cursor-pointer"
            >
              [Dismiss]
            </button>
          </div>
        </div>
      )}

      {/* Public Header */}
      <header className="relative px-4 py-2 sm:px-5 sm:py-2 bg-slate-800 border-b border-slate-700 flex flex-col sm:flex-row items-center justify-between sticky top-0 z-50 transition-all gap-4">
        <div 
          className="flex items-center gap-2.5 cursor-pointer select-none shrink-0 z-10"
          onClick={handleLogoClick}
        >
          <div className="w-8 h-8 sm:w-10 sm:h-10 bg-red-600 rounded-lg flex items-center justify-center text-white shadow-lg shadow-red-900/20">
            <Trophy className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <h1 className="font-black text-lg sm:text-xl leading-tight tracking-tighter">MY-TKD LIVE</h1>
            <p className="text-[9px] sm:text-[10px] text-slate-400 font-bold uppercase tracking-widest font-mono">Web View Dashboard</p>
          </div>
        </div>

        <div className="md:absolute md:left-1/2 md:-translate-x-1/2 md:w-full md:max-w-[45%] w-full z-10 pointer-events-auto">
          <EventNameGreenBox 
            currentEventId={currentEventId}
            events={events}
            isAdmin={isAdmin}
            displayEventName={displayEventName}
            onUpdateDisplayEventName={onUpdateDisplayEventName}
          />
        </div>

        <div className="hidden sm:block w-24 shrink-0 z-10"></div>
      </header>

      {/* Selection Controls Sub-bar */}
      {isAdmin && (
        <div className="flex flex-wrap items-center justify-between px-4 sm:px-8 py-1.5 gap-4 flex-shrink-0 z-20">
          {/* Controls on Left */}
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2 bg-slate-900 text-white rounded-xl border border-emerald-500/40 px-3 py-1.5 shadow-sm">
              <LayoutGrid size={15} className="text-emerald-400" />
              <span className="text-[10px] font-black uppercase text-emerald-400 tracking-widest select-none">Grid Layout:</span>
              <select
                value={courtsPerRow}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  setCourtsPerRow(val);
                }}
                className="bg-[#1a2235] text-white text-xs font-black outline-none border border-white/10 rounded-lg px-2 py-1 focus:ring-1 focus:ring-emerald-500 cursor-pointer"
              >
                {[1, 2, 3, 4, 5, 6, 8].map(n => (
                  <option key={n} value={n} className="bg-slate-800 text-white">{n} Courts / Row</option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 bg-slate-900 text-white rounded-xl border border-amber-500/40 px-3 py-1.5 shadow-sm">
              <Layers size={15} className="text-amber-400" />
              <span className="text-[10px] font-black uppercase text-amber-400 tracking-widest select-none">Standby Queue:</span>
              <select
                value={effectivePublicQueueCount >= 999 ? 'all' : effectivePublicQueueCount}
                onChange={(e) => {
                  const val = e.target.value === 'all' ? 999 : parseInt(e.target.value, 10);
                  effectiveSetPublicQueueCount(val);
                }}
                className="bg-[#1a2235] text-white text-xs font-black outline-none border border-white/10 rounded-lg px-2.5 py-1 focus:ring-1 focus:ring-amber-500 cursor-pointer"
                title="Set how many upcoming bouts/players to show in the Standby Queue on Public View"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20].map(n => (
                  <option key={n} value={n} className="bg-slate-800 text-white font-bold">{n} Bout{n > 1 ? 's' : ''} ({n * 2} Players)</option>
                ))}
                <option value="all" className="bg-slate-800 text-white font-bold">All Available Bouts</option>
              </select>
            </div>
          </div>

          {/* Right Side: LED Font Controls */}
          <div>
            <AdminFontSizeControls
              activeNameFontScale={effectiveNameScale}
              setActiveNameFontScale={effectiveSetNameScale}
              activeClubFontScale={effectiveClubScale}
              setActiveClubFontScale={effectiveSetClubScale}
              activeBoutFontScale={effectiveBoutScale}
              setActiveBoutFontScale={effectiveSetBoutScale}
              standbyNameFontScale={effectiveStandbyNameScale}
              setStandbyNameFontScale={effectiveSetStandbyNameScale}
              standbyClubFontScale={effectiveStandbyClubScale}
              setStandbyClubFontScale={effectiveSetStandbyClubScale}
              standbyBoutFontScale={effectiveStandbyBoutScale}
              setStandbyBoutFontScale={effectiveSetStandbyBoutScale}
              dark={true}
            />
          </div>
        </div>
      )}

      <div className="p-3 sm:p-6 md:p-8 space-y-6 md:space-y-8 max-w-[1600px] mx-auto flex-1 w-full">
        <PinnedTransferBanner 
          transfers={boutTransfers} 
          isAdmin={isAdmin} 
          onDelete={onDeleteTransfer} 
        />
        <div className="grid grid-cols-1 gap-6 md:gap-8">
          {/* Mats Grid */}
          <div className="space-y-4 md:space-y-6">
            <h3 className="text-sm sm:text-base md:text-lg font-black uppercase tracking-widest text-slate-400 flex items-center gap-2">
              <LayoutDashboard size={18} className="text-red-500" />
              Live Ring Status
            </h3>
            <div className={cn("grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6", gridColsClass)}>
              {displayedRings.map((ring, i) => {
                const ringQueueAllSorted = (boutQueue || [])
                  .filter(q => q && q.data && parseRingNumber(q.data.ring) === parseRingNumber(ring.ringNumber) && (!q.data.eventId || !currentEventId || q.data.eventId === currentEventId))
                  .sort((a, b) => {
                    const parseBout = (bout: any) => {
                      if (bout === null || bout === undefined) return 0;
                      const s = String(bout).replace(/\s+/g, '').toUpperCase().replace(/^([A-H])O+(\d+)([A-Z]*)$/, '$10$2$3');
                      if (/^[A-Z]/.test(s)) return s;
                      return parseInt(s.replace(/[^0-9]/g, '')) || 0;
                    };
                    const valA = parseBout(a?.data?.bout);
                    const valB = parseBout(b?.data?.bout);
                    if (typeof valA === 'number' && typeof valB === 'number') {
                      if (valA !== valB) return valA - valB;
                      return (a?.id || '').localeCompare(b?.id || '');
                    }
                    const comp = String(valA).localeCompare(String(valB), undefined, { numeric: true, sensitivity: 'base' });
                    return comp !== 0 ? comp : (a?.id || '').localeCompare(b?.id || '');
                  });

                const standbyRaw: typeof ringQueueAllSorted = [];
                if (ring.onDeck && hasPlayers(ring.onDeck)) {
                  standbyRaw.push({ id: `ondeck-${ring.ringNumber}`, data: ring.onDeck });
                }
                if (ring.inTheHole && hasPlayers(ring.inTheHole)) {
                  standbyRaw.push({ id: `inthehole-${ring.ringNumber}`, data: ring.inTheHole });
                }
                ringQueueAllSorted.forEach(q => {
                  if (!q || !q.data) return;
                  const isAlreadyCurrent = ring.currentBout && ring.currentBout.bout && q.data.bout && isBoutMatch(q.data.bout, ring.currentBout.bout);
                  const isAlreadyOnDeck = ring.onDeck && ring.onDeck.bout && q.data.bout && isBoutMatch(q.data.bout, ring.onDeck.bout);
                  const isAlreadyInTheHole = ring.inTheHole && ring.inTheHole.bout && q.data.bout && isBoutMatch(q.data.bout, ring.inTheHole.bout);
                  if (!isAlreadyCurrent && !isAlreadyOnDeck && !isAlreadyInTheHole) {
                    standbyRaw.push(q);
                  }
                });

                const isPoomsaeRing = ring.currentBout?.category?.toUpperCase().includes('POOMSAE') || 
                                      ring.currentBout?.category?.toUpperCase().includes('FREESTYLE') ||
                                      (standbyRaw.length > 0 && standbyRaw[0]?.data?.category && (
                                        standbyRaw[0].data.category.toUpperCase().includes('POOMSAE') ||
                                        standbyRaw[0].data.category.toUpperCase().includes('FREESTYLE')
                                      ));

                const targetLimit = isPoomsaeRing ? effectivePublicPoomsaeQueueCount : effectivePublicQueueCount;
                const queueLimit = targetLimit >= 999 ? standbyRaw.length : targetLimit;
                const rQueue = standbyRaw.slice(0, queueLimit);
                
                return (
                  <PublicViewErrorBoundary key={ring.ringNumber}>
                    <PublicRingCard 
                      ring={ring} 
                      namingMode={namingMode} 
                      queueCount={ringQueueAllSorted.length}
                      showTotalBouts={showTotalBouts}
                      boutNumberingMode={boutNumberingMode}
                      ringQueue={rQueue}
                      showPublicStandbyQueue={showPublicStandbyQueue}
                      showEmptyBoutAsInactive={showEmptyBoutAsInactive}
                      publicViewLayout={publicViewLayout}
                      transfers={boutTransfers}
                      activeNameFontScale={effectiveNameScale}
                      activeClubFontScale={effectiveClubScale}
                      activeBoutFontScale={effectiveBoutScale}
                      standbyNameFontScale={effectiveStandbyNameScale}
                      standbyClubFontScale={effectiveStandbyClubScale}
                      standbyBoutFontScale={effectiveStandbyBoutScale}
                      getStageForBout={getStageForBout}
                    />
                  </PublicViewErrorBoundary>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-[1600px] mx-auto w-full px-3 sm:px-6 md:px-8">
        <SponsorFooterBox isAdmin={isAdmin} />
      </div>

      <footer className="p-6 bg-slate-800 border-t border-slate-700 mt-8 text-center space-y-4">
        <div className="flex flex-col items-center gap-2">
          <div className="w-32 h-32 bg-white p-3 rounded-2xl flex items-center justify-center shadow-xl transition-all duration-300 hover:scale-105 border border-slate-700/50">
            <QRCodeSVG 
              value={`${window.location.protocol}//${window.location.host}${window.location.pathname}?view=public`}
              size={104}
              bgColor="#ffffff"
              fgColor="#0f172a"
              level="H"
            />
          </div>
          <p className="text-[11px] font-black uppercase tracking-[0.2em] text-slate-300 mt-1">Scan for Live Updates</p>
        </div>
        <div className="flex flex-col items-center gap-2">
          <p className="text-[11px] text-slate-500 font-medium">© 2026 MY-TKD Tournament Management System</p>
          {/* Hide back button in strict public mode */}
          {!isStrictPublic && (
            <button 
              onClick={onBack}
              className="px-3.5 py-1.5 bg-slate-700/30 hover:bg-slate-700 text-[10px] text-slate-400 hover:text-white uppercase font-black tracking-widest transition-all mt-2 rounded-lg border border-slate-700/50"
            >
              {isSpectator ? "Operator Access" : "Exit Public View"}
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}

function PublicRingCard({ ring, namingMode, queueCount, showTotalBouts = true, boutNumberingMode = 'alphanumeric', ringQueue, showPublicStandbyQueue = true, showEmptyBoutAsInactive = false, publicViewLayout = 'standard', transfers = [], activeNameFontScale, activeClubFontScale, activeBoutFontScale, standbyNameFontScale, standbyClubFontScale, standbyBoutFontScale, getStageForBout }: PublicRingCardProps) {
  const [syncedNameScale] = useSyncedState<number>('tkd_active_name_font_scale', 100);
  const [syncedClubScale] = useSyncedState<number>('tkd_active_club_font_scale', 100);
  const [syncedBoutScale] = useSyncedState<number>('tkd_active_bout_font_scale', 100);
  const [syncedStandbyNameScale] = useSyncedState<number>('tkd_standby_name_font_scale', 100);
  const [syncedStandbyClubScale] = useSyncedState<number>('tkd_standby_club_font_scale', 100);
  const [syncedStandbyBoutScale] = useSyncedState<number>('tkd_standby_bout_font_scale', 100);
  const effectiveNameScale = activeNameFontScale ?? syncedNameScale;
  const effectiveClubScale = activeClubFontScale ?? syncedClubScale;
  const effectiveBoutScale = activeBoutFontScale ?? syncedBoutScale;
  const effectiveStandbyNameScale = standbyNameFontScale ?? syncedStandbyNameScale;
  const effectiveStandbyClubScale = standbyClubFontScale ?? syncedStandbyClubScale;
  const effectiveStandbyBoutScale = standbyBoutFontScale ?? syncedStandbyBoutScale;
  const [now, setNow] = React.useState(new Date());

  React.useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  const current = ring?.currentBout;
  const ringName = namingMode === 'number' ? (ring?.ringNumber || 1).toString() : String.fromCharCode(64 + (ring?.ringNumber || 1));
  
  const activeTransfersForRing = (transfers || []).filter(t => {
    if (!t || !t.isPinned || !t.pinnedUntil) return false;
    const expiry = new Date(t.pinnedUntil);
    if (isNaN(expiry.getTime()) || expiry <= now) return false;
    
    const ringNumStr = (ring?.ringNumber || 1).toString().trim().toUpperCase();
    const ringNameNorm = ringName.trim().toUpperCase();
    const fromRingNorm = (t.fromRing || '').trim().toUpperCase();
    const toRingNorm = (t.toRing || '').trim().toUpperCase();
    
    return fromRingNorm === ringNumStr || fromRingNorm === ringNameNorm ||
           toRingNorm === ringNumStr || toRingNorm === ringNameNorm;
  });

  const isRingInactive = showEmptyBoutAsInactive && (!current || !hasPlayers(current));
  const isPoomsaeModeCurrent = current?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || 
                               current?.category?.toUpperCase().includes('FREESTYLE') ||
                               (current?.category?.toUpperCase().includes('POOMSAE') && !current?.red_name);
  
  const formatCategoryName = (cat?: string) => {
    if (!cat || typeof cat !== 'string') return "";
    // Specifically remove "(INDIVIDUAL POOMSAE)" or "(INDIVIDUAL POOMSAE)-" as requested
    return cat.replace(/\s*\(INDIVIDUAL POOMSAE\)\s*-?/gi, '').trim();
  };

  const groupedQueue = React.useMemo(() => {
    if (!ringQueue) return [];
    
    const result: { category: string; bouts: typeof ringQueue }[] = [];
    ringQueue.forEach(bout => {
      if (!bout || !bout.data) return;
      const cat = cleanPlaceholder(bout.data.category) || 'Regular Category';
      const existingGroup = result.find(g => g.category === cat);
      if (existingGroup) {
        existingGroup.bouts.push(bout);
      } else {
        result.push({ category: cat, bouts: [bout] });
      }
    });
    
    return result;
  }, [ringQueue]);
  
  return (
    <div className="bg-slate-800 border border-slate-700 rounded-xl md:rounded-3xl overflow-hidden shadow-2xl">
      <div className="p-2 sm:p-4 bg-slate-700/50 flex items-center relative">
        <div className="flex items-center gap-1.5 sm:gap-4 z-10 relative">
          <div className="w-8 h-8 sm:w-12 sm:h-12 bg-red-600 rounded-lg sm:rounded-2xl flex items-center justify-center font-black text-sm sm:text-xl shadow-lg shadow-red-900/20">
            {ringName}
          </div>
          <div>
            <h4 className="font-black text-xs sm:text-[14px] uppercase tracking-wider sm:tracking-widest text-white mt-0">
              {getStageForBout && current && current.bout ? (getStageForBout(String(current.bout), current.category || "") || `Ring ${ringName}`) : `Ring ${ringName}`}
            </h4>
            {!isRingInactive && (
              <div className="flex items-center gap-1.5">
                <div className="w-1 h-1 sm:w-1.5 sm:h-1.5 bg-green-500 rounded-full animate-pulse" />
                <span className="text-[7px] sm:text-[10px] font-bold text-green-500 uppercase tracking-wider sm:tracking-widest">Live Match</span>
              </div>
            )}
          </div>
        </div>
        {current && (
          <div className="absolute top-0 left-0 right-0 bottom-0 flex items-center justify-center pointer-events-none">
            <p
              className="text-2xl sm:text-4xl md:text-[52px] font-black text-white leading-none drop-shadow-md pointer-events-auto translate-x-10"
              style={effectiveBoutScale !== 100 ? { fontSize: `calc(clamp(24px, 3.6vw, 52px) * ${effectiveBoutScale / 100})`, lineHeight: 1 } : undefined}
            >
              {(() => {
                const isTransferred = (() => {
                  if (!current?.bout) return false;
                  const s = current.bout.toString().toUpperCase().trim();
                  const match = s.match(/^([A-Z])/);
                  if (match) {
                    const boutPrefix = match[1];
                    const expectedPrefix = String.fromCharCode(64 + ring.ringNumber);
                    return boutPrefix !== expectedPrefix;
                  }
                  return false;
                })();
                const formBout = current ? formatBoutNumber(ring.ringNumber, current.bout, boutNumberingMode) : "---";
                if (isTransferred) {
                  return formBout;
                }
                return (
                  <>
                    {formBout}
                    {showTotalBouts && (
                      <>
                        <span className="mx-1 sm:mx-2 text-white/40">/</span>
                        <span
                          className="text-sm sm:text-2xl md:text-[34px]"
                          style={effectiveBoutScale !== 100 ? { fontSize: `calc(clamp(14px, 2.3vw, 34px) * ${effectiveBoutScale / 100})`, lineHeight: 1 } : undefined}
                        >
                          {ring.totalBouts ? formatBoutNumber(ring.ringNumber, ring.totalBouts, boutNumberingMode) : (queueCount || 0)}
                        </span>
                      </>
                    )}
                  </>
                );
              })()}
            </p>
          </div>
        )}
      </div>
      
      <div className="p-2.5 sm:p-6 space-y-2.5 sm:space-y-4">
        {activeTransfersForRing.map(t => (
          <div 
            key={t.id} 
            className="bg-yellow-500 text-slate-950 border-2 border-yellow-400 rounded-xl p-2 md:p-3 flex flex-col items-center justify-center text-center gap-1 shadow-[0_4px_12px_rgba(234,179,8,0.15)]"
          >
            <div className="flex items-center gap-1.5 justify-center">
              <Bell size={14} className="shrink-0 text-slate-950 animate-bounce" />
              <span className="text-[9px] font-black uppercase tracking-wider text-slate-800">
                Bout Transfer Broadcast
              </span>
            </div>
            <span className="text-[11px] sm:text-xs font-black uppercase tracking-tight text-slate-950 mt-0.5">
              Court {t.fromRing} ➡️ Court {t.toRing} - Bout {t.boutNumber}
            </span>
          </div>
        ))}
        {(!current || !hasPlayers(current)) && showEmptyBoutAsInactive ? (
          <div className="py-4 sm:py-8 flex flex-col items-center justify-center text-slate-600 space-y-2 sm:space-y-4">
            <AlertCircle className="w-8 h-8 sm:w-12 sm:h-12" />
            <p className="text-[10px] sm:text-sm font-black uppercase tracking-widest">Ring Inactive</p>
          </div>
        ) : (
          <div className="space-y-2.5 sm:space-y-4">
            <div className="flex items-center justify-center">
              <span className="text-[11px] sm:text-base md:text-[20px] font-black text-yellow-400 uppercase tracking-widest text-center leading-tight">
                {current ? cleanPlaceholder(formatCategoryName(current.category)) : "---"}
              </span>
            </div>
            
            {publicViewLayout === 'standard' ? (
              <div className="flex flex-col items-center justify-center gap-2 sm:gap-6 py-1 sm:py-4">
                {/* BLUE SIDE */}
                <div className="flex items-center justify-start gap-3 w-full px-2 sm:px-4">
                  <PlayerLogoBadge club={current?.blue_club} name={current?.blue_name} size="lg" className="shrink-0" />
                  <div className="text-left space-y-0.5 min-w-0 flex-1">
                    <p 
                      style={{ fontSize: `calc(clamp(9px, 1.2vw, 14px) * (${effectiveClubScale} / 100))`, lineHeight: 1.2 }}
                      className="text-[#00a2e8] font-black text-[8px] sm:text-sm uppercase tracking-widest break-words whitespace-normal w-full text-left"
                    >
                      {current ? cleanPlaceholder(current.blue_club) : ""}
                    </p>
                    <p 
                      style={{ fontSize: `calc(clamp(18px, 2.5vw, 34px) * (${effectiveNameScale} / 100))`, lineHeight: 1.15 }}
                      className="text-[18px] sm:text-[26px] md:text-[34px] font-black text-white uppercase tracking-tight break-words w-full text-left"
                    >
                      {current ? (current.privacy_mode ? "---" : cleanPlaceholder(current.blue_name)) : ""}
                    </p>
                  </div>
                </div>

                {!current?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') && 
                  !current?.category?.toUpperCase().includes('FREESTYLE') && 
                  !(current?.category?.toUpperCase().includes('POOMSAE') && !current?.red_name) && (
                  <>
                    <div className="text-[10px] sm:text-xl font-black text-white italic leading-none my-0.5">VS</div>

                    {/* RED SIDE */}
                    <div className="flex items-center justify-start gap-3 w-full px-2 sm:px-4">
                      <PlayerLogoBadge club={current?.red_club} name={current?.red_name} size="lg" className="shrink-0" />
                      <div className="text-left space-y-0.5 min-w-0 flex-1">
                        <p 
                          style={{ fontSize: `calc(clamp(9px, 1.2vw, 14px) * (${effectiveClubScale} / 100))`, lineHeight: 1.2 }}
                          className="text-[#ed1c24] font-black text-[8px] sm:text-sm uppercase tracking-widest break-words whitespace-normal w-full text-left"
                        >
                          {current ? cleanPlaceholder(current.red_club) : ""}
                        </p>
                        <p 
                          style={{ fontSize: `calc(clamp(18px, 2.5vw, 34px) * (${effectiveNameScale} / 100))`, lineHeight: 1.15 }}
                          className="text-[18px] sm:text-[26px] md:text-[34px] font-black text-white uppercase tracking-tight break-words w-full text-left"
                        >
                          {current ? (current.privacy_mode ? "---" : cleanPlaceholder(current.red_name)) : ""}
                        </p>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="mt-3 sm:mt-4 space-y-4 sm:space-y-6">
                {/* Points Table */}
                {!isPoomsaeModeCurrent && (() => {
                  const getRoundWinnerSpec = (roundNum: number) => {
                    const pt = current?.points;
                    if (!pt) return '';
                    const winKey = `r${roundNum}Winner`;
                    const explicitVal = pt[winKey as 'r1Winner' | 'r2Winner' | 'r3Winner'];
                    if (explicitVal === 'Blue' || explicitVal === 'Red') return explicitVal;
                    
                    const blueVal = pt[`r${roundNum}Blue` as 'r1Blue' | 'r2Blue' | 'r3Blue'] !== undefined && pt[`r${roundNum}Blue` as 'r1Blue' | 'r2Blue' | 'r3Blue'] !== null ? parseFloat(pt[`r${roundNum}Blue` as 'r1Blue' | 'r2Blue' | 'r3Blue'] || '') : NaN;
                    const redVal = pt[`r${roundNum}Red` as 'r1Red' | 'r2Red' | 'r3Red'] !== undefined && pt[`r${roundNum}Red` as 'r1Red' | 'r2Red' | 'r3Red'] !== null ? parseFloat(pt[`r${roundNum}Red` as 'r1Red' | 'r2Red' | 'r3Red'] || '') : NaN;
                    if (!isNaN(blueVal) && !isNaN(redVal)) {
                      if (blueVal > redVal) return 'Blue';
                      if (redVal > blueVal) return 'Red';
                    }
                    return '';
                  };
                  const r1W = getRoundWinnerSpec(1);
                  const r2W = getRoundWinnerSpec(2);
                  const r3W = getRoundWinnerSpec(3);

                  return (
                    <div className="mx-auto w-full max-w-sm grid grid-cols-3 divide-x divide-slate-800 border border-slate-700 bg-slate-800/80 rounded-lg overflow-hidden">
                      <div className="col-span-3 grid grid-cols-3 divide-x divide-slate-700 bg-green-600 text-white font-black text-center py-1 sm:py-2 text-[11px] sm:text-sm uppercase">
                        <div>R1</div>
                        <div>R2</div>
                        <div>R3</div>
                      </div>
                      <div className="col-span-3 grid grid-cols-3 divide-x divide-slate-800 bg-[#0e1726] text-white font-black text-center text-xl sm:text-2xl border-t border-slate-800 items-center">
                        <div className="flex items-center justify-center py-2 bg-[#0e1726]">
                          <span className={cn(
                            "w-10 h-10 flex items-center justify-center rounded-full font-black text-xl sm:text-2xl transition-all text-[#00a2e8]",
                            r1W === 'Blue' && "border-2 border-[#00a2e8] bg-[#00a2e8]/15 shadow-md scale-105"
                          )}>
                            {current?.points?.r1Blue || '0'}
                          </span>
                        </div>
                        <div className="flex items-center justify-center py-2 bg-[#0e1726]">
                          <span className={cn(
                            "w-10 h-10 flex items-center justify-center rounded-full font-black text-xl sm:text-2xl transition-all text-[#00a2e8]",
                            r2W === 'Blue' && "border-2 border-[#00a2e8] bg-[#00a2e8]/15 shadow-md scale-105"
                          )}>
                            {current?.points?.r2Blue || '0'}
                          </span>
                        </div>
                        <div className="flex items-center justify-center py-2 bg-[#0e1726]">
                          <span className={cn(
                            "w-10 h-10 flex items-center justify-center rounded-full font-black text-xl sm:text-2xl transition-all text-[#00a2e8]",
                            r3W === 'Blue' && "border-2 border-[#00a2e8] bg-[#00a2e8]/15 shadow-md scale-105"
                          )}>
                            {current?.points?.r3Blue || '0'}
                          </span>
                        </div>
                      </div>
                      <div className="col-span-3 grid grid-cols-3 divide-x divide-slate-800 bg-[#0e1726] text-white font-black text-center text-xl sm:text-2xl border-t border-slate-800 items-center">
                        <div className="flex items-center justify-center py-2 bg-[#0e1726]">
                          <span className={cn(
                            "w-10 h-10 flex items-center justify-center rounded-full font-black text-xl sm:text-2xl transition-all text-[#ed1c24]",
                            r1W === 'Red' && "border-2 border-[#ed1c24] bg-[#ed1c24]/15 shadow-md scale-105"
                          )}>
                            {current?.points?.r1Red || '0'}
                          </span>
                        </div>
                        <div className="flex items-center justify-center py-2 bg-[#0e1726]">
                          <span className={cn(
                            "w-10 h-10 flex items-center justify-center rounded-full font-black text-xl sm:text-2xl transition-all text-[#ed1c24]",
                            r2W === 'Red' && "border-2 border-[#ed1c24] bg-[#ed1c24]/15 shadow-md scale-105"
                          )}>
                            {current?.points?.r2Red || '0'}
                          </span>
                        </div>
                        <div className="flex items-center justify-center py-2 bg-[#0e1726]">
                          <span className={cn(
                            "w-10 h-10 flex items-center justify-center rounded-full font-black text-xl sm:text-2xl transition-all text-[#ed1c24]",
                            r3W === 'Red' && "border-2 border-[#ed1c24] bg-[#ed1c24]/15 shadow-md scale-105"
                          )}>
                            {current?.points?.r3Red || '0'}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {!current?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') && 
                  !current?.category?.toUpperCase().includes('FREESTYLE') && 
                  !(current?.category?.toUpperCase().includes('POOMSAE') && !current?.red_name) ? (
                  <div className="grid grid-cols-[1fr,auto,1fr] gap-1.5 sm:gap-4 items-center pb-1">
                    <div className="flex items-center justify-start gap-2 min-w-0">
                      <PlayerLogoBadge club={current?.blue_club} name={current?.blue_name} size="md" className="shrink-0" />
                      <div className="flex flex-col min-w-0 flex-1 text-left">
                        <div className="h-0.5 w-full bg-[#00a2e8] rounded-full mb-1 sm:mb-2 shadow-[0_0_8px_rgba(0,162,232,0.8)]" />
                        <span 
                          style={{ fontSize: `calc(clamp(9px, 1.2vw, 14px) * (${effectiveClubScale} / 100))`, lineHeight: 1.2 }}
                          className="font-bold text-[#00a2e8] text-[9px] sm:text-sm whitespace-normal break-words text-left mb-0.5"
                        >
                          {current ? (current.privacy_mode ? "---" : cleanPlaceholder(current.blue_club)) : ""}
                        </span>
                        <span 
                          style={{ fontSize: `calc(clamp(16px, 2vw, 24px) * (${effectiveNameScale} / 100))`, lineHeight: 1.15 }}
                          className="font-bold text-white text-[18px] sm:text-[24px] whitespace-normal break-words text-left"
                        >
                          {current ? (current.privacy_mode ? "---" : cleanPlaceholder(current.blue_name)) : ""}
                        </span>
                      </div>
                    </div>

                    <div className="text-[10px] sm:text-xl font-black text-white italic pt-1 text-center">VS</div>

                    <div className="flex items-center justify-start gap-2 min-w-0">
                      <PlayerLogoBadge club={current?.red_club} name={current?.red_name} size="md" className="shrink-0" />
                      <div className="flex flex-col min-w-0 flex-1 text-left">
                        <div className="h-0.5 w-full bg-[#ed1c24] rounded-full mb-1 sm:mb-2 shadow-[0_0_8px_rgba(237,28,36,0.8)]" />
                        <span 
                          style={{ fontSize: `calc(clamp(9px, 1.2vw, 14px) * (${effectiveClubScale} / 100))`, lineHeight: 1.2 }}
                          className="font-bold text-[#ed1c24] text-[9px] sm:text-sm whitespace-normal break-words text-left mb-0.5"
                        >
                          {current ? (current.privacy_mode ? "---" : cleanPlaceholder(current.red_club)) : ""}
                        </span>
                        <span 
                          style={{ fontSize: `calc(clamp(16px, 2vw, 24px) * (${effectiveNameScale} / 100))`, lineHeight: 1.15 }}
                          className="font-bold text-white text-[18px] sm:text-[24px] whitespace-normal break-words text-left"
                        >
                          {current ? (current.privacy_mode ? "---" : cleanPlaceholder(current.red_name)) : ""}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-start gap-2.5 max-w-sm mx-auto w-full px-1">
                    <PlayerLogoBadge club={current?.blue_club} name={current?.blue_name} size="md" className="shrink-0" />
                    <div className="flex flex-col min-w-0 flex-1 text-left">
                      <div className="h-0.5 w-full bg-[#00a2e8] rounded-full mb-1 sm:mb-2 shadow-[0_0_8px_rgba(0,162,232,0.8)]" />
                      <span 
                        style={{ fontSize: `calc(clamp(9px, 1.2vw, 14px) * (${effectiveClubScale} / 100))`, lineHeight: 1.2 }}
                        className="font-bold text-[#00a2e8] text-[9px] sm:text-sm whitespace-normal break-words text-left mb-0.5"
                      >
                        {current ? (current.privacy_mode ? "---" : cleanPlaceholder(current.blue_club)) : ""}
                      </span>
                      <span 
                        style={{ fontSize: `calc(clamp(16px, 2vw, 24px) * (${effectiveNameScale} / 100))`, lineHeight: 1.15 }}
                        className="font-bold text-white text-[18px] sm:text-[24px] whitespace-normal break-words text-left"
                      >
                        {current ? (current.privacy_mode ? "---" : cleanPlaceholder(current.blue_name)) : ""}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Public Standby Queue */}
        {showPublicStandbyQueue && ringQueue && ringQueue.length > 0 && (
          <div className="mt-4 sm:mt-6 border-t border-slate-700 pt-3 sm:pt-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[9px] sm:text-[10px] font-black text-slate-400 uppercase tracking-[0.15em] sm:tracking-[0.2em] flex items-center gap-1.5">
                <div className="w-1.5 h-1.5 bg-yellow-500 rounded-full" />
                Standby Queue
              </span>
              <span className="text-[8px] sm:text-[9px] font-bold text-slate-500 uppercase tracking-widest">Next {ringQueue.length} {ringQueue.length === 1 ? 'Bout' : 'Bouts'} By Sequence</span>
            </div>
            <div className="space-y-3 sm:space-y-4">
              {ringQueue.map((bout, idx) => {
                if (!bout || !bout.data) return null;
                const isPoomsaeItem = bout?.data?.category?.toUpperCase().includes('INDIVIDUAL POOMSAE') || 
                                      bout?.data?.category?.toUpperCase().includes('FREESTYLE') ||
                                      (bout?.data?.category?.toUpperCase().includes('POOMSAE') && !bout?.data?.red_name);
                return (
                  <div key={idx} className="flex flex-col bg-slate-900 rounded-lg sm:rounded-xl border border-slate-700 overflow-hidden shadow-sm">
                    {/* Top bar with category */}
                    <div className="flex items-center justify-between px-2 sm:px-3 py-1 bg-slate-800/40 border-b border-slate-700/50">
                      <span className="text-[8px] sm:text-[10px] font-bold text-slate-400 uppercase tracking-widest truncate max-w-[50%]">
                        {formatCategoryName(bout?.data?.category)}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isPoomsaeItem && (
                          <span className="text-[8px] sm:text-[9px] font-black text-blue-400 uppercase tracking-wider">Poomsae</span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center min-h-[2.5rem] sm:min-h-[3rem]">
                      {/* Bout Num */}
                      <div className="w-10 sm:w-12 self-stretch bg-slate-800/80 flex items-center justify-center border-r border-slate-700 flex-shrink-0 overflow-hidden px-1">
                        <span
                          className="text-[12px] sm:text-[14px] font-black text-white whitespace-nowrap"
                          style={effectiveStandbyBoutScale !== 100 ? { fontSize: `calc(14px * ${effectiveStandbyBoutScale / 100})`, lineHeight: 1 } : undefined}
                        >
                          {bout?.data?.bout ? formatBoutNumber(ring.ringNumber, bout.data.bout, boutNumberingMode) : "---"}
                        </span>
                      </div>

                      {/* Blue Side */}
                      <div className={cn(
                        "self-stretch py-1.5 sm:py-2.5 flex flex-col justify-center px-2.5 sm:px-4 relative transition-all duration-500 border-l-[3px] sm:border-l-[4px] min-w-0 overflow-hidden",
                        isPoomsaeItem ? "flex-[10]" : "flex-1 basis-1/2 border-r border-slate-700/50",
                        isRingInactive ? "border-slate-600" : "border-[#00a2e8]"
                      )}>
                        {!isRingInactive && <div className="absolute top-0 right-0 w-full h-full bg-gradient-to-r from-blue-900/10 to-transparent pointer-events-none" />}
                        <div className="flex items-center gap-2 min-w-0">
                          <PlayerLogoBadge club={bout?.data?.blue_club} name={bout?.data?.blue_name} size="xs" />
                          <div className="flex flex-col min-w-0 flex-1">
                            <p 
                              className={cn(
                                "text-[9px] sm:text-[11px] font-bold uppercase leading-normal sm:leading-tight mb-0.5 break-words whitespace-normal truncate",
                                isRingInactive ? "text-slate-400" : "text-[#00a2e8]"
                              )}
                              style={effectiveStandbyClubScale !== 100 ? { fontSize: `calc((9px + (2px * (100vw - 640px) / 384)) * ${effectiveStandbyClubScale / 100})`, lineHeight: 1.15 } : undefined}
                            >
                              {bout && bout.data ? cleanPlaceholder(bout.data.blue_club) : ""}
                            </p>
                            <p 
                              className={cn(
                                "text-[12px] sm:text-[15px] font-black uppercase tracking-[0.5px] leading-tight break-words whitespace-normal w-full truncate",
                                isRingInactive ? "text-slate-500" : "text-white"
                              )}
                              style={effectiveStandbyNameScale !== 100 ? { fontSize: `calc((12px + (3px * (100vw - 640px) / 384)) * ${effectiveStandbyNameScale / 100})`, lineHeight: 1.15 } : undefined}
                            >
                              {bout && bout.data ? (bout.data.privacy_mode ? "---" : cleanPlaceholder(bout.data.blue_name)) : ""}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Red Side */}
                      {!isPoomsaeItem && (
                        <div className={cn(
                          "flex-1 basis-1/2 self-stretch py-1.5 sm:py-2.5 flex flex-col justify-center px-2.5 sm:px-4 relative border-l-[3px] sm:border-l-[4px] min-w-0 overflow-hidden",
                          isRingInactive ? "border-slate-600" : "border-[#ed1c24]"
                        )}>
                          {!isRingInactive && <div className="absolute top-0 right-0 w-full h-full bg-gradient-to-r from-red-900/10 to-transparent pointer-events-none" />}
                          <div className="flex items-center gap-2 min-w-0">
                            <PlayerLogoBadge club={bout?.data?.red_club} name={bout?.data?.red_name} size="xs" />
                            <div className="flex flex-col min-w-0 flex-1">
                              <p 
                                className={cn(
                                  "text-[9px] sm:text-[11px] font-bold uppercase leading-normal sm:leading-tight mb-0.5 break-words whitespace-normal truncate",
                                  isRingInactive ? "text-slate-400" : "text-[#ed1c24]"
                                )}
                                style={effectiveStandbyClubScale !== 100 ? { fontSize: `calc((9px + (2px * (100vw - 640px) / 384)) * ${effectiveStandbyClubScale / 100})`, lineHeight: 1.15 } : undefined}
                              >
                                {bout && bout.data ? cleanPlaceholder(bout.data.red_club) : ""}
                              </p>
                              <p 
                                className={cn(
                                  "text-[12px] sm:text-[15px] font-black uppercase tracking-[0.5px] leading-tight break-words whitespace-normal w-full truncate",
                                  isRingInactive ? "text-slate-500" : "text-white"
                                )}
                                style={effectiveStandbyNameScale !== 100 ? { fontSize: `calc((12px + (3px * (100vw - 640px) / 384)) * ${effectiveStandbyNameScale / 100})`, lineHeight: 1.15 } : undefined}
                              >
                                {bout && bout.data ? (bout.data.privacy_mode ? "---" : cleanPlaceholder(bout.data.red_name)) : ""}
                              </p>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function PublicFighterSide({ color, name, club, privacy }: { color: 'blue' | 'red', name: string, club: string, privacy: boolean }) {
  const getDynamicFontSize = (name: string) => {
    const len = name.length;
    if (len <= 15) return 'text-[24px]';
    if (len <= 25) return 'text-[20px]';
    if (len <= 35) return 'text-[16px]';
    return 'text-[14px]';
  };

  return (
    <div className="flex-1 space-y-2 relative">
      <div className={cn(
        "h-2 w-full rounded-full shadow-inner",
        color === 'blue' ? "bg-[#00a2e8] shadow-blue-900/50" : "bg-[#ed1c24] shadow-red-900/50"
      )} />
      <div className="flex items-center justify-start gap-3 min-w-0">
        <PlayerLogoBadge club={club} name={name} size="md" className="shrink-0" />
        <div className="flex-1 min-w-0 text-left">
          <p className={cn(
            "text-sm font-bold uppercase tracking-widest whitespace-normal break-words text-left mb-0.5",
            color === 'blue' ? "text-[#00a2e8]" : "text-[#ed1c24]"
          )}>
            {cleanPlaceholder(club)}
          </p>
          <p className={cn(
            "font-black text-white tracking-tight leading-tight whitespace-normal break-words text-left",
            getDynamicFontSize(privacy ? "---" : cleanPlaceholder(name))
          )}>
            {privacy ? "---" : cleanPlaceholder(name)}
          </p>
        </div>
      </div>
    </div>
  );
}

function LoginScreen({ onLogin, events, onBack }: { onLogin: (u: string, p: string, eventId?: string) => boolean, events: EventData[], onBack?: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [eventId, setEventId] = useState(() => {
    return events.length > 0 ? events[0].id : '';
  });
  const [error, setError] = useState(false);

  useEffect(() => {
    if (events.length > 0 && !eventId) {
      setEventId(events[0].id);
    }
  }, [events, eventId]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onLogin(username, password, eventId)) {
      setError(true);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-slate-50 flex items-center justify-center p-6">
      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md bg-white p-8 rounded-3xl border border-slate-200 shadow-xl relative"
      >
        {onBack && (
          <button 
            onClick={onBack}
            className="absolute top-6 left-6 p-2 text-slate-400 hover:text-slate-600 transition-colors"
          >
            <ArrowLeft size={20} />
          </button>
        )}
        <div className="flex flex-col items-center mb-8">
          <div className="w-16 h-16 bg-red-600 rounded-2xl flex items-center justify-center text-white shadow-xl shadow-red-200 mb-4">
            <Trophy size={32} />
          </div>
          <h1 className="text-2xl font-black text-slate-800 tracking-tighter">MY-TKD LIVE</h1>
          <p className="text-sm text-slate-500 font-bold uppercase tracking-widest mt-1">Tournament Management</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-2">
            <label className="text-xs font-black text-slate-500 uppercase tracking-widest ml-1">Username</label>
            <div className="relative">
              <UserIcon className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={18} />
              <input 
                type="text" 
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full pl-12 pr-4 py-4 bg-slate-50 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-red-500 focus:border-red-500 transition-all font-bold"
                placeholder="Enter username"
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-black text-slate-500 uppercase tracking-widest ml-1">Password</label>
            <div className="relative">
              <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={18} />
              <input 
                type="password" 
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pl-12 pr-4 py-4 bg-slate-50 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-red-500 focus:border-red-500 transition-all font-bold"
                placeholder="••••••••"
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-black text-slate-500 uppercase tracking-widest ml-1">Event</label>
            <div className="relative">
              <Trophy className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none z-10" size={18} />
              <select
                value={eventId}
                onChange={(e) => setEventId(e.target.value)}
                className="w-full pl-12 pr-10 py-4 bg-slate-50 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-red-500 focus:border-red-500 transition-all font-bold relative z-20 appearance-none cursor-pointer"
                required={username !== 'admin' && events.length > 0}
              >
                <option value="" disabled>
                  {events.length === 0 ? "No events available (Admin must create one)" : "Select an Event"}
                </option>
                {events.map((ev, i) => (
                  <option key={`${ev.id}-${i}`} value={ev.id}>{ev.name}</option>
                ))}
              </select>
              {/* Custom dropdown arrow to replace the default one since we use appearance-none */}
              <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none z-30 text-slate-400">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6"/></svg>
              </div>
            </div>
          </div>

          {error && (
            <div className="p-4 bg-red-50 border border-red-100 rounded-2xl flex items-center gap-3 text-red-600">
              <AlertCircle size={18} />
              <p className="text-xs font-bold">Invalid username or password</p>
            </div>
          )}

          <button 
            type="submit"
            className="w-full py-4 bg-red-600 hover:bg-red-700 text-white rounded-2xl font-black uppercase tracking-widest shadow-xl shadow-red-200 transition-all flex items-center justify-center gap-2"
          >
            <LogIn size={20} />
            Login to System
          </button>
        </form>

        <div className="mt-8 pt-8 border-t border-slate-100 text-center">
          <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">
            © 2026 MY-TKD Tournament Management System
          </p>
        </div>
      </motion.div>
    </div>
  );
}

function DataUpdater({ 
  setCategories, 
  setClubs 
}: { 
  setCategories: (cats: string[]) => void, 
  setClubs: (clubs: string[]) => void 
}) {
  const [isUpdatingCategory, setIsUpdatingCategory] = useState(false);
  const [isUpdatingClub, setIsUpdatingClub] = useState(false);
  const [selectedRing, setSelectedRing] = useState<number>(1);
  const [message, setMessage] = useState<{ text: string, type: 'success' | 'error' } | null>(null);

  const SHEET_CSV_URL = "https://docs.google.com/spreadsheets/d/10WgCWYqQpuu6I48jZ9cyZvMb0bbMYIuk0oAArnMKp04/export?format=csv&gid=0";

  const fetchCSV = async () => {
    const response = await fetch(SHEET_CSV_URL);
    if (!response.ok) {
      throw new Error("Failed to fetch data. Please ensure the Google Sheet is published to the web (File > Share > Publish to web) or is accessible to 'Anyone with the link'.");
    }
    const csvText = await response.text();
    return new Promise<Papa.ParseResult<string[]>>((resolve, reject) => {
      Papa.parse(csvText, {
        complete: resolve,
        error: reject,
        skipEmptyLines: true
      });
    });
  };

  const handleUpdateCategory = async () => {
    setIsUpdatingCategory(true);
    setMessage(null);
    try {
      const result = await fetchCSV();
      const rows = result.data;
      if (rows.length < 2) throw new Error("Sheet is empty or missing data.");
      
      // Ring 1 is col 0 (A), Ring 2 is col 1 (B), etc.
      const colIndex = selectedRing - 1;
      const newCategories: string[] = [];
      
      // Start from row 1 (A2)
      for (let i = 1; i < rows.length; i++) {
        const cat = rows[i][colIndex];
        if (cat && cat.trim() !== '') {
          newCategories.push(cat.trim());
        }
      }
      
      if (newCategories.length === 0) {
        throw new Error(`No categories found for Ring ${selectedRing} in column ${String.fromCharCode(65 + colIndex)}.`);
      }
      
      setCategories(newCategories);
      setMessage({ text: `Successfully updated ${newCategories.length} categories for Ring ${selectedRing}.`, type: 'success' });
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : "An error occurred.", type: 'error' });
    } finally {
      setIsUpdatingCategory(false);
    }
  };

  const handleUpdateClub = async () => {
    setIsUpdatingClub(true);
    setMessage(null);
    try {
      const result = await fetchCSV();
      const rows = result.data;
      if (rows.length < 2) throw new Error("Sheet is empty or missing data.");
      
      // Clubs are in column Z (index 25)
      const colIndex = 25;
      const newClubs: string[] = [];
      
      // Start from row 1 (Z2)
      for (let i = 1; i < rows.length; i++) {
        const club = rows[i][colIndex];
        if (club && club.trim() !== '') {
          newClubs.push(club.trim());
        }
      }
      
      if (newClubs.length === 0) {
        throw new Error("No clubs found in column Z.");
      }
      
      setClubs(newClubs);
      setMessage({ text: `Successfully updated ${newClubs.length} clubs.`, type: 'success' });
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : "An error occurred.", type: 'error' });
    } finally {
      setIsUpdatingClub(false);
    }
  };

  return (
    <div className="bg-white p-8 rounded-2xl border border-slate-200 shadow-sm space-y-6">
      <h3 className="text-xl font-bold flex items-center gap-2">
        <Database size={24} className="text-slate-400" />
        Data Synchronization
      </h3>
      
      {message && (
        <div className={cn("p-4 rounded-xl text-sm font-bold border", message.type === 'success' ? "bg-green-50 text-green-700 border-green-100" : "bg-red-50 text-red-600 border-red-100")}>
          {message.text}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="p-6 bg-slate-50 rounded-xl border border-slate-100 space-y-4 flex flex-col">
          <div>
            <h4 className="font-bold text-slate-800">Update Category</h4>
            <p className="text-[10px] text-slate-500 mt-1">Fetch categories from Google Sheet for a specific ring.</p>
          </div>
          
          <div className="space-y-2">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Select Ring</label>
            <select 
              value={isNaN(selectedRing) ? '' : selectedRing}
              onChange={(e) => setSelectedRing(parseInt(e.target.value) || 1)}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold"
            >
              {Array.from({ length: 12 }, (_, i) => i + 1).map(num => (
                <option key={num} value={num}>Ring {num}</option>
              ))}
            </select>
          </div>

          <div className="mt-auto pt-4">
            <button 
              onClick={handleUpdateCategory}
              disabled={isUpdatingCategory}
              className="w-full py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isUpdatingCategory ? <RefreshCw size={16} className="animate-spin" /> : <Download size={16} />}
              Update Category
            </button>
          </div>
        </div>

        <div className="p-6 bg-slate-50 rounded-xl border border-slate-100 space-y-4 flex flex-col">
          <div>
            <h4 className="font-bold text-slate-800">Update Club</h4>
            <p className="text-[10px] text-slate-500 mt-1">Fetch club names from column Z in the Google Sheet.</p>
          </div>
          
          <div className="mt-auto pt-4">
            <button 
              onClick={handleUpdateClub}
              disabled={isUpdatingClub}
              className="w-full py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isUpdatingClub ? <RefreshCw size={16} className="animate-spin" /> : <Download size={16} />}
              Update Club
            </button>
          </div>
        </div>
      </div>
      
      <div className="p-4 bg-blue-50 text-blue-800 rounded-xl text-xs font-medium border border-blue-100">
        <strong>Note:</strong> For this to work, the Google Sheet must be accessible. Please ensure you have set the sharing settings to <strong>"Anyone with the link"</strong> can view.
      </div>
    </div>
  );
}

function EventManagement({ events, onAdd, onDelete, onUpdate }: { events: EventData[], onAdd: (e: EventData) => void, onDelete: (id: string) => void, onUpdate: (e: EventData) => void }) {
  const [name, setName] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [ringQuantity, setRingQuantity] = useState(1);
  const [sheetUrl, setSheetUrl] = useState('');
  const [winnerSheetUrl, setWinnerSheetUrl] = useState('');
  const [showSyncScript, setShowSyncScript] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean, message: string } | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);

  const startEdit = (ev: EventData) => {
    setEditingEventId(ev.id);
    setName(ev.name);
    setEventDate(ev.eventDate || '');
    setRingQuantity(ev.ringQuantity || 1);
    setSheetUrl(ev.sheetUrl || '');
    setWinnerSheetUrl(ev.winnerSheetUrl || '');
  };

  const cancelEdit = () => {
    setEditingEventId(null);
    setName('');
    setEventDate('');
    setRingQuantity(1);
    setSheetUrl('');
    setWinnerSheetUrl('');
  };

  const handleTestSync = async () => {
    const activeTestUrl = sheetUrl.trim() || 'https://script.google.com/macros/s/AKfycbxG7SG0HB8WPom3-Pknpjy0Da2bupLF4s7cmqhRci-gosmcATjZubldik7kacnlLoIq/exec';
    setIsTesting(true);
    setTestResult(null);
    try {
      const result = await testSync(activeTestUrl);
      setTestResult(result);
    } catch (e) {
      setTestResult({ success: false, message: 'Test failed: Connection error' });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSendTrialBout = async () => {
    const activeTestUrl = sheetUrl.trim() || 'https://script.google.com/macros/s/AKfycbxG7SG0HB8WPom3-Pknpjy0Da2bupLF4s7cmqhRci-gosmcATjZubldik7kacnlLoIq/exec';
    setIsTesting(true);
    setTestResult(null);
    try {
      const trialMatch: MatchData = {
        ring: 9,
        bout: 999,
        category: 'TRIAL TEST RUN',
        blue_name: 'TEST BLUE PLAYER',
        blue_club: 'TRIAL CLUB BLUE',
        red_name: 'TEST RED PLAYER',
        red_club: 'TRIAL CLUB RED',
        privacy_mode: false,
        points: {
          r1Blue: '12', r1Red: '10', r1Winner: 'Blue',
          r2Blue: '8', r2Red: '9', r2Winner: 'Red',
          r3Blue: '15', r3Red: '14', r3Winner: 'Blue'
        }
      };
      
      const success = await rawSyncToGoogleSheets(activeTestUrl, trialMatch, 'TRIAL SYNC TEST', 'TEST TRIAL RUN PAYLOAD');
      if (success) {
        setTestResult({ 
          success: true, 
          message: 'Trial match sent successfully! Open your Google Sheet to verify if "Ring 9, Bout 999" has been inserted.' 
        });
      } else {
        setTestResult({ 
          success: false, 
          message: 'Failed to send trial match row. Double check your Web App deployment settings.' 
        });
      }
    } catch (e: any) {
      setTestResult({ 
        success: false, 
        message: `Error sending trial batch: ${e?.message || 'Network issue'}` 
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    // Auto-detect and handle plain docs URLs for the Web App field if needed (though it should be /exec)
    const finalSheetUrl = sheetUrl.trim() || 'https://script.google.com/macros/s/AKfycbxG7SG0HB8WPom3-Pknpjy0Da2bupLF4s7cmqhRci-gosmcATjZubldik7kacnlLoIq/exec';
    const finalWinnerUrl = winnerSheetUrl.trim();

    if (editingEventId) {
      const original = events.find(ev => ev.id === editingEventId);
      onUpdate({
        id: editingEventId,
        name,
        eventDate,
        ringQuantity,
        sheetUrl: finalSheetUrl,
        winnerSheetUrl: finalWinnerUrl,
        createdAt: original ? original.createdAt : new Date()
      });
      setEditingEventId(null);
    } else {
      onAdd({
        id: Math.random().toString(36).substr(2, 9),
        name,
        eventDate,
        ringQuantity,
        sheetUrl: finalSheetUrl,
        winnerSheetUrl: finalWinnerUrl,
        createdAt: new Date()
      });
    }
    setName('');
    setEventDate('');
    setRingQuantity(1);
    setSheetUrl('');
    setWinnerSheetUrl('');
  };

  return (
    <div className="bg-white p-8 rounded-2xl border border-slate-200 shadow-sm space-y-6">
      <div className="flex items-center justify-between">
        <h3 className="text-xl font-bold flex items-center gap-2">
          <Calendar size={24} className="text-slate-400" />
          Event Management
        </h3>
        <a 
          href="https://docs.google.com/spreadsheets/d/14TrlxR_rk9S7WmdanXGLlE4Y-ry9TqY6_B6HYA0Uuus/edit?usp=sharing" 
          target="_blank" 
          rel="noopener noreferrer"
          className="text-xs text-blue-600 hover:underline flex items-center gap-1 font-bold"
        >
          View Master Spreadsheet
        </a>
        <button 
          onClick={() => setShowSyncScript(!showSyncScript)}
          className="text-[10px] bg-slate-100 px-3 py-1 rounded-full font-black text-slate-500 uppercase tracking-widest hover:bg-slate-200 transition-all ml-2"
        >
          {showSyncScript ? 'Hide Script' : 'Sync Script Helper'}
        </button>
      </div>

      {showSyncScript && (
        <motion.div 
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          className="p-6 bg-blue-50 border border-blue-100 rounded-2xl space-y-4"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-black text-blue-900 uppercase tracking-widest">Google Apps Script (Updated)</h4>
            <span className="text-[10px] bg-blue-600 text-white px-2 py-0.5 rounded font-black">STABLE</span>
          </div>
          <p className="text-xs text-blue-700 font-medium leading-relaxed">
            Copy and paste this script into your Google Sheets <strong>Extensions &gt; Apps Script</strong>. 
            This updated version supports real-time name and club updates from the dashboard.
          </p>
          <pre className="bg-white p-4 text-[10px] font-mono rounded-xl border border-blue-100 overflow-x-auto text-slate-700 shadow-inner">
{`function isGasBoutMatch(b1, b2) {
  if (b1 == b2) return true;
  if (!b1 || !b2) return false;
  
  var s1 = String(b1).toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9]/g, '');
  var s2 = String(b2).toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9]/g, '');
  
  if (s1 === s2) return true;
  
  // Normalize O to 0 (e.g. CO1 to C01)
  s1 = s1.replace(/^([A-H])O+(\d+)/, '$10$2');
  s2 = s2.replace(/^([A-H])O+(\d+)/, '$10$2');
  if (s1 === s2) return true;

  // Compare numerical values
  var n1 = parseInt(s1.replace(/[^0-9]/g, ''), 10);
  var n2 = parseInt(s2.replace(/[^0-9]/g, ''), 10);
  if (!isNaN(n1) && !isNaN(n2)) {
    if (n1 >= 1000 && n2 < 1000 && n1 % 1000 === n2) return true;
    if (n2 >= 1000 && n1 < 1000 && n2 % 1000 === n1) return true;
    if (n1 >= 1000 && n2 >= 1000) {
      if (Math.floor(n1 / 1000) !== Math.floor(n2 / 1000)) {
        return false;
      }
      return n1 % 1000 === n2 % 1000;
    }
  }
  
  // Normalize leading zeros in prefix format (e.g. "B02" and "B2")
  var getStandard = function(val) {
    var match = val.match(/^([A-Z])0*(\d+)/);
    if (match) {
      return match[1] + match[2];
    }
    return val;
  };
  
  return getStandard(s1) === getStandard(s2);
}

function doPost(e) {
  let data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    data = e.parameter;
  }
  
  if (data.action === 'ping') {
    return ContentService.createTextOutput("Pong").setMimeType(ContentService.MimeType.TEXT);
  }
  
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("Sheet 1") || ss.getSheets()[0];
  if (!sheet) {
    return ContentService.createTextOutput("Error: Sheet not found");
  }
  
  const dataRange = sheet.getDataRange();
  const values = dataRange.getValues();
  
  // Helper to normalize ring numbers or alphabetic ring letters cleanly
  function normalizeRing(val) {
    if (val === undefined || val === null) return 0;
    var s = String(val).trim().toUpperCase();
    if (!s) return 0;
    
    // Extract only letters and digits
    var letters = s.replace(/[^A-Z]/g, '');
    var digits = s.replace(/[^0-9]/g, '');
    
    // If there is a single letter total, e.g. "A" or "RING A"
    if (letters.length === 1) {
      return letters.charCodeAt(0) - 64;
    }
    // Else check if there are digits
    if (digits.length > 0) {
      return parseInt(digits, 10);
    }
    
    // Fallback single letter search
    var singleLetterMatch = s.match(/(?:^|[^A-Z])([A-Z])(?:$|[^A-Z])/);
    if (singleLetterMatch) {
      return singleLetterMatch[1].charCodeAt(0) - 64;
    }
    return 0;
  }

  // Helper to check if event name matches
  function isEventMatch(rowEventVal, targetEventVal) {
    var rE = String(rowEventVal || '').trim().toUpperCase();
    var tE = String(targetEventVal || '').trim().toUpperCase();
    if (!targetEventVal || tE === '' || tE === '-' || tE === 'N/A' || tE === 'UNDEFINED') return true;
    if (rE === '' || rE === '-' || rE === 'N/A' || rE === 'UNDEFINED') return true;
    if (rE === tE) return true;
    var normRE = rE.replace(/[^A-Z0-9]/g, '');
    var normTE = tE.replace(/[^A-Z0-9]/g, '');
    return normRE === normTE;
  }
  
  function isGasBoutMatch(b1, b2) {
    if (b1 == b2) return true;
    if (!b1 || !b2) return false;
    
    var s1 = String(b1).toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9]/g, '');
    var s2 = String(b2).toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9]/g, '');
    
    if (s1 === s2) return true;

    // Suffix alignment
    var getSuffix = function(str) {
      var match = str.match(/([0-9]+)([A-Z]+)$/);
      return match ? match[2] : '';
    };
    if (getSuffix(s1) !== getSuffix(s2)) return false;

    // Normalize O to 0
    s1 = s1.replace(/^([A-H])O+(\d+)/, '$10$2');
    s2 = s2.replace(/^([A-H])O+(\d+)/, '$10$2');
    if (s1 === s2) return true;

    var n1 = parseInt(s1.replace(/[^0-9]/g, ''), 10);
    var n2 = parseInt(s2.replace(/[^0-9]/g, ''), 10);
    if (!isNaN(n1) && !isNaN(n2)) {
      if (n1 === n2) return true;
      if (n1 >= 1000 && n2 < 1000 && n1 % 1000 === n2) return true;
      if (n2 >= 1000 && n1 < 1000 && n2 % 1000 === n1) return true;
      if (n1 >= 1000 && n2 >= 1000) {
        return (Math.floor(n1 / 1000) === Math.floor(n2 / 1000)) && (n1 % 1000 === n2 % 1000);
      }
    }

    var getStandard = function(val) {
      var match = val.match(/^([A-Z])0*(\d+)/);
      if (match) {
        return match[1] + match[2];
      }
      return val;
    };

    return getStandard(s1) === getStandard(s2);
  }

  function isTargetBout(row, targetBout) {
    if (!targetBout) return false;
    if (row[17] !== undefined && row[17] !== '' && isGasBoutMatch(row[17], targetBout)) return true;
    if (row[3] !== undefined && row[3] !== '' && isGasBoutMatch(row[3], targetBout)) return true;
    return false;
  }

  function isPlaceholder(val) {
    if (!val) return true;
    var s = String(val).trim().toUpperCase();
    var placeholders = ["-", "--", "---", "N/A", "NEW COMPETITOR", "CLUB A", "CLUB B", "OPEN CATEGORY", "UNDEFINED", "NULL", ""];
    return placeholders.indexOf(s) !== -1;
  }

  function isRowMatch(row, data) {
    if (!data) return false;
    
    // 1. Event Criteria
    var eventMatches = isEventMatch(row[1], data.event_name);
    if (!eventMatches) return false;
    
    // 2. Ring Criteria
    var rowRing = normalizeRing(row[2]);
    var targetRing = normalizeRing(data.ring);
    var ringMatches = (rowRing === 0 || targetRing === 0) ? true : (rowRing === targetRing);
    if (!ringMatches) return false;
    
    // 3. Bout Criteria
    return isTargetBout(row, data.bout);
  }
  
  if (data.action === 'updateBoutDetails') {
    for (let i = 1; i < values.length; i++) {
      if (isRowMatch(values[i], data)) {
        sheet.getRange(i + 1, 6).setValue(data.blue_name);
        sheet.getRange(i + 1, 7).setValue(data.blue_club);
        sheet.getRange(i + 1, 8).setValue(data.red_name);
        sheet.getRange(i + 1, 9).setValue(data.red_club);
        break;
      }
    }
    return ContentService.createTextOutput("Bout Details Updated");
  }

  if (data.action === 'updatePoints') {
    for (let i = 1; i < values.length; i++) {
      if (isRowMatch(values[i], data)) {
        if (data.r1Blue !== undefined) sheet.getRange(i + 1, 10).setValue(data.r1Blue);
        if (data.r1Red !== undefined) sheet.getRange(i + 1, 11).setValue(data.r1Red);
        if (data.r2Blue !== undefined) sheet.getRange(i + 1, 12).setValue(data.r2Blue);
        if (data.r2Red !== undefined) sheet.getRange(i + 1, 13).setValue(data.r2Red);
        if (data.r3Blue !== undefined) sheet.getRange(i + 1, 14).setValue(data.r3Blue);
        if (data.r3Red !== undefined) sheet.getRange(i + 1, 15).setValue(data.r3Red);
        break;
      }
    }
    return ContentService.createTextOutput("Points Updated");
  }

  if (data.action === 'updateWinner') {
    for (let i = 1; i < values.length; i++) {
      if (isRowMatch(values[i], data)) {
        sheet.getRange(i + 1, 16).setValue(data.winner);
        sheet.getRange(i + 1, 17).setValue(data.winner_club);
        // Sync player details during winner update if provided (only if not a placeholder/meaningless symbol)
        if (!isPlaceholder(data.blue_name)) {
          sheet.getRange(i + 1, 6).setValue(data.blue_name);
        }
        if (!isPlaceholder(data.blue_club)) {
          sheet.getRange(i + 1, 7).setValue(data.blue_club);
        }
        if (!isPlaceholder(data.red_name)) {
          sheet.getRange(i + 1, 8).setValue(data.red_name);
        }
        if (!isPlaceholder(data.red_club)) {
          sheet.getRange(i + 1, 9).setValue(data.red_club);
        }
        // Also update points if they are supplied in winner update
        if (data.r1Blue !== undefined) sheet.getRange(i + 1, 10).setValue(data.r1Blue);
        if (data.r1Red !== undefined) sheet.getRange(i + 1, 11).setValue(data.r1Red);
        if (data.r2Blue !== undefined) sheet.getRange(i + 1, 12).setValue(data.r2Blue);
        if (data.r2Red !== undefined) sheet.getRange(i + 1, 13).setValue(data.r2Red);
        if (data.r3Blue !== undefined) sheet.getRange(i + 1, 14).setValue(data.r3Blue);
        if (data.r3Red !== undefined) sheet.getRange(i + 1, 15).setValue(data.r3Red);
        break;
      }
    }
    return ContentService.createTextOutput("Winner Updated");
  }

  if (data.action === 'updateTransfer') {
    for (let i = 1; i < values.length; i++) {
      if (isRowMatch(values[i], data)) {
        sheet.getRange(i + 1, 16).setValue("TRANSFERRED: " + data.reason);
        break;
      }
    }
    return ContentService.createTextOutput("Transfer Updated");
  }
  
  if (data.action === 'newBout') {
    var foundIndex = -1;
    for (let i = 1; i < values.length; i++) {
      if (isRowMatch(values[i], data)) {
        foundIndex = i;
        break;
      }
    }

    if (foundIndex !== -1) {
      if (!isPlaceholder(data.blue_name)) {
        sheet.getRange(foundIndex + 1, 6).setValue(data.blue_name);
      }
      if (!isPlaceholder(data.blue_club)) {
        sheet.getRange(foundIndex + 1, 7).setValue(data.blue_club);
      }
      if (!isPlaceholder(data.red_name)) {
        sheet.getRange(foundIndex + 1, 8).setValue(data.red_name);
      }
      if (!isPlaceholder(data.red_club)) {
        sheet.getRange(foundIndex + 1, 9).setValue(data.red_club);
      }
      if (data.category && data.category !== '-' && data.category !== 'N/A') {
        sheet.getRange(foundIndex + 1, 5).setValue(data.category);
      }
      return ContentService.createTextOutput("Bout Details Updated (Existing Row)");
    } else {
      sheet.appendRow([
        data.timestamp || new Date().toLocaleString(),
        data.event_name,
        data.ring,
        data.bout,
        data.category,
        data.blue_name,
        data.blue_club,
        data.red_name,
        data.red_club,
        data.r1Blue || '',
        data.r1Red || '',
        data.r2Blue || '',
        data.r2Red || '',
        data.r3Blue || '',
        data.r3Red || '',
        data.winner || '',
        data.winner_club || '',
        data.bout
      ]);
      return ContentService.createTextOutput("New Bout Registered");
    }
  }
  return ContentService.createTextOutput("Success");
}`}
          </pre>
        </motion.div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-6 gap-4 items-end">
        <div className="space-y-1 md:col-span-1">
          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Event Name</label>
          <input 
            type="text" 
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold"
            placeholder="e.g. National Open 2026"
            required
          />
        </div>
        <div className="space-y-1 md:col-span-1">
          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Event Date</label>
          <input 
            type="date" 
            value={eventDate}
            onChange={(e) => setEventDate(e.target.value)}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold"
            required
          />
        </div>
        <div className="space-y-1 md:col-span-1">
          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Ring Quantity</label>
          <input 
            type="number" 
            min="1"
            max="20"
            value={isNaN(ringQuantity) ? '' : ringQuantity}
            onChange={(e) => setRingQuantity(parseInt(e.target.value))}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold"
            required
          />
        </div>
        <div className="space-y-1 md:col-span-1">
          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Live Sync Web App URL</label>
          <input 
            type="text" 
            value={sheetUrl}
            onChange={(e) => setSheetUrl(e.target.value)}
            className={cn(
              "w-full px-3 py-2 bg-slate-50 border rounded-xl text-sm font-bold",
              sheetUrl && !sheetUrl.includes('/exec') ? "border-amber-300 bg-amber-50" : "border-slate-200"
            )}
            placeholder="Ends with /exec (Blank = Default)"
          />
          {sheetUrl && !sheetUrl.includes('/exec') && (
            <p className="text-[9px] text-amber-600 font-bold mt-1 ml-1 animate-pulse">
              ⚠️ Warning: URL should end with /exec
            </p>
          )}
        </div>
        <div className="space-y-1 md:col-span-1">
          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Winner Report Sheet URL</label>
          <input 
            type="text" 
            value={winnerSheetUrl}
            onChange={(e) => setWinnerSheetUrl(e.target.value)}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold"
            placeholder="Standard docs.google.com URL..."
          />
        </div>
        <div className="flex gap-2 w-full md:col-span-2 lg:col-span-1">
          <button 
            type="submit"
            className="flex-1 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-black text-[10px] uppercase tracking-widest transition-all h-[38px]"
          >
            {editingEventId ? 'Update Event' : 'Create Event'}
          </button>
          {editingEventId && (
            <button 
              type="button"
              onClick={cancelEdit}
              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl font-bold text-[10px] uppercase tracking-widest transition-all h-[38px]"
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      {/* 📡 Live Connection & Trial Testing Card */}
      <div className="p-5 bg-slate-50 rounded-xl border border-slate-200/60 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h4 className="text-xs font-black text-slate-700 uppercase tracking-widest flex items-center gap-1.5">
              <span>📡</span> Live Script & Data Sync Test
            </h4>
            <p className="text-[10px] text-slate-500 mt-0.5">Test your Live Sync Web App URL with a silent ping or by pushing a real trial match row.</p>
          </div>
          <span className="text-[9px] font-bold text-slate-400 bg-slate-200/50 px-2 py-0.5 rounded self-start sm:self-auto truncate max-w-[250px]">
            Target: {sheetUrl ? sheetUrl : 'Default Master App'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleTestSync}
            disabled={isTesting}
            className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 disabled:opacity-50 text-slate-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 h-[34px]"
          >
            {isTesting ? <RefreshCw size={12} className="animate-spin" /> : null}
            Send Silent Ping Test
          </button>
          
          <button
            type="button"
            onClick={handleSendTrialBout}
            disabled={isTesting}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 h-[34px]"
          >
            {isTesting ? <RefreshCw size={12} className="animate-spin" /> : null}
            Send Trial Match Row (Bout 999)
          </button>
        </div>

        {testResult && (
          <div className={cn(
            "p-3 rounded-xl border text-xs font-semibold md:font-bold animate-fadeIn",
            testResult.success 
              ? "bg-green-50 border-green-200 text-green-800" 
              : "bg-red-50 border-red-200 text-red-800"
          )}>
            <div className="flex items-start gap-2">
              <span className="text-sm">{testResult.success ? '✅' : '❌'}</span>
              <div>
                <p className="font-black text-xs uppercase tracking-wider">{testResult.success ? 'Success!' : 'Failed'}</p>
                <p className="text-[11px] mt-0.5 font-bold leading-relaxed">{testResult.message}</p>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-2">
        {events.map((ev, i) => (
          <div key={`${ev.id}-${i}`} className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-100">
            <div className="min-w-0 flex-1 mr-4">
              <p className="text-sm font-bold text-slate-800 truncate">{ev.name}</p>
              <p className="text-[10px] text-slate-500">
                {ev.ringQuantity} Rings • Date: {ev.eventDate || 'Not set'}
              </p>
              {ev.sheetUrl && (
                <p className="text-[9px] text-slate-400 truncate mt-0.5">
                  Sync: {ev.sheetUrl}
                </p>
              )}
              {ev.winnerSheetUrl && (
                <p className="text-[9px] text-slate-400 truncate">
                  Report: {ev.winnerSheetUrl}
                </p>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button 
                onClick={() => startEdit(ev)}
                className="p-2 text-slate-400 hover:text-blue-500 hover:bg-blue-50 rounded-lg transition-colors"
                title="Edit Event"
              >
                <Edit2 size={16} />
              </button>
              <button 
                onClick={() => onDelete(ev.id)}
                className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                title="Delete Event"
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        ))}
        {events.length === 0 && (
          <p className="text-sm text-slate-500 text-center py-4">No events created yet.</p>
        )}
      </div>
    </div>
  );
}

function UserManagement({ accounts, onAdd, onDelete, onEditPassword }: { accounts: UserAccount[], onAdd: (a: UserAccount) => void, onDelete: (u: string) => void, onEditPassword: (u: string, p: string) => void }) {
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'admin' | 'user' | 'ta' | 'viewer'>('user');
  const [assignedRing, setAssignedRing] = useState<number>(1);
  const [editingUser, setEditingUser] = useState<string | null>(null);
  const [editPasswordValue, setEditPasswordValue] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (newUsername && newPassword) {
      onAdd({
        username: newUsername,
        password: newPassword,
        role: newRole,
        assignedRing: newRole === 'user' ? assignedRing : undefined
      });
      setNewUsername('');
      setNewPassword('');
    }
  };

  return (
    <div className="bg-white p-8 rounded-3xl border border-slate-200 shadow-sm">
      <h3 className="text-xl font-bold text-slate-800 mb-6 flex items-center gap-2">
        <UserPlus className="text-red-500" size={24} />
        User Management
      </h3>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Add User Form */}
        <div className="lg:col-span-1 p-6 bg-slate-50 rounded-2xl border border-slate-100">
          <h4 className="font-bold text-slate-800 mb-4 text-sm uppercase tracking-widest">Add New Account</h4>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1">
              <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Username</label>
              <input 
                type="text" 
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                className="w-full px-4 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold"
                placeholder="e.g. ring2"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Password</label>
              <input 
                type="text" 
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-4 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold"
                placeholder="e.g. 1234"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Role</label>
              <select 
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as 'admin' | 'user' | 'ta' | 'viewer')}
                className="w-full px-4 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold"
              >
                <option value="user">Ring Controller</option>
                <option value="admin">System Admin</option>
                <option value="ta">Tournament Assistant (TA)</option>
                <option value="viewer">Viewer</option>
              </select>
            </div>
            {newRole === 'user' && (
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Assigned Ring</label>
                <input 
                  type="number" 
                  value={isNaN(assignedRing) ? '' : assignedRing}
                  onChange={(e) => setAssignedRing(parseInt(e.target.value))}
                  className="w-full px-4 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold"
                  min="1"
                />
              </div>
            )}
            <button 
              type="submit"
              className="w-full py-3 bg-slate-800 hover:bg-slate-900 text-white rounded-xl font-bold text-xs uppercase tracking-widest transition-all"
            >
              Create Account
            </button>
          </form>
        </div>

        {/* User List */}
        <div className="lg:col-span-2">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="text-left border-b border-slate-100">
                  <th className="pb-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Username</th>
                  <th className="pb-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Password</th>
                  <th className="pb-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Role</th>
                  <th className="pb-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Access</th>
                  <th className="pb-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {accounts.map((acc) => (
                  <tr key={acc.username} className="group">
                    <td className="py-4">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 bg-slate-100 rounded-lg flex items-center justify-center text-slate-500">
                          <UserIcon size={16} />
                        </div>
                        <span className="font-bold text-slate-700">{acc.username}</span>
                      </div>
                    </td>
                    <td className="py-4">
                      <div className="flex items-center gap-2">
                        <Key size={12} className="text-slate-300" />
                        {editingUser === acc.username ? (
                          <div className="flex items-center gap-2">
                            <input 
                              type="text" 
                              value={editPasswordValue} 
                              onChange={e => setEditPasswordValue(e.target.value)} 
                              className="w-24 px-2 py-1 text-xs border border-slate-200 rounded outline-none focus:border-red-500"
                            />
                            <button onClick={() => { onEditPassword(acc.username, editPasswordValue); setEditingUser(null); }} className="text-green-600 hover:text-green-700"><Check size={14}/></button>
                            <button onClick={() => setEditingUser(null)} className="text-red-600 hover:text-red-700"><X size={14}/></button>
                          </div>
                        ) : (
                          <>
                            <span className="font-mono text-xs font-bold text-slate-600">{acc.password}</span>
                            <button onClick={() => { setEditingUser(acc.username); setEditPasswordValue(acc.password); }} className="text-slate-400 hover:text-blue-600 ml-2"><Edit2 size={12}/></button>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="py-4">
                      <span className={cn(
                        "px-2 py-1 rounded-lg text-[10px] font-bold uppercase",
                        acc.role === 'admin' ? "bg-red-50 text-red-600" : 
                        acc.role === 'ta' ? "bg-purple-50 text-purple-600" :
                        acc.role === 'viewer' ? "bg-green-50 text-green-600" :
                        "bg-blue-50 text-blue-600"
                      )}>
                        {acc.role}
                      </span>
                    </td>
                    <td className="py-4 text-xs font-bold text-slate-500">
                      {acc.role === 'admin' ? "Full System" : 
                       acc.role === 'ta' ? "Tournament Assistant" :
                       acc.role === 'viewer' ? "View Only" :
                       `Ring ${acc.assignedRing}`}
                    </td>
                    <td className="py-4">
                      {acc.username !== 'admin' && (
                        <button 
                          onClick={() => onDelete(acc.username)}
                          className="p-2 text-slate-300 hover:text-red-500 transition-colors"
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

function PublicQueueItem({ label, data }: { label: string, data: MatchData | null }) {
  return (
    <div className="p-4 bg-slate-900/50 rounded-2xl border border-slate-700/50">
      <p className="text-[9px] font-black text-slate-500 uppercase tracking-[0.2em] mb-2">{label}</p>
      {data ? (
        <div className="space-y-1">
          <p className="text-xs font-black text-slate-300 truncate">
            {data.privacy_mode ? "---" : data.blue_name} vs {data.privacy_mode ? "---" : data.red_name}
          </p>
          <p className="text-[9px] font-bold text-slate-500 uppercase tracking-widest">{data.blue_club} / {data.red_club}</p>
        </div>
      ) : (
        <p className="text-xs font-bold text-slate-700 uppercase tracking-widest">TBD</p>
      )}
    </div>
  );
}
