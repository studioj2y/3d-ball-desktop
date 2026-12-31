/**
 * 纯 Web Audio API 程序化治愈音景引擎
 * 三路独立可控：sfx (建造与玩具音)、ambient (海浪/雨声白噪音)、music (随机八音盒旋律)
 */

const PENTA_FREQS = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99];
const MUSIC_NOTES = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
const _AE_SEAGULL_COOLDOWN_SEC = 1.2;
const _AE_FIREFLY_COOLDOWN_SEC = 0.8;
const _AE_FIREFLY_NOTES = [1046.5, 1174.66, 1318.51, 1567.98, 1760.0];
const _AE_LIMITER_CURVE_LEN = 1025;
const _AE_LIMITER_CEILING = 0.855;

export const AUDIO_FOOTSTEP_SURFACES = {
  grass: { bedHz: 1100, bedQ: 0.6, modes: [700, 1300], lpHz: 1700, knock: 0, gain: 0.9 },
  path: { bedHz: 1400, bedQ: 0.6, modes: [900, 1700], lpHz: 2100, knock: 0, gain: 1.0 },
  wood: { bedHz: 800, bedQ: 0.7, modes: [420, 950], lpHz: 1600, knock: 0.5, gain: 1.0 },
  water: { bedHz: 900, bedQ: 0.6, modes: [650, 1300], lpHz: 1700, knock: 0, gain: 0.6 },
};

export function computeSpatialAttenuation(distance, falloff = 9) {
  const d = Number.isFinite(distance) && distance > 0 ? distance : 0;
  const f = Number.isFinite(falloff) && falloff > 0 ? falloff : 9;
  const ratio = d / f;
  const rawGain = 1 / (1 + Math.pow(ratio, 4));
  const audible = rawGain >= 0.03;
  const gain = audible ? rawGain : 0;
  const air = Math.min(1, d / (2 * f));
  return { gain, air, audible };
}

export function pickFootstepSurface(tile) {
  if (!tile) return 'water';
  if (tile.road && (Number(tile.level) || 0) === 0) return 'wood';
  if (tile.road) return 'path';
  if ((Number(tile.level) || 0) >= 1) return 'grass';
  return 'water';
}

export function computeSoftKneeSample(x, knee = 0.6) {
  if (!Number.isFinite(x)) return 0;
  const k = Math.max(0.1, Math.min(0.95, Number.isFinite(knee) ? knee : 0.6));
  const ax = Math.abs(x);
  if (ax <= k) return x;
  const y = k + (1 - k) * Math.tanh((ax - k) / (1 - k));
  return x < 0 ? -y : y;
}

