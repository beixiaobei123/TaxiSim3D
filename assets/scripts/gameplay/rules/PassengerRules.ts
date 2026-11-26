import type {
  EconomyConfigFile,
  PassengerConfigItem,
  RulePluginType,
  ViolationRecord,
} from '../../data/ConfigTypes';

export interface RuleProgressUI {
  pluginType: RulePluginType;
  label: string;
  value: number;
  maxValue: number;
  warning: boolean;
  extraText?: string;
}

export interface RuleEvaluationResult {
  pluginType: RulePluginType;
  failedOrder: boolean;
  failReason?: string;
  triggerWashEvent: boolean;
  washFee: number;
  extraCosts: number;
  tipMultiplierBonus: number; // e.g., 0.15 means +15%
  flatTipBonus: number;
  onTimeBonus: number;
  forceZeroTip: boolean;
  halveTip: boolean;
  starCap: number;
  starFloor: number;
  starDelta: number;
  smoothBonus: number;
  summaryText: string;
  tags: string[];
}

export interface IPassengerRule {
  readonly pluginType: RulePluginType;
  onStart(): void;
  onUpdate(dt: number, speed: number, isBraking: boolean): RuleProgressUI;
  onHardBrake(decel: number): void;
  onHardTurn(steer: number, speed: number): void;
  onCollision(impactSpeed: number, targetTag: string): void;
  onViolation(record: ViolationRecord): void;
  onLandmarkPassed(poiId: string, name: string): void;
  evaluate(isTutorial: boolean): RuleEvaluationResult;
}

function numParam(p: PassengerConfigItem, key: string, fallback: number): number {
  const v = p.pluginParams[key];
  return typeof v === 'number' ? v : fallback;
}

function boolParam(p: PassengerConfigItem, key: string, fallback: boolean): boolean {
  const v = p.pluginParams[key];
  return typeof v === 'boolean' ? v : fallback;
}

class SpeedRulePlugin implements IPassengerRule {
  readonly pluginType: RulePluginType = 'SpeedRule';
  private remainingSec: number;
  private readonly totalSec: number;
  private readonly tipStepSec: number;
  private readonly tipStepPct: number;
  private readonly tipCapPct: number;
  private readonly onTimeBonus: number;
  private readonly extraSuccessTipPct: number;

  constructor(private readonly passenger: PassengerConfigItem, recommendedSec: number, isTutorial: boolean) {
    const factor = isTutorial ? 1.4 : numParam(passenger, 'countdownFactor', 0.9);
    this.totalSec = Math.max(25, Math.round(recommendedSec * factor));
    this.remainingSec = this.totalSec;
    this.tipStepSec = numParam(passenger, 'tipStepSec', 10);
    this.tipStepPct = numParam(passenger, 'tipStepPct', 5);
    this.tipCapPct = numParam(passenger, 'tipCapPct', 50);
    this.onTimeBonus = numParam(passenger, 'onTimeBonus', 15);
    this.extraSuccessTipPct = numParam(passenger, 'successExtraTipPct', 0);
  }

  onStart(): void {}

  onUpdate(dt: number): RuleProgressUI {
    this.remainingSec -= dt;
    return {
      pluginType: this.pluginType,
      label: '送达倒计时',
      value: Math.max(0, Math.ceil(this.remainingSec)),
      maxValue: this.totalSec,
      warning: this.remainingSec <= 10,
      extraText: this.remainingSec >= 0 ? `剩余 ${Math.ceil(this.remainingSec)}s` : '已超时',
    };
  }

  onHardBrake(): void {}
  onHardTurn(): void {}
  onCollision(): void {}
  onViolation(): void {}
  onLandmarkPassed(): void {}

