// Âm thanh phố: tiếng ù nền (nhiễu nâu lọc thấp) + còi xe thưa, to nhỏ theo lượng xe.
export class CityAudio {
  constructor() { this.ctx = null; this.on = false; this.level = 0.3; }

  start() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return false;
      this.ctx = new Ctx();
      const sr = this.ctx.sampleRate, len = sr * 4;
      const buf = this.ctx.createBuffer(1, len, sr);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2; }
      this.noise = this.ctx.createBufferSource();
      this.noise.buffer = buf; this.noise.loop = true;
      this.lp = this.ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 700;
      this.gain = this.ctx.createGain(); this.gain.gain.value = 0;
      this.noise.connect(this.lp).connect(this.gain).connect(this.ctx.destination);
      this.noise.start();
    }
    this.ctx.resume();
    this.on = true;
    this.apply();
    this._loop();
    return true;
  }

  stop() {
    this.on = false;
    if (this.gain) this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2);
    clearTimeout(this.timer);
  }

  setLevel(v) { this.level = Math.max(0, Math.min(1, v)); this.apply(); }
  apply() {
    if (!this.ctx || !this.on) return;
    this.gain.gain.setTargetAtTime(0.05 + 0.3 * this.level, this.ctx.currentTime, 0.4);
    this.lp.frequency.setTargetAtTime(380 + 900 * this.level, this.ctx.currentTime, 0.4);
  }

  _loop() {
    clearTimeout(this.timer);
    if (!this.on) return;
    const wait = 600 + Math.random() * (5000 - 4200 * this.level);
    this.timer = setTimeout(() => { if (Math.random() < 0.3 + this.level * 0.6) this._honk(); this._loop(); }, wait);
  }

  _honk() {
    const t = this.ctx.currentTime;
    const f = [330, 392, 440, 523][Math.floor(Math.random() * 4)];
    const reps = Math.random() < 0.4 ? 2 : 1;
    for (let k = 0; k < reps; k++) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain(), bp = this.ctx.createBiquadFilter();
      o.type = 'square'; o.frequency.value = f; bp.type = 'bandpass'; bp.frequency.value = f * 2; bp.Q.value = 2;
      const t0 = t + k * 0.22, vol = 0.025 + 0.03 * Math.random();
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + 0.02); g.gain.setValueAtTime(vol, t0 + 0.13); g.gain.linearRampToValueAtTime(0, t0 + 0.17);
      o.connect(bp).connect(g).connect(this.ctx.destination);
      o.start(t0); o.stop(t0 + 0.2);
    }
  }
}
