/**
 * TRACTOR — Procedural Web Audio Sound Engine
 * Zero external audio files. Generates crisp, tactile casino foley and dramatic musical stings:
 *  - Card hover tick, select snap, riffle shuffle cascade
 *  - Stock draw snap, soft felt slide, tray lock clink & unlock chime
 *  - Throw thump scaled by card count (single / pair / trips / run!)
 *  - Turn notification bell, sealed 3-second countdown ticks + heartbeat
 *  - TRACTOR! warm brass/chord sting, UNDERCUT! tension drop
 *  - 3D flip reveal arpeggio, Bonus sparkle, Comeback swell, Sudden Death gong, Victory fanfare
 */

class TractorAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.noiseBuffer = null;
    this.masterGain = null;
    this.volume = 0.72;
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime, 0.02);
    }
  }

  unlock() {
    if (!this.enabled) return null;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.enabled ? this.volume : 0;

        // Gentle compressor so stacked card deals + fanfare never clip
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -12;
        comp.ratio.value = 4;
        this.masterGain.connect(comp);
        comp.connect(this.ctx.destination);

        this.noiseBuffer = this._createNoiseBuffer(0.95);
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  _createNoiseBuffer(seconds) {
    const sampleRate = this.ctx.sampleRate;
    const len = Math.floor(sampleRate * seconds);
    const buffer = this.ctx.createBuffer(1, len, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  _noiseBurst({ duration = 0.06, filterFreq = 1800, filterType = 'bandpass', q = 1.6, gain = 0.16, offset = 0, endFreq = null, essential = true }) {
    const ctx = this.unlock();
    if (!ctx || !this.noiseBuffer) return;
    // Skip non-essential or queued cues while context is suspended/interrupted to avoid bursts on resume
    if (ctx.state !== 'running') return;
    const now = ctx.currentTime + offset;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, now);
    if (endFreq) filter.frequency.exponentialRampToValueAtTime(Math.max(80, endFreq), now + duration);
    filter.Q.value = q;

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + Math.min(0.008, duration * 0.2));
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(amp);
    amp.connect(this.masterGain);
    const maxOffset = Math.max(0, this.noiseBuffer.duration - duration - 0.02);
    const bufOffset = Math.min(maxOffset, Math.random() * 0.15);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      amp.disconnect();
    };
    src.start(now, bufOffset, duration + 0.01);
    void essential;
  }

  _tone({ freq = 440, endFreq = null, type = 'triangle', duration = 0.14, gain = 0.12, offset = 0, attack = 0.008 }) {
    const ctx = this.unlock();
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime + offset;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + attack);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(this.masterGain);
    osc.onended = () => {
      osc.disconnect();
      amp.disconnect();
    };
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  click() {
    this._tone({ freq: 520, endFreq: 380, type: 'sine', duration: 0.045, gain: 0.07 });
  }

  hover() {
    this._noiseBurst({ duration: 0.022, filterFreq: 3100 + Math.random() * 350, q: 2.5, gain: 0.04, essential: false });
  }

  select(up = true) {
    this._noiseBurst({ duration: 0.038, filterFreq: up ? 2700 : 1900, q: 2.0, gain: 0.09 });
    this._tone({ freq: up ? 660 : 480, endFreq: up ? 820 : 390, type: 'triangle', duration: 0.055, gain: 0.05 });
  }

  shuffle() {
    // Crisp riffle cascade
    for (let i = 0; i < 12; i++) {
      const t = i * 0.026 + Math.random() * 0.006;
      this._noiseBurst({
        duration: 0.035,
        filterFreq: 1800 + i * 110,
        endFreq: 900,
        q: 1.8,
        gain: 0.08 + (i % 3 === 0 ? 0.03 : 0),
        offset: t,
      });
    }
    // Final deck tap
    this._tone({ freq: 145, endFreq: 72, type: 'sine', duration: 0.09, gain: 0.16, offset: 0.36 });
  }

  dealCard(offset = 0, pitch = 1) {
    this._noiseBurst({ duration: 0.052, filterFreq: 2100 * pitch, endFreq: 850, q: 1.5, gain: 0.09, offset });
  }

  draw(fromTray = false) {
    if (fromTray) {
      this._noiseBurst({ duration: 0.065, filterFreq: 1650, endFreq: 2600, q: 1.4, gain: 0.14 });
      this._tone({ freq: 420, endFreq: 560, type: 'triangle', duration: 0.075, gain: 0.065 });
    } else {
      this._noiseBurst({ duration: 0.058, filterFreq: 2450, endFreq: 1100, q: 1.7, gain: 0.14 });
      this._tone({ freq: 310, endFreq: 220, type: 'sine', duration: 0.05, gain: 0.06 });
    }
  }

  throwCards(count = 1, throwType = 'single') {
    const heavy = Math.min(4, count);
    // Crisp card slap + felt thump
    this._noiseBurst({ duration: 0.07 + heavy * 0.015, filterFreq: 1600 + heavy * 180, endFreq: 600, q: 1.1, gain: 0.16 + heavy * 0.03 });
    this._tone({ freq: 135 - heavy * 10, endFreq: 58, type: 'sine', duration: 0.1 + heavy * 0.02, gain: 0.18 + heavy * 0.025 });

    // Multi-card cascade + subtle harmonic reward for sets & runs
    if (throwType === 'set' || throwType === 'run') {
      const notes = throwType === 'run' ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
      notes.slice(0, Math.min(notes.length, count + 1)).forEach((f, idx) => {
        this._tone({ freq: f, type: 'triangle', duration: 0.16, gain: 0.065, offset: 0.04 + idx * 0.042 });
      });
    }
  }

  lock() {
    this._tone({ freq: 920, endFreq: 640, type: 'square', duration: 0.04, gain: 0.045, offset: 0.05 });
    this._tone({ freq: 640, endFreq: 480, type: 'triangle', duration: 0.05, gain: 0.055, offset: 0.085 });
  }

  unlockTray() {
    this._tone({ freq: 587.33, type: 'sine', duration: 0.08, gain: 0.05 });
    this._tone({ freq: 880, type: 'sine', duration: 0.12, gain: 0.055, offset: 0.055 });
  }

  yourTurn() {
    this._tone({ freq: 523.25, type: 'sine', duration: 0.12, gain: 0.085 });
    this._tone({ freq: 659.25, type: 'sine', duration: 0.18, gain: 0.075, offset: 0.075 });
  }

  error() {
    this._tone({ freq: 210, endFreq: 165, type: 'sawtooth', duration: 0.09, gain: 0.065 });
    this._tone({ freq: 165, endFreq: 135, type: 'sawtooth', duration: 0.12, gain: 0.06, offset: 0.08 });
  }

  countdownTick(urgent = false) {
    this._tone({ freq: urgent ? 880 : 660, type: 'triangle', duration: 0.06, gain: urgent ? 0.11 : 0.075 });
    if (urgent) {
      this._tone({ freq: 96, endFreq: 55, type: 'sine', duration: 0.14, gain: 0.14 });
    }
  }

  callTractor() {
    // Dramatic golden chord sting
    const chord = [261.63, 329.63, 392.0, 523.25, 659.25];
    chord.forEach((f, idx) => {
      this._tone({ freq: f, type: idx < 2 ? 'sawtooth' : 'triangle', duration: 0.55, gain: idx < 2 ? 0.055 : 0.09, offset: idx * 0.025, attack: 0.015 });
    });
    this._noiseBurst({ duration: 0.18, filterFreq: 3500, endFreq: 900, q: 1.1, gain: 0.12 });
  }

  undercut() {
    // Heavy dramatic drop
    this._tone({ freq: 240, endFreq: 68, type: 'sawtooth', duration: 0.42, gain: 0.14 });
    this._tone({ freq: 226, endFreq: 62, type: 'sawtooth', duration: 0.48, gain: 0.11, offset: 0.04 });
    this._tone({ freq: 120, endFreq: 48, type: 'sine', duration: 0.45, gain: 0.22, offset: 0.02 });
  }

  flipReveal(index = 0) {
    this._noiseBurst({ duration: 0.048, filterFreq: 2600 + index * 120, endFreq: 1200, q: 1.9, gain: 0.09 });
    this._tone({ freq: 440 + index * 55, type: 'triangle', duration: 0.09, gain: 0.05 });
  }

  bonus() {
    [659.25, 783.99, 987.77, 1318.5].forEach((f, i) => {
      this._tone({ freq: f, type: 'sine', duration: 0.22, gain: 0.075, offset: i * 0.055 });
    });
  }

  comeback() {
    this._tone({ freq: 293.66, endFreq: 587.33, type: 'triangle', duration: 0.42, gain: 0.09 });
    this._tone({ freq: 440, type: 'sine', duration: 0.35, gain: 0.08, offset: 0.18 });
    this._tone({ freq: 587.33, type: 'sine', duration: 0.42, gain: 0.09, offset: 0.32 });
  }

  suddenDeath() {
    // Deep gong resonance
    this._tone({ freq: 110, endFreq: 98, type: 'sine', duration: 1.15, gain: 0.26, attack: 0.01 });
    this._tone({ freq: 165, endFreq: 152, type: 'triangle', duration: 0.9, gain: 0.12, offset: 0.01 });
    this._tone({ freq: 277, endFreq: 240, type: 'sawtooth', duration: 0.75, gain: 0.055, offset: 0.02 });
    this._noiseBurst({ duration: 0.55, filterFreq: 650, endFreq: 260, q: 0.9, gain: 0.12 });
  }

  victory() {
    const seq = [
      { f: 523.25, t: 0.0, d: 0.16 },
      { f: 659.25, t: 0.11, d: 0.16 },
      { f: 783.99, t: 0.22, d: 0.22 },
      { f: 1046.5, t: 0.36, d: 0.62 },
    ];
    for (const n of seq) {
      this._tone({ freq: n.f, type: 'triangle', duration: n.d, gain: 0.11, offset: n.t });
      this._tone({ freq: n.f * 0.5, type: 'sine', duration: n.d, gain: 0.08, offset: n.t });
    }
    this._tone({ freq: 1318.5, type: 'sine', duration: 0.55, gain: 0.07, offset: 0.4 });
  }

  eliminated() {
    this._tone({ freq: 196, endFreq: 98, type: 'triangle', duration: 0.4, gain: 0.15 });
    this._tone({ freq: 146.83, endFreq: 73.42, type: 'sawtooth', duration: 0.48, gain: 0.06, offset: 0.08 });
  }

  knock() {
    // Muffled wood/felt double-knock table etiquette
    this._tone({ freq: 120, endFreq: 58, type: 'sine', duration: 0.08, gain: 0.22, offset: 0 });
    this._noiseBurst({ duration: 0.035, filterFreq: 520, q: 2.2, gain: 0.12, offset: 0 });
    this._tone({ freq: 112, endFreq: 54, type: 'sine', duration: 0.085, gain: 0.24, offset: 0.14 });
    this._noiseBurst({ duration: 0.04, filterFreq: 480, q: 2.2, gain: 0.14, offset: 0.14 });
  }

  synergy() {
    // Subtle sparkle chime when a drawn stock card forms a new pair/set/run!
    this._tone({ freq: 783.99, type: 'sine', duration: 0.12, gain: 0.065 });
    this._tone({ freq: 1046.5, type: 'sine', duration: 0.18, gain: 0.07, offset: 0.055 });
  }

  rabbitPeek() {
    this._noiseBurst({ duration: 0.045, filterFreq: 2800, endFreq: 1400, q: 1.8, gain: 0.07 });
    this._tone({ freq: 659.25, type: 'triangle', duration: 0.11, gain: 0.05 });
  }
}

export const audio = new TractorAudio();
