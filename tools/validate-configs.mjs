import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = join(__dirname, '..', 'assets', 'bundle_base', 'configs');

function loadJson(name) {
  const fullPath = join(CONFIG_DIR, name);
  const raw = readFileSync(fullPath, 'utf8');
  return JSON.parse(raw);
}

function assert(cond, msg, errors) {
  if (!cond) errors.push(msg);
}

function checkUniqueIds(items, label, errors) {
  const seen = new Set();
  for (const item of items) {
    assert(typeof item.id === 'string' && item.id.length > 0, `${label}: 缺少有效 id`, errors);
    assert(!seen.has(item.id), `${label}: id 重复 -> ${item.id}`, errors);
    seen.add(item.id);
  }
  return seen;
}

export function validateAllConfigs() {
  const errors = [];

  const carCfg = loadJson('CarConfig.json');
  const econCfg = loadJson('EconomyConfig.json');
  const orderCfg = loadJson('OrderConfig.json');
  const pasCfg = loadJson('PassengerConfig.json');
  const poiCfg = loadJson('POIConfig.json');
  const textCfg = loadJson('TextConfig.json');
  const levelCfg = loadJson('LevelRefreshConfig.json');

  // 1. CarConfig (Appendix A Table A1)
  assert(Array.isArray(carCfg.cars) && carCfg.cars.length === 8, 'CarConfig: 必须包含 8 辆首发车辆 (T1-T4)', errors);
  checkUniqueIds(carCfg.cars || [], 'CarConfig', errors);
  for (const c of carCfg.cars || []) {
    for (const f of ['name', 'tier', 'price', 'maxSpeed', 'acceleration', 'brakeForce', 'turnSpeed', 'batteryCapacity', 'energyPerOrder', 'dailyRent', 'dailyMaintenance', 'fareMultiplier', 'modelBundle', 'prefabPath']) {
      assert(c[f] !== undefined && c[f] !== null && c[f] !== '', `CarConfig[${c.id}]: 缺少字段 ${f}`, errors);
    }
    assert(['T1', 'T2', 'T3', 'T4'].includes(c.tier), `CarConfig[${c.id}]: 无效档位 ${c.tier}`, errors);
    assert(c.maxSpeed > 0 && c.acceleration > 0 && c.brakeForce > 0 && c.turnSpeed > 0, `CarConfig[${c.id}]: 物理参数必须 > 0`, errors);
  }

  // 2. OrderConfig
  const weightSum = (orderCfg.orderTypes || []).reduce((acc, t) => acc + t.weight, 0);
  assert(weightSum === 100, `OrderConfig: 订单类型权重之和必须为 100，当前为 ${weightSum}`, errors);
  assert(orderCfg.timing?.selectCountdownSec === 8, 'OrderConfig: 选单倒计时应为 8 秒', errors);

  // 3. EconomyConfig
  assert(econCfg.fare?.baseFlagFall === 12 && econCfg.fare?.perKmRate === 6, 'EconomyConfig: 基础计价必须为起步 12 元 + 6 元/km', errors);
  assert((econCfg.upgrades?.lines || []).length === 3, 'EconomyConfig: 必须有 3 条升级线', errors);
  for (const line of econCfg.upgrades?.lines || []) {
    assert(Array.isArray(line.costs) && line.costs.length === line.maxLevel && line.maxLevel === 5, `EconomyConfig.upgrades[${line.id}]: 每条升级线必须为 5 级`, errors);
  }

  // 4. TextConfig (Ch 7.4 minimums)
  assert((textCfg.places || []).length >= 30, `TextConfig: 虚构地名需 >= 30 个，当前 ${(textCfg.places || []).length}`, errors);
  assert((textCfg.pedestrianBubbles || []).length >= 10, `TextConfig: 行人气泡需 >= 10 条，当前 ${(textCfg.pedestrianBubbles || []).length}`, errors);
  assert((textCfg.systemTips || []).length >= 30, `TextConfig: 系统提示需 >= 30 条，当前 ${(textCfg.systemTips || []).length}`, errors);

  // 5. PassengerConfig (Appendix B: 12 passengers)
  assert(Array.isArray(pasCfg.passengers) && pasCfg.passengers.length === 12, 'PassengerConfig: 首发必须有 12 位乘客', errors);
  const pasIds = checkUniqueIds(pasCfg.passengers || [], 'PassengerConfig', errors);
  const validPlugins = new Set(['SpeedRule', 'DrunkRule', 'SafeRule', 'ComfortRule', 'TourRule', 'CargoRule']);
  const districtIds = new Set((poiCfg.districts || []).map((d) => d.id));

  for (const p of pasCfg.passengers || []) {
    assert(validPlugins.has(p.pluginType), `PassengerConfig[${p.id}]: 无效插件 ${p.pluginType}`, errors);
    assert(['day', 'night', 'all'].includes(p.timeSlot), `PassengerConfig[${p.id}]: 无效时段 ${p.timeSlot}`, errors);
    for (const d of p.districts || []) {
      assert(d === 'all' || districtIds.has(d), `PassengerConfig[${p.id}]: 引用未知区域 ${d}`, errors);
    }
    const txt = textCfg.passengers?.[p.textGroupId];
    assert(!!txt, `PassengerConfig[${p.id}]: 找不到台词组 ${p.textGroupId}`, errors);
    if (txt) {
      assert((txt.entry || []).length >= 2, `TextConfig[${p.textGroupId}]: 进场台词需 >= 2`, errors);
      assert((txt.mid || []).length >= 3, `TextConfig[${p.textGroupId}]: 途中台词需 >= 3`, errors);
      assert((txt.good || []).length >= 3, `TextConfig[${p.textGroupId}]: 好评文案需 >= 3`, errors);
      assert((txt.bad || []).length >= 3, `TextConfig[${p.textGroupId}]: 差评文案需 >= 3`, errors);
    }
  }

  // 6. POIConfig (Ch 5.1 roadside & intersection checks)
  checkUniqueIds(poiCfg.pois || [], 'POIConfig.pois', errors);
  const fullCity = poiCfg.cities?.full;
  const halfRoad = (fullCity?.roadWidth || 12) / 2;
  const blockSize = fullCity?.blockSize || 70;
  const roadCoords = [-140, -70, 0, 70, 140];

  let chargeCount = 0;
  let washCount = 0;
  let repairCount = 0;
  for (const poi of poiCfg.pois || []) {
    assert(districtIds.has(poi.district), `POIConfig[${poi.id}]: 引用未知区域 ${poi.district}`, errors);
    if (poi.type === 'charge') chargeCount++;
    if (poi.type === 'wash') washCount++;
    if (poi.type === 'repair') repairCount++;

    const nearXRoad = roadCoords.some((rx) => Math.abs(poi.x - rx) <= halfRoad + 1.5);
    const nearZRoad = roadCoords.some((rz) => Math.abs(poi.z - rz) <= halfRoad + 1.5);
    const inIntersection =
      roadCoords.some((rx) => Math.abs(poi.x - rx) < halfRoad - 0.5) &&
      roadCoords.some((rz) => Math.abs(poi.z - rz) < halfRoad - 0.5);

    assert(!inIntersection, `POIConfig[${poi.id}]: 禁止刷在路口中央 (${poi.x}, ${poi.z})`, errors);
    assert(nearXRoad || nearZRoad, `POIConfig[${poi.id}]: 必须位于路边停车区内 (${poi.x}, ${poi.z})`, errors);
    assert(Math.abs(poi.x) <= blockSize * 2 + halfRoad && Math.abs(poi.z) <= blockSize * 2 + halfRoad, `POIConfig[${poi.id}]: 超出城市边界`, errors);
  }
  assert(chargeCount >= 2, `POIConfig: 充电站需 >= 2 处，当前 ${chargeCount}`, errors);
  assert(washCount >= 1, `POIConfig: 洗车点需 >= 1 处，当前 ${washCount}`, errors);
  assert(repairCount >= 1, `POIConfig: 修车点需 >= 1 处，当前 ${repairCount}`, errors);
  assert((poiCfg.cities?.full?.shortcutIds || []).length >= 3, 'POIConfig: 正式版近路需 >= 3 条', errors);

  // 7. LevelRefreshConfig cross-checks
  for (const u of levelCfg.unlocks || []) {
    for (const pid of u.unlockedPassengers || []) {
      assert(pasIds.has(pid), `LevelRefreshConfig[${u.tier}]: 引用未知乘客 ${pid}`, errors);
    }
  }
  for (const pid of levelCfg.mvpSubset?.passengers || []) {
    assert(pasIds.has(pid), `LevelRefreshConfig.mvpSubset: 引用未知乘客 ${pid}`, errors);
  }

  return {
    ok: errors.length === 0,
    errors,
    stats: {
      cars: carCfg.cars.length,
      passengers: pasCfg.passengers.length,
      pois: poiCfg.pois.length,
      places: textCfg.places.length,
      systemTips: textCfg.systemTips.length,
      pedestrianBubbles: textCfg.pedestrianBubbles.length
    }
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const result = validateAllConfigs();
  if (!result.ok) {
    console.error('❌ 配置表校验失败：');
    for (const err of result.errors) console.error('  - ' + err);
    process.exit(1);
  }
  console.log('✅ 所有配置表校验通过:', JSON.stringify(result.stats));
}
