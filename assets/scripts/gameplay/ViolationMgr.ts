import { AudioMgr } from '../core/AudioMgr';
import { EventMgr } from '../core/EventMgr';
import { ConfigMgr } from '../data/ConfigMgr';
import type { ViolationKind, ViolationRecord } from '../data/ConfigTypes';
import { SaveMgr } from '../data/SaveMgr';

/**
 * 违章判定核心逻辑（附录 C1-C4）：
 * - 红灯、压实线、碰撞分档、严管/货运行驶限速
 * - 新手引导期间（tutorialCompleted === false）不计罚款与失败
 */
export class ViolationManager {
  private lastRedLightTime = -999;
  private lastSolidLineTime = -999;
  private lastSpeedingTime = -999;
  private lastRearEndTime = -999;

  private solidLineHoldSec = 0;
  private speedingHoldSec = 0;
  private redLightStreak = 0;
  private mediumCollisionCount = 0;
  private simTime = 0;

  private records: ViolationRecord[] = [];
  private activeCarDamage = 0;
  private orderCollisionCount = 0;

  resetForOrder(currentDamage: number): void {
    this.records = [];
    this.mediumCollisionCount = 0;
    this.solidLineHoldSec = 0;
    this.speedingHoldSec = 0;
    this.orderCollisionCount = 0;
    this.activeCarDamage = currentDamage;
  }

  get orderRecords(): readonly ViolationRecord[] {
    return this.records;
  }

  get hasCollidedInOrder(): boolean {
    return this.orderCollisionCount > 0;
  }

  get totalOrderFines(): number {
    let sum = 0;
    for (let i = 0; i < this.records.length; i++) {
      sum += this.records[i].fine;
    }
    return sum;
  }

  get totalOrderStarPenalty(): number {
    let sum = 0;
    for (let i = 0; i < this.records.length; i++) {
      sum += this.records[i].starPenalty;
    }
    return sum;
  }

  private isTutorialActive(): boolean {
    return !SaveMgr.data.tutorialCompleted;
  }

  tick(
    dt: number,
    speed: number,
    inSolidLineZone: boolean,
    crossedCenterMeters: number,
    inExemptZone: boolean,
    speedLimitMps: number
  ): void {
    this.simTime += dt;
    const econ = ConfigMgr.all.economy;

    // C2 压实线判定：持续 > 0.3s 或横向越入对向车道 > 1.2m；合法近路/接送区/短避让免罚
    if (!inExemptZone && (inSolidLineZone || crossedCenterMeters > econ.violations.solidLine.maxCrossCenterMeters)) {
      this.solidLineHoldSec += dt;
      if (
        (this.solidLineHoldSec >= econ.violations.solidLine.minHoldSec ||
          crossedCenterMeters > econ.violations.solidLine.maxCrossCenterMeters) &&
        this.simTime - this.lastSolidLineTime >= econ.violations.solidLine.cooldownSec
      ) {
        this.lastSolidLineTime = this.simTime;
        this.recordViolation('solid_line', econ.violations.solidLine.fine, econ.violations.solidLine.starPenalty, 0, '压实线违章');
      }
    } else {
      this.solidLineHoldSec = 0;
    }

    // C4 超速判定（仅限速区 / CargoRule 生效，持续满 3 秒计罚，冷却 5 秒）
    if (speedLimitMps < 100 && Math.abs(speed) > speedLimitMps) {
      this.speedingHoldSec += dt;
      if (
        this.speedingHoldSec >= econ.violations.speeding.graceSec &&
        this.simTime - this.lastSpeedingTime >= econ.violations.speeding.cooldownSec
      ) {
        this.lastSpeedingTime = this.simTime;
        this.recordViolation('speeding', econ.violations.speeding.fine, 0.25, 0, `超速 (限速 ${speedLimitMps}m/s)`);
      }
    } else {
      this.speedingHoldSec = 0;
    }
  }

