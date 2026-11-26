export type CarTier = 'T1' | 'T2' | 'T3' | 'T4';
export type OrderType = 'normal' | 'rush' | 'mystery';
export type OrderState =
  | 'IDLE'
  | 'SELECT'
  | 'PICKUP'
  | 'DRIVING'
  | 'SETTLEMENT'
  | 'EVENT_PAUSE'
  | 'CANCELLED'
  | 'FAILED';

export type RulePluginType =
  | 'SpeedRule'
  | 'DrunkRule'
  | 'SafeRule'
  | 'ComfortRule'
  | 'TourRule'
  | 'CargoRule';

export type TimeSlot = 'day' | 'night' | 'all';
export type UpgradeLineId = 'power' | 'suspension' | 'interior';
export type ViolationKind = 'red_light' | 'solid_line' | 'collision' | 'speeding';
export type PauseEventKind = 'low_battery' | 'car_wash' | 'car_repair';

export interface CarConfigItem {
  id: string;
  name: string;
  displayName: string;
  tier: CarTier;
  price: number;
  rentalOnly: boolean;
  maxSpeed: number;
  acceleration: number;
  brakeForce: number;
  turnSpeed: number;
  batteryCapacity: number;
  energyPerOrder: number;
  dailyRent: number;
  dailyMaintenance: number;
  fareMultiplier: number;
  unlockedOrders: OrderType[];
  modelBundle: string;
  prefabPath: string;
  bodyColor: string;
}

export interface CarConfigFile {
  version: string;
  cars: CarConfigItem[];
}

export interface CollisionTierConfig {
  id: 'light' | 'medium' | 'heavy';
  maxSpeedExclusive: number;
  fine: number;
  damage: number;
  satisfactionDelta: number;
  starPenaltyEveryN?: number;
  starPenalty: number;
}

export interface UpgradeLineConfig {
  id: UpgradeLineId;
  name: string;
  maxLevel: number;
  costs: number[];
  accelBonusPerLevel?: number;
  maxSpeedBonusPerLevel?: number;
  rulePenaltyReductionPerLevel?: number;
  tipBonusPerLevel?: number;
  goodReviewBoostPerLevel?: number;
  effectDesc: string;
}

export interface EconomyConfigFile {
  version: string;
  fare: {
    baseFlagFall: number;
    perKmRate: number;
    tierMultipliers: Record<CarTier, number>;
    rushMultiplier: number;
    rushOnTimeBonus: number;
    mysteryMinMultiplier: number;
    mysteryMaxMultiplier: number;
  };
  services: {
    electricityPricePerUnit: number;
    lowBatteryWarningPct: number;
    chargeAnimSec: number;
    carWashFee: number;
    repairFee: number;
    rescueFee: number;
  };
  dayCycle: {
    ordersPerDay: number;
    daytimeEndOrderIndex: number;
    tutorialInitialCoins: number;
  };
  violations: {
    redLight: {
      fine: number;
      stopLineWidth: number;
      minCrossSpeed: number;
      rearEndExemptionSec: number;
      cooldownSec: number;
      starPenalty: number;
      warningStreakThreshold: number;
    };
    solidLine: {
      fine: number;
      minHoldSec: number;
      maxCrossCenterMeters: number;
      cooldownSec: number;
      starPenalty: number;
    };
    collision: {
      maxDamage: number;
      damagedSpeedScale: number;
      tiers: CollisionTierConfig[];
    };
    speeding: {
      fine: number;
      strictZoneRadius: number;
      strictZoneLimit: number;
      cargoDefaultLimit: number;
      graceSec: number;
      cooldownSec: number;
    };
  };
  upgrades: {
    lines: UpgradeLineConfig[];
  };
  physicsBaseline: {
    naturalDampingK: number;
    reverseHoldDelaySec: number;
    reverseMaxSpeed: number;
    stopSpeedThreshold: number;
    forwardRaycastDist: number;
    cameraFollowDelaySec: number;
    cameraFovMin: number;
    cameraFovMax: number;
    cameraFar: number;
    fogStart: number;
    fogEnd: number;
  };
}

export interface OrderTypeConfig {
  type: OrderType;
  label: string;
  weight: number;
  fareMultiplier?: number;
  fareMultiplierMin?: number;
  fareMultiplierMax?: number;
  onTimeBonus: number;
  countdownScale: number;
}

export interface OrderConfigFile {
  version: string;
  orderTypes: OrderTypeConfig[];
  timing: {
    idleWaitMinSec: number;
    idleWaitMaxSec: number;
    selectCountdownSec: number;
    selectShakeLastSec: number;
    cardsMin: number;
    cardsMax: number;
    pickupSpeedLimit: number;
    pickupBaseSec: number;
    pickupSecPer100m: number;
    recommendedSpeedMps: number;
    cancelDisplaySec: number;
    cancelCompensation: number;
  };
  rules: {
    consecutiveRejectGuarantee: number;
    passengerCooldownOrders: number;
    odPairCooldownOrders: number;
    mysteryPriorityPassengers: string[];
    tutorialPassengerId: string;
    tutorialCountdownScale: number;
  };
}

