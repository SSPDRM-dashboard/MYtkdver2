export type TaekwondoVoiceCommand =
  | 'chooljeon'
  | 'charyeot_kyeongrye'
  | 'poomsae_joombi'
  | 'shijak'
  | 'barro_shore'
  | 'pyochul'
  | 'chung_seung'
  | 'hong_seung'
  | 'taejang';

export type TaekwondoVoicePhase =
  | 'chooljeon'
  | 'charyeot'
  | 'kyeongrye'
  | 'poomsae'
  | 'joombi'
  | 'shijak'
  | 'barro'
  | 'shore'
  | 'pyochul'
  | 'chung_seung'
  | 'hong_seung'
  | 'taejang'
  | null;

export interface TaekwondoVoiceOptions {
  poomsaeName?: string;
}

const POOMSAE_KOREAN_MAP: Record<string, string> = {
  'taegeuk il jang': '태극 일장',
  'taegeuk ee jang': '태극 이장',
  'taegeuk sam jang': '태극 삼장',
  'taegeuk sa jang': '태극 사장',
  'taegeuk oh jang': '태극 오장',
  'taegeuk yuk jang': '태극 육장',
  'taegeuk chil jang': '태극 칠장',
  'taegeuk pal jang': '태극 팔장',
  koryo: '고려',
  keumgang: '금강',
  taebaek: '태백',
  pyongwon: '평원',
  sipjin: '십진',
  jitae: '지태',
  chonkwon: '천권',
  hansu: '한수',
  ilyeo: '일여',
};

function formatPoomsaeForVoice(rawName: string, useKorean: boolean): string {
  const cleaned = rawName.replace(/\s*\(\d+\)\s*$/, '').trim();
  if (!cleaned) return '';
  if (useKorean) {
    const mapped = POOMSAE_KOREAN_MAP[cleaned.toLowerCase()];
    if (mapped) return mapped;
  }
  return cleaned;
}

let activeDelayTimer: ReturnType<typeof setTimeout> | null = null;
let activeCleanupTimer: ReturnType<typeof setTimeout> | null = null;
let activeSequenceId = 0;

export function stopTaekwondoVoice() {
  activeSequenceId += 1;
  if (activeDelayTimer) {
    clearTimeout(activeDelayTimer);
    activeDelayTimer = null;
  }
  if (activeCleanupTimer) {
    clearTimeout(activeCleanupTimer);
    activeCleanupTimer = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore browser speechSynthesis errors
    }
  }
}