  evaluate(isTutorial: boolean): RuleEvaluationResult {
    const onTime = this.remainingSec >= 0 || isTutorial;
    if (onTime) {
      const steps = Math.floor(Math.max(0, this.remainingSec) / this.tipStepSec);
      const pct = Math.min(this.tipCapPct, steps * this.tipStepPct) + this.extraSuccessTipPct;
      return {
        pluginType: this.pluginType,
        failedOrder: false,
        triggerWashEvent: false,
        washFee: 0,
        extraCosts: 0,
        tipMultiplierBonus: pct / 100,
        flatTipBonus: 0,
        onTimeBonus: this.onTimeBonus,
        forceZeroTip: false,
        halveTip: false,
        starCap: 5,
        starFloor: 1,
        starDelta: 0,
        smoothBonus: 0.5,
        summaryText: `准时送达 (+${this.onTimeBonus}元)`,
        tags: ['fast', 'clean'],
      };
    }

    return {
      pluginType: this.pluginType,
      failedOrder: false, // 赶时间超时不直接判整单失败（表 B & E1 AC-PAS-02）
      triggerWashEvent: false,
      washFee: 0,
      extraCosts: 0,
      tipMultiplierBonus: 0,
      flatTipBonus: 0,
      onTimeBonus: 0,
      forceZeroTip: true,
      halveTip: false,
      starCap: 4,
      starFloor: 1,
      starDelta: -1,
      smoothBonus: 0,
      summaryText: '送达超时（小费清零）',
      tags: ['timeout'],
    };
  }
}

class DrunkRulePlugin implements IPassengerRule {
  readonly pluginType: RulePluginType = 'DrunkRule';
  private discomfort = 0;
  private triggeredWash = false;
  private readonly maxDiscomfort: number;
  private readonly hardBrakeDelta: number;
  private readonly hardTurnDelta: number;
  private readonly collisionDelta: number;
  private readonly smoothRecover: number;
  private readonly penaltyScale: number;
  private readonly washFee: number;
  private readonly successTipPct: number;

  constructor(private readonly passenger: PassengerConfigItem, suspensionLevel: number, econ: EconomyConfigFile) {
    this.maxDiscomfort = numParam(passenger, 'maxDiscomfort', 100);
    const line = econ.upgrades.lines.find((l) => l.id === 'suspension');
    const reduction = Math.min(0.45, suspensionLevel * (line?.rulePenaltyReductionPerLevel ?? 0.08));
    this.penaltyScale = 1 - reduction;

    this.hardBrakeDelta = numParam(passenger, 'hardBrakeDelta', 12) * this.penaltyScale;
    this.hardTurnDelta = numParam(passenger, 'hardTurnDelta', 10) * this.penaltyScale;
    this.collisionDelta = numParam(passenger, 'collisionDelta', 25) * this.penaltyScale;
    this.smoothRecover = numParam(passenger, 'smoothRecoverPerSec', 2);
    this.washFee = numParam(passenger, 'washFee', econ.services.carWashFee);
    this.successTipPct = numParam(passenger, 'successTipPct', 20);
  }

  onStart(): void {}

  onUpdate(dt: number, speed: number): RuleProgressUI {
    if (speed > 1 && !this.triggeredWash) {
      this.discomfort = Math.max(0, this.discomfort - this.smoothRecover * dt);
    }
    return {
      pluginType: this.pluginType,
      label: '不适进度',
      value: Math.round(this.discomfort),
      maxValue: this.maxDiscomfort,
      warning: this.discomfort >= 70,
      extraText: `${Math.round(this.discomfort)}/${this.maxDiscomfort}`,
    };
  }

  private addDiscomfort(amount: number): void {
    this.discomfort = Math.min(this.maxDiscomfort, this.discomfort + amount);
    if (this.discomfort >= this.maxDiscomfort) {
      this.triggeredWash = true;
    }
  }

  onHardBrake(): void {
    this.addDiscomfort(this.hardBrakeDelta);
  }

  onHardTurn(): void {
    this.addDiscomfort(this.hardTurnDelta);
  }

  onCollision(): void {
    this.addDiscomfort(this.collisionDelta);
  }

  onViolation(): void {}
  onLandmarkPassed(): void {}

  evaluate(): RuleEvaluationResult {
    if (this.triggeredWash || this.discomfort >= this.maxDiscomfort) {
      return {
        pluginType: this.pluginType,
        failedOrder: false,
        triggerWashEvent: true,
        washFee: this.washFee,
        extraCosts: this.washFee,
        tipMultiplierBonus: 0,
        flatTipBonus: 0,
        onTimeBonus: 0,
        forceZeroTip: true,
        halveTip: false,
        starCap: 3,
        starFloor: 1,
        starDelta: -1,
        smoothBonus: 0,
        summaryText: `不适满格（洗车 -${this.washFee}元）`,
        tags: ['drunk'],
      };
    }

    return {
      pluginType: this.pluginType,
      failedOrder: false,
      triggerWashEvent: false,
      washFee: 0,
      extraCosts: 0,
      tipMultiplierBonus: this.successTipPct / 100,
      flatTipBonus: 0,
      onTimeBonus: 0,
      forceZeroTip: false,
      halveTip: false,
      starCap: 5,
      starFloor: 1,
      starDelta: 0,
      smoothBonus: this.discomfort < 30 ? 0.5 : 0,
      summaryText: `平稳护送 (+${this.successTipPct}% 小费)`,
      tags: ['comfort', 'clean'],
    };
  }
}

