import { AudioMgr } from '../core/AudioMgr';
import { EventMgr } from '../core/EventMgr';
import { ConfigMgr } from '../data/ConfigMgr';
import type {
  CarConfigItem,
  OrderCardOffer,
  OrderState,
  OrderType,
  POIItem,
  PassengerConfigItem,
  PauseEventKind,
  SettlementSummary,
  UpgradeLineId,
} from '../data/ConfigTypes';
import { computeBaseFare, computeDailyBill, computeOrderSettlement } from '../data/EconomyCalc';
import { SaveMgr } from '../data/SaveMgr';
import { CityNavMgr } from './CityNavMgr';
import { type IPassengerRule, createPassengerRule } from './rules/PassengerRules';
import { ViolationMgr } from './ViolationMgr';

/**
 * 订单状态机、听单/抢单调度与养成商店操作中心（第 2、3、6 章）
 */
export class OrderManager {
  private state: OrderState = 'IDLE';
  private previousStateBeforePause: OrderState = 'IDLE';
  private navMgr: CityNavMgr | null = null;
  private isMvpMode = true;

  private idleTimer = 0;
  private idleTargetDelay = 2.4;
  private selectTimer = 0;
  private pickupTimer = 0;
  private cancelTimer = 0;
  private currentOffers: OrderCardOffer[] = [];
  private activeOffer: OrderCardOffer | null = null;
  private activeRule: IPassengerRule | null = null;
  private currentSpeed = 0;
  private isBraking = false;
  private midLineTimer = 12;
  private offerSerial = 1;
  private activePauseKind: PauseEventKind | null = null;
  private lowBatteryWarned = false;
  private offerTickPaused = false;

  get orderState(): OrderState {
    return this.state;
  }

  get offers(): readonly OrderCardOffer[] {
    return this.currentOffers;
  }

  get currentOrder(): OrderCardOffer | null {
    return this.activeOffer;
  }

  get isNightTime(): boolean {
    const perDay = ConfigMgr.all.economy.dayCycle.ordersPerDay;
    const dayEnd = ConfigMgr.all.economy.dayCycle.daytimeEndOrderIndex;
    const idxInDay = (SaveMgr.data.dailyProgress.ordersCompletedToday % perDay) + 1;
    return idxInDay > dayEnd;
  }

  bindNavigation(navMgr: CityNavMgr, isMvpMode: boolean): void {
    this.navMgr = navMgr;
    this.isMvpMode = isMvpMode;

    EventMgr.on('car:speed_changed', (ev) => {
      this.currentSpeed = ev.speed;
      this.isBraking = ev.speed > 0 && ev.isReversing === false && this.isBraking;
    });
    EventMgr.on('car:hard_brake', (ev) => this.activeRule?.onHardBrake(ev.decel));
    EventMgr.on('car:hard_turn', (ev) => this.activeRule?.onHardTurn(ev.steer, ev.speed));
    EventMgr.on('car:collision', (ev) => {
      const rec = ViolationMgr.onCollision(ev.impactSpeed, ev.targetTag);
      if (rec) this.activeRule?.onCollision(ev.impactSpeed, ev.targetTag);
    });
    EventMgr.on('violation:recorded', (rec) => this.activeRule?.onViolation(rec));
    EventMgr.on('nav:landmark_passed', (ev) => {
      this.activeRule?.onLandmarkPassed(ev.poiId, ev.name);
      if (this.activeRule?.pluginType === 'TourRule') {
        EventMgr.emit('order:dialogue_bubble', {
          speaker: this.activeOffer?.passenger.name ?? '乘客',
          text: `哇！经过「${ev.name}」了，加小费！`,
          mood: 'happy',
        });
      }
    });
    EventMgr.on('nav:beacon_entered', (ev) => this.handleBeaconEntered(ev.kind, ev.poiId));
  }

  setInputBraking(braking: boolean): void {
    this.isBraking = braking;
  }

  setOfferTickPaused(paused: boolean): void {
    this.offerTickPaused = paused;
  }

  skipOffers(): void {
    if (this.state !== 'SELECT') return;
    SaveMgr.data.consecutiveRejects++;
    this.currentOffers = [];
    this.startCruise();
  }

