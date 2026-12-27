import type { GameSoundEvent } from "../types";

export interface SoundEngine {
  play(event: GameSoundEvent | "oo" | "ee"): void;
  isMuted(): boolean;
  setMuted(muted: boolean): void;
  /**
   * Creates and wakes the audio context. Call it from a click or tap (such as Start or the sound toggle) so browsers
   * that only allow audio after a gesture let later game sounds through. Does nothing while muted or unsupported.
   */
  unlock(): void;
  dispose(): void;
}

interface Tone {
  /** Seconds after the sound starts. */
  at: number;
  freq: number;
  /** Sweeps the pitch to this frequency over the tone. */
  freqTo?: number;
  dur: number;
  type: OscillatorType;
  gain: number;
}

const MASTER_GAIN = 0.4;
const SILENT = 0.0001;
const ATTACK_SEC = 0.012;

/** Notes from the C major scale, so every sequence sounds happy together. */
const NOTE = { C5: 523.25, E5: 659.25, G5: 783.99, C6: 1046.5, E6: 1318.5, G6: 1568, C7: 2093 } as const;

const SOUNDS: Record<GameSoundEvent | "oo" | "ee", readonly Tone[]> = {
  oo: [{ at: 0, freq: NOTE.C5, dur: 0.32, type: "sine", gain: 0.46 }],
  ee: [{ at: 0, freq: NOTE.G5, dur: 0.28, type: "triangle", gain: 0.38 }],
  rep: [
    { at: 0, freq: NOTE.G5, dur: 0.1, type: "triangle", gain: 0.5 },
    { at: 0.07, freq: NOTE.C6, dur: 0.16, type: "triangle", gain: 0.5 },
  ],
  pop: [{ at: 0, freq: 420, freqTo: 1100, dur: 0.1, type: "sine", gain: 0.6 }],
  jump: [{ at: 0, freq: 260, freqTo: 640, dur: 0.22, type: "sine", gain: 0.6 }],
  star: [
    { at: 0, freq: NOTE.E6, dur: 0.12, type: "triangle", gain: 0.4 },
    { at: 0.07, freq: NOTE.G6, dur: 0.14, type: "triangle", gain: 0.4 },
    { at: 0.14, freq: NOTE.C7, dur: 0.22, type: "triangle", gain: 0.4 },
  ],
  combo: [
    { at: 0, freq: NOTE.C5, dur: 0.12, type: "triangle", gain: 0.5 },
    { at: 0.08, freq: NOTE.E5, dur: 0.12, type: "triangle", gain: 0.5 },
    { at: 0.16, freq: NOTE.G5, dur: 0.12, type: "triangle", gain: 0.5 },
    { at: 0.24, freq: NOTE.C6, dur: 0.3, type: "triangle", gain: 0.55 },
  ],
  bonk: [
    { at: 0, freq: 220, freqTo: 110, dur: 0.2, type: "sine", gain: 0.6 },
    { at: 0, freq: 330, freqTo: 165, dur: 0.12, type: "triangle", gain: 0.2 },
  ],
  complete: [
    { at: 0, freq: NOTE.C5, dur: 0.16, type: "triangle", gain: 0.5 },
    { at: 0.14, freq: NOTE.E5, dur: 0.16, type: "triangle", gain: 0.5 },
    { at: 0.28, freq: NOTE.G5, dur: 0.16, type: "triangle", gain: 0.5 },
    { at: 0.42, freq: NOTE.C6, dur: 0.5, type: "triangle", gain: 0.55 },
    { at: 0.42, freq: NOTE.E5, dur: 0.5, type: "sine", gain: 0.3 },
    { at: 0.42, freq: NOTE.G5, dur: 0.5, type: "sine", gain: 0.3 },
  ],
  warning: [
    { at: 0, freq: 440, dur: 0.13, type: "sine", gain: 0.36 },
    { at: 0.14, freq: 370, dur: 0.16, type: "sine", gain: 0.34 },
  ],
};