class SafeRulePlugin implements IPassengerRule {
  readonly pluginType: RulePluginType = 'SafeRule';
  private violationCount = 0;
  private readonly maxViolations: number;
  private readonly zeroTipPct: number;
  private readonly zeroBonus: number;
  private readonly failStarCap: number;

  constructor(private readonly passenger: PassengerConfigItem) {
    this.maxViolations = numParam(passenger, 'maxViolations', 2);
    this.zeroTipPct = numParam(passenger, 'zeroViolationTipPct', 0);
    this.zeroBonus = numParam(passenger, 'zeroViolationBonus', 0);
    this.failStarCap = numParam(passenger, 'failStarCap', 2);
  }

  onStart(): void {}

  onUpdate(): RuleProgressUI {
    return {
      pluginType: this.pluginType,
      label: '安全违规计数',
      value: this.violationCount,
      maxValue: this.maxViolations + 1,
      warning: this.violationCount >= this.maxViolations,
      extraText: `${this.violationCount}/${this.maxViolations + 1} 次`,
    };
  }

  onHardBrake(): void {}
  onHardTurn(): void {}
  onCollision(impactSpeed: number, targetTag: string): void {
    if (targetTag !== 'prop' && impactSpeed >= 2) {
      this.violationCount++;
    }
  }

  onViolation(record: ViolationRecord): void {
    if (record.kind === 'red_light' || record.kind === 'solid_line') {
      this.violationCount++;
    }
  }

  onLandmarkPassed(): void {}

  evaluate(): RuleEvaluationResult {
    if (this.violationCount === 0) {
      return {
        pluginType: this.pluginType,
        failedOrder: false,
        triggerWashEvent: false,
        washFee: 0,
        extraCosts: 0,
        tipMultiplierBonus: this.zeroTipPct / 100,
        flatTipBonus: this.zeroBonus,
        onTimeBonus: 0,
        forceZeroTip: false,
        halveTip: false,
        starCap: 5,
        starFloor: 1,
        starDelta: 0,
        smoothBonus: 0.5,
        summaryText: '零违规安全送达',
        tags: ['clean', 'night'],
      };
    }

    const exceeded = this.violationCount > this.maxViolations;
    return {
      pluginType: this.pluginType,
      failedOrder: false,
      triggerWashEvent: false,
      washFee: 0,
      extraCosts: 0,
      tipMultiplierBonus: 0,
      flatTipBonus: 0,
      onTimeBonus: 0,
      forceZeroTip: exceeded,
      halveTip: false,
      starCap: exceeded ? this.failStarCap : 4,
      starFloor: 1,
      starDelta: exceeded ? -1 : 0,
      smoothBonus: 0,
      summaryText: exceeded ? `违规达上限（星级上限 ${this.failStarCap} 星）` : `安全违规 ${this.violationCount} 次`,
      tags: ['violation'],
    };
  }
}

class ComfortRulePlugin implements IPassengerRule {
  readonly pluginType: RulePluginType = 'ComfortRule';
  private comfort = 100;
  private readonly targetComfort: number;
  private readonly brakeCost: number;
  private readonly turnCost: number;
  private readonly successTipPct: number;
  private readonly failStarCap: number;
  private readonly minStarFloor: number;
  private readonly failHalfTip: boolean;

  constructor(private readonly passenger: PassengerConfigItem, suspensionLevel: number, econ: EconomyConfigFile) {
    const line = econ.upgrades.lines.find((l) => l.id === 'suspension');
    const reduction = Math.min(0.45, suspensionLevel * (line?.rulePenaltyReductionPerLevel ?? 0.08));
    const scale = 1 - reduction;

    this.targetComfort = numParam(passenger, 'targetComfort', 70);
    this.brakeCost = numParam(passenger, 'hardBrakeCost', 8) * scale;
    const extraTurn = numParam(passenger, 'petExtraTurnCost', 0);
    this.turnCost = (numParam(passenger, 'hardTurnCost', 5) + extraTurn) * scale;
    this.successTipPct = numParam(passenger, 'successTipPct', 15);
    this.failStarCap = numParam(passenger, 'failStarCap', 5);
    this.minStarFloor = numParam(passenger, 'minStarFloor', 1);
    this.failHalfTip = boolParam(passenger, 'failHalfTip', false);
  }