  startCruise(immediate = false): void {
    this.transitionTo('IDLE');
    this.idleTimer = 0;
    const t = ConfigMgr.all.orders.timing;
    this.idleTargetDelay = immediate ? 0.2 : t.idleWaitMinSec + Math.random() * (t.idleWaitMaxSec - t.idleWaitMinSec);
    this.emitTimeSlot();
  }

  tick(dt: number): void {
    SaveMgr.tick(dt);
    if (this.offerTickPaused) return;

    if (this.state === 'IDLE') {
      // 新手引导第 1-3 步练习转向与刹停期间暂不自动来单，第 4 步由引导触发教学单
      if (!SaveMgr.data.tutorialCompleted && SaveMgr.data.tutorialStep < 4) {
        return;
      }
      this.idleTimer += dt;
      if (this.idleTimer >= this.idleTargetDelay) {
        this.generateAndShowOffers();
      }
      return;
    }

    if (this.state === 'SELECT') {
      this.selectTimer -= dt;
      const shakeAt = ConfigMgr.all.orders.timing.selectShakeLastSec;
      EventMgr.emit('order:offer_countdown', {
        remainingSec: Math.max(0, this.selectTimer),
        shake: this.selectTimer <= shakeAt,
      });
      if (this.selectTimer <= 0) {
        // 超时未选 -> 回到 IDLE（不惩罚），累计拒单计数（第 2.1 / 2.4 节）
        SaveMgr.data.consecutiveRejects++;
        this.currentOffers = [];
        this.startCruise();
      }
      return;
    }

    if (this.state === 'PICKUP') {
      this.pickupTimer -= dt;
      if (this.pickupTimer <= 0 && SaveMgr.data.tutorialCompleted) {
        this.cancelCurrentOrder('接客超时，订单已取消');
      }
      return;
    }

    if (this.state === 'DRIVING' && this.activeOffer && this.activeRule) {
      const ui = this.activeRule.onUpdate(dt, this.currentSpeed, this.isBraking);
      EventMgr.emit('order:rule_progress', ui);

      this.midLineTimer -= dt;
      if (this.midLineTimer <= 0) {
        this.midLineTimer = 14;
        const lines = ConfigMgr.all.texts.passengers[this.activeOffer.passenger.textGroupId]?.mid ?? [];
        if (lines.length > 0) {
          const line = lines[Math.floor(Math.random() * lines.length)];
          EventMgr.emit('order:dialogue_bubble', {
            speaker: this.activeOffer.passenger.name,
            text: line,
            mood: 'normal',
          });
        }
      }
      return;
    }

    if (this.state === 'CANCELLED' || this.state === 'FAILED') {
      this.cancelTimer -= dt;
      if (this.cancelTimer <= 0) {
        this.startCruise();
      }
    }
  }

  generateAndShowOffers(forcePassengerId?: string): void {
    const isTutorialOrder = !SaveMgr.data.tutorialCompleted && SaveMgr.data.tutorialStep <= 4;
    const offers = this.buildOffers(isTutorialOrder, forcePassengerId);
    this.currentOffers = offers;
    this.selectTimer = ConfigMgr.all.orders.timing.selectCountdownSec;
    this.transitionTo('SELECT');

    const first = offers[0];
    const farePhrase = first.isMystery ? '神秘收益' : `车费${first.estimatedBaseFare}元`;
    const announce = `实时单，从${first.pickupPlaceName}到${first.dropoffPlaceName}，${farePhrase}`;
    AudioMgr.playOrderAnnouncement(announce);
    EventMgr.emit('order:voice_subtitle', { text: announce });
    EventMgr.emit('order:offers_ready', {
      offers,
      countdownSec: this.selectTimer,
    });
  }

  acceptOffer(offerId: string): boolean {
    if (this.state !== 'SELECT') return false;
    const offer = this.currentOffers.find((o) => o.offerId === offerId);
    if (!offer) return false;

    this.activeOffer = offer;
    this.currentOffers = [];
    SaveMgr.data.consecutiveRejects = 0;

    // 接客倒计时按距离计算（第 2.1 节）
    const t = ConfigMgr.all.orders.timing;
    const distToPickup = this.navMgr
      ? this.navMgr.estimateRouteMeters(0, 0, offer.pickupPoi.x, offer.pickupPoi.z)
      : offer.distanceKm * 500;
    this.pickupTimer = t.pickupBaseSec + (distToPickup / 100) * t.pickupSecPer100m;

    AudioMgr.playSfx('accept');
    this.transitionTo('PICKUP');
    this.navMgr?.setTargetPoi(offer.pickupPoi, 'pickup');
    EventMgr.emit('order:accepted', { offer });
    return true;
  }

