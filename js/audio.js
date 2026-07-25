/* Web Audio engine: chiptune Korobeiniki sequencer + synthesized SFX.
   Everything is generated — no audio files needed. */
(function () {
  "use strict";

  // ----- Korobeiniki (the Tetris theme, a public-domain Russian folk song) --
  // Notes as [midiNote, lengthInEighths]; 0 = rest.
  const A1 = [ // first half of section A
    [76, 2], [71, 1], [72, 1], [74, 2], [72, 1], [71, 1],
    [69, 2], [69, 1], [72, 1], [76, 2], [74, 1], [72, 1],
    [71, 3], [72, 1], [74, 2], [76, 2],
    [72, 2], [69, 2], [69, 2], [0, 2],
  ];
  const A2 = [ // second half of section A
    [0, 1], [74, 2], [77, 1], [81, 2], [79, 1], [77, 1],
    [76, 3], [72, 1], [76, 2], [74, 1], [72, 1],
    [71, 2], [71, 1], [72, 1], [74, 2], [76, 2],
    [72, 2], [69, 2], [69, 2], [0, 2],
  ];
  const B = [ // section B (the slow, minor part)
    [76, 4], [72, 4], [74, 4], [71, 4],
    [72, 4], [69, 4], [68, 4], [71, 4],
    [76, 4], [72, 4], [74, 4], [71, 4],
    [72, 2], [76, 2], [81, 4], [80, 8],
  ];
  const MELODY = [].concat(A1, A2, A1, A2, B);

  // Bass roots per bar (8 eighths each), following the chords.
  const BASS_A = [40, 45, 47, 45, 38, 45, 47, 45]; // Em Am B7 Am Dm Am B7 Am
  const BASS_B = [45, 40, 45, 40, 45, 40, 44, 44]; // Am E  Am E  Am E  E   E
  const BASS = [].concat(BASS_A, BASS_A, BASS_B);
  const TOTAL_EIGHTHS = BASS.length * 8;

  const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.musicOn = false;
      this.bpm = 149;
      this._pos = 0;          // song position in eighth notes
      this._nextTime = 0;     // audio-clock time of the next eighth
      this._timer = null;
    }

    _ensure() {
      if (!this.ctx) {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.9;
        this.master.connect(this.ctx.destination);

        this.musicBus = this.ctx.createGain();
        this.musicBus.gain.value = 0.33;
        this.musicBus.connect(this.master);

        this.sfxBus = this.ctx.createGain();
        this.sfxBus.gain.value = 0.85;
        this.sfxBus.connect(this.master);

        // shared noise buffer for percussion / crash effects
        const len = this.ctx.sampleRate * 0.5;
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

        // NES-style pulse wave (25% duty cycle) — softer than a raw square
        this.pulse25 = this._makePulseWave(0.25);

        // subtle echo send for the melody, synced feel without mush
        this.echo = this.ctx.createDelay(1);
        this.echo.delayTime.value = 0.22;
        const echoFb = this.ctx.createGain();
        echoFb.gain.value = 0.22;
        const echoTone = this.ctx.createBiquadFilter();
        echoTone.type = "lowpass";
        echoTone.frequency.value = 2200;
        const echoOut = this.ctx.createGain();
        echoOut.gain.value = 0.16;
        this.echo.connect(echoTone).connect(echoFb).connect(this.echo);
        echoTone.connect(echoOut).connect(this.musicBus);
      }
      if (this.ctx.state === "suspended") this.ctx.resume();
    }

    _makePulseWave(duty) {
      // Fourier series of a pulse train with the given duty cycle
      const N = 32;
      const real = new Float32Array(N), imag = new Float32Array(N);
      for (let n = 1; n < N; n++) {
        real[n] = (2 / (n * Math.PI)) * Math.sin(2 * Math.PI * n * duty);
        imag[n] = (2 / (n * Math.PI)) * (1 - Math.cos(2 * Math.PI * n * duty));
      }
      return this.ctx.createPeriodicWave(real, imag);
    }

    setMuted(m) {
      this.muted = m;
      if (this.ctx) this.master.gain.value = m ? 0 : 0.9;
    }

    setLevel(level) { // music speeds up as the game does
      this.bpm = Math.min(190, 145 + (level - 1) * 3);
    }

    // ---------------- music sequencer ----------------
    startMusic() {
      this._ensure();
      if (this.musicOn) return;
      this.musicOn = true;
      this._pos = 0;
      this._nextTime = this.ctx.currentTime + 0.08;
      this._timer = setInterval(() => this._schedule(), 90);
    }

    stopMusic() {
      this.musicOn = false;
      if (this._timer) { clearInterval(this._timer); this._timer = null; }
    }

    _schedule() {
      const ahead = 0.28;
      while (this._nextTime < this.ctx.currentTime + ahead) {
        this._scheduleEighth(this._pos % TOTAL_EIGHTHS, this._nextTime);
        this._nextTime += 30 / this.bpm; // one eighth note
        this._pos++;
      }
    }

    _scheduleEighth(pos, t) {
      const eighthDur = 30 / this.bpm;

      // melody: find note starting at this eighth
      let acc = 0;
      for (const [midi, len] of MELODY) {
        if (acc === pos) {
          if (midi > 0) this._melodyNote(midiHz(midi), t, len * eighthDur);
          break;
        }
        acc += len;
        if (acc > pos) break;
      }

      // bass: alternating root octaves on every eighth
      const bar = Math.floor(pos / 8);
      const root = BASS[bar % BASS.length];
      const bassMidi = pos % 2 === 0 ? root : root + 12;
      this._bassNote(midiHz(bassMidi), t, eighthDur * 0.9);

      // hat on off-beats for drive
      if (pos % 2 === 1) this._hat(t);
    }

    _melodyNote(freq, t, dur) {
      const ctx = this.ctx;
      const d = Math.max(dur - 0.02, 0.05);
      const end = t + d + 0.1;

      // ADSR: fast attack, decay to a sustain shelf, gentle release
      const gain = ctx.createGain();
      const peak = 0.34, sustain = 0.22;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(peak, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(sustain, t + Math.min(0.09, d * 0.5));
      gain.gain.setValueAtTime(sustain, t + d * 0.75);
      gain.gain.exponentialRampToValueAtTime(0.001, t + d);

      // lowpass rounds off the buzzy top end; opens slightly with pitch
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(Math.min(freq * 7, 4200), t);
      filter.frequency.exponentialRampToValueAtTime(Math.min(freq * 3.5, 2600), t + d);
      filter.Q.value = 0.8;

      filter.connect(gain).connect(this.musicBus);
      gain.connect(this.echo);

      // delayed vibrato — only audible on held notes
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 5.5;
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.setValueAtTime(0, t);
      lfoDepth.gain.setValueAtTime(0, t + 0.13);
      lfoDepth.gain.linearRampToValueAtTime(freq * 0.006, t + 0.3);
      lfo.connect(lfoDepth);
      lfo.start(t);
      lfo.stop(end);

      // two detuned 25%-duty pulses for width
      for (const [detune, vol] of [[-4, 1], [4, 0.5]]) {
        const o = ctx.createOscillator();
        o.setPeriodicWave(this.pulse25);
        o.frequency.value = freq;
        o.detune.value = detune;
        lfoDepth.connect(o.frequency);
        const g = ctx.createGain();
        g.gain.value = vol;
        o.connect(g).connect(filter);
        o.start(t);
        o.stop(end);
      }
    }

    _bassNote(freq, t, dur) {
      const ctx = this.ctx;
      const o = ctx.createOscillator();
      o.type = "triangle";
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.4, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g).connect(this.musicBus);
      o.start(t);
      o.stop(t + dur + 0.05);
    }

    _hat(t) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const f = ctx.createBiquadFilter();
      f.type = "highpass";
      f.frequency.value = 8000;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.05, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
      src.connect(f).connect(g).connect(this.musicBus);
      src.start(t);
      src.stop(t + 0.05);
    }

    // ---------------- sound effects ----------------
    _blip(freq, dur, type, vol, slideTo) {
      this._ensure();
      const ctx = this.ctx, t = ctx.currentTime;
      const o = ctx.createOscillator();
      o.type = type || "square";
      o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g).connect(this.sfxBus);
      o.start(t);
      o.stop(t + dur + 0.05);
    }

    _noise(dur, vol, filterFreq) {
      this._ensure();
      const ctx = this.ctx, t = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = filterFreq || 1200;
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(f).connect(g).connect(this.sfxBus);
      src.start(t);
      src.stop(t + dur + 0.05);
    }

    _arp(freqs, step, dur, type, vol) {
      this._ensure();
      const ctx = this.ctx, t0 = ctx.currentTime;
      freqs.forEach((freq, i) => {
        const t = t0 + i * step;
        const o = ctx.createOscillator();
        o.type = type || "square";
        o.frequency.value = freq;
        const g = ctx.createGain();
        g.gain.setValueAtTime(vol, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        o.connect(g).connect(this.sfxBus);
        o.start(t);
        o.stop(t + dur + 0.05);
      });
    }

    move()     { this._blip(220, 0.04, "square", 0.10); }
    rotate()   { this._blip(440, 0.06, "square", 0.12, 560); }
    softDrop() { this._blip(160, 0.03, "square", 0.06); }
    hold()     { this._blip(330, 0.08, "triangle", 0.18, 500); }
    lock()     { this._blip(140, 0.06, "square", 0.16); this._noise(0.05, 0.12, 900); }
    hardDrop() { this._blip(100, 0.1, "square", 0.2, 60); this._noise(0.09, 0.22, 700); }
    clear(n) {
      if (n >= 4) {
        this._arp([523, 659, 784, 1047, 1319], 0.07, 0.28, "square", 0.2);
        this._noise(0.3, 0.15, 3500);
      } else {
        const base = [660, 784, 880][Math.min(n - 1, 2)];
        this._arp([base, base * 1.25, base * 1.5], 0.05, 0.16, "square", 0.16);
      }
    }
    tspin()        { this._arp([392, 523, 659, 880], 0.06, 0.22, "sawtooth", 0.12); }
    perfectClear() { this._arp([523, 659, 784, 1047, 1319, 1568, 2093], 0.08, 0.4, "triangle", 0.22); }
    levelUp()      { this._arp([440, 554, 659, 880], 0.09, 0.3, "square", 0.16); }
    gameOver() {
      this.stopMusic();
      this._arp([392, 370, 330, 294, 262, 220, 196, 165], 0.13, 0.3, "sawtooth", 0.14);
    }
  }

  window.AudioEngine = AudioEngine;
})();
