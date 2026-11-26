import {
  _decorator,
  BoxCollider,
  Color,
  Component,
  Material,
  Mesh,
  MeshRenderer,
  Node,
  primitives,
  utils,
  Vec3,
} from 'cc';
import { EventMgr } from '../core/EventMgr';
import { PoolMgr } from '../core/PoolMgr';
import { ConfigMgr } from '../data/ConfigMgr';
import { getCarMeshSet } from './CarMeshBuilder';
import type { RoadGraph } from './RoadGraph';

const { ccclass } = _decorator;

export type SignalPhase = 'NS_GREEN' | 'NS_YELLOW' | 'EW_GREEN' | 'EW_YELLOW';

interface TrafficCarAgent {
  node: Node;
  fromId: string;
  toId: string;
  x: number;
  z: number;
  yawDeg: number;
  speed: number;
  maxSpeed: number;
  laneOffset: number;
}

interface PedestrianAgent {
  node: Node;
  baseX: number;
  baseZ: number;
  walkDirX: number;
  walkDirZ: number;
  t: number;
  dodgeTimer: number;
  bubbleCooldown: number;
  armL?: Node | null;
  armR?: Node | null;
  legL?: Node | null;
  legR?: Node | null;
}

/**
 * AI 社会车辆、共享红绿灯与闪避行人管理器（第 5.3 节）：
 * - 路口信号周期 14s（绿 5s + 黄 2s），玩家与社会车共用信号源
 * - 社会车上限 <= 20 辆（MVP 默认 6 辆），遇红灯/前车刹停，不用物理求解
 * - 行人上限 <= 15 人，具有精致 Low-Poly 拟人化形象与自然交替步伐，遇车靠近提前灵动闪避，绝不产生受害表现
 */
@ccclass('TrafficMgr')
export class TrafficMgr extends Component {
  private graph: RoadGraph | null = null;
  private cars: TrafficCarAgent[] = [];
  private peds: PedestrianAgent[] = [];

  private signalTimer = 0;
  private signalPhase: SignalPhase = 'NS_GREEN';
  private playerX = 0;
  private playerZ = 0;
  private bubbleIndex = 0;
  private paused = false;

  private boxMesh: Mesh | null = null;
  private cylinderMesh: Mesh | null = null;
  private carTemplate: Node | null = null;
  private pedTemplate: Node | null = null;
  private matCache = new Map<string, Material>();
  private readonly tmpPos = new Vec3();

  private getStandardMat(color: Color): Material {
    const key = `std_${color.r}_${color.g}_${color.b}`;
    let mat = this.matCache.get(key);
    if (!mat) {
      mat = new Material();
      mat.initialize({ effectName: 'builtin-standard', defines: { USE_INSTANCING: true } });
      mat.setProperty('albedo', color);
      this.matCache.set(key, mat);
    }
    return mat;
  }

  private getUnlitMat(color: Color): Material {
    const key = `unlit_${color.r}_${color.g}_${color.b}`;
    let mat = this.matCache.get(key);
    if (!mat) {
      mat = new Material();
      mat.initialize({ effectName: 'builtin-unlit', defines: { USE_INSTANCING: true } });
      mat.setProperty('mainColor', color);
      this.matCache.set(key, mat);
    }
    return mat;
  }

  private spawnMeshNode(
    name: string,
    parent: Node,
    mesh: Mesh,
    mat: Material,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number
  ): Node {
    const node = new Node(name);
    parent.addChild(node);
    node.setPosition(x, y, z);
    node.setScale(sx, sy, sz);
    const mr = node.addComponent(MeshRenderer);
    mr.mesh = mesh;
    mr.material = mat;
    return node;
  }

  get currentSignalPhase(): SignalPhase {
    return this.signalPhase;
  }

  getActiveTrafficCars(): ReadonlyArray<{ x: number; z: number; yawDeg: number }> {
    return this.cars;
  }

  isAxisGreen(axis: 'NS' | 'EW'): boolean {
    return axis === 'NS' ? this.signalPhase === 'NS_GREEN' : this.signalPhase === 'EW_GREEN';
  }

