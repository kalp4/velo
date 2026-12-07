import { SOUND_KEY } from './constants.js';

const HAPTIC_PATTERNS = {
  tick: 7,
  light: 8,
  soft: 11,
  success: [10, 35, 14],
  error: [14, 45, 14]
};

const DIGIT_FREQUENCIES = {
  '1': 523.25,
  '2': 587.33,
  '3': 659.25,
  '4': 783.99,
  '5': 880.0,
  '6': 1046.5,
  '7': 587.33,
  '8': 659.25,
  '9': 783.99,
  '0': 523.25,
  '.': 1174.66
};

let audioContext = null;
let masterBus = null;
let cachedNoiseBuffer = null;
let iosSwitchElement = null;
let soundEnabled = readInitialSoundPreference();

function readInitialSoundPreference() {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

function pulseIosSwitchElement() {
  if (typeof document === 'undefined') return;
  try {
    if (!iosSwitchElement) {
      const label = document.createElement('label');
      label.setAttribute('aria-hidden', 'true');
      Object.assign(label.style, {
        position: 'fixed',
        left: '-9999px',
        top: '-9999px',
        opacity: '0',
        pointerEvents: 'none'
      });

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.setAttribute('switch', '');
      checkbox.tabIndex = -1;

      label.appendChild(checkbox);
      document.body.appendChild(label);
      iosSwitchElement = label;
    }
    iosSwitchElement.click();
  } catch {
    // Ignore on browsers without HTML switch haptic support.
  }
}

export function triggerHaptic(pattern = 'light') {
  if (typeof window === 'undefined') return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(HAPTIC_PATTERNS[pattern] || 8);
      return;
    }
    if (!('ontouchstart' in window || navigator.maxTouchPoints > 0)) return;
    pulseIosSwitchElement();
    if (pattern === 'success' || pattern === 'error') {
      setTimeout(pulseIosSwitchElement, 55);
    }
  } catch {
    // Suppress hardware vibration errors on restricted devices.
  }
}

function getAudioEngine() {
  if (typeof window === 'undefined') return null;
  try {
    if (!audioContext || audioContext.state === 'closed') {
      audioContext = null;
      masterBus = null;
      cachedNoiseBuffer = null;
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return null;
      audioContext = new AudioCtor();

      // Master dynamics compressor prevents output clipping across mobile speakers.
      const compressor = audioContext.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-14, audioContext.currentTime);
      compressor.knee.setValueAtTime(18, audioContext.currentTime);
      compressor.ratio.setValueAtTime(4, audioContext.currentTime);
      compressor.attack.setValueAtTime(0.003, audioContext.currentTime);
      compressor.release.setValueAtTime(0.12, audioContext.currentTime);

      const masterGain = audioContext.createGain();
      masterGain.gain.setValueAtTime(0.855, audioContext.currentTime);
      compressor.connect(masterGain);
      masterGain.connect(audioContext.destination);
      masterBus = compressor;

      const sampleRate = audioContext.sampleRate;
      const frameCount = Math.floor(sampleRate * 0.25);
      cachedNoiseBuffer = audioContext.createBuffer(1, frameCount, sampleRate);
      const samples = cachedNoiseBuffer.getChannelData(0);
      for (let i = 0; i < frameCount; i++) samples[i] = Math.random() * 2 - 1;
    }

    if (audioContext.state === 'suspended' || audioContext.state === 'interrupted') {
      audioContext.resume().catch(() => {});
    }
    return { ctx: audioContext, out: masterBus, noise: cachedNoiseBuffer };
  } catch {
    return null;
  }
}

export function isSoundEnabled() {
  return soundEnabled;
}

export function setSoundEnabled(enabled) {
  soundEnabled = Boolean(enabled);
  try {
    localStorage.setItem(SOUND_KEY, soundEnabled ? 'on' : 'off');
  } catch {
    // Ignore restricted storage write environments.
  }
}

export function unlockAudio() {
  getAudioEngine();
}

