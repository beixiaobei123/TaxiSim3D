import { AudioClip, AudioSource, Node, assetManager } from 'cc';

export type SfxId =
  | 'dingdong'
  | 'accept'
  | 'board'
  | 'coin'
  | 'collision'
  | 'brake'
  | 'reverse_beep'
  | 'charge'
  | 'wash'
  | 'click'
  | 'violation'
  | 'horn';

interface ToneSpec {
  freqs: number[];
  duration: number;
  type: 'sine' | 'triangle' | 'square' | 'sawtooth';
}

const SFX_TONE_FALLBACKS: Record<SfxId, ToneSpec> = {
  dingdong: { freqs: [880, 660], duration: 0.14, type: 'sine' },
  accept: { freqs: [523, 784], duration: 0.09, type: 'triangle' },
  board: { freqs: [440, 554, 659], duration: 0.08, type: 'sine' },
  coin: { freqs: [988, 1319], duration: 0.09, type: 'sine' },
  collision: { freqs: [140, 90], duration: 0.14, type: 'square' },
  brake: { freqs: [220], duration: 0.08, type: 'triangle' },
  reverse_beep: { freqs: [1000], duration: 0.08, type: 'sine' },
  charge: { freqs: [392, 523, 659, 784], duration: 0.1, type: 'sine' },
  wash: { freqs: [587, 784, 880], duration: 0.11, type: 'sine' },
  click: { freqs: [620], duration: 0.04, type: 'triangle' },
  violation: { freqs: [310, 230], duration: 0.15, type: 'square' },
  horn: { freqs: [370, 466], duration: 0.14, type: 'sawtooth' },
};

/**
 * 音频管理器：优先播放 bundle_base / bundle_audio_voice 资源，缺失音频文件时自动使用轻量合成音兜底
 */
class AudioManager {
  private sfxSource: AudioSource | null = null;
  private bgmSource: AudioSource | null = null;
  private clipCache = new Map<string, AudioClip>();
  private musicVolume = 0.7;
  private sfxVolume = 1.0;
  private voiceEnabled = true;
  private webAudioCtx: AudioContext | null = null;

  attachToNode(host: Node): void {
    if (!this.sfxSource) {
      const sfxNode = new Node('AudioSFX');
      host.addChild(sfxNode);
      this.sfxSource = sfxNode.addComponent(AudioSource);
    }
    if (!this.bgmSource) {
      const bgmNode = new Node('AudioBGM');
      host.addChild(bgmNode);
      this.bgmSource = bgmNode.addComponent(AudioSource);
      this.bgmSource.loop = true;
    }
    this.applyVolumes();
  }

  setSettings(musicVolume: number, sfxVolume: number, voiceEnabled: boolean): void {
    this.musicVolume = Math.max(0, Math.min(1, musicVolume));
    this.sfxVolume = Math.max(0, Math.min(1, sfxVolume));
    this.voiceEnabled = voiceEnabled;
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (this.bgmSource) {
      this.bgmSource.volume = this.musicVolume;
      if (this.musicVolume <= 0.01 && this.bgmSource.playing) {
        this.bgmSource.pause();
      }
    }
    if (this.sfxSource) {
      this.sfxSource.volume = this.sfxVolume;
    }
  }

  playSfx(id: SfxId): void {
    if (this.sfxVolume <= 0.01) return;

    const cached = this.clipCache.get(id);
    if (cached && this.sfxSource) {
      this.sfxSource.playOneShot(cached, this.sfxVolume);
      return;
    }

    const baseBundle = assetManager.getBundle('bundle_base');
    if (baseBundle) {
      const path = `audio/${id}`;
      baseBundle.load(path, AudioClip, (err, clip) => {
        if (!err && clip && this.sfxSource) {
          this.clipCache.set(id, clip);
          this.sfxSource.playOneShot(clip, this.sfxVolume);
        } else {
          this.playSynthTone(SFX_TONE_FALLBACKS[id]);
        }
      });
      return;
    }

    this.playSynthTone(SFX_TONE_FALLBACKS[id]);
  }

  playOrderAnnouncement(text: string): void {
    this.playSfx('dingdong');
    if (!this.voiceEnabled || this.sfxVolume <= 0.01) return;

    // Web Speech API fallback in browser preview when voice bundle audio clips are not present
    try {
      const g = globalThis as { speechSynthesis?: SpeechSynthesis; SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance };
      if (g.speechSynthesis && g.SpeechSynthesisUtterance) {
        g.speechSynthesis.cancel();
        const utter = new g.SpeechSynthesisUtterance(text);
        utter.lang = 'zh-CN';
        utter.rate = 1.15;
        utter.volume = this.sfxVolume;
        g.speechSynthesis.speak(utter);
      }
    } catch {
      // Silent fallback when TTS is unavailable
    }
  }

  playBgm(track: 'menu' | 'drive'): void {
    if (this.musicVolume <= 0.01 || !this.bgmSource) return;
    const baseBundle = assetManager.getBundle('bundle_base');
    if (!baseBundle) return;
    baseBundle.load(`audio/bgm_${track}`, AudioClip, (err, clip) => {
      if (!err && clip && this.bgmSource) {
        this.bgmSource.clip = clip;
        this.bgmSource.loop = true;
        this.bgmSource.volume = this.musicVolume;
        this.bgmSource.play();
      }
    });
  }

  private playSynthTone(spec: ToneSpec): void {
    try {
      const g = globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
      const Ctor = g.AudioContext || g.webkitAudioContext;
      if (!Ctor) return;
      if (!this.webAudioCtx) {
        this.webAudioCtx = new Ctor();
      }
      const ctx = this.webAudioCtx;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      const now = ctx.currentTime;
      spec.freqs.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = spec.type;
        osc.frequency.setValueAtTime(freq, now + idx * spec.duration);
        gain.gain.setValueAtTime(0.12 * this.sfxVolume, now + idx * spec.duration);
        gain.gain.exponentialRampToValueAtTime(0.001, now + (idx + 1) * spec.duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * spec.duration);
        osc.stop(now + (idx + 1) * spec.duration);
      });
    } catch {
      // Headless or restricted audio context
    }
  }
}

export const AudioMgr = new AudioManager();