export function speakTaekwondoCommand(
  command: TaekwondoVoiceCommand,
  onPhaseChange?: (phase: TaekwondoVoicePhase) => void,
  onComplete?: () => void,
  options?: TaekwondoVoiceOptions
) {
  stopTaekwondoVoice();
  const seqId = activeSequenceId;

  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onPhaseChange?.(null);
    onComplete?.();
    return;
  }

  const synth = window.speechSynthesis;
  const voices = synth.getVoices();
  const koreanVoice = voices.find((v) => v.lang.toLowerCase().startsWith('ko'));
  const englishVoice =
    voices.find((v) => v.lang.toLowerCase() === 'en-us') ||
    voices.find((v) => v.lang.toLowerCase().startsWith('en'));

  const speakPart = (
    text: string,
    rate: number,
    pitch: number,
    onDone: () => void,
    fallbackMs: number
  ) => {
    let completed = false;
    const finish = () => {
      if (completed || seqId !== activeSequenceId) return;
      completed = true;
      if (activeCleanupTimer) {
        clearTimeout(activeCleanupTimer);
        activeCleanupTimer = null;
      }
      onDone();
    };

    try {
      const utter = new SpeechSynthesisUtterance(text);
      if (koreanVoice) {
        utter.voice = koreanVoice;
        utter.lang = koreanVoice.lang || 'ko-KR';
      } else if (englishVoice) {
        utter.voice = englishVoice;
        utter.lang = englishVoice.lang || 'en-US';
      } else {
        utter.lang = 'en-US';
      }
      utter.rate = rate;
      utter.pitch = pitch;
      utter.volume = 1.0;
      utter.onend = finish;
      utter.onerror = finish;

      synth.speak(utter);
      activeCleanupTimer = setTimeout(finish, fallbackMs);
    } catch {
      finish();
    }
  };

  const speakSingle = (
    phase: Exclude<TaekwondoVoicePhase, null>,
    koText: string,
    enText: string,
    rate = 0.92,
    pitch = 1.0
  ) => {
    onPhaseChange?.(phase);
    speakPart(
      koreanVoice ? koText : enText,
      rate,
      pitch,
      () => {
        if (seqId === activeSequenceId) {
          onPhaseChange?.(null);
          onComplete?.();
        }
      },
      2000
    );
  };

  const speakTwoStep = (
    phase1: Exclude<TaekwondoVoicePhase, null>,
    ko1: string,
    en1: string,
    pauseMs: number,
    phase2: Exclude<TaekwondoVoicePhase, null>,
    ko2: string,
    en2: string
  ) => {
    onPhaseChange?.(phase1);
    speakPart(
      koreanVoice ? ko1 : en1,
      0.88,
      0.95,
      () => {
        if (seqId !== activeSequenceId) return;
        activeDelayTimer = setTimeout(() => {
          if (seqId !== activeSequenceId) return;
          onPhaseChange?.(phase2);
          speakPart(
            koreanVoice ? ko2 : en2,
            0.9,
            0.95,
            () => {
              if (seqId === activeSequenceId) {
                onPhaseChange?.(null);
                onComplete?.();
              }
            },
            2200
          );
        }, pauseMs);
      },
      1800
    );
  };

  switch (command) {
    case 'chooljeon':
      speakSingle('chooljeon', '출전', 'Chool juhn', 0.9, 1.0);
      return;

    case 'charyeot_kyeongrye':
      speakTwoStep('charyeot', '차렷', 'Chah ryuht', 700, 'kyeongrye', '경례', 'Kyung yay');
      return;

    case 'poomsae_joombi': {
      const joombiText = koreanVoice ? '준비' : 'Joom bee';
      const poomsaeSpokenText = options?.poomsaeName
        ? formatPoomsaeForVoice(options.poomsaeName, Boolean(koreanVoice))
        : '';

      const speakJoombi = () => {
        if (seqId !== activeSequenceId) return;
        onPhaseChange?.('joombi');
        speakPart(
          joombiText,
          0.88,
          0.95,
          () => {
            if (seqId === activeSequenceId) {
              onPhaseChange?.(null);
              onComplete?.();
            }
          },
          1800
        );
      };

      if (poomsaeSpokenText) {
        onPhaseChange?.('poomsae');
        speakPart(
          poomsaeSpokenText,
          0.92,
          1.0,
          () => {
            if (seqId !== activeSequenceId) return;
            activeDelayTimer = setTimeout(speakJoombi, 700);
          },
          2600
        );
      } else {
        speakJoombi();
      }
      return;
    }

    case 'shijak':
      speakSingle('shijak', '시작!', 'Shee jak!', 1.05, 1.05);
      return;

    case 'barro_shore':
      speakTwoStep('barro', '바로', 'Bah roh', 600, 'shore', '쉬어', 'Shor');
      return;

    case 'pyochul':
      speakSingle('pyochul', '표출', 'Pyo chool', 0.92, 1.0);
      return;

    case 'chung_seung':
      speakSingle('chung_seung', '청 승!', 'Chung sung!', 1.0, 1.05);
      return;

    case 'hong_seung':
      speakSingle('hong_seung', '홍 승!', 'Hong sung!', 1.0, 1.05);
      return;

    case 'taejang':
      speakSingle('taejang', '퇴장', 'Tay jahng', 0.9, 1.0);
      return;
  }
}