/** Where the Play stage remembers that the player turned the sound off, so every later round starts quiet too. */
export const PLAY_MUTED_STORAGE_KEY = "walkwise_play_muted_v1";

/** The remembered mute choice. Blocked or missing storage simply means sound on. */
export function readMutedPreference(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(PLAY_MUTED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

/** Remembers the mute choice on this device. Storage that is full or blocked is ignored: the toggle still works. */
export function writeMutedPreference(muted: boolean): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(PLAY_MUTED_STORAGE_KEY, muted ? "true" : "false");
  } catch {
    // Private browsing or a full disk: the choice just lasts for this visit.
  }
}

type AudioContextConstructor = new () => AudioContext;

function findAudioContextConstructor(): AudioContextConstructor | null {
  const scope = globalThis as { AudioContext?: AudioContextConstructor; webkitAudioContext?: AudioContextConstructor };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

/**
 * Game sounds made from Web Audio oscillators, so no audio files are downloaded. The audio context is only created
 * when a sound is first played (or `unlock()` is called) while unmuted, and every call is safe where Web Audio is
 * missing or blocked: it just stays silent.
 */
export function createSoundEngine(): SoundEngine {
  let muted = false;
  let disposed = false;
  let unsupported = false;
  let context: AudioContext | null = null;
  let master: GainNode | null = null;

  const ensureContext = (): AudioContext | null => {
    if (disposed || unsupported) return null;
    if (context) return context;
    const Constructor = findAudioContextConstructor();
    if (!Constructor) {
      unsupported = true;
      return null;
    }
    try {
      context = new Constructor();
      master = context.createGain();
      master.gain.value = muted ? 0 : MASTER_GAIN;
      master.connect(context.destination);
    } catch {
      unsupported = true;
      context = null;
      master = null;
    }
    return context;
  };

  const wake = (audio: AudioContext): void => {
    if (audio.state !== "suspended") return;
    try {
      void Promise.resolve(audio.resume()).catch(() => undefined);
    } catch {
      // Still blocked: the next user gesture will get another chance.
    }
  };

  const playTone = (audio: AudioContext, output: GainNode, tone: Tone): void => {
    const start = audio.currentTime + tone.at;
    const end = start + tone.dur;
    const oscillator = audio.createOscillator();
    const envelope = audio.createGain();

    oscillator.type = tone.type;
    oscillator.frequency.setValueAtTime(tone.freq, start);
    if (tone.freqTo) oscillator.frequency.exponentialRampToValueAtTime(tone.freqTo, end);
    envelope.gain.setValueAtTime(SILENT, start);
    envelope.gain.exponentialRampToValueAtTime(tone.gain, start + ATTACK_SEC);
    envelope.gain.exponentialRampToValueAtTime(SILENT, end);

    oscillator.connect(envelope);
    envelope.connect(output);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
    oscillator.start(start);
    oscillator.stop(end + 0.02);
  };

  return {
    play(event) {
      if (muted || disposed) return;
      try {
        const audio = ensureContext();
        if (!audio || !master) return;
        wake(audio);
        for (const tone of SOUNDS[event]) playTone(audio, master, tone);
      } catch {
        // A sound that fails to play must never interrupt the game.
      }
    },
    isMuted: () => muted,
    setMuted(next) {
      muted = next;
      // Also silences a sound that is already playing.
      if (master) master.gain.value = next ? 0 : MASTER_GAIN;
    },
    unlock() {
      if (muted || disposed) return;
      try {
        const audio = ensureContext();
        if (audio) wake(audio);
      } catch {
        // Audio is optional.
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const audio = context;
      context = null;
      master = null;
      if (!audio) return;
      try {
        void Promise.resolve(audio.close()).catch(() => undefined);
      } catch {
        // Already closed.
      }
    },
  };
}