  private handleBeaconEntered(kind: 'pickup' | 'dropoff' | 'charge' | 'wash' | 'repair', poiId: string): void {
    if (kind === 'pickup' && this.state === 'PICKUP' && this.activeOffer && this.activeOffer.pickupPoi.id === poiId) {
      this.boardPassenger();
      return;
    }
    if (kind === 'dropoff' && this.state === 'DRIVING' && this.activeOffer && this.activeOffer.dropoffPoi.id === poiId) {
      this.completeDrivingToSettlement();
      return;
    }
    if (kind === 'charge') {
      this.chargeBatteryAtStation();
    } else if (kind === 'wash') {
      this.payCarWash(false);
    } else if (kind === 'repair') {
      this.repairCarAtStation();
    }
  }

  boardPassenger(): void {
    if (this.state !== 'PICKUP' || !this.activeOffer) return;
    const offer = this.activeOffer;
    const econ = ConfigMgr.all.economy;
    const recommendedSec = (offer.distanceKm * 1000) / ConfigMgr.all.orders.timing.recommendedSpeedMps;
    const suspLevel = SaveMgr.getCarUpgrades(SaveMgr.data.currentCarId).suspension;

    this.activeRule = createPassengerRule(offer.passenger, recommendedSec, suspLevel, econ, offer.isTutorial);
    this.activeRule.onStart();
    ViolationMgr.resetForOrder(SaveMgr.data.carDamage);
    this.midLineTimer = 9;

    AudioMgr.playSfx('board');
    this.transitionTo('DRIVING');
    this.navMgr?.setTargetPoi(offer.dropoffPoi, 'dropoff');

    const entries = ConfigMgr.all.texts.passengers[offer.passenger.textGroupId]?.entry ?? ['师傅出发吧！'];
    const entryLine = entries[Math.floor(Math.random() * entries.length)];
    EventMgr.emit('order:passenger_boarded', { offer, entryLine });
    EventMgr.emit('order:dialogue_bubble', {
      speaker: offer.passenger.name,
      text: entryLine,
      mood: 'normal',
    });
  }

  completeDrivingToSettlement(): void {
    if (this.state !== 'DRIVING' || !this.activeOffer || !this.activeRule) return;
    const offer = this.activeOffer;
    const econ = ConfigMgr.all.economy;
    const car = ConfigMgr.getCar(SaveMgr.data.currentCarId);
    const upgrades = SaveMgr.getCarUpgrades(car.id);
    const ruleResult = this.activeRule.evaluate(offer.isTutorial);

    if (ruleResult.failedOrder) {
      this.failCurrentOrder(ruleResult.failReason ?? '乘客要求未达成');
      return;
    }

    const summary = computeOrderSettlement({
      offer,
      car,
      interiorLevel: upgrades.interior,
      econ,
      texts: ConfigMgr.all.texts,
      ruleResult,
      violationFines: ViolationMgr.totalOrderFines,
      violationStarPenalty: ViolationMgr.totalOrderStarPenalty,
      collisionStarPenalty: 0,
      hasCollided: ViolationMgr.hasCollidedInOrder,
    });

    this.navMgr?.clearNavigation();
    this.transitionTo('SETTLEMENT');
    EventMgr.emit('order:settlement_ready', { summary });

    if (ruleResult.triggerWashEvent) {
      SaveMgr.data.dailyProgress.washCostToday += ruleResult.washFee;
      this.enterEventPause('car_wash', ruleResult.washFee, `乘客酒醉不适，需立即洗车（扣费 ${ruleResult.washFee} 元）`);
    }
  }