  isAxisYellow(axis: 'NS' | 'EW'): boolean {
    return axis === 'NS' ? this.signalPhase === 'NS_YELLOW' : this.signalPhase === 'EW_YELLOW';
  }

  getAxisSignalInfo(axis: 'NS' | 'EW'): { state: 'green' | 'yellow' | 'red'; remainingSec: number } {
    const t = this.signalTimer;
    if (axis === 'NS') {
      if (t < 5) return { state: 'green', remainingSec: Math.ceil(5 - t) };
      if (t < 7) return { state: 'yellow', remainingSec: Math.ceil(7 - t) };
      return { state: 'red', remainingSec: Math.ceil(14 - t) };
    }
    if (t < 7) return { state: 'red', remainingSec: Math.ceil(7 - t) };
    if (t < 12) return { state: 'green', remainingSec: Math.ceil(12 - t) };
    return { state: 'yellow', remainingSec: Math.ceil(14 - t) };
  }

  initTraffic(graph: RoadGraph, mode: 'mvp' | 'full'): void {
    this.graph = graph;
    this.clearAll();

    if (!this.boxMesh) {
      this.boxMesh = utils.MeshUtils.createMesh(primitives.box({ width: 1, height: 1, length: 1 }));
    }
    if (!this.cylinderMesh) {
      this.cylinderMesh = utils.MeshUtils.createMesh(
        primitives.cylinder(0.30, 0.30, 0.20, { radialSegments: 16 })
      );
    }

    const carBodyColors = [
      new Color(230, 235, 240, 255), // 珍珠白
      new Color(130, 145, 155, 255), // 金属银
      new Color(30, 35, 45, 255),    // 商务黑
      new Color(35, 85, 160, 255),   // 尊贵蓝
      new Color(175, 45, 45, 255),   // 热情红
    ];
    const defaultCarMat = this.getStandardMat(carBodyColors[0]);
    const cabinMat = this.getStandardMat(new Color(28, 36, 46, 255));
    const tireMat = this.getStandardMat(new Color(32, 32, 32, 255));
    const hlMat = this.getUnlitMat(new Color(255, 255, 210, 255));
    const tlMat = this.getUnlitMat(new Color(255, 45, 65, 255));

    if (!this.carTemplate) {
      this.carTemplate = new Node('TrafficCarTemplate');
      const npcMeshes = getCarMeshSet('T2');

      // 流线型车体 + 环绕玻璃 + 下包围（与主角车同等级真车建模）
      const bodyNode = new Node('Body');
      this.carTemplate.addChild(bodyNode);
      const bMr = bodyNode.addComponent(MeshRenderer);
      bMr.mesh = npcMeshes.bodyMesh;
      bMr.material = defaultCarMat;

      const glassNode = new Node('Cabin');
      this.carTemplate.addChild(glassNode);
      const gMr = glassNode.addComponent(MeshRenderer);
      gMr.mesh = npcMeshes.glassMesh;
      gMr.material = cabinMat;

      const trimNode = new Node('Trim');
      this.carTemplate.addChild(trimNode);
      const tMr = trimNode.addComponent(MeshRenderer);
      tMr.mesh = npcMeshes.trimMesh;
      tMr.material = tireMat;

      // 前大灯与后尾灯
      this.spawnMeshNode('Headlight', this.carTemplate, this.boxMesh, hlMat, 0, 0.42, -2.24, 1.38, 0.10, 0.05);
      this.spawnMeshNode('Taillight', this.carTemplate, this.boxMesh, tlMat, 0, 0.60, 2.26, 1.38, 0.09, 0.05);

      // 四个贴地圆轮
      const wFL = this.spawnMeshNode('WheelFL', this.carTemplate, this.cylinderMesh, tireMat, -0.90, 0.32, -1.32, 1.1, 1.1, 1.1);
      wFL.setRotationFromEuler(0, 0, 90);
      const wFR = this.spawnMeshNode('WheelFR', this.carTemplate, this.cylinderMesh, tireMat, 0.90, 0.32, -1.32, 1.1, 1.1, 1.1);
      wFR.setRotationFromEuler(0, 0, 90);
      const wRL = this.spawnMeshNode('WheelRL', this.carTemplate, this.cylinderMesh, tireMat, -0.90, 0.32, 1.32, 1.1, 1.1, 1.1);
      wRL.setRotationFromEuler(0, 0, 90);
      const wRR = this.spawnMeshNode('WheelRR', this.carTemplate, this.cylinderMesh, tireMat, 0.90, 0.32, 1.32, 1.1, 1.1, 1.1);
      wRR.setRotationFromEuler(0, 0, 90);

      const col = this.carTemplate.addComponent(BoxCollider);
      col.isTrigger = true;
      col.size.set(1.85, 1.4, 4.4);
      col.center.set(0, 0.7, 0);
    }

    const skinMat = this.getStandardMat(new Color(255, 209, 164, 255));
    const hairMat = this.getStandardMat(new Color(38, 50, 56, 255));
    const shirtColors = [
      new Color(30, 136, 229, 255),  // 活力天蓝
      new Color(229, 57, 53, 255),   // 亮丽赤红
      new Color(67, 160, 71, 255),   // 翠绿连帽衫
      new Color(251, 140, 0, 255),   // 暖阳橙
      new Color(142, 36, 170, 255),  // 时尚深紫
      new Color(253, 216, 53, 255),  // 明朗鹅黄
      new Color(0, 172, 193, 255),   // 青碧色
    ];
    const defaultShirtMat = this.getStandardMat(shirtColors[0]);
    const pantsMat = this.getStandardMat(new Color(55, 71, 79, 255));
    const shoeMat = this.getStandardMat(new Color(236, 239, 241, 255));

    if (!this.pedTemplate) {
      this.pedTemplate = new Node('PedestrianTemplate');

      // 1. 躯干 (上衣 T恤/卫衣)
      this.spawnMeshNode('Torso', this.pedTemplate, this.boxMesh, defaultShirtMat, 0, 1.05, 0, 0.44, 0.52, 0.26);

      // 2. 头部 (皮肤质感)
      this.spawnMeshNode('Head', this.pedTemplate, this.boxMesh, skinMat, 0, 1.48, 0, 0.30, 0.32, 0.30);

      // 3. 发型/潮流帽
      this.spawnMeshNode('Hair', this.pedTemplate, this.boxMesh, hairMat, 0, 1.66, 0, 0.32, 0.12, 0.32);

      // 4. 左臂 (肩部关节枢轴)
      const armL = new Node('ArmL');
      this.pedTemplate.addChild(armL);
      armL.setPosition(-0.28, 1.25, 0);
      this.spawnMeshNode('ArmL_Sleeve', armL, this.boxMesh, defaultShirtMat, 0, -0.20, 0, 0.12, 0.40, 0.14);
      this.spawnMeshNode('ArmL_Hand', armL, this.boxMesh, skinMat, 0, -0.45, 0, 0.10, 0.10, 0.12);

      // 5. 右臂 (肩部关节枢轴)
      const armR = new Node('ArmR');
      this.pedTemplate.addChild(armR);
      armR.setPosition(0.28, 1.25, 0);
      this.spawnMeshNode('ArmR_Sleeve', armR, this.boxMesh, defaultShirtMat, 0, -0.20, 0, 0.12, 0.40, 0.14);
      this.spawnMeshNode('ArmR_Hand', armR, this.boxMesh, skinMat, 0, -0.45, 0, 0.10, 0.10, 0.12);

      // 6. 左腿 (髋关节枢轴)
      const legL = new Node('LegL');
      this.pedTemplate.addChild(legL);
      legL.setPosition(-0.13, 0.68, 0);
      this.spawnMeshNode('LegL_Pants', legL, this.boxMesh, pantsMat, 0, -0.26, 0, 0.16, 0.52, 0.18);
      this.spawnMeshNode('LegL_Shoe', legL, this.boxMesh, shoeMat, 0, -0.58, 0.04, 0.18, 0.12, 0.24);

      // 7. 右腿 (髋关节枢轴)
      const legR = new Node('LegR');
      this.pedTemplate.addChild(legR);
      legR.setPosition(0.13, 0.68, 0);
      this.spawnMeshNode('LegR_Pants', legR, this.boxMesh, pantsMat, 0, -0.26, 0, 0.16, 0.52, 0.18);
      this.spawnMeshNode('LegR_Shoe', legR, this.boxMesh, shoeMat, 0, -0.58, 0.04, 0.18, 0.12, 0.24);
    }

    const carCount = mode === 'mvp' ? 6 : 16; // 严格 <= 20
    const pedCount = mode === 'mvp' ? 8 : 14; // 严格 <= 15

    const nodes = Array.from(graph.nodes.values());
    for (let i = 0; i < carCount; i++) {
      const start = nodes[i % nodes.length];
      const nextId = start.neighbors[i % start.neighbors.length];
      const next = graph.nodes.get(nextId) ?? start;
      const node = PoolMgr.acquireFromTemplate('traffic_car', this.carTemplate);
      node.name = `TrafficCar_${i}`;
      this.node.addChild(node);

      // 差异化社会车辆车漆材质
      const bodyMat = this.getStandardMat(carBodyColors[i % carBodyColors.length]);
      const bodyPart = node.getChildByName('Body');
      if (bodyPart) {
        const mr = bodyPart.getComponent(MeshRenderer);
        if (mr) mr.material = bodyMat;
      }

      this.cars.push({
        node,
        fromId: start.id,
        toId: next.id,
        x: start.x,
        z: start.z,
        yawDeg: 0,
        speed: 9,
        maxSpeed: 8 + (i % 4),
        laneOffset: graph.roadWidth * 0.24,
      });
    }

    const halfRoad = graph.roadWidth * 0.5 + 1.5;
    for (let i = 0; i < pedCount; i++) {
      const anchor = nodes[(i * 2) % nodes.length];
      const side = i % 2 === 0 ? 1 : -1;
      const along = i % 3 === 0 ? halfRoad + 8 : -(halfRoad + 8);
      const baseX = anchor.x + side * halfRoad;
      const baseZ = anchor.z + along;
      const node = PoolMgr.acquireFromTemplate('pedestrian', this.pedTemplate);
      node.name = `Pedestrian_${i}`;
      this.node.addChild(node);

      // 丰富时尚上衣配色
      const shirtMat = this.getStandardMat(shirtColors[i % shirtColors.length]);
      const torso = node.getChildByName('Torso');
      if (torso) {
        const mr = torso.getComponent(MeshRenderer);
        if (mr) mr.material = shirtMat;
      }
      const armLNode = node.getChildByName('ArmL');
      const armRNode = node.getChildByName('ArmR');
      const sleeveL = armLNode?.getChildByName('ArmL_Sleeve');
      const sleeveR = armRNode?.getChildByName('ArmR_Sleeve');
      if (sleeveL) {
        const mr = sleeveL.getComponent(MeshRenderer);
        if (mr) mr.material = shirtMat;
      }
      if (sleeveR) {
        const mr = sleeveR.getComponent(MeshRenderer);
        if (mr) mr.material = shirtMat;
      }

      const legLNode = node.getChildByName('LegL');
      const legRNode = node.getChildByName('LegR');

      this.peds.push({
        node,
        baseX,
        baseZ,
        walkDirX: i % 2 === 0 ? 0 : 1,
        walkDirZ: i % 2 === 0 ? 1 : 0,
        t: i * 1.3,
        dodgeTimer: 0,
        bubbleCooldown: 0,
        armL: armLNode,
        armR: armRNode,
        legL: legLNode,
        legR: legRNode,
      });
    }

    EventMgr.on('car:position_updated', (ev) => {
      this.playerX = ev.x;
      this.playerZ = ev.z;
    });
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  clearAll(): void {
    for (const c of this.cars) {
      PoolMgr.release('traffic_car', c.node);
    }
    for (const p of this.peds) {
      PoolMgr.release('pedestrian', p.node);
    }
    this.cars = [];
    this.peds = [];
  }

  update(dt: number): void {
    if (this.paused || !this.graph) return;

    this.updateSignals(dt);
    this.updateTrafficCars(dt);
    this.updatePedestrians(dt);
  }

  private updateSignals(dt: number): void {
    // 14 秒周期：NS 绿 5s -> NS 黄 2s -> EW 绿 5s -> EW 黄 2s（第 5.3 节：12-18 秒，黄灯 2 秒）
    this.signalTimer = (this.signalTimer + dt) % 14;
    if (this.signalTimer < 5) this.signalPhase = 'NS_GREEN';
    else if (this.signalTimer < 7) this.signalPhase = 'NS_YELLOW';
    else if (this.signalTimer < 12) this.signalPhase = 'EW_GREEN';
    else this.signalPhase = 'EW_YELLOW';
  }

  private updateTrafficCars(dt: number): void {
    const graph = this.graph!;
    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      // 超出视距 125m 休眠（第 5.3 节）
      if (Math.hypot(car.x - this.playerX, car.z - this.playerZ) > 125) {
        car.node.active = false;
        continue;
      }
      car.node.active = true;

      const toNode = graph.nodes.get(car.toId);
      const fromNode = graph.nodes.get(car.fromId);
      if (!toNode || !fromNode) continue;

      const dx = toNode.x - fromNode.x;
      const dz = toNode.z - fromNode.z;
      const segLen = Math.hypot(dx, dz) || 1;
      const dirX = dx / segLen;
      const dirZ = dz / segLen;
      // 右手靠右车道偏移
      const rightX = -dirZ;
      const rightZ = dirX;
      const targetX = toNode.x + rightX * car.laneOffset;
      const targetZ = toNode.z + rightZ * car.laneOffset;

      const remX = targetX - car.x;
      const remZ = targetZ - car.z;
      const distToNode = Math.hypot(remX, remZ);

      // 红灯或前方有车/玩家车则刹停
      const axis: 'NS' | 'EW' = Math.abs(dirZ) >= Math.abs(dirX) ? 'NS' : 'EW';
      const mustStopAtLight = !this.isAxisGreen(axis) && distToNode > 6.5 && distToNode < 12.5;
      const frontBlocked = this.isFrontBlocked(car, dirX, dirZ, i);

      const desiredSpeed = mustStopAtLight || frontBlocked ? 0 : car.maxSpeed;
      car.speed += (desiredSpeed - car.speed) * Math.min(1, dt * 5);

      car.x += dirX * car.speed * dt;
      car.z += dirZ * car.speed * dt;
      car.yawDeg = (Math.atan2(-dirX, -dirZ) * 180) / Math.PI;

      this.tmpPos.set(car.x, 0.0, car.z);
      car.node.setPosition(this.tmpPos);
      car.node.setRotationFromEuler(0, car.yawDeg, 0);

      if (distToNode < 2.2) {
        const candidates = toNode.neighbors.filter((id) => id !== car.fromId);
        const pickList = candidates.length > 0 ? candidates : toNode.neighbors;
        const nextId = pickList[Math.floor(Math.random() * pickList.length)];
        car.fromId = toNode.id;
        car.toId = nextId;
      }
    }
  }