export interface PassengerConfigItem {
  id: string;
  index: number;
  name: string;
  avatarKey: string;
  pluginType: RulePluginType;
  pluginParams: Record<string, number | boolean>;
  districts: string[];
  timeSlot: TimeSlot;
  fareMultiplier: number;
  preferOrderTypes: OrderType[];
  textGroupId: string;
  reviewGroupId: string;
  successDesc: string;
  failDesc: string;
}

export interface PassengerConfigFile {
  version: string;
  passengers: PassengerConfigItem[];
}

export interface POIItem {
  id: string;
  name: string;
  district: string;
  type: 'passenger' | 'landmark' | 'charge' | 'wash' | 'repair';
  x: number;
  z: number;
  mvp: boolean;
  nearestNode: string;
  strictZone?: boolean;
}

export interface ShortcutConfig {
  id: string;
  name: string;
  mode: 'mvp' | 'full';
  fromNode: string;
  toNode: string;
  waypoints: Array<{ x: number; z: number }>;
}

export interface POIConfigFile {
  version: string;
  cities: {
    mvp: { blockGrid: number; nodeGrid: number; blockSize: number; roadWidth: number; shortcutIds: string[] };
    full: { blockGrid: number; nodeGrid: number; blockSize: number; roadWidth: number; shortcutIds: string[] };
  };
  districts: Array<{ id: string; name: string; color: string; strictSpeedLimit?: number }>;
  shortcuts: ShortcutConfig[];
  pois: POIItem[];
}

export interface TaggedReviewLine {
  tag: string;
  text: string;
}

export interface PassengerTextGroup {
  entry: string[];
  mid: string[];
  good: TaggedReviewLine[];
  bad: TaggedReviewLine[];
}

export interface TextConfigFile {
  version: string;
  places: string[];
  pedestrianBubbles: string[];
  systemTips: string[];
  passengers: Record<string, PassengerTextGroup>;
}

export interface LevelRefreshConfigFile {
  version: string;
  unlocks: Array<{ tier: CarTier; unlockedPassengers: string[] }>;
  mvpSubset: { passengers: string[] };
  districtWeights: {
    day: Record<string, number>;
    night: Record<string, number>;
  };
}

export interface CarUpgradesState {
  power: number;
  suspension: number;
  interior: number;
}

export interface GameSettings {
  autoCruise: boolean;
  autoCenter: boolean;
  voiceEnabled: boolean;
  musicVolume: number;
  sfxVolume: number;
  vibrationEnabled: boolean;
  fpsMode: 'auto' | '30' | '60';
}

export interface DailyProgressState {
  dayIndex: number;
  ordersCompletedToday: number;
  grossIncomeToday: number;
  tipsToday: number;
  finesToday: number;
  washCostToday: number;
  repairCostToday: number;
  rescueCostToday: number;
  energyUsedToday: number;
  yesterdayNetIncome: number;
}

export interface SaveDataV2 {
  saveVersion: number;
  coins: number;
  currentCarId: string;
  ownedCars: string[];
  carUpgrades: Record<string, CarUpgradesState>;
  battery: number;
  carDamage: number;
  dailyProgress: DailyProgressState;
  totalOrders: number;
  totalIncome: number;
  settings: GameSettings;
  tutorialStep: number;
  tutorialCompleted: boolean;
  recentPassengerIds: string[];
  recentOdPairs: string[];
  consecutiveRejects: number;
  lastSavedAt: number;
}

export interface OrderCardOffer {
  offerId: string;
  orderType: OrderType;
  passenger: PassengerConfigItem;
  pickupPoi: POIItem;
  dropoffPoi: POIItem;
  pickupPlaceName: string;
  dropoffPlaceName: string;
  distanceKm: number;
  estimatedBaseFare: number;
  estimatedBonus: number;
  countdownLimitSec: number;
  specialNote: string;
  isMystery: boolean;
  isTutorial: boolean;
}

export interface ViolationRecord {
  kind: ViolationKind;
  fine: number;
  starPenalty: number;
  damageDelta: number;
  timestamp: number;
  detail: string;
}

export interface SettlementSummary {
  orderId: string;
  orderType: OrderType;
  passengerId: string;
  passengerName: string;
  baseFare: number;
  onTimeBonus: number;
  tip: number;
  violationFines: number;
  extraCosts: number;
  totalIncome: number;
  stars: number;
  reviewText: string;
  ruleSummary: string;
  events: string[];
  isTutorialOrder: boolean;
}

export interface DailyBillSummary {
  dayIndex: number;
  ordersCompleted: number;
  grossIncome: number;
  rentCost: number;
  electricityCost: number;
  maintenanceCost: number;
  finesCost: number;
  serviceCost: number;
  netIncome: number;
  yesterdayNetIncome: number;
  nextCarName: string;
  nextCarPrice: number;
  currentCoins: number;
}
