let sharedAudioCtx: AudioContext | null = null;
let lastTonePlayedAtMs = 0;
const TONE_COOLDOWN_MS = 700;

function canPlayTone(): boolean {
  const now = Date.now();
  if (now - lastTonePlayedAtMs < TONE_COOLDOWN_MS) {
    return false;
  }
  lastTonePlayedAtMs = now;
  return true;
}

export function primeTasmeeAudio(): void {
  try {
    getAudioContext();
  } catch {
    // Ignore audio errors in headless or restricted contexts.
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") {
    return null;
  }
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) {
    return null;
  }
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * Plays a short, recognizable low buzz (185 Hz sawtooth through 520 Hz low-pass)
 * to notify the reciter immediately when a word is wrong.
 */
export function playTasmeeErrorBuzz(): void {
  try {
    if (!canPlayTone()) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(185, now);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(520, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.16, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.22);
  } catch {
    // Ignore audio errors in headless or restricted contexts.
  }
}

/**
 * Plays a gentle two-note amber chime (523 Hz -> 440 Hz) to notify the reciter
 * of a madd or minor vowel warning.
 */
export function playTasmeeWarningTone(): void {
  try {
    if (!canPlayTone()) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [
      { freq: 523.25, start: now, end: now + 0.09 },
      { freq: 440.0, start: now + 0.09, end: now + 0.18 },
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(note.freq, note.start);

      gain.gain.setValueAtTime(0.0001, note.start);
      gain.gain.exponentialRampToValueAtTime(0.12, note.start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, note.end);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(note.start);
      osc.stop(note.end + 0.01);
    }
  } catch {
    // Ignore audio errors in headless or restricted contexts.
  }
}