function humanizeFrequency(freq, tolerance = 0.012) {
  return freq * (1 + (Math.random() * 2 - 1) * tolerance);
}

function scheduleTone(
  engine,
  { freqStart, freqEnd = freqStart, duration = 0.08, delay = 0, volume = 0.12, type = 'sine', attack = 0.004, lowpassFreq = null }
) {
  const { ctx, out } = engine;
  const start = ctx.currentTime + delay;
  const end = start + duration;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, freqStart), start);
  if (freqEnd !== freqStart) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), end);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(volume, start + Math.min(attack, duration * 0.3));
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  let filter = null;
  if (lowpassFreq) {
    filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(lowpassFreq, start);
    osc.connect(filter);
    filter.connect(gain);
  } else {
    osc.connect(gain);
  }

  gain.connect(out);
  osc.onended = () => {
    try {
      osc.disconnect();
      if (filter) filter.disconnect();
      gain.disconnect();
    } catch {}
  };
  osc.start(start);
  osc.stop(end + 0.02);
}

function scheduleNoiseTransient(
  engine,
  { duration = 0.012, delay = 0, volume = 0.08, filterType = 'bandpass', freqStart = 2000, freqEnd = freqStart, q = 1.6 }
) {
  const { ctx, out, noise } = engine;
  if (!noise) return;

  const start = ctx.currentTime + delay;
  const end = start + duration;
  const source = ctx.createBufferSource();
  source.buffer = noise;

  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.Q.setValueAtTime(q, start);
  filter.frequency.setValueAtTime(Math.max(40, freqStart), start);
  if (freqEnd !== freqStart) filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), end);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(volume, start + Math.min(0.002, duration * 0.2));
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(out);
  source.onended = () => {
    try {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    } catch {}
  };
  source.start(start);
  source.stop(end + 0.015);
}

function withAudio(hapticStyle, synthesize) {
  if (hapticStyle) triggerHaptic(hapticStyle);
  if (!soundEnabled) return;
  const engine = getAudioEngine();
  if (!engine || engine.ctx.state !== 'running') return;
  try {
    synthesize(engine);
  } catch {
    // Ignore transient Web Audio synthesis errors.
  }
}

export function playKeyTap(digit = '0') {
  withAudio(null, (engine) => {
    const key = String(digit);
    const isDecimal = key === '.';
    const pitch = humanizeFrequency(DIGIT_FREQUENCIES[key] || 523.25, 0.014);

    // Crisp micro-switch click transient for snappy tactile bite
    scheduleNoiseTransient(engine, {
      duration: 0.0045,
      volume: isDecimal ? 0.06 : 0.065,
      freqStart: humanizeFrequency(isDecimal ? 3900 : 3400, 0.07),
      q: 1.9
    });

    // Bouncy melodic marimba/pop voice (star of the tap)
    scheduleTone(engine, {
      freqStart: pitch * 1.045,
      freqEnd: pitch * 0.992,
      duration: isDecimal ? 0.044 : 0.052,
      volume: isDecimal ? 0.115 : 0.128,
      type: 'sine',
      attack: 0.0015
    });

    // Subtle glassy harmonic shimmer so keys feel lively and fun
    scheduleTone(engine, {
      freqStart: pitch * 2,
      freqEnd: pitch * 1.97,
      duration: 0.024,
      volume: isDecimal ? 0.032 : 0.025,
      type: 'sine',
      attack: 0.001
    });

    // Light warm grounding body (kept subtle to balance crisp highs without heavy bass)
    if (!isDecimal) {
      scheduleTone(engine, {
        freqStart: humanizeFrequency(245, 0.04),
        freqEnd: 145,
        duration: 0.022,
        volume: 0.055,
        attack: 0.0015
      });
    }
  });
}