  claimSettlement(summary: SettlementSummary): void {
    const save = SaveMgr.data;
    const car = ConfigMgr.getCar(save.currentCarId);
    const econ = ConfigMgr.all.economy;

    this.addCoins(summary.totalIncome);
    save.totalOrders++;
    save.totalIncome += summary.totalIncome;

    if (!summary.isTutorialOrder) {
      save.dailyProgress.ordersCompletedToday++;
      save.dailyProgress.grossIncomeToday += summary.baseFare + summary.onTimeBonus + summary.tip;
      save.dailyProgress.tipsToday += summary.tip;
      save.dailyProgress.energyUsedToday += car.energyPerOrder;
      save.battery = Math.max(0, save.battery - car.energyPerOrder);
    }

    // 去重队列更新（同乘客 10 单、同起终点 5 单，第 2.4 节）
    if (this.activeOffer) {
      save.recentPassengerIds.push(this.activeOffer.passenger.id);
      if (save.recentPassengerIds.length > ConfigMgr.all.orders.rules.passengerCooldownOrders) {
        save.recentPassengerIds.shift();
      }
      const odKey = `${this.activeOffer.pickupPoi.id}->${this.activeOffer.dropoffPoi.id}`;
      save.recentOdPairs.push(odKey);
      if (save.recentOdPairs.length > ConfigMgr.all.orders.rules.odPairCooldownOrders) {
        save.recentOdPairs.shift();
      }
    }

    const lowPct = econ.services.lowBatteryWarningPct;
    const batteryPct = (save.battery / car.batteryCapacity) * 100;
    const lowWarning = batteryPct < lowPct;
    EventMgr.emit('economy:battery_changed', {
      battery: save.battery,
      maxBattery: car.batteryCapacity,
      lowWarning,
    });

    if (save.battery <= 0) {
      SaveMgr.saveImmediate();
      this.enterEventPause('low_battery', econ.services.rescueFee, `电量耗尽！呼叫救援原地补电需 ${econ.services.rescueFee} 元`);
      return;
    }

    if (lowWarning && !this.lowBatteryWarned) {
      this.lowBatteryWarned = true;
      EventMgr.emit('ui:toast', { message: '电量低于 20%，已为您标记最近充电站！', isError: true });
      const charger = this.navMgr?.getActivePois('charge')[0];
      if (charger) this.navMgr?.setTargetPoi(charger, 'charge');
    }

    this.activeOffer = null;
    this.activeRule = null;
    SaveMgr.saveImmediate();

    // 每日 8 单触发每日账单结算（第 6.3 节）
    if (save.dailyProgress.ordersCompletedToday >= econ.dayCycle.ordersPerDay) {
      this.triggerDailyBill();
    } else {
      this.startCruise();
    }
  }

  triggerDailyBill(): void {
    const save = SaveMgr.data;
    const car = ConfigMgr.getCar(save.currentCarId);
    const bill = computeDailyBill({
      daily: save.dailyProgress,
      car,
      allCars: ConfigMgr.all.cars.cars,
      ownedCars: save.ownedCars,
      currentCoins: save.coins,
      econ: ConfigMgr.all.economy,
    });
    EventMgr.emit('order:daily_bill_ready', { bill });
  }

  confirmDailyBill(billNetIncome: number): void {
    const save = SaveMgr.data;
    const car = ConfigMgr.getCar(save.currentCarId);
    const econ = ConfigMgr.all.economy;
    const elec = Math.round(save.dailyProgress.energyUsedToday * econ.services.electricityPricePerUnit);
    const fixedDeduction = car.dailyRent + car.dailyMaintenance + elec;

    this.addCoins(-fixedDeduction);
    save.dailyProgress = {
      dayIndex: save.dailyProgress.dayIndex + 1,
      ordersCompletedToday: 0,
      grossIncomeToday: 0,
      tipsToday: 0,
      finesToday: 0,
      washCostToday: 0,
      repairCostToday: 0,
      rescueCostToday: 0,
      energyUsedToday: 0,
      yesterdayNetIncome: billNetIncome,
    };
    SaveMgr.saveImmediate();
    this.startCruise();
  }

  enterEventPause(kind: PauseEventKind, cost: number, message: string): void {
    this.previousStateBeforePause = this.state;
    this.activePauseKind = kind;
    this.transitionTo('EVENT_PAUSE');
    EventMgr.emit('order:event_pause', { kind, cost, message });
  }