  onStart(): void {}

  onUpdate(): RuleProgressUI {
    return {
      pluginType: this.pluginType,
      label: '舒适平稳度',
      value: Math.round(this.comfort),
      maxValue: 100,
      warning: this.comfort < this.targetComfort,
      extraText: `${Math.round(this.comfort)}/100 (目标 ${this.targetComfort})`,
    };
  }

  onHardBrake(): void {
    this.comfort = Math.max(0, this.comfort - this.brakeCost);
  }

  onHardTurn(): void {
    this.comfort = Math.max(0, this.comfort - this.turnCost);
  }

  onCollision(impactSpeed: number): void {
    const delta = impactSpeed > 12 ? 20 : impactSpeed >= 5 ? 12 : 5;
    this.comfort = Math.max(0, this.comfort - delta);
  }

  onViolation(): void {}
  onLandmarkPassed(): void {}

  evaluate(): RuleEvaluationResult {
    const passed = this.comfort >= this.targetComfort;
    if (passed) {
      return {
        pluginType: this.pluginType,
        failedOrder: false,
        triggerWashEvent: false,
        washFee: 0,
        extraCosts: 0,
        tipMultiplierBonus: this.successTipPct / 100,
        flatTipBonus: 0,
        onTimeBonus: 0,
        forceZeroTip: false,
        halveTip: false,
        starCap: 5,
        starFloor: this.minStarFloor,
        starDelta: 0,
        smoothBonus: 0.5,
        summaryText: `平稳度 ${Math.round(this.comfort)} 达标`,
        tags: ['comfort', 'clean'],
      };
    }

    return {
      pluginType: this.pluginType,
      failedOrder: false,
      triggerWashEvent: false,
      washFee: 0,
      extraCosts: 0,
      tipMultiplierBonus: this.failHalfTip ? this.successTipPct / 100 : 0,
      flatTipBonus: 0,
      onTimeBonus: 0,
      forceZeroTip: !this.failHalfTip,
      halveTip: this.failHalfTip,
      starCap: this.failStarCap,
      starFloor: this.minStarFloor,
      starDelta: -0.5,
      smoothBonus: 0,
      summaryText: `平稳度 ${Math.round(this.comfort)} 未达 ${this.targetComfort}`,
      tags: ['comfort_low'],
    };
  }
}

class TourRulePlugin implements IPassengerRule {
  readonly pluginType: RulePluginType = 'TourRule';
  private visited = new Set<string>();
  private readonly tipPerLandmark: number;
  private readonly targetCount: number;

  constructor(private readonly passenger: PassengerConfigItem) {
    this.tipPerLandmark = numParam(passenger, 'tipPerLandmark', 5);
    this.targetCount = numParam(passenger, 'landmarkCount', 2);
  }

  onStart(): void {}

  onUpdate(): RuleProgressUI {
    return {
      pluginType: this.pluginType,
      label: '地标打卡',
      value: this.visited.size,
      maxValue: this.targetCount,
      warning: false,
      extraText: `已打卡 ${this.visited.size} 处 (+${this.visited.size * this.tipPerLandmark}元)`,
    };
  }

  onHardBrake(): void {}
  onHardTurn(): void {}
  onCollision(): void {}
  onViolation(): void {}

  onLandmarkPassed(poiId: string): void {
    this.visited.add(poiId);
  }

  evaluate(): RuleEvaluationResult {
    const bonus = this.visited.size * this.tipPerLandmark;
    return {
      pluginType: this.pluginType,
      failedOrder: false,
      triggerWashEvent: false,
      washFee: 0,
      extraCosts: 0,
      tipMultiplierBonus: 0,
      flatTipBonus: bonus,
      onTimeBonus: 0,
      forceZeroTip: false,
      halveTip: false,
      starCap: 5,
      starFloor: 1,
      starDelta: 0,
      smoothBonus: this.visited.size > 0 ? 0.5 : 0,
      summaryText: this.visited.size > 0 ? `打卡 ${this.visited.size} 处地标 (+${bonus}元)` : '直达终点（无地标加成）',
      tags: this.visited.size > 0 ? ['tour', 'clean'] : ['default'],
    };
  }
}

