import { Game, Input, KeyCode, EventKeyboard, game, input, macro, sys, view } from 'cc';

export type PlatformKind = 'web' | 'android';

export interface SafeAreaInsets {
  leftPx: number;
  rightPx: number;
  topPx: number;
  bottomPx: number;
}

export interface StorageBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * 轻量平台适配层：本阶段只保留 web（编辑器预览）与 android（原生 APK）两分支（第 10.2 节）
 */
class PlatformManager {
  private initialized = false;
  private backListeners = new Set<() => void>();
  private hideListeners = new Set<() => void>();
  private showListeners = new Set<() => void>();
  private customStorage: StorageBackend | null = null;
  private vibrationEnabled = true;

  get platform(): PlatformKind {
    try {
      if (sys.isNative && sys.os === sys.OS.ANDROID) {
        return 'android';
      }
    } catch {
      // Fallback for non-Cocos test environments
    }
    return 'web';
  }

  get isAndroid(): boolean {
    return this.platform === 'android';
  }

  setStorageBackend(backend: StorageBackend): void {
    this.customStorage = backend;
  }

  setVibrationEnabled(enabled: boolean): void {
    this.vibrationEnabled = enabled;
  }

  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    this.lockSensorLandscape();

    try {
      input.on(Input.EventType.KEY_UP, this.onKeyUp, this);
      game.on(Game.EVENT_HIDE, this.onAppHide, this);
      game.on(Game.EVENT_SHOW, this.onAppShow, this);
    } catch {
      // Ignore in headless unit test environments
    }
  }

  lockSensorLandscape(): void {
    try {
      view.setOrientation(macro.ORIENTATION_LANDSCAPE);
      if (this.isAndroid) {
        const g = globalThis as Record<string, unknown>;
        const jsbObj = g['jsb'] as { reflection?: { callStaticMethod: (...args: string[]) => void } } | undefined;
        // Cocos Activity supports sensorLandscape lock in native manifest & optional reflection hook
        jsbObj?.reflection?.callStaticMethod?.(
          'com/cocos/game/AppActivity',
          'lockSensorLandscape',
          '()V'
        );
      }
    } catch {
      // Orientation API is a no-op outside browser/native runtime
    }
  }

  getSafeAreaInsets(): SafeAreaInsets {
    try {
      const visibleSize = view.getVisibleSize();
      const safe = sys.getSafeAreaRect(true);
      const leftPx = Math.max(0, safe.x);
      const bottomPx = Math.max(0, safe.y);
      const rightPx = Math.max(0, visibleSize.width - (safe.x + safe.width));
      const topPx = Math.max(0, visibleSize.height - (safe.y + safe.height));
      return {
        leftPx: leftPx + 8,
        rightPx: rightPx + 8,
        topPx: topPx + 8,
        bottomPx: bottomPx + 8,
      };
    } catch {
      return { leftPx: 8, rightPx: 8, topPx: 8, bottomPx: 8 };
    }
  }

  vibrateShort(durationMs = 35): void {
    if (!this.vibrationEnabled) return;
    try {
      if (this.isAndroid) {
        const g = globalThis as Record<string, unknown>;
        const jsbObj = g['jsb'] as { device?: { vibrate?: (sec: number) => void } } | undefined;
        if (jsbObj?.device?.vibrate) {
          jsbObj.device.vibrate(durationMs / 1000);
          return;
        }
      }
      const nav = (globalThis as { navigator?: { vibrate?: (ms: number) => boolean } }).navigator;
      nav?.vibrate?.(durationMs);
    } catch {
      // Ignore unsupported vibration calls
    }
  }

  setTargetFps(mode: 'auto' | '30' | '60'): void {
    try {
      const fps = mode === '30' ? 30 : 60;
      game.frameRate = fps;
    } catch {
      // Ignore outside Cocos runtime
    }
  }

  getStorageItem(key: string): string | null {
    if (this.customStorage) {
      return this.customStorage.getItem(key);
    }
    try {
      return sys.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  setStorageItem(key: string, value: string): void {
    if (this.customStorage) {
      this.customStorage.setItem(key, value);
      return;
    }
    try {
      sys.localStorage.setItem(key, value);
    } catch {
      // Ignore storage quota errors safely
    }
  }

  removeStorageItem(key: string): void {
    if (this.customStorage) {
      this.customStorage.removeItem(key);
      return;
    }
    try {
      sys.localStorage.removeItem(key);
    } catch {
      // Ignore
    }
  }

  onBackPressed(cb: () => void): () => void {
    this.backListeners.add(cb);
    return () => this.backListeners.delete(cb);
  }

  onAppLifecycle(onHide: () => void, onShow: () => void): () => void {
    this.hideListeners.add(onHide);
    this.showListeners.add(onShow);
    return () => {
      this.hideListeners.delete(onHide);
      this.showListeners.delete(onShow);
    };
  }

  exitApp(): void {
    try {
      game.end();
    } catch {
      // No-op in web preview
    }
  }

  private onKeyUp(event: EventKeyboard): void {
    if (event.keyCode === KeyCode.MOBILE_BACK || event.keyCode === KeyCode.ESCAPE) {
      for (const cb of this.backListeners) {
        cb();
      }
    }
  }

  private onAppHide(): void {
    for (const cb of this.hideListeners) {
      cb();
    }
  }

  private onAppShow(): void {
    for (const cb of this.showListeners) {
      cb();
    }
  }
}

export const PlatformMgr = new PlatformManager();
