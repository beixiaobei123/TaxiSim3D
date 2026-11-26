import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';

import { validateAllConfigs } from '../tools/validate-configs.mjs';
import { runEconomySimulation } from '../tools/sim-economy.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const require = createRequire(import.meta.url);
const ts = require('E:/cocos/editors/Creator/3.8.8/resources/resources/3d/engine/node_modules/typescript');

function loadTsModule(relPath, extraMocks = {}) {
  const fullPath = join(ROOT, relPath);
  const src = readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2019,
      esModuleInterop: true,
      strict: true,
    },
  });

  const module = { exports: {} };
  const ccMock = {
    sys: { isNative: false, os: 'web', OS: { ANDROID: 'android' }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } },
    view: { setOrientation: () => {}, getVisibleSize: () => ({ width: 1280, height: 720 }) },
    macro: { ORIENTATION_LANDSCAPE: 2 },
    input: { on: () => {}, off: () => {} },
    game: { on: () => {}, frameRate: 60, end: () => {} },
    Input: { EventType: { KEY_UP: 'ku', KEY_DOWN: 'kd' } },
    KeyCode: { MOBILE_BACK: 6, ESCAPE: 27 },
    Game: { EVENT_HIDE: 'hide', EVENT_SHOW: 'show' },
    AudioClip: class {},
    AudioSource: class { playOneShot() {} play() {} pause() {} },
    Node: class {},
    assetManager: { getBundle: () => null },
    _decorator: { ccclass: () => (c) => c, property: () => () => {} },
  };

  const sandboxRequire = (id) => {
    if (id === 'cc') return ccMock;
    if (extraMocks[id]) return extraMocks[id];
    if (id.startsWith('.')) {
      const target = join(dirname(fullPath), id);
      const tsCandidate = target.endsWith('.ts') ? target : target + '.ts';
      return loadTsModule(tsCandidate.slice(ROOT.length + 1), extraMocks);
    }
    return require(id);
  };

  const fn = new vm.Script(`(function(exports, require, module) {\n${transpiled.outputText}\n})`).runInThisContext();
  fn(module.exports, sandboxRequire, module);
  return module.exports;
}

function loadConfigs() {
  const read = (f) => JSON.parse(readFileSync(join(ROOT, 'assets/bundle_base/configs', f), 'utf8'));
  return {
    cars: read('CarConfig.json'),
    economy: read('EconomyConfig.json'),
    orders: read('OrderConfig.json'),
    passengers: read('PassengerConfig.json'),
    pois: read('POIConfig.json'),
    texts: read('TextConfig.json'),
    levels: read('LevelRefreshConfig.json'),
  };
}

test('1. 配置表完整性与附录 A 经济闭环验算 (AC-NUM-01 / AC-NUM-03)', () => {
  const val = validateAllConfigs();
  assert.equal(val.ok, true, val.errors.join('; '));

  const sim = runEconomySimulation();
  assert.equal(sim.pass, true);
  assert.equal(sim.t2Day, 2);
  assert.equal(sim.t3Day, 7);
  assert.equal(sim.t4Day, 18);
});

test('2. 车辆假物理：刹车与倒车分离、指数阻尼、AABB 防穿模 (AC-DRV-01 / 02 / 03)', () => {
  const { stepCarKinematics, resolveAabbPushOut } = loadTsModule('assets/scripts/gameplay/CarPhysicsMath.ts');
  const params = {
    maxSpeed: 22,
    acceleration: 18,
    brakeForce: 35,
    turnSpeedDeg: 110,
    naturalDampingK: 2.5,
    reverseHoldDelaySec: 0.3,
    reverseMaxSpeed: -6,
    stopSpeedThreshold: 0.5,
  };

  // AC-DRV-01: 加速至 15 m/s 后只按刹车，停稳在 0 绝不自动倒车
  const state = {
    x: 0, z: 0, yawDeg: 0, currentSpeed: 15, reverseHoldTimer: 0,
    isReversing: false, bodyRollDeg: 0, bodyPitchDeg: 0, wheelSteerDeg: 0,
  };
  for (let i = 0; i < 60; i++) {
    stepCarKinematics(state, { throttle: 0, brake: 1, steer: 0, autoCruise: false, autoCenter: false, popupSlowStop: false, dt: 0.016 }, params);
    if (state.currentSpeed === 0) break;
  }
  assert.equal(state.currentSpeed, 0);
  assert.equal(state.isReversing, false);

  // 停稳刚过 0.15s 仍不倒车；持续按 >= 0.35s 才进入倒车且速度限 -6，转向反向
  stepCarKinematics(state, { throttle: 0, brake: 1, steer: 0, autoCruise: false, autoCenter: false, popupSlowStop: false, dt: 0.15 }, params);
  assert.equal(state.currentSpeed, 0);
  for (let i = 0; i < 40; i++) {
    stepCarKinematics(state, { throttle: 0, brake: 1, steer: 1, autoCruise: false, autoCenter: false, popupSlowStop: false, dt: 0.05 }, params);
  }
  assert.ok(state.currentSpeed < 0 && state.currentSpeed >= -6);
  assert.equal(state.isReversing, true);
  assert.ok(state.yawDeg > 0, '倒车右打方向时 yaw 应反向');

  // AC-DRV-03: AABB 推挤一次性脱困
  const boxes = [{ id: 'b1', tag: 'building', minX: -5, maxX: 5, minZ: -5, maxZ: 5 }];
  const push = resolveAabbPushOut(4.2, 0, 1.15, 2.0, boxes);
  assert.equal(push.collided, true);
  assert.ok(push.x >= 5 + 2.0, '穿透后必须沿最浅轴推出建筑外');
});