class CargoRulePlugin implements IPassengerRule {
  readonly pluginType: RulePluginType = 'CargoRule';
  private readonly speedLimit: number;
  private readonly graceSec: number;
  private readonly comfortLossPerSec: number;
  private readonly collisionCargoFine: number;
  private readonly damageCapThreshold: number;
  private readonly failStarCap: number;
  private readonly successBonus: number;

  private overspeedAccum = 0;
  private comfortPenalty = 0;
  private cargoDamageCost = 0;
  private isOverspeed = false;

  constructor(private readonly passenger: PassengerConfigItem) {
    this.speedLimit = numParam(passenger, 'speedLimitMps', 18);
    this.graceSec = numParam(passenger, 'graceSec', 5);
    this.comfortLossPerSec = numParam(passenger, 'comfortLossPerSec', 2);
    this.collisionCargoFine = numParam(passenger, 'collisionCargoFine', 10);
    this.damageCapThreshold = numParam(passenger, 'cargoDamageStarCapThreshold', 30);
    this.failStarCap = numParam(passenger, 'failStarCap', 3);
    this.successBonus = numParam(passenger, 'successFlatBonus', 10);
  }

  onStart(): void {}

  onUpdate(dt: number, speed: number): RuleProgressUI {
    this.isOverspeed = Math.abs(speed) > this.speedLimit;
    if (this.isOverspeed) {
      this.overspeedAccum += dt;
      if (this.overspeedAccum > this.graceSec) {
        this.comfortPenalty += this.comfortLossPerSec * dt;
      }
    }
    return {
      pluginType: this.pluginType,
      label: `限速 ${this.speedLimit}m/s`,
      value: Math.round(Math.abs(speed)),
      maxValue: this.speedLimit,
      warning: this.isOverspeed || this.cargoDamageCost >= this.damageCapThreshold,
      extraText: this.isOverspeed ? `货箱超速！货损 ${this.cargoDamageCost}元` : `货损 ${this.cargoDamageCost}元`,
    };
  }

  onHardBrake(): void {}
  onHardTurn(): void {}

  onCollision(impactSpeed: number, targetTag: string): void {
    if (targetTag !== 'prop' && impactSpeed >= 2) {
      this.cargoDamageCost += this.collisionCargoFine;
    }
  }

  onViolation(): void {}
  onLandmarkPassed(): void {}

  evaluate(): RuleEvaluationResult {
    const damaged = this.cargoDamageCost >= this.damageCapThreshold;
    const cleanCargo = this.cargoDamageCost === 0 && this.comfortPenalty < 5;
    return {
      pluginType: this.pluginType,
      failedOrder: false,
      triggerWashEvent: false,
      washFee: 0,
      extraCosts: this.cargoDamageCost,
      tipMultiplierBonus: 0,
      flatTipBonus: cleanCargo ? this.successBonus : 0,
      onTimeBonus: 0,
      forceZeroTip: damaged,
      halveTip: false,
      starCap: damaged ? this.failStarCap : 5,
      starFloor: 1,
      starDelta: Math.round(-this.comfortPenalty / 10),
      smoothBonus: cleanCargo ? 0.5 : 0,
      summaryText: cleanCargo ? `货物完好 (+${this.successBonus}元)` : `货损扣款 ${this.cargoDamageCost}元`,
      tags: damaged ? ['cargo_damage'] : cleanCargo ? ['cargo', 'clean'] : ['default'],
    };
  }
}

export function createPassengerRule(
  passenger: PassengerConfigItem,
  recommendedSec: number,
  suspensionLevel: number,
  econ: EconomyConfigFile,
  isTutorial: boolean
): IPassengerRule {
  switch (passenger.pluginType) {
    case 'SpeedRule':
      return new SpeedRulePlugin(passenger, recommendedSec, isTutorial);
    case 'DrunkRule':
      return new DrunkRulePlugin(passenger, suspensionLevel, econ);
    case 'SafeRule':
      return new SafeRulePlugin(passenger);
    case 'ComfortRule':
      return new ComfortRulePlugin(passenger, suspensionLevel, econ);
    case 'TourRule':
      return new TourRulePlugin(passenger);
    case 'CargoRule':
      return new CargoRulePlugin(passenger);
  }
}