  private isFrontBlocked(car: TrafficCarAgent, dirX: number, dirZ: number, selfIndex: number): boolean {
    // 检查玩家车辆是否在前方 8.5 米锥区内
    const pdx = this.playerX - car.x;
    const pdz = this.playerZ - car.z;
    const pProj = pdx * dirX + pdz * dirZ;
    const pSide = Math.abs(pdx * -dirZ + pdz * dirX);
    if (pProj > 0 && pProj < 8.5 && pSide < 2.4) {
      return true;
    }

    for (let j = 0; j < this.cars.length; j++) {
      if (j === selfIndex || !this.cars[j].node.active) continue;
      const other = this.cars[j];
      const odx = other.x - car.x;
      const odz = other.z - car.z;
      const proj = odx * dirX + odz * dirZ;
      const side = Math.abs(odx * -dirZ + odz * dirX);
      if (proj > 0 && proj < 7.5 && side < 2.0) {
        return true;
      }
    }
    return false;
  }

  private updatePedestrians(dt: number): void {
    const bubbles = ConfigMgr.isLoaded ? ConfigMgr.all.texts.pedestrianBubbles : ['大哥看路啊！'];
    for (let i = 0; i < this.peds.length; i++) {
      const p = this.peds[i];
      p.bubbleCooldown = Math.max(0, p.bubbleCooldown - dt);
      p.dodgeTimer = Math.max(0, p.dodgeTimer - dt);
      p.t += dt;

      // 沿人行道往返巡逻步态
      const walkOffset = Math.sin(p.t * 0.7) * 7.5;
      const walkCos = Math.cos(p.t * 0.7);
      const moveSign = walkCos >= 0 ? 1 : -1;
      const curDirX = p.walkDirX * moveSign;
      const curDirZ = p.walkDirZ * moveSign;

      let px = p.baseX + p.walkDirX * walkOffset;
      let pz = p.baseZ + p.walkDirZ * walkOffset;

      const distToCar = Math.hypot(px - this.playerX, pz - this.playerZ);
      if (distToCar < 7.5 && p.dodgeTimer <= 0) {
        p.dodgeTimer = 0.85;
        if (p.bubbleCooldown <= 0 && bubbles.length > 0) {
          p.bubbleCooldown = 6.0;
          const line = bubbles[this.bubbleIndex % bubbles.length];
          this.bubbleIndex++;
          EventMgr.emit('traffic:pedestrian_bubble', {
            text: line,
          });
        }
      }

      // 人行道表面基准高程 0.11m
      let groundY = 0.11;
      let yawDeg = (Math.atan2(curDirX, curDirZ) * 180) / Math.PI;

      if (p.dodgeTimer > 0) {
        // 车辆靠近：侧向退回人行道安全区 + 0.35m 轻快卡通惊跳，双手微扬
        const dx = px - this.playerX;
        const dz = pz - this.playerZ;
        const len = Math.hypot(dx, dz) || 1;
        px += (dx / len) * 2.2;
        pz += (dz / len) * 2.2;
        const hopRatio = Math.sin((p.dodgeTimer / 0.85) * Math.PI);
        groundY = 0.11 + hopRatio * 0.35;
        yawDeg = (Math.atan2(dx, dz) * 180) / Math.PI;

        if (p.armL) p.armL.setRotationFromEuler(-50, 0, -20);
        if (p.armR) p.armR.setRotationFromEuler(-50, 0, 20);
        if (p.legL) p.legL.setRotationFromEuler(12, 0, 0);
        if (p.legR) p.legR.setRotationFromEuler(-12, 0, 0);
      } else {
        // 正常平稳行走：身体微起伏 + 双腿/双手协调交替摆动
        const stepRate = 5.0;
        const walkBob = Math.abs(Math.sin(p.t * stepRate)) * 0.04;
        groundY = 0.11 + walkBob;

        const legSwing = Math.sin(p.t * stepRate) * 24;
        if (p.legL) p.legL.setRotationFromEuler(legSwing, 0, 0);
        if (p.legR) p.legR.setRotationFromEuler(-legSwing, 0, 0);
        if (p.armL) p.armL.setRotationFromEuler(-legSwing * 0.8, 0, 0);
        if (p.armR) p.armR.setRotationFromEuler(legSwing * 0.8, 0, 0);
      }

      this.tmpPos.set(px, groundY, pz);
      p.node.setPosition(this.tmpPos);
      p.node.setRotationFromEuler(0, yawDeg, 0);
    }
  }
}