export function playKeyDelete() {
  withAudio(null, (engine) => {
    scheduleNoiseTransient(engine, { duration: 0.006, volume: 0.05, freqStart: 2200, freqEnd: 1200, q: 1.5 });
    scheduleTone(engine, {
      freqStart: humanizeFrequency(520, 0.03),
      freqEnd: 295,
      duration: 0.044,
      volume: 0.11,
      type: 'sine',
      attack: 0.002
    });
    scheduleTone(engine, { freqStart: 230, freqEnd: 145, duration: 0.028, volume: 0.045, attack: 0.002 });
  });
}

export function playQuickChip() {
  withAudio(null, (engine) => {
    scheduleNoiseTransient(engine, { duration: 0.0035, volume: 0.042, filterType: 'highpass', freqStart: 3600, q: 0.9 });
    scheduleTone(engine, {
      freqStart: humanizeFrequency(510, 0.045),
      freqEnd: humanizeFrequency(960, 0.045),
      duration: 0.042,
      volume: 0.12,
      type: 'sine',
      attack: 0.0025
    });
    scheduleTone(engine, {
      freqStart: humanizeFrequency(1360, 0.04),
      freqEnd: 1520,
      duration: 0.026,
      delay: 0.008,
      volume: 0.024,
      type: 'sine',
      attack: 0.002
    });
    scheduleTone(engine, { freqStart: 280, freqEnd: 210, duration: 0.018, volume: 0.032, attack: 0.0015 });
  });
}

export function playTabSwitch() {
  withAudio('tick', (engine) => {
    scheduleNoiseTransient(engine, { duration: 0.004, volume: 0.06, freqStart: humanizeFrequency(2900, 0.05), q: 2.0 });
    scheduleTone(engine, {
      freqStart: humanizeFrequency(450, 0.025),
      freqEnd: humanizeFrequency(740, 0.025),
      duration: 0.036,
      volume: 0.105,
      type: 'triangle',
      attack: 0.002,
      lowpassFreq: 3200
    });
    scheduleTone(engine, { freqStart: 250, freqEnd: 175, duration: 0.022, volume: 0.04, attack: 0.002 });
  });
}

export function playSurprise() {
  withAudio('tick', (engine) => {
    const notes = [587.33, 783.99, 1046.5];
    notes.forEach((baseFreq, idx) => {
      const freq = humanizeFrequency(baseFreq, 0.018);
      const delay = idx * 0.028;
      scheduleTone(engine, {
        freqStart: freq * 0.96,
        freqEnd: freq * 1.01,
        duration: 0.065 + idx * 0.02,
        delay,
        volume: 0.095,
        type: 'sine',
        attack: 0.002
      });
      scheduleTone(engine, {
        freqStart: freq * 2,
        duration: 0.04,
        delay,
        volume: 0.024,
        type: 'sine',
        attack: 0.0015
      });
    });
  });
}