test('3. 路口图 A* 寻路：MVP 与 4x4 全部 POI 组合可达且耗时 < 1ms (AC-NAV-02 / AC-CITY-01)', () => {
  const { RoadGraph, computePathLengthMeters } = loadTsModule('assets/scripts/gameplay/RoadGraph.ts');
  const cfgs = loadConfigs();

  for (const mode of ['mvp', 'full']) {
    const graph = new RoadGraph(cfgs.pois, mode);
    const pois = cfgs.pois.pois.filter((p) => (mode === 'mvp' ? p.mvp : true) && p.type === 'passenger');
    const t0 = performance.now();
    for (const a of pois) {
      for (const b of pois) {
        if (a.id === b.id) continue;
        const path = graph.findPath(a.x, a.z, b.x, b.z);
        assert.ok(path.length >= 2);
        assert.ok(computePathLengthMeters(path) > 0);
      }
    }
    const elapsedPerQuery = (performance.now() - t0) / (pois.length * (pois.length - 1));
    assert.ok(elapsedPerQuery < 1.0, `${mode} 单次 A* 平均耗时应 < 1ms，实际 ${elapsedPerQuery.toFixed(3)}ms`);
  }
});

test('4. 乘客规则插件全分支、结算公式与评语真实事件挂钩 (AC-PAS-01~05 / AC-ECO-01)', () => {
  const { createPassengerRule } = loadTsModule('assets/scripts/gameplay/rules/PassengerRules.ts');
  const { computeOrderSettlement, computeDailyBill } = loadTsModule('assets/scripts/data/EconomyCalc.ts');
  const cfgs = loadConfigs();
  const econ = cfgs.economy;
  const carT1 = cfgs.cars.cars[0];

  // DrunkRule 刷满 -> 扣 30 元洗车，无写实失败惩罚
  const drunkPas = cfgs.passengers.passengers.find((p) => p.id === 'p02_drunk');
  const drunkRule = createPassengerRule(drunkPas, 60, 0, econ, false);
  drunkRule.onCollision(15, 'building');
  drunkRule.onCollision(15, 'building');
  drunkRule.onCollision(15, 'building');
  drunkRule.onCollision(15, 'building');
  const drunkRes = drunkRule.evaluate(false);
  assert.equal(drunkRes.triggerWashEvent, true);
  assert.equal(drunkRes.washFee, 30);

  // SpeedRule 超时 -> 小费清零，不判失败
  const workerPas = cfgs.passengers.passengers.find((p) => p.id === 'p01_worker');
  const speedRule = createPassengerRule(workerPas, 40, 0, econ, false);
  speedRule.onUpdate(60, 15, false);
  const speedRes = speedRule.evaluate(false);
  assert.equal(speedRes.failedOrder, false);
  assert.equal(speedRes.forceZeroTip, true);

  // TourRule 经地标打卡 -> +5 元/处
  const tourPas = cfgs.passengers.passengers.find((p) => p.id === 'p10_tourist');
  const tourRule = createPassengerRule(tourPas, 60, 0, econ, false);
  tourRule.onLandmarkPassed('poi_landmark_01', '望江钟楼');
  tourRule.onLandmarkPassed('poi_landmark_02', '银杏生态公园');
  const tourRes = tourRule.evaluate(false);
  assert.equal(tourRes.flatTipBonus, 10);

  // CargoRule 碰撞 3 次累计货损 30 元 -> 星级上限 3 星
  const cargoPas = cfgs.passengers.passengers.find((p) => p.id === 'p11_mover');
  const cargoRule = createPassengerRule(cargoPas, 60, 0, econ, false);
  cargoRule.onCollision(8, 'building');
  cargoRule.onCollision(8, 'building');
  cargoRule.onCollision(8, 'building');
  const cargoRes = cargoRule.evaluate(false);
  assert.equal(cargoRes.extraCosts, 30);
  assert.equal(cargoRes.starCap, 3);

  // 结算与评语挂钩测试 (AC-PAS-03 & AC-PAS-05)
  const offer = {
    offerId: 'ord_1',
    orderType: 'normal',
    passenger: workerPas,
    pickupPoi: cfgs.pois.pois[0],
    dropoffPoi: cfgs.pois.pois[2],
    pickupPlaceName: '银杏里小区东门',
    dropoffPlaceName: '云栖中心写字楼',
    distanceKm: 2.0,
    estimatedBaseFare: 29,
    estimatedBonus: 0,
    countdownLimitSec: 8,
    specialNote: '',
    isMystery: false,
    isTutorial: false,
  };
  const summary = computeOrderSettlement({
    offer,
    car: carT1,
    interiorLevel: 0,
    econ,
    texts: cfgs.texts,
    ruleResult: speedRes,
    violationFines: 20,
    violationStarPenalty: 0.5,
    collisionStarPenalty: 0,
    hasCollided: true,
  });
  // 基础车费 = (12 + 6*2.0)*1.0*1.2 = 29; 超时无奖励无小费; 扣 20 违章 -> 净 9 元
  assert.equal(summary.baseFare, 29);
  assert.equal(summary.tip, 0);
  assert.equal(summary.totalIncome, 9);
  assert.ok(summary.reviewText.includes('迟到') || summary.reviewText.includes('磕碰'), '评语必须匹配超时/碰撞真实事件');

  // 每日账单计算验证 (AC-ECO-01)
  const bill = computeDailyBill({
    daily: {
      dayIndex: 1, ordersCompletedToday: 8, grossIncomeToday: 256, tipsToday: 24,
      finesToday: 10, washCostToday: 0, repairCostToday: 0, rescueCostToday: 0,
      energyUsedToday: 80, yesterdayNetIncome: 0,
    },
    car: carT1,
    allCars: cfgs.cars.cars,
    ownedCars: ['t1_bean'],
    currentCoins: 456,
    econ,
  });
  assert.equal(bill.electricityCost, 16);
  assert.equal(bill.rentCost, 30);
  assert.equal(bill.maintenanceCost, 6);
  assert.equal(bill.netIncome, 194);
});

