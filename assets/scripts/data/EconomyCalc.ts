import type {
  CarConfigItem,
  CarTier,
  DailyBillSummary,
  DailyProgressState,
  EconomyConfigFile,
  OrderCardOffer,
  PassengerConfigItem,
  SettlementSummary,
  TextConfigFile,
} from './ConfigTypes';
import type { RuleEvaluationResult } from '../gameplay/rules/PassengerRules';

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * 第 11.2 节基础计价公式：
 * 基础车费 = (起步价 12 + 里程费 6 * km) * 档位系数 * 乘客倍率
 */
export function computeBaseFare(
  distanceKm: number,
  tier: CarTier,
  passengerMultiplier: number,
  econ: EconomyConfigFile
): number {
  const tierMult = econ.fare.tierMultipliers[tier] ?? 1.0;
  const raw = (econ.fare.baseFlagFall + econ.fare.perKmRate * distanceKm) * tierMult * passengerMultiplier;
  return Math.round(raw);
}

/**
 * 选单阶段计算星级与结算总收入（第 3.3 & 11.2 节）
 */
export function computeOrderSettlement(params: {
  offer: OrderCardOffer;
  car: CarConfigItem;
  interiorLevel: number;
  econ: EconomyConfigFile;
  texts: TextConfigFile;
  ruleResult: RuleEvaluationResult;
  violationFines: number;
  violationStarPenalty: number;
  collisionStarPenalty: number;
  hasCollided: boolean;
  mysteryRoll?: number;
}): SettlementSummary {
  const {
    offer,
    car,
    interiorLevel,
    econ,
    texts,
    ruleResult,
    violationFines,
    violationStarPenalty,
    collisionStarPenalty,
    hasCollided,
  } = params;

  const baseForTier = computeBaseFare(offer.distanceKm, car.tier, offer.passenger.fareMultiplier, econ);
  let effectiveBaseFare = baseForTier;

  if (offer.orderType === 'rush') {
    effectiveBaseFare = Math.round(baseForTier * econ.fare.rushMultiplier);
  } else if (offer.orderType === 'mystery') {
    const roll = params.mysteryRoll ?? 0.55;
    const minM = econ.fare.mysteryMinMultiplier;
    const maxM = econ.fare.mysteryMaxMultiplier;
    // 神秘单超时（例如逃婚新娘超时）按普通单结算；准时按 [0.8, 3.0] 区间揭晓
    const m = ruleResult.tags.indexOf('timeout') >= 0 ? 1.0 : minM + (maxM - minM) * clamp(roll, 0, 1);
    effectiveBaseFare = Math.max(Math.round(baseForTier * 0.8), Math.round(baseForTier * m));
  }

  const timeoutPenalty = ruleResult.tags.indexOf('timeout') >= 0 ? 1 : 0;
  const rawStars =
    5 -
    timeoutPenalty -
    collisionStarPenalty * 0.5 -
    violationStarPenalty +
    ruleResult.starDelta +
    ruleResult.smoothBonus;

  let stars = Math.round(clamp(rawStars, ruleResult.starFloor, ruleResult.starCap));
  // 空调/内饰等级提升好评保底概率（第 6.2 节）
  if (interiorLevel >= 3 && stars === 3 && !hasCollided && violationFines === 0) {
    stars = 4;
  }

  const interiorLine = econ.upgrades.lines.find((l) => l.id === 'interior');
  const interiorTipBonus = interiorLevel * (interiorLine?.tipBonusPerLevel ?? 0.04);
  const baseStarTipRate = stars >= 5 ? 0.12 : stars === 4 ? 0.06 : 0;

  let tip = 0;
  if (!ruleResult.forceZeroTip) {
    const totalRate = clamp(baseStarTipRate + ruleResult.tipMultiplierBonus + interiorTipBonus, 0, 0.5);
    tip = Math.round(effectiveBaseFare * totalRate) + ruleResult.flatTipBonus;
    if (ruleResult.halveTip) {
      tip = Math.round(tip * 0.5);
    }
  }

  const onTimeBonus = offer.orderType === 'rush' && ruleResult.tags.indexOf('timeout') < 0
    ? Math.max(ruleResult.onTimeBonus, econ.fare.rushOnTimeBonus)
    : ruleResult.onTimeBonus;

  const extraCosts = ruleResult.extraCosts;
  const totalIncome = effectiveBaseFare + onTimeBonus + tip - violationFines - extraCosts;

  const events: string[] = [...ruleResult.tags];
  if (hasCollided && events.indexOf('collision') < 0) events.unshift('collision');
  if (violationFines > 0 && events.indexOf('violation') < 0) events.push('violation');

  const reviewText = pickEventLinkedReview(offer.passenger, texts, stars, events);

  return {
    orderId: offer.offerId,
    orderType: offer.orderType,
    passengerId: offer.passenger.id,
    passengerName: offer.passenger.name,
    baseFare: effectiveBaseFare,
    onTimeBonus,
    tip,
    violationFines,
    extraCosts,
    totalIncome,
    stars,
    reviewText,
    ruleSummary: ruleResult.summaryText,
    events,
    isTutorialOrder: offer.isTutorial,
  };
}

/**
 * 评语必须与本单真实事件挂钩（第 3.3 节 & AC-PAS-05）
 */
export function pickEventLinkedReview(
  passenger: PassengerConfigItem,
  texts: TextConfigFile,
  stars: number,
  events: readonly string[]
): string {
  const group = texts.passengers[passenger.textGroupId];
  if (!group) return '谢谢师傅送达！';

  const isGood = stars >= 4 && events.indexOf('collision') < 0 && events.indexOf('timeout') < 0 && events.indexOf('drunk') < 0;
  const pool = isGood ? group.good : group.bad;

  for (const tag of events) {
    const match = pool.find((line) => line.tag === tag);
    if (match) return match.text;
  }
  const def = pool.find((line) => line.tag === 'default') ?? pool[0];
  return def ? def.text : '行程已结束。';
}

/**
 * 计算每日账单（第 6.3 节 & 附录 A）
 */
export function computeDailyBill(params: {
  daily: DailyProgressState;
  car: CarConfigItem;
  allCars: readonly CarConfigItem[];
  ownedCars: readonly string[];
  currentCoins: number;
  econ: EconomyConfigFile;
}): DailyBillSummary {
  const { daily, car, allCars, ownedCars, currentCoins, econ } = params;
  const electricityCost = Math.round(daily.energyUsedToday * econ.services.electricityPricePerUnit);
  const rentCost = car.dailyRent;
  const maintenanceCost = car.dailyMaintenance;
  const serviceCost = daily.washCostToday + daily.repairCostToday + daily.rescueCostToday;
  const netIncome =
    daily.grossIncomeToday - rentCost - electricityCost - maintenanceCost - daily.finesToday - serviceCost;

  const nextCar =
    allCars.find((c) => ownedCars.indexOf(c.id) < 0 && c.price > 0) ?? allCars[allCars.length - 1];

  return {
    dayIndex: daily.dayIndex,
    ordersCompleted: daily.ordersCompletedToday,
    grossIncome: daily.grossIncomeToday,
    rentCost,
    electricityCost,
    maintenanceCost,
    finesCost: daily.finesToday,
    serviceCost,
    netIncome,
    yesterdayNetIncome: daily.yesterdayNetIncome,
    nextCarName: nextCar.name,
    nextCarPrice: nextCar.price,
    currentCoins,
  };
}