export function computeFootstepPitchFactor(foot = 0, seed = 0) {
  const f = Number.isFinite(foot) ? Math.trunc(foot) : 0;
  const s = Number.isFinite(seed) ? Math.trunc(seed) : 0;
  let h = (Math.imul(f ^ 0x9e3779b9, 2654435761) ^ Math.imul(s + 1, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  const u = (h / 4294967295) * 2 - 1;
  const baseSt = (f & 1) === 0 ? -0.5 : 0.5;
  const st = baseSt + u * 1.2;
  return Math.max(0.85, Math.min(1.15, Math.pow(2, st / 12)));
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.sfxGain = null;
    this.sfxBus = null;
    this.sfxLimiter = null;
    this.ambientGain = null;
    this.musicGain = null;
    this._activeSfxVoices = 0;
    this.maxSfxVoices = 10;
    this._sfxVoiceEpoch = 0;

    this.settings = {
      sfxEnabled: true,
      ambientEnabled: true,
      musicEnabled: true,
      sfxVol: 0.72,
      ambientVol: 0.38,
      musicVol: 0.36,
      bgmV2Migrated: true,
    };

    this.noiseBuffer = null;
    this.ambientSource = null;
    this.ambientFilter = null;
    this.ambientLfo = null;

    this.timeMode = 'day';
    this.tunnelMuffle = 0;
    this.bgmFilter = null;
    this.bgmBuffers = {};
    this.bgmLoading = {};
    this.bgmActive = null;
    this._bgmRequestId = 0;
    this._bgmTargetMode = null;
    this._bgmFallbackActive = false;
    this._disposed = false;

    this.buildStep = 0;
    this.lastBuildTime = 0;
    this.lastBellAt = 0;
    this._lastSeagullAt = -Infinity;
    this._lastFireflyAt = -Infinity;
    this.musicTimer = null;
    this.weatherMode = 'sakura';
  }

  unlock() {
    this._disposed = false;
    const isFirstInit = !this.ctx;
    if (isFirstInit) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.85;
      this.masterGain.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.connect(this.masterGain);

      this.sfxBus = this.ctx.createGain();
      if (typeof this.ctx.createWaveShaper === 'function') {
        this.sfxLimiter = this.ctx.createWaveShaper();
        const curve = new Float32Array(_AE_LIMITER_CURVE_LEN);
        for (let i = 0; i < _AE_LIMITER_CURVE_LEN; i++) {
          const x = (i / (_AE_LIMITER_CURVE_LEN - 1)) * 2 - 1;
          curve[i] = computeSoftKneeSample(x, 0.6) * _AE_LIMITER_CEILING;
        }
        this.sfxLimiter.curve = curve;
        this.sfxLimiter.oversample = 'none';
        this.sfxBus.connect(this.sfxLimiter);
        this.sfxLimiter.connect(this.sfxGain);
      } else {
        this.sfxLimiter = null;
        this.sfxBus.connect(this.sfxGain);
      }

      this.ambientGain = this.ctx.createGain();
      this.ambientGain.connect(this.masterGain);

      this.musicGain = this.ctx.createGain();
      this.musicGain.connect(this.masterGain);

      this.bgmFilter = this.ctx.createBiquadFilter();
      this.bgmFilter.type = 'lowpass';
      this.bgmFilter.frequency.value = 18000;
      this.bgmFilter.Q.value = 0.7;
      this.bgmFilter.connect(this.musicGain);

      this.createNoiseBuffer();
      this.startAmbientLoop();
      this.applySettings();
      this.setTunnelMuffle(this.tunnelMuffle);
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this.settings.musicEnabled && !this.bgmActive && !this._bgmFallbackActive) {
      this._switchBgmTrack(this.timeMode, 0.9);
    }
  }

  applySettings() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.sfxGain.gain.setTargetAtTime(this.settings.sfxEnabled ? this.settings.sfxVol : 0, now, 0.05);
    this.ambientGain.gain.setTargetAtTime(this.settings.ambientEnabled ? this.settings.ambientVol : 0, now, 0.25);
    this.musicGain.gain.setTargetAtTime(this.settings.musicEnabled ? this.settings.musicVol : 0, now, 0.25);
  }

  setSetting(key, val, opts = {}) {
    this.settings[key] = val;
    if (opts?.silent) {
      if (this.ctx) {
        this.applySettings();
        if (key === 'musicEnabled') {
          if (val) {
            this._switchBgmTrack(this.timeMode, 0.8);
          } else {
            this._stopBgmTrack(0.35);
          }
        }
      }
      return;
    }
    this.unlock();
    this.applySettings();
    if (key === 'musicEnabled') {
      if (val) {
        this._switchBgmTrack(this.timeMode, 0.8);
      } else {
        this._stopBgmTrack(0.35);
      }
    }
  }

  createNoiseBuffer() {
    const sr = this.ctx.sampleRate;
    const len = sr * 3;
    const buf = this.ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    let b0 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      // 柔和粉红/棕红噪音近似，听感更温润
      b0 = (b0 + 0.03 * white) / 1.03;
      data[i] = b0 * 3.2;
    }
    this.noiseBuffer = buf;
  }

  startAmbientLoop() {
    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 480;

    // 慢速海浪潮汐呼吸 LFO
    const waveGain = this.ctx.createGain();
    waveGain.gain.value = 0.25;

    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.14; // ~7秒一次温柔海浪
    const lfoAmp = this.ctx.createGain();
    lfoAmp.gain.value = 180;
    lfo.connect(lfoAmp);
    lfoAmp.connect(filter.frequency);
    lfo.start();

    src.connect(filter);
    filter.connect(waveGain);
    waveGain.connect(this.ambientGain);
    src.start();

    this.ambientSource = src;
    this.ambientFilter = filter;
    this.ambientLfo = lfo;
  }

  setWeather(weatherMode) {
    this.weatherMode = weatherMode;
    if (!this.ctx || !this.ambientFilter) return;
    const now = this.ctx.currentTime;
    // 雨天时提高丝丝细雨高频，晴/雪保持深沉海浪声
    const freq = weatherMode === 'rain' ? 1450 : 480;
    this.ambientFilter.frequency.setTargetAtTime(freq, now, 0.4);
  }

  _normalizeBgmMode(mode) {
    return mode === 'sunset' || mode === 'night' ? mode : 'day';
  }

  _base64ToArrayBuffer(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes.buffer;
  }

  async _loadBgmBuffer(mode) {
    const key = this._normalizeBgmMode(mode);
    if (this.bgmBuffers[key]) return this.bgmBuffers[key];
    if (this.bgmLoading[key]) return this.bgmLoading[key];
    if (!this.ctx) return null;

    const task = (async () => {
      try {
        // 先让出当前交互帧，避免首次点击/切昼夜时同步 Base64 解码阻塞主线程
        await new Promise(r => setTimeout(r, 0));
        if (!this.ctx || this._disposed) return null;
        let ab = null;
        const embedded = typeof window !== 'undefined' ? window.__SHIOOTO_BGM_DATA__ : null;
        if (embedded && typeof embedded[key] === 'string' && embedded[key].length > 0) {
          if (typeof fetch === 'function') {
            try {
              const res = await fetch(`data:audio/mp4;base64,${embedded[key]}`);
              if (res.ok) ab = await res.arrayBuffer();
            } catch {
              ab = null;
            }
          }
          if (!ab) {
            ab = this._base64ToArrayBuffer(embedded[key]);
          }
        } else if (typeof fetch === 'function') {
          const res = await fetch(`./assets/bgm/${key}.m4a`);
          if (res.ok) ab = await res.arrayBuffer();
        }
        if (!ab || !this.ctx || this._disposed) return null;
        const decoded = await this.ctx.decodeAudioData(ab);
        this.bgmBuffers[key] = decoded;
        return decoded;
      } catch {
        return null;
      } finally {
        delete this.bgmLoading[key];
      }
    })();

    this.bgmLoading[key] = task;
    return task;
  }

  _fadeOutAndReleaseTrack(entry, fadeSec = 0.6) {
    if (!entry || !this.ctx) return;
    const now = this.ctx.currentTime;
    const g = entry.gain?.gain;
    if (g) {
      try {
        const curVal = Math.max(0.0001, g.value);
        g.cancelScheduledValues(now);
        g.setValueAtTime(curVal, now);
        g.linearRampToValueAtTime(0.0001, now + Math.max(0.05, fadeSec));
      } catch {
        // 忽略已结束节点异常
      }
    }
    setTimeout(() => {
      try {
        entry.source.stop();
      } catch {}
      try {
        entry.source.disconnect();
      } catch {}
      try {
        entry.gain.disconnect();
      } catch {}
    }, Math.ceil(Math.max(0.08, fadeSec) * 1000) + 80);
  }

  async _switchBgmTrack(mode, fadeSec = 1.6) {
    const key = this._normalizeBgmMode(mode);
    if (!this.ctx || !this.settings.musicEnabled || this._disposed) return;
    if (this.bgmActive && this.bgmActive.mode === key) return;
    if (this._bgmTargetMode === key) return;

    this._bgmTargetMode = key;
    const reqId = ++this._bgmRequestId;
    const buf = await this._loadBgmBuffer(key);
    if (reqId !== this._bgmRequestId || !this.ctx || !this.settings.musicEnabled || this._disposed) {
      if (reqId === this._bgmRequestId) this._bgmTargetMode = null;
      return;
    }

    if (!buf) {
      this._bgmTargetMode = null;
      if (!this._bgmFallbackActive) {
        this._bgmFallbackActive = true;
        this.startMusicLoop();
      }
      return;
    }

    if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
      this._bgmFallbackActive = false;
    }

    if (this.bgmActive) {
      this._fadeOutAndReleaseTrack(this.bgmActive, fadeSec);
      this.bgmActive = null;
    }

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const trackGain = this.ctx.createGain();
    trackGain.gain.setValueAtTime(0.0001, now);
    trackGain.gain.linearRampToValueAtTime(1.0, now + Math.max(0.08, fadeSec));

    src.connect(trackGain);
    trackGain.connect(this.bgmFilter || this.musicGain);
    src.start(now);

    this.bgmActive = { mode: key, source: src, gain: trackGain };
    this._bgmTargetMode = null;
  }

  _stopBgmTrack(fadeSec = 0.35) {
    this._bgmRequestId++;
    this._bgmTargetMode = null;
    if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
      this._bgmFallbackActive = false;
    }
    if (this.bgmActive) {
      this._fadeOutAndReleaseTrack(this.bgmActive, fadeSec);
      this.bgmActive = null;
    }
  }

  setTimeMode(mode) {
    const key = this._normalizeBgmMode(mode);
    this.timeMode = key;
    if (this.ctx && this.settings.musicEnabled) {
      this._switchBgmTrack(key, 1.6);
    }
  }

  setTunnelMuffle(amount) {
    const a = Math.max(0, Math.min(1, Number(amount) || 0));
    this.tunnelMuffle = a;
    if (!this.ctx || !this.bgmFilter) return;
    const freq = 18000 * Math.pow(750 / 18000, a);
    this.bgmFilter.frequency.setTargetAtTime(freq, this.ctx.currentTime, 0.28);
  }

  dispose() {
    this._disposed = true;
    this._bgmRequestId++;
    this._bgmTargetMode = null;
    if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
      this._bgmFallbackActive = false;
    }
    if (this.bgmActive) {
      try {
        this.bgmActive.source.stop();
        this.bgmActive.source.disconnect();
        this.bgmActive.gain.disconnect();
      } catch {}
      this.bgmActive = null;
    }
    if (this.ambientSource) {
      try {
        this.ambientSource.stop();
        this.ambientSource.disconnect();
      } catch {}
      this.ambientSource = null;
    }
    if (this.ambientLfo) {
      try {
        this.ambientLfo.stop();
        this.ambientLfo.disconnect();
      } catch {}
      this.ambientLfo = null;
    }
    this.ambientFilter = null;
    this.bgmFilter = null;
    if (this.sfxBus) {
      try {
        this.sfxBus.disconnect();
      } catch {}
      this.sfxBus = null;
    }
    if (this.sfxLimiter) {
      try {
        this.sfxLimiter.disconnect();
      } catch {}
      this.sfxLimiter = null;
    }
    this._lastSeagullAt = -Infinity;
    this._lastFireflyAt = -Infinity;
    this._activeSfxVoices = 0;
    this._sfxVoiceEpoch++;
    if (this.ctx) {
      const closing = this.ctx;
      this.ctx = null;
      try {
        closing.close?.().catch(() => {});
      } catch {}
    }
  }

  startMusicLoop() {
    if (this.musicTimer) clearInterval(this.musicTimer);
    let step = 0;
    const pattern = [0, 2, 4, 2, 3, 5, 4, 1];
    this.musicTimer = setInterval(() => {
      if (!this.ctx || !this.settings.musicEnabled || this.ctx.state !== 'running') return;
      if (Math.random() < 0.18) {
        step++;
        return; // 留白呼吸感
      }
      const noteIdx = (pattern[step % pattern.length] + (Math.random() < 0.2 ? 1 : 0)) % MUSIC_NOTES.length;
      const freq = MUSIC_NOTES[noteIdx];
      this.playMusicBoxNote(freq);
      step++;
    }, 680);
  }

  playMusicBoxNote(freq) {
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 2, now);

    const g2 = this.ctx.createGain();
    g2.gain.value = 0.12;

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 1.45);

    osc.connect(g);
    osc2.connect(g2);
    g2.connect(g);
    g.connect(this.musicGain);

    osc.start(now);
    osc2.start(now);
    osc.stop(now + 1.5);
    osc2.stop(now + 1.5);
  }

  _releaseSfxVoice() {
    this._activeSfxVoices = Math.max(0, (this._activeSfxVoices || 0) - 1);
  }

  _acquireSfxVoice() {
    const cap = Number.isFinite(this.maxSfxVoices) ? this.maxSfxVoices : 10;
    if ((this._activeSfxVoices || 0) >= cap) return false;
    this._activeSfxVoices = (this._activeSfxVoices || 0) + 1;
    const epoch = this._sfxVoiceEpoch;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (epoch !== this._sfxVoiceEpoch) return;
      this._releaseSfxVoice();
    };
  }

  /**
   * 附身第一人称散步轻柔材质脚步声（仅限主动行走，走 sfxBus 软限幅并受并发声部上限约束）
   */
  playFootstep(surface = 'path', foot = 0, seed = 0) {
    if (this._disposed || !this.ctx || !this.settings.sfxEnabled || !this.noiseBuffer) return false;
    if (this.ctx.state && this.ctx.state !== 'running') return false;
    const release = this._acquireSfxVoice();
    if (!release) return false;

    const now = this.ctx.currentTime;
    const spec = AUDIO_FOOTSTEP_SURFACES[surface] || AUDIO_FOOTSTEP_SURFACES.path;
    const pitch = computeFootstepPitchFactor(foot, seed);
    const out = this.sfxBus || this.sfxGain;
    let dest = out;

    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      const panVal = (Math.trunc(Number(foot) || 0) & 1) === 0 ? -0.035 : 0.035;
      if (panner.pan && typeof panner.pan.setValueAtTime === 'function') {
        panner.pan.setValueAtTime(panVal, now);
      } else if (panner.pan) {
        panner.pan.value = panVal;
      }
      panner.connect(out);
      dest = panner;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    if (src.playbackRate) {
      if (typeof src.playbackRate.setValueAtTime === 'function') {
        src.playbackRate.setValueAtTime(pitch, now);
      } else {
        src.playbackRate.value = pitch;
      }
    }

    const hpf = this.ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.setValueAtTime(300, now);

    const bpf = this.ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.frequency.setValueAtTime(spec.bedHz * pitch, now);
    if (bpf.Q) {
      if (typeof bpf.Q.setValueAtTime === 'function') {
        bpf.Q.setValueAtTime(spec.bedQ, now);
      } else {
        bpf.Q.value = spec.bedQ;
      }
    }

    const lpf = this.ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(spec.lpHz * Math.sqrt(pitch), now);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.024 * spec.gain, now + 0.0035);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);

    src.connect(hpf);
    hpf.connect(bpf);
    bpf.connect(lpf);
    lpf.connect(env);
    env.connect(dest);

    src.onended = release;
    const bufDur = Number.isFinite(this.noiseBuffer.duration) ? this.noiseBuffer.duration : 3;
    const maxOffset = Math.max(0, bufDur - 0.12);
    const offset = maxOffset > 0
      ? Math.abs(Math.trunc(Number(seed) || 0) * 0.37 + Math.trunc(Number(foot) || 0) * 0.19) % maxOffset
      : 0;
    src.start(now, offset, 0.076);

    if (spec.knock > 0) {
      const kOsc = this.ctx.createOscillator();
      const kGain = this.ctx.createGain();
      kOsc.type = 'triangle';
      kOsc.frequency.setValueAtTime(560 * pitch, now);
      kOsc.frequency.exponentialRampToValueAtTime(340 * pitch, now + 0.045);
      kGain.gain.setValueAtTime(0.0001, now);
      kGain.gain.linearRampToValueAtTime(0.011 * spec.knock, now + 0.003);
      kGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
      kOsc.connect(kGain);
      kGain.connect(dest);
      kOsc.start(now);
      kOsc.stop(now + 0.05);
    }

    return true;
  }

  /**
   * 建造卡林巴琴键+木块敲击音（连续拖拽时音高沿五声音阶温柔递增）
   */
  playBuildPop(kind = 'build') {
    this.unlock();
    if (!this.ctx || !this.settings.sfxEnabled) return;
    const sfxOut = this.sfxBus || this.sfxGain;
    const now = this.ctx.currentTime;
    if (now - this.lastBuildTime < 0.85) {
      this.buildStep = (this.buildStep + 1) % PENTA_FREQS.length;
    } else {
      this.buildStep = 0;
    }
    this.lastBuildTime = now;

    const baseFreq = kind === 'erase' ? 210 : PENTA_FREQS[this.buildStep];
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(kind === 'erase' ? baseFreq * 1.1 : baseFreq * 0.85, now);
    osc.frequency.exponentialRampToValueAtTime(kind === 'erase' ? 130 : baseFreq, now + 0.045);

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    osc.connect(g);
    g.connect(sfxOut);
    osc.start(now);
    osc.stop(now + 0.2);

    // 纸艺借鉴：叠加极轻柔的 50ms 暖纸片翻折摩擦声，增加立体书手办质感
    if (this.noiseBuffer) {
      const pSrc = this.ctx.createBufferSource();
      pSrc.buffer = this.noiseBuffer;
      const pFilter = this.ctx.createBiquadFilter();
      pFilter.type = 'bandpass';
      pFilter.frequency.setValueAtTime(kind === 'erase' ? 680 : 1120, now);
      pFilter.Q.value = 1.6;
      const pGain = this.ctx.createGain();
      pGain.gain.setValueAtTime(0.001, now);
      pGain.gain.linearRampToValueAtTime(0.075, now + 0.008);
      pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      pSrc.connect(pFilter);
      pFilter.connect(pGain);
      pGain.connect(sfxOut);
      const offset = (this.buildStep * 0.31) % Math.max(0.1, this.noiseBuffer.duration - 0.1);
      pSrc.start(now, offset, 0.065);
    }

    if (kind !== 'erase' && this.buildStep >= 2) {
      const hOsc = this.ctx.createOscillator();
      const hGain = this.ctx.createGain();
      hOsc.type = 'sine';
      hOsc.frequency.setValueAtTime(baseFreq * 2, now);
      hGain.gain.setValueAtTime(0.001, now);
      hGain.gain.linearRampToValueAtTime(0.06, now + 0.015);
      hGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      hOsc.connect(hGain);
      hGain.connect(sfxOut);
      hOsc.start(now);
      hOsc.stop(now + 0.16);
    }
  }

  /**
   * 轻柔水滴落水清脆音效（节流 >= 90ms，防止连续涟漪叠加刺耳）
   */
  playWaterDrop(intensity = 1) {
    this.unlock();
    if (!this.ctx || !this.settings.sfxEnabled) return;
    const nowMs = performance.now();
    if (this._lastWaterDropMs && nowMs - this._lastWaterDropMs < 90) return;
    this._lastWaterDropMs = nowMs;

    const now = this.ctx.currentTime;
    const lvl = Math.max(0.3, Math.min(1.2, Number(intensity) || 1));
    const startFreq = 350 + Math.random() * 60;
    const endFreq = 680 + Math.random() * 90;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.085);

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.09 * lvl, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    osc.connect(g);
    g.connect(this.sfxBus || this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  /**
   * 吸管取样清脆两连音提示
   */
  playPickSample() {
    this.unlock();
    if (!this.ctx || !this.settings.sfxEnabled) return;
    const sfxOut = this.sfxBus || this.sfxGain;
    const now = this.ctx.currentTime;
    const notes = [660, 880];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.055;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(g);
      g.connect(sfxOut);
      osc.start(t);
      osc.stop(t + 0.12);
    });
  }

  /**
   * 铁轨温柔低沉「哐当」双拍声
   */
  playRailClack(speedMult = 1) {
    if (!this.ctx || !this.settings.sfxEnabled || this.ctx.state !== 'running') return;
    const sfxOut = this.sfxBus || this.sfxGain;
    const now = this.ctx.currentTime;
    const vol = Math.min(0.11, 0.045 + speedMult * 0.025);
    for (const offset of [0, 0.085]) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(95, now + offset);
      osc.frequency.exponentialRampToValueAtTime(48, now + offset + 0.055);
      g.gain.setValueAtTime(0.001, now + offset);
      g.gain.linearRampToValueAtTime(vol, now + offset + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.07);
      osc.connect(g);
      g.connect(sfxOut);
      osc.start(now + offset);
      osc.stop(now + offset + 0.08);
    }
  }

  /**
   * 日系小电车暖萌双音汽笛（叮～呜～）
   */
  playHorn(isSteam = false) {
    this.unlock();
    if (!this.ctx || !this.settings.sfxEnabled) return;
    const sfxOut = this.sfxBus || this.sfxGain;
    const now = this.ctx.currentTime;
    const freqs = isSteam ? [246.94, 311.13] : [493.88, 622.25];
    freqs.forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = isSteam ? 'sawtooth' : 'triangle';

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = isSteam ? 720 : 1600;

      const t0 = now + idx * 0.02;
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.14, t0 + 0.05);
      g.gain.setValueAtTime(0.13, t0 + 0.25);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.55);

      osc.connect(filter);
      filter.connect(g);
      g.connect(sfxOut);
      osc.start(t0);
      osc.stop(t0 + 0.58);
    });
  }

  /**
   * 樱花道口叮当铃（踏切声）
   */
  playCrossingBell() {
    if (!this.ctx || !this.settings.sfxEnabled || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastBellAt < 0.55) return;
    this.lastBellAt = now;
    const sfxOut = this.sfxBus || this.sfxGain;

    for (const [offset, freq] of [[0, 1046.5], [0.16, 1318.5]]) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      g.gain.setValueAtTime(0.001, now + offset);
      g.gain.linearRampToValueAtTime(0.09, now + offset + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, now + offset + 0.24);
      osc.connect(g);
      g.connect(sfxOut);
      osc.start(now + offset);
      osc.stop(now + offset + 0.26);
    }
  }

  /**
   * 日系小站温柔两音到站钟声（E5 -> C5，柔和三角/正弦低音量）
   */
  playStationChime() {
    if (this._disposed || !this.ctx || !this.settings.sfxEnabled) return;
    if (this.ctx.state && this.ctx.state !== 'running') return;
    const sfxOut = this.sfxBus || this.sfxGain;
    const now = this.ctx.currentTime;
    const notes = [
      { freq: 659.25, offset: 0, type: 'triangle', gain: 0.095, dur: 0.42 },
      { freq: 523.25, offset: 0.16, type: 'sine', gain: 0.09, dur: 0.50 },
    ];
    for (const n of notes) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      const t = now + n.offset;
      osc.type = n.type;
      osc.frequency.setValueAtTime(n.freq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(n.gain, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + n.dur);
      osc.connect(g);
      g.connect(sfxOut);
      osc.start(t);
      osc.stop(t + n.dur + 0.02);
    }
  }

  /**
   * 远海轻柔海鸥鸣叫（约 1.2s 冷却防刷屏）
   */
  playSeagull() {
    if (this._disposed || !this.ctx || !this.settings.sfxEnabled) return;
    if (this.ctx.state && this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this._lastSeagullAt < _AE_SEAGULL_COOLDOWN_SEC) return;
    this._lastSeagullAt = now;
    const sfxOut = this.sfxBus || this.sfxGain;

    const calls = [
      { offset: 0, f0: 1260, fPeak: 1580, fEnd: 920, dur: 0.28, gain: 0.075 },
      { offset: 0.25, f0: 1160, fPeak: 1360, fEnd: 850, dur: 0.24, gain: 0.055 },
    ];
    for (const c of calls) {
      const t = now + c.offset;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(c.f0, t);
      osc.frequency.linearRampToValueAtTime(c.fPeak, t + c.dur * 0.35);
      osc.frequency.exponentialRampToValueAtTime(c.fEnd, t + c.dur);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1850, t);

      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(c.gain, t + 0.035);
      g.gain.exponentialRampToValueAtTime(0.001, t + c.dur);

      osc.connect(filter);
      filter.connect(g);
      g.connect(sfxOut);
      osc.start(t);
      osc.stop(t + c.dur + 0.02);
    }
  }

  /**
   * 轻盈五声萤火微光风铃音（约 0.8s 冷却防刷屏）
   */
  playFireflyChime() {
    if (this._disposed || !this.ctx || !this.settings.sfxEnabled) return;
    if (this.ctx.state && this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this._lastFireflyAt < _AE_FIREFLY_COOLDOWN_SEC) return;
    this._lastFireflyAt = now;
    const sfxOut = this.sfxBus || this.sfxGain;

    const baseIdx = Math.floor(Math.random() * 3);
    for (let i = 0; i < 3; i++) {
      const freq = _AE_FIREFLY_NOTES[(baseIdx + i) % _AE_FIREFLY_NOTES.length];
      const t = now + i * 0.075;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.055 - i * 0.008, t + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.42);
      osc.connect(g);
      g.connect(sfxOut);
      osc.start(t);
      osc.stop(t + 0.45);
    }
  }

  playSwitchClick() {
    this.unlock();
    if (!this.ctx || !this.settings.sfxEnabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(380, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.06);
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(g);
    g.connect(this.sfxBus || this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  playMeow() {
    this.unlock();
    if (!this.ctx || !this.settings.sfxEnabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.linearRampToValueAtTime(760, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(430, now + 0.3);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.16, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(g);
    g.connect(this.sfxBus || this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.34);
  }

  playDiscoveryChime() {
    this.unlock();
    if (!this.ctx || !this.settings.sfxEnabled) return;
    const sfxOut = this.sfxBus || this.sfxGain;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.08;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(g);
      g.connect(sfxOut);
      osc.start(t);
      osc.stop(t + 0.56);
    });
  }

  playShutter() {
    this.unlock();
    if (!this.ctx || !this.settings.sfxEnabled) return;
    const now = this.ctx.currentTime;
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.28, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      src.connect(g);
      g.connect(this.sfxBus || this.sfxGain);
      src.start(now);
      src.stop(now + 0.08);
    }
  }

  /**
   * 轻柔夏日祭烟花音效：低沉「咚」正弦下潜（110Hz->48Hz），约 220ms 后接带通滤波细碎爆裂噪音
   */
  playFirework(scale = 1.0) {
    if (this._disposed || !this.ctx || !this.settings.sfxEnabled) return;
    if (this.ctx.state && this.ctx.state !== 'running') return;
    const sfxOut = this.sfxBus || this.sfxGain;
    const now = this.ctx.currentTime;
    const s = Math.max(0.15, Math.min(1.5, Number(scale) || 1.0));

    // 1. 低频闷响升空（110Hz -> 48Hz）
    const osc = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.16);
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(Math.min(0.18 * s, 0.14 * s), now + 0.015);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.20);
    osc.connect(thumpGain);
    thumpGain.connect(sfxOut);
    osc.start(now);
    osc.stop(now + 0.22);

    // 2. ~220ms 后带通滤波噪音烟花绽放散裂声
    if (this.noiseBuffer) {
      const tBurst = now + 0.22;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1850, tBurst);
      bp.Q.setValueAtTime(1.4, tBurst);
      const crackleGain = this.ctx.createGain();
      crackleGain.gain.setValueAtTime(0.001, tBurst);
      crackleGain.gain.linearRampToValueAtTime(Math.min(0.18 * s, 0.16 * s), tBurst + 0.018);
      crackleGain.gain.exponentialRampToValueAtTime(0.001, tBurst + 0.36);
      src.connect(bp);
      bp.connect(crackleGain);
      crackleGain.connect(sfxOut);
      src.start(tBurst);
      src.stop(tBurst + 0.38);
    }
  }
}