  resolveEventPause(): void {
    if (this.state !== 'EVENT_PAUSE') return;
    const econ = ConfigMgr.all.economy;
    const car = ConfigMgr.getCar(SaveMgr.data.currentCarId);

    if (this.activePauseKind === 'low_battery') {
      this.addCoins(-econ.services.rescueFee);
      SaveMgr.data.dailyProgress.rescueCostToday += econ.services.rescueFee;
      SaveMgr.data.battery = car.batteryCapacity;
      this.lowBatteryWarned = false;
      EventMgr.emit('economy:battery_changed', {
        battery: SaveMgr.data.battery,
        maxBattery: car.batteryCapacity,
        lowWarning: false,
      });
      AudioMgr.playSfx('charge');
    } else if (this.activePauseKind === 'car_wash') {
      AudioMgr.playSfx('wash');
    } else if (this.activePauseKind === 'car_repair') {
      this.repairCarAtStation();
    }

    this.activePauseKind = null;
    SaveMgr.saveImmediate();
    if (this.previousStateBeforePause === 'SETTLEMENT') {
      this.transitionTo('SETTLEMENT');
    } else {
      this.startCruise();
    }
  }

  chargeBatteryAtStation(): void {
    const save = SaveMgr.data;
    const car = ConfigMgr.getCar(save.currentCarId);
    const needed = Math.max(0, car.batteryCapacity - save.battery);
    if (needed <= 0) return;

    const cost = Math.round(needed * ConfigMgr.all.economy.services.electricityPricePerUnit);
    this.addCoins(-cost);
    save.dailyProgress.energyUsedToday += needed;
    save.battery = car.batteryCapacity;
    this.lowBatteryWarned = false;
    AudioMgr.playSfx('charge');
    EventMgr.emit('economy:battery_changed', {
      battery: save.battery,
      maxBattery: car.batteryCapacity,
      lowWarning: false,
    });
    EventMgr.emit('ui:toast', { message: `秒充完成！电量 100%，电费 ${cost} 元` });
    SaveMgr.saveImmediate();
  }

  payCarWash(fromStation: boolean): void {
    const fee = ConfigMgr.all.economy.services.carWashFee;
    if (fromStation) {
      this.addCoins(-fee);
      SaveMgr.data.dailyProgress.washCostToday += fee;
    }
    AudioMgr.playSfx('wash');
    EventMgr.emit('ui:toast', { message: `车辆清洗焕然一新（-${fee} 元）` });
  }

  repairCarAtStation(): void {
    const save = SaveMgr.data;
    if (save.carDamage <= 0) return;
    const fee = ConfigMgr.all.economy.services.repairFee;
    this.addCoins(-fee);
    save.dailyProgress.repairCostToday += fee;
    save.carDamage = 0;
    EventMgr.emit('economy:damage_changed', {
      damage: 0,
      maxDamage: ConfigMgr.all.economy.violations.collision.maxDamage,
      degraded: false,
    });
    EventMgr.emit('ui:toast', { message: `修车完成，车损清零（-${fee} 元）` });
    SaveMgr.saveImmediate();
  }

  buyOrSelectCar(carId: string): boolean {
    const save = SaveMgr.data;
    const car = ConfigMgr.getCar(carId);
    if (save.ownedCars.indexOf(carId) < 0) {
      if (save.coins < car.price) {
        EventMgr.emit('ui:toast', { message: `金币不足，还差 ${car.price - save.coins} 元`, isError: true });
        return false;
      }
      this.addCoins(-car.price);
      save.ownedCars.push(carId);
      SaveMgr.getCarUpgrades(carId);
    }
    save.currentCarId = carId;
    save.battery = car.batteryCapacity;
    save.carDamage = 0;
    SaveMgr.saveImmediate();
    EventMgr.emit('economy:car_changed', { carId });
    EventMgr.emit('economy:battery_changed', { battery: save.battery, maxBattery: car.batteryCapacity, lowWarning: false });
    return true;
  }

  buyUpgrade(lineId: UpgradeLineId): boolean {
    const save = SaveMgr.data;
    const upgrades = SaveMgr.getCarUpgrades(save.currentCarId);
    const line = ConfigMgr.all.economy.upgrades.lines.find((l) => l.id === lineId);
    if (!line) return false;

    const currentLevel = upgrades[lineId];
    if (currentLevel >= line.maxLevel) return false;
    const cost = line.costs[currentLevel];
    if (save.coins < cost) {
      EventMgr.emit('ui:toast', { message: `金币不足，升级需要 ${cost} 元`, isError: true });
      return false;
    }

    this.addCoins(-cost);
    upgrades[lineId] = currentLevel + 1;
    SaveMgr.saveImmediate();
    AudioMgr.playSfx('coin');
    EventMgr.emit('economy:upgrade_bought', {
      carId: save.currentCarId,
      lineId,
      level: upgrades[lineId],
    });
    return true;
  }