  onRedLightCross(
    isRedLight: boolean,
    isYellowLight: boolean,
    crossSpeed: number,
    wasStoppedBefore: boolean
  ): ViolationRecord | null {
    const cfg = ConfigMgr.all.economy.violations.redLight;
    if (!isRedLight || isYellowLight) return null;
    if (crossSpeed <= cfg.minCrossSpeed || wasStoppedBefore) return null;
    if (this.simTime - this.lastRearEndTime <= cfg.rearEndExemptionSec) return null;
    if (this.simTime - this.lastRedLightTime < cfg.cooldownSec) return null;

    this.lastRedLightTime = this.simTime;
    this.redLightStreak++;
    const rec = this.recordViolation('red_light', cfg.fine, cfg.starPenalty, 0, '闯红灯');

    if (this.redLightStreak >= cfg.warningStreakThreshold && !this.isTutorialActive()) {
      EventMgr.emit('violation:platform_warning', {
        streak: this.redLightStreak,
        message: '平台警告：连续闯红灯将扣减评价与收益，请遵守信号灯！',
      });
    }
    return rec;
  }

  onCollision(
    impactSpeed: number,
    targetTag: 'building' | 'curb' | 'traffic' | 'prop'
  ): ViolationRecord | null {
    if (targetTag === 'traffic') {
      this.lastRearEndTime = this.simTime;
    }
    const cfg = ConfigMgr.all.economy.violations.collision;

    // 路灯、垃圾桶等小道具只按轻擦计且不加车损（附录 C3）
    if (targetTag === 'prop') {
      return this.recordViolation('collision', 0, 0, 0, '轻擦路边设施');
    }

    this.orderCollisionCount++;
    const absSpeed = Math.abs(impactSpeed);
    const tier = cfg.tiers.find((t) => absSpeed < t.maxSpeedExclusive) ?? cfg.tiers[cfg.tiers.length - 1];

    let starPenalty = 0;
    if (tier.id === 'medium') {
      this.mediumCollisionCount++;
      if (this.mediumCollisionCount % (tier.starPenaltyEveryN ?? 2) === 0) {
        starPenalty = tier.starPenalty;
      }
    } else if (tier.id === 'heavy') {
      starPenalty = tier.starPenalty;
    }

    const damageDelta = this.isTutorialActive() ? 0 : tier.damage;
    if (damageDelta > 0) {
      this.activeCarDamage = Math.min(cfg.maxDamage, this.activeCarDamage + damageDelta);
      SaveMgr.data.carDamage = this.activeCarDamage;
      EventMgr.emit('economy:damage_changed', {
        damage: this.activeCarDamage,
        maxDamage: cfg.maxDamage,
        degraded: this.activeCarDamage >= cfg.maxDamage,
      });
    }

    return this.recordViolation(
      'collision',
      tier.fine,
      starPenalty,
      damageDelta,
      tier.id === 'heavy' ? '严重碰撞' : tier.id === 'medium' ? '一般碰撞' : '轻微刮擦'
    );
  }

  private recordViolation(
    kind: ViolationKind,
    rawFine: number,
    rawStarPenalty: number,
    damageDelta: number,
    detail: string
  ): ViolationRecord {
    const tutorial = this.isTutorialActive();
    const rec: ViolationRecord = {
      kind,
      fine: tutorial ? 0 : rawFine,
      starPenalty: tutorial ? 0 : rawStarPenalty,
      damageDelta,
      timestamp: this.simTime,
      detail: tutorial ? `${detail}（引导免罚）` : detail,
    };
    this.records.push(rec);
    if (rec.fine > 0) {
      AudioMgr.playSfx('violation');
      SaveMgr.data.dailyProgress.finesToday += rec.fine;
    }
    EventMgr.emit('violation:recorded', rec);
    return rec;
  }
}

export const ViolationMgr = new ViolationManager();
