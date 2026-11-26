import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = join(__dirname, '..', 'assets', 'bundle_base', 'configs');

const carCfg = JSON.parse(readFileSync(join(CONFIG_DIR, 'CarConfig.json'), 'utf8'));
const econCfg = JSON.parse(readFileSync(join(CONFIG_DIR, 'EconomyConfig.json'), 'utf8'));

function getCar(id) {
  return carCfg.cars.find((c) => c.id === id);
}

/**
 * 复跑附录 A 表 A3-A4 经济验算（第 15/16 章 & AC-NUM-03）
 */
export function runEconomySimulation() {
  const ordersPerDay = econCfg.dayCycle.ordersPerDay; // 8
  const elecPrice = econCfg.services.electricityPricePerUnit; // 0.2
  let balance = econCfg.dayCycle.tutorialInitialCoins; // 200

  const stageDefs = [
    { tier: 'T1', carId: 't1_bean', avgKm: 2.0, weightedMult: 29 / 24, avgTip: 3, avgFine: 10 },
    { tier: 'T2', carId: 't2_lime', avgKm: 2.9, weightedMult: 38 / 32, avgTip: 4, avgFine: 8 },
    { tier: 'T3', carId: 't3_voyager', avgKm: 2.9, weightedMult: 60 / 52, avgTip: 8, avgFine: 9 }
  ];

  const t2Target = getCar('t2_lime');
  const t3Target = getCar('t3_voyager');
  const t4Target = getCar('t4_obsidian');

  let currentStageIdx = 0;
  let t2Day = -1;
  let t3Day = -1;
  let t4Day = -1;
  const dailyLog = [];

  for (let day = 1; day <= 22; day++) {
    const stage = stageDefs[currentStageIdx];
    const car = getCar(stage.carId);
    const tierMult = econCfg.fare.tierMultipliers[car.tier];
    const baseFare = Math.round((econCfg.fare.baseFlagFall + econCfg.fare.perKmRate * stage.avgKm) * tierMult);
    const weightedFare = Math.round(baseFare * stage.weightedMult);
    const gross = (weightedFare + stage.avgTip) * ordersPerDay;
    const elecCost = Math.round(car.energyPerOrder * ordersPerDay * elecPrice);
    const dailyCost = car.dailyRent + elecCost + car.dailyMaintenance + stage.avgFine;
    const net = gross - dailyCost;
    balance += net;

    let bought = null;
    if (currentStageIdx === 0 && balance >= t2Target.price) {
      balance -= t2Target.price;
      currentStageIdx = 1;
      t2Day = day;
      bought = t2Target.name;
    } else if (currentStageIdx === 1 && balance >= t3Target.price) {
      balance -= t3Target.price;
      currentStageIdx = 2;
      t3Day = day;
      bought = t3Target.name;
    } else if (currentStageIdx === 2 && balance >= t4Target.price) {
      balance -= t4Target.price;
      t4Day = day;
      bought = t4Target.name;
    }

    dailyLog.push({ day, stage: stage.tier, gross, dailyCost, net, balance, bought });
    if (t4Day > 0) break;
  }

  const pass = t2Day >= 1 && t2Day <= 3 && t3Day >= 5 && t3Day <= 8 && t4Day >= 14 && t4Day <= 22;
  return { pass, t2Day, t3Day, t4Day, dailyLog };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const sim = runEconomySimulation();
  console.log(`经济验算结果: T2=第${sim.t2Day}天, T3=第${sim.t3Day}天, T4=第${sim.t4Day}天`);
  if (!sim.pass) {
    console.error('❌ 经济验算未满足 AC-NUM-03 目标区间！');
    process.exit(1);
  }
  console.log('✅ 经济验算通过（符合附录 A 表 A3-A4 与 AC-NUM-03 标准）');
}
