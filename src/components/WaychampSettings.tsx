import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  Link2,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  Trash2,
  Trophy,
  XCircle,
} from 'lucide-react';
import { RingStatus } from '../types';
import { cn } from '../lib/utils';

export interface WaychampLogEntry {
  id: string;
  timestamp: string;
  endpoint: 'ovr' | 'match-action' | 'schedule' | 'result' | 'events-listener' | 'poomsae';
  method: string;
  path: string;
  query: Record<string, any>;
  mat: string;
  body: any;
  summary: string;
}

export interface WaychampMatStatus {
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
  roundScores?: Record<string, {
    blue?: number;
    red?: number;
    winner?: 'Blue' | 'Red' | '';
    ended?: boolean;
  }>;
  rawPayload?: any;
}

export interface WaychampPendingResult {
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

export interface WaychampPoomsaePendingResult {
  id: string;
  receivedAt: string;
  mode: 'dp' | 'sp';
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
  winnerColor?: 'BLUE' | 'RED' | '';
  eventName?: string;
  eventDate?: string;
}

export interface WaychampStatusResponse {
  status: string;
  enabled: boolean;
  autoApplyWinner?: boolean;
  authRequired?: boolean;
  eventName: string;
  eventDate: string;
  syncedRingCount: number;
  syncedQueueCount?: number;
  lastSyncedAt: string | null;
  liveMatStatus: Record<string, WaychampMatStatus>;
  incomingLogs: WaychampLogEntry[];
  pendingResults?: WaychampPendingResult[];
  pendingPoomsaeResults?: WaychampPoomsaePendingResult[];
}

interface WaychampSettingsProps {
  rings: RingStatus[];
  eventName: string;
  eventDate: string;
  namingMode: 'number' | 'alphabet';
  isEnabled: boolean;
  autoApplyWinner: boolean;
  statusData: WaychampStatusResponse | null;
  onToggleEnabled: (next: boolean) => Promise<void> | void;
  onToggleAutoApply: (next: boolean) => Promise<void> | void;
  onSyncNow: () => Promise<void> | void;
  onRefreshStatus: () => Promise<void> | void;
  onApplyPendingResult: (result: WaychampPendingResult) => Promise<void> | void;
  onDismissPendingResult: (id: string) => Promise<void> | void;
  onApplyPoomsaeResult?: (result: WaychampPoomsaePendingResult) => Promise<void> | void;
  onDismissPoomsaeResult?: (id: string) => Promise<void> | void;
}

export const WaychampSettings: React.FC<WaychampSettingsProps> = ({
  rings,
  eventName,
  eventDate,
  namingMode,
  isEnabled,
  autoApplyWinner,
  statusData,
  onToggleEnabled,
  onToggleAutoApply,
  onSyncNow,
  onRefreshStatus,
  onApplyPendingResult,
  onDismissPendingResult,
  onApplyPoomsaeResult,
  onDismissPoomsaeResult,
}) => {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const eventsListenerBaseUrl = `${origin}/events-listener`;
  const eventsListenerPingUrl = `${origin}/events-listener/ping`;
  const eventsListenerMatchEventUrl = `${origin}/events-listener/new-match-event`;
  const eventsListenerMatchConfiguredUrl = `${origin}/events-listener/new-match-configured`;
  const poomsaeBaseUrl = `${origin}/venue-management`;
  const poomsaePingUrl = `${poomsaeBaseUrl}/Ping`;
  const ovrUrl = `${origin}/api/waychamp/ovr`;
  const matchActionUrl = `${origin}/api/waychamp/match-action`;
  const scheduleUrl = `${origin}/api/waychamp/schedule`;
  const resultUrl = `${origin}/api/waychamp/result`;
  const docsUrl = `${origin}/api/waychamp/docs`;
  const openApiUrl = `${origin}/api/waychamp/openapi.json`;
  const healthUrl = `${origin}/api/waychamp/health`;

  const [isToggling, setIsToggling] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isTestingOvr, setIsTestingOvr] = useState(false);
  const [isTestingPost, setIsTestingPost] = useState(false);
  const [isTestingListener, setIsTestingListener] = useState(false);
  const [isTestingPoomsae, setIsTestingPoomsae] = useState(false);
  const [isDownloadingSpec, setIsDownloadingSpec] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testMat, setTestMat] = useState('A');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  const authRequired = Boolean(statusData?.authRequired);

  const handleCopy = (key: string, text: string) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => {
          setCopiedKey(key);
          setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2200);
        })
        .catch(() => {});
    }
  };

  const buildSupplierApiHandoverText = () => {
    return [
      '=== MY-TKD <-> WAYCHAMP PSS EVENT LISTENER & OVR API ===',
      `Base URL: ${origin}`,
      `Live API Docs: ${docsUrl}`,
      `OpenAPI 3.0 Spec (JSON): ${openApiUrl}`,
      `Authentication: ${authRequired ? 'API Key required via header "X-API-Key: <KEY>" or "Authorization: Bearer <KEY>"' : 'Open on local/court network (or optional X-API-Key if configured)'}`,
      '',
      '--- A. OFFICIAL WAYCHAMP PSS EVENT LISTENER (Per PDF Spec) ---',
      `Service Base Path: ${eventsListenerBaseUrl}`,
      `1. GET  ${eventsListenerPingUrl}   (Returns HTTP 200 "Available")`,
      `2. POST ${eventsListenerMatchConfiguredUrl}   (MatchConfiguration JSON)`,
      `3. POST ${eventsListenerMatchEventUrl}   (PSS Match Event JSON)`,
      '   Multi-ring tip: append ?mat=A (or use /events-listener/A/... or /ring/1/events-listener/...).',
      '   If omitted, MY-TKD auto-matches the ring using matchNumber.',
      '',
      '--- B. ADDITIONAL OVR / SCHEDULE / RESULT ENDPOINTS ---',
      '4. Health & Connection Check',
      `   GET  ${healthUrl}`,
      '',
      '5. OVR Endpoint (Pull active + queued bouts)',
      `   GET  ${ovrUrl}?mat=A`,
      `   POST ${ovrUrl}?mat=A`,
      '   Mat Mapping: A=Ring 1, B=Ring 2, C=Ring 3 ... Z=Ring 26 (also supports ?ring=1)',
      '',
      '6. Full Event Schedule / Bout Queue',
      `   GET  ${scheduleUrl}?mat=A&status=ACTIVE`,
      '',
      '7. HTTP Match Action (Alternative live score endpoint)',
      `   POST ${matchActionUrl}`,
      '',
      '8. Submit Final Winner Result',
      `   POST ${resultUrl}`,
      '   Accepted winner values: "blue" | "chung" | "red" | "hong" | "tie"',
      '   Accepted winType/matchFinalDecision: "RSC" | "PTF" | "PTG" | "GDP" | "SUP" | "WDR" | "DSQ" | "PUN"',
      '',
      '--- C. WAYCHAMP POOMSAE V1.3 (吉金品势系统后台前台通讯协议 V1.3) ---',
      `Service Base URL: ${poomsaeBaseUrl}`,
      `9.  GET  ${poomsaePingUrl}   (Returns HTTP 200)`,
      `10. GET  ${poomsaeBaseUrl}/{ringNumber}/match-dp   (Single Poomsae DP list)`,
      `11. GET  ${poomsaeBaseUrl}/{ringNumber}/match-sp   (Head-to-Head Poomsae SP list)`,
      `12. POST ${poomsaeBaseUrl}/{ringNumber}/match-result-dp   (Upload DP scores for review)`,
      `13. POST ${poomsaeBaseUrl}/{ringNumber}/match-result-sp   (Upload SP scores + WinnerColor for review)`,
      '',
      'Quick Test Commands:',
      `   curl "${eventsListenerPingUrl}"`,
      `   curl "${ovrUrl}?mat=A"`,
      `   curl "${poomsaePingUrl}"`,
      `   curl "${poomsaeBaseUrl}/A/match-dp"`,
    ].join('\n');
  };

  const handleDownloadOpenApiSpec = async () => {
    setIsDownloadingSpec(true);
    try {
      const res = await fetch('/api/waychamp/openapi.json');
      if (!res.ok) return;
      const spec = await res.json();
      const blob = new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'my-tkd-waychamp-openapi.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // ignore download error
    } finally {
      setIsDownloadingSpec(false);
    }
  };

  const handleToggleClick = async () => {
    setIsToggling(true);
    try {
      await onToggleEnabled(!isEnabled);
    } finally {
      setIsToggling(false);
    }
  };

  const handleSyncClick = async () => {
    setIsSyncing(true);
    try {
      await onSyncNow();
    } finally {
      setIsSyncing(false);
    }
  };

  const handleTestOvrGet = async () => {
    setIsTestingOvr(true);
    try {
      await fetch(`/api/waychamp/ovr?mat=${encodeURIComponent(testMat)}`);
      await onRefreshStatus();
    } catch {
      // ignore
    } finally {
      setIsTestingOvr(false);
    }
  };

  const handleTestActionPost = async () => {
    setIsTestingPost(true);
    try {
      const ringNum = testMat.charCodeAt(0) - 64;
      const activeRing = rings.find((r) => r.ringNumber === ringNum);
      const boutNum = activeRing?.currentBout?.bout ? String(activeRing.currentBout.bout) : `${testMat}01`;
      await fetch('/api/waychamp/match-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mat: testMat,
          boutNumber: boutNum,
          action: 'SCORE_TEST',
          round: 1,
          blueScore: 6,
          redScore: 4,
          blueGamJeom: 0,
          redGamJeom: 1,
        }),
      });
      await onRefreshStatus();
    } catch {
      // ignore
    } finally {
      setIsTestingPost(false);
    }
  };

  const handleTestEventListener = async () => {
    setIsTestingListener(true);
    try {
      const ringNum = testMat.charCodeAt(0) - 64;
      const activeRing = rings.find((r) => r.ringNumber === ringNum);
      const boutNum = activeRing?.currentBout?.bout ? String(activeRing.currentBout.bout) : `${testMat}01`;
      await fetch(`/events-listener/ping?mat=${encodeURIComponent(testMat)}`);
      await fetch(`/events-listener/new-match-event?mat=${encodeURIComponent(testMat)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matchNumber: boutNum,
          roundNumber: 1,
          tkStrikeSystemTimestamp: Date.now(),
          roundTimestampStr: '01:25.000',
          eventType: 'BLUE_HEAD_POINT',
          bluePoints: 3,
          bluePenalties: 0,
          blueRoundWins: 0,
          redPoints: 1,
          redPenalties: 1,
          redRoundWins: 0,
        }),
      });
      await onRefreshStatus();
    } catch {
      // ignore
    } finally {
      setIsTestingListener(false);
    }
  };

  const handleTestPoomsaeDp = async () => {
    setIsTestingPoomsae(true);
    try {
      await fetch(`/venue-management/Ping`);
      await fetch(`/venue-management/${encodeURIComponent(testMat)}/match-dp`);
      await onRefreshStatus();
    } catch {
      // ignore
    } finally {
      setIsTestingPoomsae(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      await fetch('/api/waychamp/clear-logs', { method: 'POST' });
      await onRefreshStatus();
    } catch {
      // ignore
    }
  };

  const matEntries: WaychampMatStatus[] = Object.values(statusData?.liveMatStatus || {});
  const logs = statusData?.incomingLogs || [];
  const pendingResults = statusData?.pendingResults || [];
  const pendingPoomsaeResults = statusData?.pendingPoomsaeResults || [];

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 md:p-8 space-y-6">
      {/* Header + Master Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-5">
        <div className="flex items-center gap-3">
          <div
            className={cn(
              'w-11 h-11 rounded-2xl text-white flex items-center justify-center shadow-sm shrink-0 transition-colors',
              isEnabled ? 'bg-blue-600' : 'bg-slate-400'
            )}
          >
            <Link2 size={22} />
          </div>
          <div>
            <h3 className="text-lg font-black text-slate-900 tracking-tight uppercase">
              Waychamp PSS / OVR API Integration
            </h3>
            <p className="text-xs font-medium text-slate-500">
              Share API endpoints with your Waychamp supplier and sync live mats, bouts, scores &amp; results.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isEnabled && (
            <button
              type="button"
              onClick={handleSyncClick}
              disabled={isSyncing}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={13} className={cn(isSyncing && 'animate-spin')} />
              <span>{isSyncing ? 'Syncing...' : `Sync Bouts (${rings.length} Rings)`}</span>
            </button>
          )}

          <button
            type="button"
            role="switch"
            aria-checked={isEnabled}
            disabled={isToggling}
            onClick={handleToggleClick}
            className={cn(
              'px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 border transition-colors cursor-pointer disabled:opacity-60',
              isEnabled
                ? 'bg-emerald-50 border-emerald-300 text-emerald-700 hover:bg-emerald-100'
                : 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-slate-200'
            )}
          >
            <span
              className={cn(
                'w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center',
                isEnabled ? 'bg-emerald-500 justify-end' : 'bg-slate-400 justify-start'
              )}
            >
              <span className="w-3.5 h-3.5 rounded-full bg-white shadow-sm block" />
            </span>
            <span>{isEnabled ? 'API ON' : 'API OFF'}</span>
          </button>
        </div>
      </div>

      {/* Waychamp Supplier API Handover Package (Always visible so you can share API anytime) */}
      <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50/80 via-white to-blue-50/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FileJson size={16} className="text-indigo-600 shrink-0" />
              <span className="text-xs font-black uppercase tracking-wider text-indigo-950">
                API Details to Send to Waychamp Supplier
              </span>
              <span
                className={cn(
                  'px-2 py-0.5 rounded-full text-[10px] font-black uppercase',
                  authRequired ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700'
                )}
              >
                {authRequired ? 'API Key Protected' : 'Open LAN / No Key'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 mt-1">
              Copy the full API spec or send the live Docs / OpenAPI link directly to the Waychamp supplier developer.
              {!isEnabled && (
                <span className="font-bold text-amber-700">
                  {' '}
                  Turn <strong>API ON</strong> above before the supplier tests live bout endpoints.
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleCopy('supplier_guide', buildSupplierApiHandoverText())}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
            >
              {copiedKey === 'supplier_guide' ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedKey === 'supplier_guide' ? 'API Spec Copied!' : 'Copy Full API Spec'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadOpenApiSpec}
              disabled={isDownloadingSpec}
              className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Download size={14} />
              <span>{isDownloadingSpec ? 'Downloading...' : 'OpenAPI JSON'}</span>
            </button>

            <a
              href={docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition-colors"
            >
              <ExternalLink size={14} />
              <span>Live Docs</span>
            </a>
          </div>
        </div>

        {/* Official Waychamp PSS Event Listener Base URL (PDF Spec) */}
        <div className="rounded-xl border-2 border-indigo-300 bg-indigo-50/70 p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-indigo-900">
              Official Waychamp PSS Event Listener Base URL (Per PDF Spec)
            </span>
            <button
              type="button"
              onClick={() => handleCopy('listener_base', eventsListenerBaseUrl)}
              className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer"
            >
              {copiedKey === 'listener_base' ? <Check size={11} /> : <Copy size={11} />}
              <span>{copiedKey === 'listener_base' ? 'Copied' : 'Copy Base URL'}</span>
            </button>
          </div>
          <div className="font-mono text-xs font-bold text-indigo-950 bg-white border border-indigo-200 rounded-lg px-3 py-2 break-all select-all">
            {eventsListenerBaseUrl}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-1 text-[10px] font-mono text-indigo-950">
            <div className="bg-white/80 border border-indigo-200/80 rounded-lg px-2.5 py-1.5 break-all">
              <span className="font-black text-blue-700">GET</span> /events-listener/ping
            </div>
            <div className="bg-white/80 border border-indigo-200/80 rounded-lg px-2.5 py-1.5 break-all">
              <span className="font-black text-emerald-700">POST</span> /events-listener/new-match-configured
            </div>
            <div className="bg-white/80 border border-indigo-200/80 rounded-lg px-2.5 py-1.5 break-all">
              <span className="font-black text-emerald-700">POST</span> /events-listener/new-match-event
            </div>
          </div>
          <p className="text-[10px] text-indigo-900/80 leading-relaxed">
            Matches the Waychamp PDF JSON fields (<code className="font-mono font-bold">bluePoints</code>, <code className="font-mono font-bold">redPoints</code>, <code className="font-mono font-bold">bluePenalties</code>, <code className="font-mono font-bold">blueRoundWins</code>, <code className="font-mono font-bold">eventType</code>, <code className="font-mono font-bold">matchWinner</code>, <code className="font-mono font-bold">matchFinalDecision</code>). For multiple rings, append <code className="font-mono font-bold">?mat=A</code> or use <code className="font-mono font-bold">/ring/1/events-listener</code>; otherwise MY-TKD auto-matches by <code className="font-mono font-bold">matchNumber</code>.
          </p>
        </div>

        {/* Waychamp Poomsae V1.3 Base URL */}
        <div className="rounded-xl border-2 border-teal-300 bg-teal-50/70 p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-teal-900">
              Waychamp Poomsae V1.3 Setup (Single DP &amp; Head-to-Head SP)
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleCopy('poomsae_origin', origin)}
                className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === 'poomsae_origin' ? <Check size={11} /> : <Copy size={11} />}
                <span>{copiedKey === 'poomsae_origin' ? 'Copied' : 'Copy 后台地址'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopy('poomsae_base', poomsaeBaseUrl)}
                className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === 'poomsae_base' ? <Check size={11} /> : <Copy size={11} />}
                <span>{copiedKey === 'poomsae_base' ? 'Copied' : 'Copy /venue-management'}</span>
              </button>
            </div>
          </div>
          <div className="font-mono text-xs font-bold text-teal-950 bg-white border border-teal-200 rounded-lg px-3 py-2 break-all select-all">
            {poomsaeBaseUrl}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 pt-1 text-[10px] font-mono text-teal-950">
            <div className="bg-white/80 border border-teal-200/80 rounded-lg px-2 py-1.5 break-all">
              <span className="font-black text-blue-700">GET</span> /Ping
            </div>
            <div className="bg-white/80 border border-teal-200/80 rounded-lg px-2 py-1.5 break-all">
              <span className="font-black text-blue-700">GET</span> /&#123;ring&#125;/match-dp
            </div>
            <div className="bg-white/80 border border-teal-200/80 rounded-lg px-2 py-1.5 break-all">
              <span className="font-black text-blue-700">GET</span> /&#123;ring&#125;/match-sp
            </div>
            <div className="bg-white/80 border border-teal-200/80 rounded-lg px-2 py-1.5 break-all">
              <span className="font-black text-emerald-700">POST</span> /&#123;ring&#125;/match-result-dp
            </div>
            <div className="bg-white/80 border border-teal-200/80 rounded-lg px-2 py-1.5 break-all">
              <span className="font-black text-emerald-700">POST</span> /&#123;ring&#125;/match-result-sp
            </div>
          </div>
          <p className="text-[10px] text-teal-900/80 leading-relaxed">
            In Waychamp Poomsae <strong>设置</strong>: set <strong>协议</strong> = <code className="font-mono font-bold">线上系统</code>, <strong>场地号</strong> = Ring number (<code className="font-mono font-bold">1</code>, <code className="font-mono font-bold">2</code>, or <code className="font-mono font-bold">A</code>, <code className="font-mono font-bold">B</code>), and <strong>后台地址</strong> = <code className="font-mono font-bold">{poomsaeBaseUrl}</code>. Click <strong>测试连接</strong> to verify. Incoming scores queue below for manual review and 1-click confirmation.
          </p>
        </div>

        {/* All 4 Endpoint Cards + Docs URL */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-xl border border-blue-200 bg-white p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase tracking-wider text-blue-800">
                1. OVR Endpoint (GET / POST)
              </span>
              <button
                type="button"
                onClick={() => handleCopy('ovr', ovrUrl)}
                className="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === 'ovr' ? <Check size={11} /> : <Copy size={11} />}
                <span>{copiedKey === 'ovr' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="font-mono text-[11px] font-bold text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 break-all select-all">
              {ovrUrl}
            </div>
            <p className="text-[10px] text-slate-500">
              Waychamp <strong>Setting → Network → OVR URL</strong> (Mat <code className="font-mono font-bold">A</code>–<code className="font-mono font-bold">Z</code> = Ring 1–26).
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-800">
                2. HTTP Match Action (POST)
              </span>
              <button
                type="button"
                onClick={() => handleCopy('action', matchActionUrl)}
                className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === 'action' ? <Check size={11} /> : <Copy size={11} />}
                <span>{copiedKey === 'action' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="font-mono text-[11px] font-bold text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 break-all select-all">
              {matchActionUrl}
            </div>
            <p className="text-[10px] text-slate-500">
              Receives live score updates, Gam-Jeom penalties, round counters &amp; match events.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase tracking-wider text-cyan-800">
                3. Full Schedule / Bouts (GET)
              </span>
              <button
                type="button"
                onClick={() => handleCopy('schedule', scheduleUrl)}
                className="px-2 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === 'schedule' ? <Check size={11} /> : <Copy size={11} />}
                <span>{copiedKey === 'schedule' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="font-mono text-[11px] font-bold text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 break-all select-all">
              {scheduleUrl}
            </div>
            <p className="text-[10px] text-slate-500">
              Returns all active + queued bouts. Filter with <code className="font-mono">?mat=A</code> or <code className="font-mono">?status=ALL</code>.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase tracking-wider text-emerald-800">
                4. Match Result / Winner (POST)
              </span>
              <button
                type="button"
                onClick={() => handleCopy('result', resultUrl)}
                className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === 'result' ? <Check size={11} /> : <Copy size={11} />}
                <span>{copiedKey === 'result' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="font-mono text-[11px] font-bold text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 break-all select-all">
              {resultUrl}
            </div>
            <p className="text-[10px] text-slate-500">
              Submits final winner (<code className="font-mono">blue</code>/<code className="font-mono">red</code>) &amp; win code (<code className="font-mono">PTF</code>, <code className="font-mono">PTG</code>, <code className="font-mono">RSC</code>).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-indigo-100 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck size={14} className="text-indigo-600 shrink-0" />
            <span>
              Optional API Key Security: set <code className="font-mono font-bold">WAYCHAMP_API_KEY</code> in server environment secrets to require <code className="font-mono">X-API-Key</code> on supplier calls.
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleCopy('docs', docsUrl)}
            className="text-indigo-700 hover:text-indigo-900 font-black uppercase text-[10px] tracking-wider underline cursor-pointer"
          >
            {copiedKey === 'docs' ? 'Docs Link Copied!' : 'Copy Live Docs Link'}
          </button>
        </div>
      </div>

      {/* Live Controls & Monitoring (Shown when API is ON) */}
      {isEnabled && (
        <>
          {/* Auto-Apply Winner Toggle */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">
                Winner Result Handling
              </h4>
              <p className="text-[11px] text-slate-500 mt-0.5">
                When Waychamp sends a match winner, either queue it below for 1-click confirmation or auto-advance the bracket immediately.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoApplyWinner}
              onClick={() => onToggleAutoApply(!autoApplyWinner)}
              className={cn(
                'px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 border transition-colors cursor-pointer shrink-0',
                autoApplyWinner
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              )}
            >
              <span>{autoApplyWinner ? 'Auto-Apply Winner: ON' : 'Manual Review: ON'}</span>
            </button>
          </div>

          {/* Pending Results from Waychamp */}
          {pendingResults.length > 0 && (
            <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/70 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Trophy size={16} className="text-amber-600" />
                <span className="text-xs font-black uppercase tracking-wider text-amber-900">
                  Incoming Winner Results from Waychamp ({pendingResults.length})
                </span>
              </div>
              <div className="space-y-2">
                {pendingResults.map((res) => (
                  <div
                    key={res.id}
                    className="rounded-xl bg-white border border-amber-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-black text-slate-900">
                        <span className="px-2 py-0.5 rounded bg-slate-900 text-white">
                          Mat {res.mat} (Ring {res.ringNumber})
                        </span>
                        <span>Bout {res.boutNumber}</span>
                        <span
                          className={cn(
                            'px-2 py-0.5 rounded uppercase text-white',
                            res.winner === 'red'
                              ? 'bg-red-600'
                              : res.winner === 'tie'
                                ? 'bg-amber-600'
                                : 'bg-blue-600'
                          )}
                        >
                          {res.winner === 'red' ? 'RED WINNER' : res.winner === 'tie' ? 'TIE / DRAW' : 'BLUE WINNER'}
                        </span>
                        {res.winType && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px]">
                            {res.winType}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        Score: Blue {res.blueScore ?? 0} - Red {res.redScore ?? 0}
                        {(res.blueRoundsWon !== undefined || res.redRoundsWon !== undefined) &&
                          ` · Rounds ${res.blueRoundsWon ?? 0}-${res.redRoundsWon ?? 0}`}
                        {' · '}Received {new Date(res.receivedAt).toLocaleTimeString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {res.winner !== 'tie' && (
                        <button
                          type="button"
                          onClick={() => onApplyPendingResult(res)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black uppercase tracking-wider cursor-pointer transition-colors"
                        >
                          Apply Winner
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDismissPendingResult(res.id)}
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-red-100 text-slate-500 hover:text-red-600 cursor-pointer transition-colors"
                        title="Dismiss"
                      >
                        <XCircle size={16} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Incoming Waychamp Poomsae V1.3 Results (Manual 1-click confirmation) */}
          {pendingPoomsaeResults.length > 0 && (
            <div className="rounded-2xl border-2 border-teal-300 bg-teal-50/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Trophy size={16} className="text-teal-700" />
                  <span className="text-xs font-black uppercase tracking-wider text-teal-950">
                    Incoming Waychamp Poomsae Results ({pendingPoomsaeResults.length})
                  </span>
                </div>
                <span className="text-[10px] font-bold text-teal-800">
                  Review only — judge sheets are not auto-overwritten
                </span>
              </div>
              <div className="space-y-2.5">
                {pendingPoomsaeResults.map((res) => (
                  <div
                    key={res.id}
                    className="rounded-xl bg-white border border-teal-200 p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs font-black text-slate-900">
                        <span
                          className={cn(
                            'px-2 py-0.5 rounded uppercase text-white text-[10px]',
                            res.mode === 'sp' ? 'bg-indigo-600' : 'bg-teal-600'
                          )}
                        >
                          {res.mode === 'sp' ? 'H2H (SP)' : 'SOLO (DP)'}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px]">
                          Mat {res.mat} (Ring {res.ringNumber})
                        </span>
                        <span>Bout {res.boutNumber}</span>
                        {res.phase && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                            {res.phase}
                          </span>
                        )}
                        {res.category && (
                          <span className="text-[11px] font-semibold text-slate-600">
                            {res.category}
                          </span>
                        )}
                        {res.projectName && (
                          <span className="text-[10px] font-mono text-teal-700 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded">
                            {res.projectName}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] font-mono text-slate-400">
                          {new Date(res.receivedAt).toLocaleTimeString()}
                        </span>
                        {res.mode === 'sp' &&
                          (res.winnerColor === 'BLUE' || res.winnerColor === 'RED') &&
                          onApplyPoomsaeResult && (
                            <button
                              type="button"
                              onClick={() => onApplyPoomsaeResult(res)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black uppercase tracking-wider cursor-pointer transition-colors"
                            >
                              Apply Winner
                            </button>
                          )}
                        {onDismissPoomsaeResult && (
                          <button
                            type="button"
                            onClick={() => onDismissPoomsaeResult(res.id)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-red-100 text-slate-500 hover:text-red-600 cursor-pointer transition-colors"
                            title="Dismiss"
                          >
                            <XCircle size={16} />
                          </button>
                        )}
                      </div>
                    </div>

                    {res.mode === 'dp' ? (
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-xs font-black text-slate-900">
                              {res.athleteName || 'Unknown Athlete'}
                            </span>
                            {res.company && (
                              <span className="ml-2 text-[11px] font-semibold text-slate-500">
                                {res.company}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono font-bold">
                            {res.rank && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                                Rank #{res.rank}
                              </span>
                            )}
                            <span className="text-teal-800">
                              Total: {res.totalGrade || '—'}
                            </span>
                            <span className="text-slate-600">
                              Acc: {res.accuracy || '—'}
                            </span>
                            <span className="text-slate-600">
                              Exp: {res.expressive || '—'}
                            </span>
                          </div>
                        </div>
                        {(res.accuracyList || res.expressiveList) && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[10px] font-mono text-slate-600 pt-1 border-t border-slate-200/80">
                            <div>
                              <span className="font-bold text-slate-700">Acc 1–7:</span>{' '}
                              {res.accuracyList || '—'}
                            </div>
                            <div>
                              <span className="font-bold text-slate-700">Exp 1–7:</span>{' '}
                              {res.expressiveList || '—'}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <div
                          className={cn(
                            'rounded-lg border p-2.5 space-y-1',
                            res.winnerColor === 'BLUE'
                              ? 'bg-blue-50 border-blue-400'
                              : 'bg-blue-50/40 border-blue-200'
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-black uppercase text-blue-800">
                              Blue{res.blueRank ? ` · Rank #${res.blueRank}` : ''}
                            </span>
                            {res.winnerColor === 'BLUE' && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[9px] font-black uppercase">
                                Winner
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-black text-slate-900 truncate">
                            {res.blueName || '—'}
                            {res.blueCompany && (
                              <span className="ml-1.5 text-[10px] font-semibold text-slate-500">
                                ({res.blueCompany})
                              </span>
                            )}
                          </div>
                          {res.blueProjectName && (
                            <div className="text-[10px] font-mono text-blue-700 truncate">
                              {res.blueProjectName}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono font-bold text-slate-700">
                            <span>Total: {res.blueTotalGrade || '—'}</span>
                            <span>Acc: {res.blueAccuracy || '—'}</span>
                            <span>Exp: {res.blueExpressive || '—'}</span>
                          </div>
                          {(res.blueAccuracyList || res.blueExpressiveList) && (
                            <div className="text-[10px] font-mono text-slate-600 pt-1 border-t border-blue-200/70 space-y-0.5">
                              <div>Acc 1–7: {res.blueAccuracyList || '—'}</div>
                              <div>Exp 1–7: {res.blueExpressiveList || '—'}</div>
                            </div>
                          )}
                        </div>

                        <div
                          className={cn(
                            'rounded-lg border p-2.5 space-y-1',
                            res.winnerColor === 'RED'
                              ? 'bg-red-50 border-red-400'
                              : 'bg-red-50/40 border-red-200'
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-black uppercase text-red-800">
                              Red{res.redRank ? ` · Rank #${res.redRank}` : ''}
                            </span>
                            {res.winnerColor === 'RED' && (
                              <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[9px] font-black uppercase">
                                Winner
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-black text-slate-900 truncate">
                            {res.redName || '—'}
                            {res.redCompany && (
                              <span className="ml-1.5 text-[10px] font-semibold text-slate-500">
                                ({res.redCompany})
                              </span>
                            )}
                          </div>
                          {res.redProjectName && (
                            <div className="text-[10px] font-mono text-red-700 truncate">
                              {res.redProjectName}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono font-bold text-slate-700">
                            <span>Total: {res.redTotalGrade || '—'}</span>
                            <span>Acc: {res.redAccuracy || '—'}</span>
                            <span>Exp: {res.redExpressive || '—'}</span>
                          </div>
                          {(res.redAccuracyList || res.redExpressiveList) && (
                            <div className="text-[10px] font-mono text-slate-600 pt-1 border-t border-red-200/70 space-y-0.5">
                              <div>Acc 1–7: {res.redAccuracyList || '—'}</div>
                              <div>Exp 1–7: {res.redExpressiveList || '—'}</div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Quick Test & Mat Status */}
          <div className="rounded-2xl border border-slate-200 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Radio size={15} className="text-emerald-600" />
                <span className="text-xs font-black uppercase tracking-wider text-slate-800">
                  Connected Mats ({matEntries.length})
                </span>
                {statusData?.lastSyncedAt && (
                  <span className="text-[10px] font-mono text-slate-400">
                    · Synced {statusData.syncedRingCount} rings, {statusData.syncedQueueCount ?? 0} queued bouts at{' '}
                    {new Date(statusData.lastSyncedAt).toLocaleTimeString()}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={testMat}
                  onChange={(e) => setTestMat(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 outline-none"
                  aria-label="Test Mat"
                >
                  {['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((m) => (
                    <option key={m} value={m}>
                      Mat {m}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleTestEventListener}
                  disabled={isTestingListener}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-black uppercase tracking-wider flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                >
                  <Radio size={11} />
                  <span>{isTestingListener ? 'Testing...' : 'Test PSS Listener'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleTestOvrGet}
                  disabled={isTestingOvr}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black uppercase tracking-wider cursor-pointer transition-colors disabled:opacity-50"
                >
                  {isTestingOvr ? 'Testing...' : 'Test OVR (GET)'}
                </button>
                <button
                  type="button"
                  onClick={handleTestActionPost}
                  disabled={isTestingPost}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-black uppercase tracking-wider flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                >
                  <Send size={11} />
                  <span>{isTestingPost ? 'Sending...' : 'Test Score (POST)'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleTestPoomsaeDp}
                  disabled={isTestingPoomsae}
                  className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-black uppercase tracking-wider cursor-pointer transition-colors disabled:opacity-50"
                >
                  {isTestingPoomsae ? 'Testing...' : 'Test Poomsae (DP)'}
                </button>
              </div>
            </div>

            {matEntries.length === 0 ? (
              <div className="rounded-xl bg-slate-50 border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                No Waychamp mat has connected yet. Click <strong>Connection</strong> in Waychamp or click{' '}
                <strong>Test OVR (GET)</strong> above to verify.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {matEntries.map((m) => {
                  const ringLabel =
                    namingMode === 'number'
                      ? `Ring ${m.ringNumber}`
                      : `Ring ${String.fromCharCode(64 + m.ringNumber)}`;
                  return (
                    <div
                      key={m.mat}
                      className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-slate-900 uppercase flex items-center gap-1.5">
                          <CheckCircle2 size={14} className="text-emerald-600" />
                          Mat {m.mat} → {ringLabel}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500">
                          {new Date(m.lastSeenAt).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="text-[11px] font-semibold text-slate-600 truncate">
                        {m.lastAction}
                        {m.round !== undefined ? ` · R${m.round}` : ''}
                        {m.timer !== undefined && m.timer !== '' ? ` · ${m.timer}` : ''}
                      </div>
                      {(m.blueScore !== undefined || m.redScore !== undefined || m.boutNumber) && (
                        <div className="flex items-center justify-between pt-1 border-t border-emerald-200/60 text-xs font-mono font-black">
                          <span className="text-slate-700">Bout {m.boutNumber || '---'}</span>
                          <span>
                            <span className="text-blue-600">{m.blueScore ?? 0}</span>
                            <span className="text-slate-400 mx-1">:</span>
                            <span className="text-red-600">{m.redScore ?? 0}</span>
                          </span>
                        </div>
                      )}
                      {(m.blueGamJeom !== undefined || m.redGamJeom !== undefined || m.blueRoundsWon !== undefined || m.redRoundsWon !== undefined) && (
                        <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                          <span>
                            Pen: B {m.blueGamJeom ?? 0} / R {m.redGamJeom ?? 0}
                          </span>
                          {(m.blueRoundsWon !== undefined || m.redRoundsWon !== undefined) && (
                            <span>
                              RW: {m.blueRoundsWon ?? 0}-{m.redRoundsWon ?? 0}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Live Incoming Request Inspector */}
          <div className="rounded-2xl border border-slate-200 bg-slate-950 text-slate-100 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Terminal size={15} className="text-cyan-400" />
                <span className="text-xs font-black uppercase tracking-wider text-white">
                  Live Incoming Waychamp Request Inspector ({logs.length})
                </span>
              </div>
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearLogs}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-red-900/60 text-slate-300 hover:text-red-200 text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Trash2 size={11} />
                  <span>Clear</span>
                </button>
              )}
            </div>

            {logs.length === 0 ? (
              <p className="text-xs text-slate-400 font-mono">
                Waiting for incoming requests from Waychamp... Click "Connection" in Waychamp to inspect its exact path and JSON payload here.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {logs.map((entry) => {
                  const isExpanded = expandedLogId === entry.id;
                  return (
                    <div
                      key={entry.id}
                      className="rounded-xl bg-slate-900 border border-slate-800 p-2.5 text-xs font-mono"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedLogId(isExpanded ? null : entry.id)}
                        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={cn(
                              'px-1.5 py-0.5 rounded text-[10px] font-black uppercase shrink-0',
                              entry.method === 'GET'
                                ? 'bg-blue-500/20 text-blue-300'
                                : 'bg-emerald-500/20 text-emerald-300'
                            )}
                          >
                            {entry.method}
                          </span>
                          <span className="text-slate-200 truncate">{entry.summary}</span>
                        </div>
                        <span className="text-[10px] text-slate-500 shrink-0">
                          {new Date(entry.timestamp).toLocaleTimeString()}
                        </span>
                      </button>
                      {isExpanded && (
                        <pre className="mt-2 pt-2 border-t border-slate-800 text-[11px] text-cyan-200 overflow-x-auto whitespace-pre-wrap break-all">
                          {JSON.stringify(
                            {
                              path: entry.path,
                              query: entry.query,
                              body: entry.body,
                            },
                            null,
                            2
                          )}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