export function playSuccess(kind = 'expense') {
  withAudio('success', (engine) => {
    if (kind === 'income') {
      [523.25, 659.25, 783.99, 987.77, 1174.66].forEach((freq, idx) => {
        const delay = idx * 0.038;
        scheduleTone(engine, { freqStart: freq, duration: 0.22 + idx * 0.025, delay, volume: 0.1, type: 'triangle', lowpassFreq: 4200 });
        scheduleTone(engine, { freqStart: freq * 2, duration: 0.13, delay, volume: 0.028, attack: 0.003 });
      });
      scheduleTone(engine, { freqStart: 261.63, duration: 0.18, volume: 0.055, attack: 0.008 });
      return;
    }

    if (kind === 'transfer') {
      scheduleNoiseTransient(engine, { duration: 0.095, volume: 0.055, freqStart: 750, freqEnd: 2400, q: 1.5 });
      scheduleTone(engine, { freqStart: 493.88, freqEnd: 739.99, duration: 0.08, delay: 0.018, volume: 0.1, attack: 0.004 });
      scheduleTone(engine, { freqStart: 987.77, duration: 0.17, delay: 0.075, volume: 0.11, type: 'triangle', attack: 0.003, lowpassFreq: 3600 });
      scheduleTone(engine, { freqStart: 1975.53, duration: 0.11, delay: 0.075, volume: 0.03 });
      return;
    }

    if (kind === 'save') {
      scheduleNoiseTransient(engine, { duration: 0.0035, volume: 0.045, filterType: 'highpass', freqStart: 3200 });
      scheduleTone(engine, { freqStart: 739.99, duration: 0.11, volume: 0.1, attack: 0.0025 });
      scheduleTone(engine, { freqStart: 987.77, duration: 0.19, delay: 0.052, volume: 0.115, attack: 0.0025 });
      scheduleTone(engine, { freqStart: 1975.53, duration: 0.13, delay: 0.054, volume: 0.03, attack: 0.002 });
      return;
    }

    scheduleNoiseTransient(engine, { duration: 0.005, volume: 0.055, freqStart: 3200, q: 2.0 });
    scheduleTone(engine, { freqStart: 280, freqEnd: 165, duration: 0.028, volume: 0.055, attack: 0.002 });
    scheduleTone(engine, { freqStart: 987.77, duration: 0.095, delay: 0.012, volume: 0.105, type: 'triangle', attack: 0.002, lowpassFreq: 4200 });
    scheduleTone(engine, { freqStart: 1318.51, duration: 0.21, delay: 0.062, volume: 0.115, attack: 0.002 });
    scheduleTone(engine, { freqStart: 2637.02, duration: 0.15, delay: 0.064, volume: 0.032, attack: 0.002 });
  });
}

export function playDelete() {
  withAudio('soft', (engine) => {
    scheduleNoiseTransient(engine, { duration: 0.022, volume: 0.055, freqStart: 1850, freqEnd: 780, q: 1.3 });
    scheduleTone(engine, { freqStart: 540, freqEnd: 240, duration: 0.078, volume: 0.11, type: 'triangle', attack: 0.003, lowpassFreq: 2400 });
    scheduleTone(engine, { freqStart: 225, freqEnd: 140, duration: 0.045, volume: 0.045, attack: 0.003 });
  });
}

export function playUndo() {
  withAudio('light', (engine) => {
    scheduleTone(engine, { freqStart: 392, freqEnd: 659.25, duration: 0.055, volume: 0.105, attack: 0.0025 });
    scheduleTone(engine, { freqStart: 659.25, freqEnd: 987.77, duration: 0.085, delay: 0.048, volume: 0.105, type: 'triangle', attack: 0.0025, lowpassFreq: 3200 });
    scheduleTone(engine, { freqStart: 1567.98, duration: 0.05, delay: 0.05, volume: 0.024, attack: 0.002 });
  });
}

export function playError() {
  withAudio('error', (engine) => {
    scheduleNoiseTransient(engine, { duration: 0.005, volume: 0.035, freqStart: 1400, q: 1.4 });
    scheduleTone(engine, { freqStart: 320, freqEnd: 230, duration: 0.055, volume: 0.105, type: 'triangle', attack: 0.002, lowpassFreq: 1650 });
    scheduleTone(engine, { freqStart: 255, freqEnd: 175, duration: 0.075, delay: 0.072, volume: 0.11, type: 'triangle', attack: 0.002, lowpassFreq: 1500 });
  });
}

export function playModalOpen() {
  withAudio(null, (engine) => {
    scheduleNoiseTransient(engine, { duration: 0.035, volume: 0.035, freqStart: 900, freqEnd: 2200, q: 1.0 });
    scheduleTone(engine, { freqStart: 440, freqEnd: 680, duration: 0.055, volume: 0.075, attack: 0.004 });
  });
}

export function playCopy() {
  withAudio('tick', (engine) => {
    scheduleNoiseTransient(engine, { duration: 0.004, volume: 0.05, filterType: 'highpass', freqStart: 3000 });
    scheduleTone(engine, { freqStart: 987.77, duration: 0.032, volume: 0.085, attack: 0.002 });
    scheduleTone(engine, { freqStart: 1479.98, duration: 0.06, delay: 0.038, volume: 0.095, attack: 0.002 });
  });
}