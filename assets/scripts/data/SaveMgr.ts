import { EventMgr } from '../core/EventMgr';
import { PlatformMgr } from '../platform/PlatformMgr';
import type { CarUpgradesState, GameSettings, SaveDataV2 } from './ConfigTypes';

const KEY_SLOT_A = 'taxisim3d_save_a';
const KEY_SLOT_B = 'taxisim3d_save_b';
const KEY_META = 'taxisim3d_save_meta';
export const CURRENT_SAVE_VERSION = 2;

export function createDefaultSettings(): GameSettings {
  // 严格遵循附录 D 表 D3 默认值
  return {
    autoCruise: true,
    autoCenter: true,
    voiceEnabled: true,
    musicVolume: 0.7,
    sfxVolume: 1.0,
    vibrationEnabled: true,
    fpsMode: 'auto',
  };
}

export function createDefaultSaveData(): SaveDataV2 {
  return {
    saveVersion: CURRENT_SAVE_VERSION,
    coins: 0,
    currentCarId: 't1_bean',
    ownedCars: ['t1_bean'],
    carUpgrades: {
      t1_bean: { power: 0, suspension: 0, interior: 0 },
    },
    battery: 60,
    carDamage: 0,
    dailyProgress: {
      dayIndex: 1,
      ordersCompletedToday: 0,
      grossIncomeToday: 0,
      tipsToday: 0,
      finesToday: 0,
      washCostToday: 0,
      repairCostToday: 0,
      rescueCostToday: 0,
      energyUsedToday: 0,
      yesterdayNetIncome: 0,
    },
    totalOrders: 0,
    totalIncome: 0,
    settings: createDefaultSettings(),
    tutorialStep: 1,
    tutorialCompleted: false,
    recentPassengerIds: [],
    recentOdPairs: [],
    consecutiveRejects: 0,
    lastSavedAt: Date.now(),
  };
}

function computeChecksum(payload: string): string {
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

interface SaveEnvelope {
  checksum: string;
  data: Record<string, unknown>;
}

/**
 * 本地存档管理器（第 11.3 节）：双备份轮换写、坏档回退、版本迁移与定时/即时保存
 */
class SaveManager {
  private state: SaveDataV2 = createDefaultSaveData();
  private activeSlot: 'a' | 'b' = 'a';
  private dirty = false;
  private autoSaveAcc = 0;

  get data(): SaveDataV2 {
    return this.state;
  }

  load(): SaveDataV2 {
    const metaRaw = PlatformMgr.getStorageItem(KEY_META);
    let primarySlot: 'a' | 'b' = 'a';
    if (metaRaw) {
      try {
        const meta = JSON.parse(metaRaw) as { activeSlot?: 'a' | 'b' };
        if (meta.activeSlot === 'b') primarySlot = 'b';
      } catch {
        primarySlot = 'a';
      }
    }

    const firstKey = primarySlot === 'a' ? KEY_SLOT_A : KEY_SLOT_B;
    const backupKey = primarySlot === 'a' ? KEY_SLOT_B : KEY_SLOT_A;

    const first = this.tryReadEnvelope(firstKey);
    if (first) {
      this.state = this.migrateToLatest(first);
      this.activeSlot = primarySlot;
      return this.state;
    }

    const backup = this.tryReadEnvelope(backupKey);
    if (backup) {
      this.state = this.migrateToLatest(backup);
      this.activeSlot = primarySlot === 'a' ? 'b' : 'a';
      this.saveImmediate();
      return this.state;
    }

    this.state = createDefaultSaveData();
    this.activeSlot = 'a';
    this.saveImmediate();
    return this.state;
  }

  private tryReadEnvelope(key: string): Record<string, unknown> | null {
    const raw = PlatformMgr.getStorageItem(key);
    if (!raw) return null;
    try {
      const env = JSON.parse(raw) as SaveEnvelope;
      if (!env || typeof env.checksum !== 'string' || !env.data || typeof env.data !== 'object') {
        return null;
      }
      const serialized = JSON.stringify(env.data);
      if (computeChecksum(serialized) !== env.checksum) {
        return null;
      }
      return env.data;
    } catch {
      return null;
    }
  }

  migrateToLatest(raw: Record<string, unknown>): SaveDataV2 {
    const def = createDefaultSaveData();
    const rawVer = typeof raw['saveVersion'] === 'number' ? (raw['saveVersion'] as number) : 1;

    // v1 -> v2 migration: ensure new dailyProgress, carUpgrades, and settings keys exist
    const migrated: SaveDataV2 = {
      ...def,
      ...(raw as Partial<SaveDataV2>),
      saveVersion: CURRENT_SAVE_VERSION,
      settings: {
        ...def.settings,
        ...((raw['settings'] as Partial<GameSettings>) || {}),
      },
      dailyProgress: {
        ...def.dailyProgress,
        ...((raw['dailyProgress'] as Partial<SaveDataV2['dailyProgress']>) || {}),
      },
      carUpgrades: {
        ...def.carUpgrades,
        ...((raw['carUpgrades'] as Record<string, CarUpgradesState>) || {}),
      },
    };

    if (rawVer < 2) {
      if (!Array.isArray(migrated.ownedCars) || migrated.ownedCars.length === 0) {
        migrated.ownedCars = ['t1_bean'];
      }
      if (!migrated.currentCarId) {
        migrated.currentCarId = migrated.ownedCars[0];
      }
    }
    return migrated;
  }

  markDirty(): void {
    this.dirty = true;
  }

  tick(dt: number): void {
    this.autoSaveAcc += dt;
    if (this.autoSaveAcc >= 30) {
      this.autoSaveAcc = 0;
      if (this.dirty) {
        this.saveImmediate();
      }
    }
  }

  saveImmediate(): void {
    this.state.lastSavedAt = Date.now();
    const serialized = JSON.stringify(this.state);
    const envelope: SaveEnvelope = {
      checksum: computeChecksum(serialized),
      data: this.state as unknown as Record<string, unknown>,
    };
    const nextSlot: 'a' | 'b' = this.activeSlot === 'a' ? 'b' : 'a';
    const nextKey = nextSlot === 'a' ? KEY_SLOT_A : KEY_SLOT_B;

    PlatformMgr.setStorageItem(nextKey, JSON.stringify(envelope));
    PlatformMgr.setStorageItem(KEY_META, JSON.stringify({ activeSlot: nextSlot }));
    this.activeSlot = nextSlot;
    this.dirty = false;
  }

  resetSave(): SaveDataV2 {
    this.state = createDefaultSaveData();
    PlatformMgr.removeStorageItem(KEY_SLOT_A);
    PlatformMgr.removeStorageItem(KEY_SLOT_B);
    PlatformMgr.removeStorageItem(KEY_META);
    this.saveImmediate();
    EventMgr.emit('settings:changed', { ...this.state.settings });
    EventMgr.emit('economy:coins_changed', { coins: this.state.coins, delta: 0 });
    return this.state;
  }

  getCarUpgrades(carId: string): CarUpgradesState {
    if (!this.state.carUpgrades[carId]) {
      this.state.carUpgrades[carId] = { power: 0, suspension: 0, interior: 0 };
    }
    return this.state.carUpgrades[carId];
  }
}

export const SaveMgr = new SaveManager();