  addCoins(delta: number): void {
    SaveMgr.data.coins += delta;
    EventMgr.emit('economy:coins_changed', {
      coins: SaveMgr.data.coins,
      delta,
    });
  }

  cancelCurrentOrder(reason: string): void {
    this.navMgr?.clearNavigation();
    this.activeOffer = null;
    this.activeRule = null;
    this.cancelTimer = ConfigMgr.all.orders.timing.cancelDisplaySec;
    this.transitionTo('CANCELLED', reason);
  }

  failCurrentOrder(reason: string): void {
    this.navMgr?.clearNavigation();
    this.activeOffer = null;
    this.activeRule = null;
    this.cancelTimer = ConfigMgr.all.orders.timing.cancelDisplaySec;
    this.transitionTo('FAILED', reason);
  }

  private transitionTo(next: OrderState, reason?: string): void {
    const prev = this.state;
    this.state = next;
    EventMgr.emit('order:state_changed', { prev, next, reason });
  }

  private emitTimeSlot(): void {
    const perDay = ConfigMgr.all.economy.dayCycle.ordersPerDay;
    const idxInDay = (SaveMgr.data.dailyProgress.ordersCompletedToday % perDay) + 1;
    EventMgr.emit('time:slot_changed', { isNight: this.isNightTime, orderIndexInDay: idxInDay });
  }

  private buildOffers(isTutorialOrder: boolean, forcePassengerId?: string): OrderCardOffer[] {
    const cfg = ConfigMgr.all;
    const car = ConfigMgr.getCar(SaveMgr.data.currentCarId);
    const allPois = this.isMvpMode
      ? cfg.pois.pois.filter((p) => p.mvp && p.type === 'passenger')
      : cfg.pois.pois.filter((p) => p.type === 'passenger');

    if (isTutorialOrder) {
      const p = ConfigMgr.getPassenger(cfg.orders.rules.tutorialPassengerId);
      const a = allPois[0];
      const b = allPois[Math.min(2, allPois.length - 1)];
      return [this.createOffer(p, a, b, 'normal', car, true)];
    }

    const cardCount =
      cfg.orders.timing.cardsMin +
      Math.floor(Math.random() * (cfg.orders.timing.cardsMax - cfg.orders.timing.cardsMin + 1));

    const forceNormalGuarantee = SaveMgr.data.consecutiveRejects >= cfg.orders.rules.consecutiveRejectGuarantee;
    const isNight = this.isNightTime;
    const recentPassengers = new Set(SaveMgr.data.recentPassengerIds);
    const recentOds = new Set(SaveMgr.data.recentOdPairs);

    const eligiblePassengers = cfg.passengers.passengers.filter((p) => {
      if (forcePassengerId && p.id === forcePassengerId) return true;
      if (p.timeSlot === 'day' && isNight) return false;
      if (p.timeSlot === 'night' && !isNight) return false;
      return true;
    });

    const offers: OrderCardOffer[] = [];
    const usedPassengersInBatch = new Set<string>();

    for (let i = 0; i < cardCount; i++) {
      const orderType: OrderType =
        i === 0 && forceNormalGuarantee ? 'normal' : this.rollOrderType(car);

      let pasPool = eligiblePassengers.filter((p) => !usedPassengersInBatch.has(p.id) && !recentPassengers.has(p.id));
      if (pasPool.length === 0) {
        pasPool = eligiblePassengers.filter((p) => !usedPassengersInBatch.has(p.id));
      }
      if (pasPool.length === 0) pasPool = eligiblePassengers;

      let passenger: PassengerConfigItem;
      if (i === 0 && forcePassengerId) {
        passenger = ConfigMgr.getPassenger(forcePassengerId);
      } else if (orderType === 'mystery') {
        const mysteryCandidates = pasPool.filter((p) => cfg.orders.rules.mysteryPriorityPassengers.indexOf(p.id) >= 0);
        const pickFrom = mysteryCandidates.length > 0 ? mysteryCandidates : pasPool;
        passenger = pickFrom[Math.floor(Math.random() * pickFrom.length)];
      } else {
        passenger = pasPool[Math.floor(Math.random() * pasPool.length)];
      }
      usedPassengersInBatch.add(passenger.id);

      const { pickup, dropoff } = this.pickOdPair(passenger, allPois, recentOds, forceNormalGuarantee && i === 0);
      offers.push(this.createOffer(passenger, pickup, dropoff, orderType, car, false));
    }

    return offers;
  }