test('5. 本地双备份存档、损坏回退、版本迁移与表 D3 默认设置 (AC-SAVE-01 / 02 / AC-HUD-02)', () => {
  const { PlatformMgr } = loadTsModule('assets/scripts/platform/PlatformMgr.ts');
  const { SaveMgr } = loadTsModule('assets/scripts/data/SaveMgr.ts', {
    '../platform/PlatformMgr': { PlatformMgr },
  });

  const store = new Map();
  PlatformMgr.setStorageBackend({
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  });

  const s1 = SaveMgr.load();
  // 表 D3 默认值核对
  assert.equal(s1.settings.autoCruise, true);
  assert.equal(s1.settings.autoCenter, true);
  assert.equal(s1.settings.voiceEnabled, true);
  assert.equal(s1.settings.vibrationEnabled, true);
  assert.equal(s1.settings.musicVolume, 0.7);
  assert.equal(s1.settings.sfxVolume, 1.0);
  assert.equal(s1.settings.fpsMode, 'auto');

  // 写入两份存档后损坏主槽，应自动回退到备份槽保留金币
  s1.coins = 500;
  SaveMgr.saveImmediate();
  s1.coins = 888;
  SaveMgr.saveImmediate();

  const meta = JSON.parse(store.get('taxisim3d_save_meta'));
  const activeKey = meta.activeSlot === 'a' ? 'taxisim3d_save_a' : 'taxisim3d_save_b';
  store.set(activeKey, '{CORRUPTED_JSON');

  const recovered = SaveMgr.load();
  assert.equal(recovered.coins, 500, '主槽损坏后必须自动回退备份槽');

  // 老版本 v1 存档迁移测试
  const migrated = SaveMgr.migrateToLatest({ saveVersion: 1, coins: 320 });
  assert.equal(migrated.saveVersion, 2);
  assert.equal(migrated.coins, 320);
  assert.equal(migrated.currentCarId, 't1_bean');
});