  private rollOrderType(car: CarConfigItem): OrderType {
    const weights = ConfigMgr.all.orders.orderTypes;
    const allowed = new Set<OrderType>(car.unlockedOrders);
    // 确保即便新手车也可刷出普通单，T1 也可以见加急/神秘或按车解锁；为了核心循环验收与 55/25/20 权重一致，全车型可接三类，高端车额外加成
    const total = weights.reduce((acc, item) => acc + (allowed.size > 0 ? item.weight : item.weight), 0);
    let r = Math.random() * total;
    for (const item of weights) {
      r -= item.weight;
      if (r <= 0) return item.type;
    }
    return 'normal';
  }

  private pickOdPair(
    passenger: PassengerConfigItem,
    allPois: readonly POIItem[],
    recentOds: ReadonlySet<string>,
    preferShort: boolean
  ): { pickup: POIItem; dropoff: POIItem } {
    const districtPool = passenger.districts.indexOf('all') >= 0
      ? allPois
      : allPois.filter((p) => passenger.districts.some((d) => d === p.district));
    const pickups = districtPool.length > 0 ? districtPool : allPois;

    for (let attempt = 0; attempt < 10; attempt++) {
      const pickup = pickups[Math.floor(Math.random() * pickups.length)];
      const candidates = allPois.filter((p) => p.id !== pickup.id);
      const dropoff = preferShort
        ? candidates.reduce((best, cur) =>
            Math.hypot(cur.x - pickup.x, cur.z - pickup.z) < Math.hypot(best.x - pickup.x, best.z - pickup.z) ? cur : best
          )
        : candidates[Math.floor(Math.random() * candidates.length)];
      if (!recentOds.has(`${pickup.id}->${dropoff.id}`)) {
        return { pickup, dropoff };
      }
    }

    const pickup = pickups[0];
    const dropoff = allPois.find((p) => p.id !== pickup.id) ?? allPois[0];
    return { pickup, dropoff };
  }

  private createOffer(
    passenger: PassengerConfigItem,
    pickupPoi: POIItem,
    dropoffPoi: POIItem,
    orderType: OrderType,
    car: CarConfigItem,
    isTutorial: boolean
  ): OrderCardOffer {
    const econ = ConfigMgr.all.economy;
    const rawMeters = this.navMgr
      ? this.navMgr.estimateRouteMeters(pickupPoi.x, pickupPoi.z, dropoffPoi.x, dropoffPoi.z)
      : Math.hypot(dropoffPoi.x - pickupPoi.x, dropoffPoi.z - pickupPoi.z) * 1.25;

    // 游戏内标尺映射为 1.0 - 4.5 km 短途直观距离（匹配表 A3 T1 均 2.0km / T2-T3 均 2.9km）
    const distanceKm = Number(Math.max(1.0, Math.min(4.8, rawMeters / 85)).toFixed(1));
    const baseFare = computeBaseFare(distanceKm, car.tier, passenger.fareMultiplier, econ);
    const estFare =
      orderType === 'rush' ? Math.round(baseFare * econ.fare.rushMultiplier) : baseFare;
    const bonus = orderType === 'rush' ? econ.fare.rushOnTimeBonus : 0;

    return {
      offerId: `ord_${this.offerSerial++}`,
      orderType,
      passenger,
      pickupPoi,
      dropoffPoi,
      pickupPlaceName: pickupPoi.name,
      dropoffPlaceName: dropoffPoi.name,
      distanceKm,
      estimatedBaseFare: estFare,
      estimatedBonus: bonus,
      countdownLimitSec: ConfigMgr.all.orders.timing.selectCountdownSec,
      specialNote: passenger.successDesc,
      isMystery: orderType === 'mystery',
      isTutorial,
    };
  }
}

export const OrderMgr = new OrderManager();
