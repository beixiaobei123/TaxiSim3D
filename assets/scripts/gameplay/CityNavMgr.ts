import {
  _decorator,
  BoxCollider,
  Color,
  Component,
  CylinderCollider,
  DirectionalLight,
  Material,
  Mesh,
  MeshRenderer,
  Node,
  primitives,
  utils,
  Vec3,
} from 'cc';
import { AudioMgr } from '../core/AudioMgr';
import { EventMgr } from '../core/EventMgr';
import { PoolMgr } from '../core/PoolMgr';
import { ConfigMgr } from '../data/ConfigMgr';
import type { POIItem } from '../data/ConfigTypes';
import type { AABB2D } from './CarPhysicsMath';
import { computePathLengthMeters, distancePointToSegment, type PathPoint, RoadGraph } from './RoadGraph';
import type { TrafficMgr } from './TrafficMgr';

const { ccclass, property } = _decorator;

interface TrafficLightUnit {
  node: Node;
  axis: 'NS' | 'EW';
  rMr: MeshRenderer;
  yMr: MeshRenderer;
  gMr: MeshRenderer;
  stripMr?: MeshRenderer;
  stripMrOpp?: MeshRenderer;
}

/**
 * 微缩城市与双导航系统（第 5 章修订增强版）：
 * - 风格化 Low-Poly 中国风现代都市：双黄线道路、斑马线、人行道、路沿石、绿化行道树、路灯与 3D 联动红绿灯
 * - 4 种街区建筑风貌：CBD 玻璃幕墙摩天楼（天线/停机坪）、商业街商铺、暖色居民楼、市中心医院与中央公园
 * - 3D 乘客实体与交互动作：招手候车、提箱、车顶气泡、减速进圈自动迎车上车、到达下车挥手告别
 * - 全息引导光柱：地面雷达扩散脉冲波环 + 3.5m 空中悬浮旋转路标 + 半透明冲天光柱
 */
@ccclass('CityNavMgr')
export class CityNavMgr extends Component {
  @property(Node)
  cityRoot: Node | null = null;

  @property(Node)
  navArrow: Node | null = null;

  @property(DirectionalLight)
  mainLight: DirectionalLight | null = null;

  public trafficMgr: TrafficMgr | null = null;

  private graph!: RoadGraph;
  private mode: 'mvp' | 'full' = 'mvp';
  private buildingAABBs: AABB2D[] = [];
  private activePois: POIItem[] = [];
  private landmarkPois: POIItem[] = [];
  private strictLimitZones: POIItem[] = [];

  private activePath: PathPoint[] = [];
  private currentWaypointIdx = 1;
  private targetPoi: POIItem | null = null;
  private targetBeaconKind: 'pickup' | 'dropoff' | 'charge' | 'wash' | 'repair' = 'pickup';

  // 全息光柱与脉冲环
  private beaconNode: Node | null = null;
  private beaconPillarMat: Material | null = null;
  private beaconPulseRing1: Node | null = null;
  private beaconPulseRing2: Node | null = null;
  private beaconMarkerDiamond: Node | null = null;
  private guideDots: Node[] = [];

  // 3D 乘客实体
  private passengerRoot: Node | null = null;
  private passengerArmR: Node | null = null;
  private passengerMarker: Node | null = null;
  private passengerSuitcase: Node | null = null;
  private isPassengerBoarding = false;
  private boardingTimer = 0;
  private passengerOriginX = 0;
  private passengerOriginZ = 0;

  // 动态交通灯列表与路灯
  private trafficLights: TrafficLightUnit[] = [];
  private streetLampNodes: Node[] = [];

  private playerX = 0;
  private playerZ = 0;
  private playerSpeed = 0;
  private beaconEntered = false;
  private passedLandmarks = new Set<string>();
  private stationCooldowns = new Map<string, number>();
  private recalcCooldown = 0;
  private guideDotTemplate: Node | null = null;
  private animTimer = 0;

  // 共享几何体与 Instanced 材质
  private boxMesh: Mesh | null = null;
  private cylMesh: Mesh | null = null;
  private coneMesh: Mesh | null = null;
  private sharedMaterials = new Map<string, Material>();

  private readonly tmpVec = new Vec3();
  private readonly tmpLook = new Vec3();

  get roadGraph(): RoadGraph {
    return this.graph;
  }

  getBuildingAABBs(): AABB2D[] {
    return this.buildingAABBs;
  }

  getCityHalfBound(): number {
    const spec = ConfigMgr.all.pois.cities[this.mode];
    return ((spec.nodeGrid - 1) * spec.blockSize) / 2 + spec.roadWidth * 0.8;
  }

  getActivePois(type?: POIItem['type']): POIItem[] {
    if (!type) return this.activePois;
    return this.activePois.filter((p) => p.type === type);
  }

  getActiveTargetInfo(): { poi: POIItem; kind: 'pickup' | 'dropoff' | 'charge' | 'wash' | 'repair' } | null {
    if (!this.targetPoi) return null;
    return { poi: this.targetPoi, kind: this.targetBeaconKind };
  }

  buildCity(mode: 'mvp' | 'full' = 'mvp'): void {
    this.mode = mode;
    const poiCfg = ConfigMgr.all.pois;
    this.graph = new RoadGraph(poiCfg, mode);
    this.activePois = mode === 'mvp' ? poiCfg.pois.filter((p) => p.mvp) : poiCfg.pois.slice();
    this.landmarkPois = this.activePois.filter((p) => p.type === 'landmark');
    this.strictLimitZones = this.activePois.filter((p) => p.strictZone);
    this.buildingAABBs = [];
    this.streetLampNodes = [];
    this.trafficLights = [];

    if (!this.cityRoot) {
      this.cityRoot = new Node('CityRoot');
      this.node.addChild(this.cityRoot);
    }
    this.cityRoot.destroyAllChildren();

    this.initMeshesAndMaterials();
    this.createGroundAndRoads();
    this.createBlocksAndBuildings();
    this.createServiceStations();
    this.createGuidanceBeacon();
    this.create3DPassenger();
    this.applyDayNightVisuals(false);

    EventMgr.on('car:position_updated', (ev) => {
      this.playerX = ev.x;
      this.playerZ = ev.z;
      this.playerSpeed = ev.speed;
    });
    EventMgr.on('time:slot_changed', (ev) => {
      this.applyDayNightVisuals(ev.isNight);
    });
  }

  setTargetPoi(poi: POIItem, kind: 'pickup' | 'dropoff' | 'charge' | 'wash' | 'repair'): void {
    this.targetPoi = poi;
    this.targetBeaconKind = kind;
    this.beaconEntered = false;
    this.passedLandmarks.clear();
    this.recomputePath(this.playerX, this.playerZ, poi.x, poi.z);
    this.updateBeaconVisual(poi, kind);
    this.updatePassengerPresence(poi, kind);
  }

  clearNavigation(): void {
    this.targetPoi = null;
    this.activePath = [];
    this.beaconEntered = false;
    if (this.beaconNode) this.beaconNode.active = false;
    if (this.navArrow) this.navArrow.active = false;
    if (this.passengerRoot) this.passengerRoot.active = false;
    this.recycleGuideDots();
  }

  recomputePath(startX: number, startZ: number, endX: number, endZ: number): void {
    this.activePath = this.graph.findPath(startX, startZ, endX, endZ);
    this.currentWaypointIdx = Math.min(1, this.activePath.length - 1);
    this.rebuildGuideDots();
    const totalMeters = computePathLengthMeters(this.activePath);
    EventMgr.emit('nav:route_updated', {
      targetX: endX,
      targetZ: endZ,
      distanceMeters: totalMeters,
      remainingMeters: totalMeters,
      waypointCount: this.activePath.length,
    });
  }

  estimateRouteMeters(ax: number, az: number, bx: number, bz: number): number {
    const path = this.graph.findPath(ax, az, bx, bz);
    return computePathLengthMeters(path);
  }

  isPointInStrictZone(x: number, z: number): boolean {
    const radius = ConfigMgr.all.economy.violations.speeding.strictZoneRadius;
    for (let i = 0; i < this.strictLimitZones.length; i++) {
      const p = this.strictLimitZones[i];
      if (Math.hypot(x - p.x, z - p.z) <= radius) {
        return true;
      }
    }
    return false;
  }

  update(dt: number): void {
    this.animTimer += dt;
    this.recalcCooldown = Math.max(0, this.recalcCooldown - dt);

    // 1. 观光地标通过判定 & 服务站点驶入自动触发（驶入充电站即秒充/驶入修车点修复车损）
    for (let i = 0; i < this.landmarkPois.length; i++) {
      const lm = this.landmarkPois[i];
      if (!this.passedLandmarks.has(lm.id)) {
        if (Math.hypot(this.playerX - lm.x, this.playerZ - lm.z) <= 15) {
          this.passedLandmarks.add(lm.id);
          EventMgr.emit('nav:landmark_passed', { poiId: lm.id, name: lm.name });
        }
      }
    }
    for (let i = 0; i < this.activePois.length; i++) {
      const sp = this.activePois[i];
      if (sp.type !== 'charge' && sp.type !== 'repair') continue;
      const until = this.stationCooldowns.get(sp.id) ?? 0;
      if (this.animTimer < until) continue;
      if (Math.hypot(this.playerX - sp.x, this.playerZ - sp.z) <= 4.2 && Math.abs(this.playerSpeed) < 6.0) {
        this.stationCooldowns.set(sp.id, this.animTimer + 6.0);
        EventMgr.emit('nav:beacon_entered', { kind: sp.type, poiId: sp.id });
      }
    }

    // 2. 动画：全息光柱地面扩散脉冲环与空中标记旋转
    if (this.beaconNode && this.beaconNode.active) {
      const r1 = 1.0 + ((this.animTimer * 1.8) % 1.0) * 4.2;
      const r2 = 1.0 + (((this.animTimer * 1.8) + 0.5) % 1.0) * 4.2;
      if (this.beaconPulseRing1) this.beaconPulseRing1.setScale(r1, 0.04, r1);
      if (this.beaconPulseRing2) this.beaconPulseRing2.setScale(r2, 0.04, r2);
      if (this.beaconMarkerDiamond) {
        this.beaconMarkerDiamond.setRotationFromEuler(0, this.animTimer * 75, 0);
        this.beaconMarkerDiamond.setPosition(0, 3.4 + Math.sin(this.animTimer * 3) * 0.25, 0);
      }
    }

    // 3. 动画：3D 乘客招手与头顶气泡
    this.updatePassengerAnimation(dt);

    // 4. 动画：红绿灯信号同步
    this.updateTrafficLightsVisual();

    if (!this.targetPoi || this.activePath.length < 2) return;

    // 5. 地面引导线回收与偏航检测
    while (
      this.currentWaypointIdx < this.activePath.length - 1 &&
      Math.hypot(
        this.playerX - this.activePath[this.currentWaypointIdx].x,
        this.playerZ - this.activePath[this.currentWaypointIdx].z
      ) < 12.5
    ) {
      this.currentWaypointIdx++;
      this.trimPassedGuideDots();
    }

    const prevWp = this.activePath[Math.max(0, this.currentWaypointIdx - 1)];
    const nextWp = this.activePath[this.currentWaypointIdx];
    const deviation = distancePointToSegment(
      this.playerX,
      this.playerZ,
      prevWp.x,
      prevWp.z,
      nextWp.x,
      nextWp.z
    );
    if (deviation > 15 && this.recalcCooldown <= 0) {
      this.recalcCooldown = 1.0;
      this.recomputePath(this.playerX, this.playerZ, this.targetPoi.x, this.targetPoi.z);
    }

    // 6. 车顶 3D 箭头指向下一拐点
    if (this.navArrow && this.activePath[this.currentWaypointIdx]) {
      this.navArrow.active = true;
      const wp = this.activePath[this.currentWaypointIdx];
      this.navArrow.getWorldPosition(this.tmpVec);
      this.tmpLook.set(wp.x, this.tmpVec.y, wp.z);
      this.navArrow.lookAt(this.tmpLook);
    }

    // 7. 到达光柱判定：半径 6 米 且 车速 < 5 m/s（第 5.2 节 & AC-NAV-03）
    const distToTarget = Math.hypot(this.playerX - this.targetPoi.x, this.playerZ - this.targetPoi.z);
    if (distToTarget <= 6.5 && Math.abs(this.playerSpeed) < 5.0) {
      if (!this.beaconEntered) {
        this.beaconEntered = true;
        this.triggerArrivalSequence(this.targetBeaconKind, this.targetPoi.id);
      }
    } else if (distToTarget > 8.0) {
      this.beaconEntered = false;
    }
  }

  private triggerArrivalSequence(
    kind: 'pickup' | 'dropoff' | 'charge' | 'wash' | 'repair',
    poiId: string
  ): void {
    if (kind === 'pickup') {
      // 触发迎车走上车动效
      this.isPassengerBoarding = true;
      this.boardingTimer = 0;
      AudioMgr.playSfx('board');
    }
    EventMgr.emit('nav:beacon_entered', { kind, poiId });
  }

  private updatePassengerAnimation(dt: number): void {
    if (!this.passengerRoot || !this.passengerRoot.active) return;

    if (this.isPassengerBoarding) {
      this.boardingTimer += dt;
      const t = Math.min(1.0, this.boardingTimer / 0.6);
      // 乘客平滑走向车辆，面朝车辆行进
      const curX = this.passengerOriginX + (this.playerX - this.passengerOriginX) * t;
      const curZ = this.passengerOriginZ + (this.playerZ - this.passengerOriginZ) * t;
      const stepBob = Math.sin(t * Math.PI * 4) * 0.04;
      this.passengerRoot.setPosition(curX, 0.11 + Math.abs(stepBob), curZ);

      const dx = this.playerX - curX;
      const dz = this.playerZ - curZ;
      if (Math.hypot(dx, dz) > 0.1) {
        const yaw = (Math.atan2(dx, dz) * 180) / Math.PI;
        this.passengerRoot.setRotationFromEuler(0, yaw, 0);
      }

      if (t >= 1.0) {
        this.isPassengerBoarding = false;
        this.passengerRoot.active = false;
      }
      return;
    }

    // 常态候车：挥手动作 + 头顶叹号跳动
    if (this.passengerArmR) {
      const waveAngle = Math.sin(this.animTimer * 7) * 35 + 25;
      this.passengerArmR.setRotationFromEuler(0, 0, waveAngle);
    }
    if (this.passengerMarker) {
      this.passengerMarker.setPosition(0, 2.3 + Math.sin(this.animTimer * 4) * 0.12, 0);
      this.passengerMarker.setRotationFromEuler(0, this.animTimer * 60, 0);
    }
  }

  private updateTrafficLightsVisual(): void {
    if (!this.trafficMgr || this.trafficLights.length === 0) return;
    const isNsGreen = this.trafficMgr.isAxisGreen('NS');
    const isNsYellow = this.trafficMgr.isAxisYellow('NS');
    const isEwGreen = this.trafficMgr.isAxisGreen('EW');
    const isEwYellow = this.trafficMgr.isAxisYellow('EW');

    const dimRed = this.getInstancedMaterial('#4A0000', true);
    const litRed = this.getInstancedMaterial('#FF1744', true);
    const dimYel = this.getInstancedMaterial('#4A3800', true);
    const litYel = this.getInstancedMaterial('#FFD600', true);
    const dimGrn = this.getInstancedMaterial('#003311', true);
    const litGrn = this.getInstancedMaterial('#00E676', true);
    const stripRed = this.getInstancedMaterial('#FF1744', true, 225);
    const stripYel = this.getInstancedMaterial('#FFD600', true, 225);
    const stripGrn = this.getInstancedMaterial('#00E676', true, 165);

    for (let i = 0; i < this.trafficLights.length; i++) {
      const tl = this.trafficLights[i];
      const isGreen = tl.axis === 'NS' ? isNsGreen : isEwGreen;
      const isYellow = tl.axis === 'NS' ? isNsYellow : isEwYellow;
      const isRed = !isGreen && !isYellow;

      tl.rMr.material = isRed ? litRed : dimRed;
      tl.yMr.material = isYellow ? litYel : dimYel;
      tl.gMr.material = isGreen ? litGrn : dimGrn;
      if (tl.stripMr) {
        tl.stripMr.material = isRed ? stripRed : isYellow ? stripYel : stripGrn;
      }
      if (tl.stripMrOpp) {
        tl.stripMrOpp.material = isRed ? stripRed : isYellow ? stripYel : stripGrn;
      }
    }
  }

  private initMeshesAndMaterials(): void {
    if (!this.boxMesh) {
      this.boxMesh = utils.MeshUtils.createMesh(primitives.box({ width: 1, height: 1, length: 1 }));
    }
    if (!this.cylMesh) {
      this.cylMesh = utils.MeshUtils.createMesh(
        primitives.cylinder(1, 1, 1, { radialSegments: 16 })
      );
    }
    if (!this.coneMesh) {
      this.coneMesh = utils.MeshUtils.createMesh(
        primitives.cone(1, 1, { radialSegments: 12 })
      );
    }
  }

  private getInstancedMaterial(hex: string, unlit = false, alpha = 255): Material {
    const key = `${hex}_${unlit ? 'u' : 's'}_${alpha}`;
    const existing = this.sharedMaterials.get(key);
    if (existing) return existing;

    const mat = new Material();
    mat.initialize({
      effectName: unlit ? 'builtin-unlit' : 'builtin-standard',
      defines: { USE_INSTANCING: true },
      states:
        alpha < 255
          ? {
              blendState: { targets: [{ blend: true }] },
              depthStencilState: { depthWrite: false },
            }
          : undefined,
    });
    const col = new Color();
    Color.fromHEX(col, hex);
    col.a = alpha;
    mat.setProperty(unlit ? 'mainColor' : 'albedo', col);
    this.sharedMaterials.set(key, mat);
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

  private createGroundAndRoads(): void {
    const root = this.cityRoot!;
    const spec = ConfigMgr.all.pois.cities[this.mode];
    const halfSpan = ((spec.nodeGrid - 1) * spec.blockSize) / 2;
    const span = (spec.nodeGrid - 1) * spec.blockSize + spec.roadWidth * 3;
    const roadLen = (spec.nodeGrid - 1) * spec.blockSize + spec.roadWidth;

    const grassMat = this.getInstancedMaterial('#4E8A2F');
    const roadMat = this.getInstancedMaterial('#263238');
    const intersectionMat = this.getInstancedMaterial('#2C3940');
    const doubleYellowMat = this.getInstancedMaterial('#FFD54F', true);
    const whiteLineMat = this.getInstancedMaterial('#ECEFF1', true);
    const sidewalkMat = this.getInstancedMaterial('#CFD8DC');
    const curbMat = this.getInstancedMaterial('#607D8B');
    const treeTrunkMat = this.getInstancedMaterial('#5D4037');
    const treeLeafMat1 = this.getInstancedMaterial('#2E7D32');
    const treeLeafMat2 = this.getInstancedMaterial('#43A047');

    // 1. 广阔草地大地板
    this.spawnMeshNode('Ground', root, this.boxMesh!, grassMat, 0, -0.25, 0, span + 90, 0.5, span + 90);

    const halfRoad = spec.roadWidth * 0.5;

    // 2. 南北向与东西向宽阔双车道主干道 (roadWidth = 18m，单向车道 9m)
    for (let i = 0; i < spec.nodeGrid; i++) {
      const coord = -halfSpan + i * spec.blockSize;
      this.spawnMeshNode(`Road_NS_${i}`, root, this.boxMesh!, roadMat, coord, 0.015, 0, spec.roadWidth, 0.03, roadLen);
      this.spawnMeshNode(`Road_EW_${i}`, root, this.boxMesh!, roadMat, 0, 0.018, coord, roadLen, 0.03, spec.roadWidth);
    }

    // 3. 街区独立人行道基座（只包裹街区内部，绝对不横穿任何路口或主干道！）
    const blockSpan = spec.blockSize - spec.roadWidth;
    for (let bx = 0; bx < spec.blockGrid; bx++) {
      for (let bz = 0; bz < spec.blockGrid; bz++) {
        const cx = -halfSpan + (bx + 0.5) * spec.blockSize;
        const cz = -halfSpan + (bz + 0.5) * spec.blockSize;
        this.spawnMeshNode(`SidewalkBlock_${bx}_${bz}`, root, this.boxMesh!, sidewalkMat, cx, 0.055, cz, blockSpan, 0.11, blockSpan);
        // 街区外缘浅灰路沿框（内缩留出路口转弯倒角空间）
        this.spawnMeshNode(`CurbBlock_${bx}_${bz}`, root, this.boxMesh!, curbMat, cx, 0.042, cz, blockSpan + 0.5, 0.08, blockSpan + 0.5);

        // 沿街区四角内侧布置行道树（远离路口转角，确保视野与转弯通道完全畅通）
        const treeInset = blockSpan * 0.5 - 1.8;
        const treePos: Array<[number, number]> = [
          [cx - treeInset + 5, cz - treeInset],
          [cx + treeInset - 5, cz - treeInset],
          [cx - treeInset + 5, cz + treeInset],
          [cx + treeInset - 5, cz + treeInset],
        ];
        treePos.forEach(([tx, tz], tIdx) => {
          this.spawnMeshNode(`TreeTrunk_${bx}_${bz}_${tIdx}`, root, this.cylMesh!, treeTrunkMat, tx, 0.9, tz, 0.45, 1.8, 0.45);
          this.spawnMeshNode(`TreeLeaf1_${bx}_${bz}_${tIdx}`, root, this.boxMesh!, treeLeafMat1, tx, 2.3, tz, 2.3, 1.6, 2.3);
          this.spawnMeshNode(`TreeLeaf2_${bx}_${bz}_${tIdx}`, root, this.boxMesh!, treeLeafMat2, tx, 3.4, tz, 1.6, 1.4, 1.6);
        });
      }
    }

    // 4. 分段绘制双黄实线与白虚线（仅绘制在两个路口之间的路段上，路口内部保持完全通畅！）
    const segLen = Math.max(10, spec.blockSize - spec.roadWidth - 7.0);
    for (let i = 0; i < spec.nodeGrid; i++) {
      const roadCoord = -halfSpan + i * spec.blockSize;
      for (let seg = 0; seg < spec.blockGrid; seg++) {
        const segMid = -halfSpan + (seg + 0.5) * spec.blockSize;

        // NS 路段双黄线 + 车道外侧白线
        this.spawnMeshNode(`Yellow1_NS_${i}_${seg}`, root, this.boxMesh!, doubleYellowMat, roadCoord - 0.18, 0.038, segMid, 0.14, 0.02, segLen);
        this.spawnMeshNode(`Yellow2_NS_${i}_${seg}`, root, this.boxMesh!, doubleYellowMat, roadCoord + 0.18, 0.038, segMid, 0.14, 0.02, segLen);
        this.spawnMeshNode(`WhiteL_NS_${i}_${seg}`, root, this.boxMesh!, whiteLineMat, roadCoord - halfRoad + 0.5, 0.036, segMid, 0.18, 0.02, segLen);
        this.spawnMeshNode(`WhiteR_NS_${i}_${seg}`, root, this.boxMesh!, whiteLineMat, roadCoord + halfRoad - 0.5, 0.036, segMid, 0.18, 0.02, segLen);

        // EW 路段双黄线 + 车道外侧白线
        this.spawnMeshNode(`Yellow1_EW_${i}_${seg}`, root, this.boxMesh!, doubleYellowMat, segMid, 0.040, roadCoord - 0.18, segLen, 0.02, 0.14);
        this.spawnMeshNode(`Yellow2_EW_${i}_${seg}`, root, this.boxMesh!, doubleYellowMat, segMid, 0.040, roadCoord + 0.18, segLen, 0.02, 0.14);
        this.spawnMeshNode(`WhiteT_EW_${i}_${seg}`, root, this.boxMesh!, whiteLineMat, segMid, 0.038, roadCoord - halfRoad + 0.5, segLen, 0.02, 0.18);
        this.spawnMeshNode(`WhiteB_EW_${i}_${seg}`, root, this.boxMesh!, whiteLineMat, segMid, 0.038, roadCoord + halfRoad - 0.5, segLen, 0.02, 0.18);
      }
    }

    // 5. 十字路口细节：畅通十字路口中心铺装、斑马线、停止线与 3D 红绿灯
    const zebraStripeMat = this.getInstancedMaterial('#FFFFFF', true);
    const stopLineMat = this.getInstancedMaterial('#FFFFFF', true);

    for (const nodeData of this.graph.nodes.values()) {
      const nx = nodeData.x;
      const nz = nodeData.z;
      const offsetCross = halfRoad + 1.6;

      // 十字路口中心高亮铺装，明确标识开放十字路口
      this.spawnMeshNode(`Intersection_${nodeData.id}`, root, this.boxMesh!, intersectionMat, nx, 0.024, nz, spec.roadWidth, 0.02, spec.roadWidth);

      const crossings: Array<{ cx: number; cz: number; isNS: boolean }> = [
        { cx: nx, cz: nz - offsetCross, isNS: true },
        { cx: nx, cz: nz + offsetCross, isNS: true },
        { cx: nx - offsetCross, cz: nz, isNS: false },
        { cx: nx + offsetCross, cz: nz, isNS: false },
      ];

      for (let cIdx = 0; cIdx < crossings.length; cIdx++) {
        const c = crossings[cIdx];
        if (c.isNS) {
          for (let s = -3; s <= 3; s++) {
            this.spawnMeshNode(
              `Zebra_${nodeData.id}_${cIdx}_${s}`,
              root,
              this.boxMesh!,
              zebraStripeMat,
              c.cx + s * 2.1,
              0.045,
              c.cz,
              0.9,
              0.02,
              2.6
            );
          }
          const stopZ = c.cz + (c.cz > nz ? 1.8 : -1.8);
          this.spawnMeshNode(
            `StopLine_${nodeData.id}_${cIdx}`,
            root,
            this.boxMesh!,
            stopLineMat,
            c.cx,
            0.046,
            stopZ,
            spec.roadWidth * 0.9,
            0.02,
            0.45
          );
        } else {
          for (let s = -3; s <= 3; s++) {
            this.spawnMeshNode(
              `Zebra_${nodeData.id}_${cIdx}_${s}`,
              root,
              this.boxMesh!,
              zebraStripeMat,
              c.cx,
              0.045,
              c.cz + s * 2.1,
              2.6,
              0.02,
              0.9
            );
          }
          const stopX = c.cx + (c.cx > nx ? 1.8 : -1.8);
          this.spawnMeshNode(
            `StopLine_${nodeData.id}_${cIdx}`,
            root,
            this.boxMesh!,
            stopLineMat,
            stopX,
            0.046,
            c.cz,
            0.45,
            0.02,
            spec.roadWidth * 0.9
          );
        }
      }

      // 3D 悬臂式双向联动红绿灯门架 + 停止线旁地面信号光带
      const gantryOffset = halfRoad + 1.5;
      this.createTrafficLightPost(root, nx + gantryOffset, nz - gantryOffset, 'NS', halfRoad);
      this.createTrafficLightPost(root, nx - gantryOffset, nz + gantryOffset, 'EW', halfRoad);
    }
  }

  private createTrafficLightPost(root: Node, x: number, z: number, axis: 'NS' | 'EW', halfRoad: number): void {
    const postMat = this.getInstancedMaterial('#37474F');
    const hoodMat = this.getInstancedMaterial('#182026');
    const dimMat = this.getInstancedMaterial('#212121', true);

    // 悬臂门架根节点：NS 向灯箱面向 ±Z，EW 向旋转 90 度面向 ±X
    const gantry = new Node(`TL_Gantry_${axis}_${x}_${z}`);
    root.addChild(gantry);
    gantry.setPosition(x, 0, z);
    if (axis === 'EW') {
      gantry.setRotationFromEuler(0, 90, 0);
    }

    const armReach = halfRoad + 1.5; // 悬臂伸向道路中央（与路中线对齐）
    // 立柱
    this.spawnMeshNode('Pole', gantry, this.cylMesh!, postMat, 0, 2.9, 0, 0.34, 5.8, 0.34);
    // 顶部横梁（沿局部 -X 伸向路中央，同时在 EW 旋转后覆盖东西向车道中央）
    const armSign = axis === 'NS' ? -1 : 1;
    this.spawnMeshNode('Arm', gantry, this.boxMesh!, postMat, armSign * armReach * 0.52, 5.55, 0, armReach * 1.04, 0.24, 0.24);

    // 悬空大型横向红绿灯箱（2.8m 宽 x 0.95m 高，正反双面通透发光，对向来车均清晰可见）
    const box = this.spawnMeshNode('SignalBox', gantry, this.boxMesh!, hoodMat, armSign * armReach, 5.2, 0, 2.8, 0.95, 0.56);

    // 双面大灯珠（depth = 0.72 穿透灯箱正反两面，确保双向来车都一目了然）
    const rNode = this.spawnMeshNode('RedLamp', box, this.boxMesh!, dimMat, -0.82, 0, 0, 0.64, 0.64, 0.72);
    const yNode = this.spawnMeshNode('YellowLamp', box, this.boxMesh!, dimMat, 0, 0, 0, 0.64, 0.64, 0.72);
    const gNode = this.spawnMeshNode('GreenLamp', box, this.boxMesh!, dimMat, 0.82, 0, 0, 0.64, 0.64, 0.72);

    // 停止线旁地面同步 LED 信号灯带（路口两侧入口均铺设，紧贴道路表面，近距离低视角也能一眼看清红绿灯）
    const stripNode = this.spawnMeshNode(
      'StopSignalStrip',
      gantry,
      this.boxMesh!,
      dimMat,
      armSign * armReach,
      0.048,
      0,
      halfRoad * 1.75,
      0.025,
      0.55
    );
    const stripOppNode = this.spawnMeshNode(
      'StopSignalStripOpp',
      gantry,
      this.boxMesh!,
      dimMat,
      armSign * armReach,
      0.048,
      armReach * 2,
      halfRoad * 1.75,
      0.025,
      0.55
    );

    this.trafficLights.push({
      node: box,
      axis,
      rMr: rNode.getComponent(MeshRenderer)!,
      yMr: yNode.getComponent(MeshRenderer)!,
      gMr: gNode.getComponent(MeshRenderer)!,
      stripMr: stripNode.getComponent(MeshRenderer)!,
      stripMrOpp: stripOppNode.getComponent(MeshRenderer)!,
    });
  }

  private createBlocksAndBuildings(): void {
    const root = this.cityRoot!;
    const spec = ConfigMgr.all.pois.cities[this.mode];
    const halfSpan = ((spec.nodeGrid - 1) * spec.blockSize) / 2;
    const blockInner = spec.blockSize - spec.roadWidth - 6;

    const shadowMat = this.getInstancedMaterial('#1A2327', true, 110);
    const windowGlassMat = this.getInstancedMaterial('#80D8FF', true);
    const antennaMat = this.getInstancedMaterial('#90A4AE');
    const redCrossMat = this.getInstancedMaterial('#E53935', true);

    // 4 种都市街区主题材质
    const matCBD = this.getInstancedMaterial('#1565C0');        // CBD 蓝色玻璃幕墙
    const matCommercial = this.getInstancedMaterial('#FF7043'); // 商业高街暖橙
    const matResidential = this.getInstancedMaterial('#E0E0E0'); // 居住区雅致灰白
    const matMall = this.getInstancedMaterial('#FFA000');        // 购物中心耀眼金
    const matHospital = this.getInstancedMaterial('#FAFAFA');    // 医院洁白
    const matParkLawn = this.getInstancedMaterial('#66BB6A');    // 公园草地

    for (let bx = 0; bx < spec.blockGrid; bx++) {
      for (let bz = 0; bz < spec.blockGrid; bz++) {
        const cx = -halfSpan + (bx + 0.5) * spec.blockSize;
        const cz = -halfSpan + (bz + 0.5) * spec.blockSize;

        // 公园近路街区 & 市民广场（提供开阔的驾驶与穿行空间）
        const isParkBlock = (this.mode === 'mvp' && bx === 0 && bz === 1) || (this.mode === 'full' && bx === 1 && bz === 1);
        const isPlazaBlock = this.mode === 'full' && bx === 2 && bz === 2;
        // CBD 金融街区
        const isCBDBlock = (bx === 0 && bz === 0) || (bx === 1 && bz === 0) || (this.mode === 'full' && bx === 2 && bz === 0);

        if (isParkBlock) {
          // 中央公园：大草坪 + 喷泉景观水池 + 树林
          this.spawnMeshNode(`ParkLawn_${bx}_${bz}`, root, this.boxMesh!, matParkLawn, cx, 0.08, cz, blockInner, 0.12, blockInner);
          this.spawnMeshNode(`ParkPond_${bx}_${bz}`, root, this.cylMesh!, this.getInstancedMaterial('#29B6F6', true), cx, 0.16, cz, 12, 0.16, 12);
          for (const [ox, oz] of [[-10, -10], [10, -10], [-10, 10], [10, 10]]) {
            this.spawnMeshNode(`ParkTree_${bx}_${bz}`, root, this.cylMesh!, this.getInstancedMaterial('#5D4037'), cx + ox, 1.2, cz + oz, 0.8, 2.4, 0.8);
            this.spawnMeshNode(`ParkFoliage_${bx}_${bz}`, root, this.boxMesh!, this.getInstancedMaterial('#2E7D32'), cx + ox, 3.2, cz + oz, 4.5, 2.6, 4.5);
          }
          continue;
        }

        if (isPlazaBlock) {
          // 城市中心开放广场：低矮景观钟楼 + 喷泉池，视野开阔
          this.spawnMeshNode(`PlazaTile_${bx}_${bz}`, root, this.boxMesh!, this.getInstancedMaterial('#B0BEC5'), cx, 0.08, cz, blockInner, 0.12, blockInner);
          this.spawnMeshNode(`PlazaPool_${bx}_${bz}`, root, this.cylMesh!, this.getInstancedMaterial('#29B6F6', true), cx, 0.16, cz, 14, 0.18, 14);
          this.spawnMeshNode(`ClockTower_${bx}_${bz}`, root, this.boxMesh!, matMall, cx - 12, 9, cz - 12, 6, 18, 6);
          this.buildingAABBs.push({
            id: `plaza_tower_${bx}_${bz}`,
            tag: 'building',
            minX: cx - 15,
            maxX: cx - 9,
            minZ: cz - 15,
            maxZ: cz - 9,
          });
          continue;
        }

        // 普通街区：建筑缩进内侧（11x11m），留出宽裕广场与转角视野
        const subDefs = [
          { ox: -blockInner * 0.28, oz: -blockInner * 0.28, w: 11, d: 11, h: isCBDBlock ? 32 : 18 },
          { ox: blockInner * 0.28, oz: -blockInner * 0.28, w: 11, d: 10, h: isCBDBlock ? 40 : 15 },
          { ox: -blockInner * 0.28, oz: blockInner * 0.28, w: 10, d: 11, h: isCBDBlock ? 26 : 20 },
          { ox: blockInner * 0.28, oz: blockInner * 0.28, w: 11, d: 11, h: isCBDBlock ? 36 : 16 },
        ];

        for (let s = 0; s < subDefs.length; s++) {
          const item = subDefs[s];
          const px = cx + item.ox;
          const pz = cz + item.oz;

          let bMat = matResidential;
          if (isCBDBlock) {
            bMat = matCBD;
          } else if (bx === 1 && bz === 1) {
            bMat = s === 0 ? matHospital : matCommercial;
          } else {
            bMat = s % 2 === 0 ? matMall : matResidential;
          }

          // 建筑主楼
          const bNode = this.spawnMeshNode(
            `Building_${bx}_${bz}_${s}`,
            root,
            this.boxMesh!,
            bMat,
            px,
            item.h * 0.5,
            pz,
            item.w,
            item.h,
            item.d
          );
          const col = bNode.addComponent(BoxCollider);
          col.isTrigger = true;
          col.size.set(1, 1, 1);

          // 建筑特色装饰：玻璃幕墙带 / 医院红十字 / 屋顶天线
          if (isCBDBlock) {
            // CBD 摩天楼玻璃幕墙带
            this.spawnMeshNode(`GlassBelt_${bx}_${bz}_${s}`, root, this.boxMesh!, windowGlassMat, px, item.h * 0.5, pz, item.w + 0.15, item.h * 0.65, item.d + 0.15);
            // 楼顶通信天线塔
            this.spawnMeshNode(`Antenna_${bx}_${bz}_${s}`, root, this.cylMesh!, antennaMat, px, item.h + 2.5, pz, 0.35, 5.0, 0.35);
          } else if (bMat === matHospital && s === 0) {
            // 市中心医院立面红色十字
            this.spawnMeshNode(`RedCrossH_${bx}_${bz}`, root, this.boxMesh!, redCrossMat, px, item.h * 0.65, pz + item.d * 0.52, 4.2, 1.2, 0.2);
            this.spawnMeshNode(`RedCrossV_${bx}_${bz}`, root, this.boxMesh!, redCrossMat, px, item.h * 0.65, pz + item.d * 0.52, 1.2, 4.2, 0.2);
          }

          // 假阴影面片
          this.spawnMeshNode(
            `Shadow_${bx}_${bz}_${s}`,
            root,
            this.boxMesh!,
            shadowMat,
            px + 1.8,
            0.035,
            pz + 1.8,
            item.w + 2.5,
            0.02,
            item.d + 2.5
          );

          this.buildingAABBs.push({
            id: `b_${bx}_${bz}_${s}`,
            tag: 'building',
            minX: px - item.w * 0.5,
            maxX: px + item.w * 0.5,
            minZ: pz - item.d * 0.5,
            maxZ: pz + item.d * 0.5,
          });
        }
      }
    }
  }

  private createServiceStations(): void {
    const root = this.cityRoot!;
    const darkFrameMat = this.getInstancedMaterial('#263238');

    for (const poi of this.activePois) {
      if (poi.type === 'passenger') continue;

      const station = new Node(`Station_${poi.id}`);
      root.addChild(station);
      station.setPosition(poi.x, 0, poi.z);

      if (poi.type === 'charge') {
        const bayMat = this.getInstancedMaterial('#00E676', true, 110);
        const neonMat = this.getInstancedMaterial('#00E676', true);
        this.spawnMeshNode('BayPad', station, this.boxMesh!, bayMat, 0, 0.05, 0, 3.6, 0.04, 4.6);
        this.spawnMeshNode('ChargerKiosk', station, this.boxMesh!, darkFrameMat, 1.5, 0.95, 0, 0.75, 1.8, 0.75);
        this.spawnMeshNode('ChargerGlow', station, this.boxMesh!, neonMat, 1.5, 2.05, 0, 0.85, 0.45, 0.85);
        const col = station.addComponent(BoxCollider);
        col.isTrigger = true;
        col.size.set(3.6, 2.4, 4.6);
      } else if (poi.type === 'wash') {
        const bayMat = this.getInstancedMaterial('#40C4FF', true, 110);
        const archMat = this.getInstancedMaterial('#40C4FF', true);
        this.spawnMeshNode('BayPad', station, this.boxMesh!, bayMat, 0, 0.05, 0, 4.0, 0.04, 4.8);
        this.spawnMeshNode('WashPostL', station, this.boxMesh!, archMat, -1.75, 1.55, 0, 0.34, 3.1, 0.48);
        this.spawnMeshNode('WashPostR', station, this.boxMesh!, archMat, 1.75, 1.55, 0, 0.34, 3.1, 0.48);
        this.spawnMeshNode('WashTop', station, this.boxMesh!, archMat, 0, 3.0, 0, 3.9, 0.55, 0.72);
        const col = station.addComponent(BoxCollider);
        col.isTrigger = true;
        col.size.set(4.0, 2.8, 4.8);
      } else if (poi.type === 'repair') {
        const bayMat = this.getInstancedMaterial('#FFAB40', true, 110);
        const archMat = this.getInstancedMaterial('#FFAB40', true);
        const crossMat = this.getInstancedMaterial('#FF5252', true);
        this.spawnMeshNode('BayPad', station, this.boxMesh!, bayMat, 0, 0.05, 0, 4.0, 0.04, 4.8);
        this.spawnMeshNode('RepairPostL', station, this.boxMesh!, darkFrameMat, -1.75, 1.55, 0, 0.34, 3.1, 0.48);
        this.spawnMeshNode('RepairPostR', station, this.boxMesh!, darkFrameMat, 1.75, 1.55, 0, 0.34, 3.1, 0.48);
        this.spawnMeshNode('RepairTop', station, this.boxMesh!, archMat, 0, 3.0, 0, 3.9, 0.55, 0.72);
        this.spawnMeshNode('RepairCrossH', station, this.boxMesh!, crossMat, 0, 3.85, 0, 1.1, 0.36, 0.36);
        this.spawnMeshNode('RepairCrossV', station, this.boxMesh!, crossMat, 0, 3.85, 0, 0.36, 1.1, 0.36);
        const col = station.addComponent(BoxCollider);
        col.isTrigger = true;
        col.size.set(4.0, 2.8, 4.8);
      } else if (poi.type === 'landmark') {
        // 观光打卡地标：地面粉金打卡环 + 上空立体旋转菱形星标（1:1 比例不压扁）
        const ringMat = this.getInstancedMaterial('#FF80AB', true, 95);
        const totemMat = this.getInstancedMaterial('#FF80AB', true);
        const goldMat = this.getInstancedMaterial('#FFD54F', true);
        this.spawnMeshNode('LandmarkRing', station, this.cylMesh!, ringMat, 0, 0.05, 0, 3.8, 0.04, 3.8);
        const totem = this.spawnMeshNode('LandmarkTotem', station, this.boxMesh!, totemMat, 0, 3.1, 0, 0.95, 0.95, 0.95);
        totem.setRotationFromEuler(45, 45, 0);
        this.spawnMeshNode('LandmarkCollar', station, this.boxMesh!, goldMat, 0, 2.0, 0, 1.35, 0.16, 1.35);
      }
    }
  }

  private createGuidanceBeacon(): void {
    const root = this.cityRoot!;
    this.beaconPillarMat = this.getInstancedMaterial('#00E676', true, 135);

    // 主冲天全息光柱
    this.beaconNode = this.spawnMeshNode(
      'ActiveBeacon',
      root,
      this.cylMesh!,
      this.beaconPillarMat,
      0,
      4.0,
      0,
      5.5,
      8.0,
      5.5
    );

    // 地面扩散全息脉冲环
    this.beaconPulseRing1 = this.spawnMeshNode('PulseRing1', this.beaconNode, this.cylMesh!, this.beaconPillarMat, 0, -3.9, 0, 1.0, 0.04, 1.0);
    this.beaconPulseRing2 = this.spawnMeshNode('PulseRing2', this.beaconNode, this.cylMesh!, this.beaconPillarMat, 0, -3.9, 0, 1.0, 0.04, 1.0);

    // 空中悬浮旋转 3D 棱晶路标
    const diamondMat = this.getInstancedMaterial('#FFD54F', true);
    this.beaconMarkerDiamond = this.spawnMeshNode('MarkerDiamond', this.beaconNode, this.boxMesh!, diamondMat, 0, 3.4, 0, 1.1, 1.1, 1.1);

    this.beaconNode.active = false;

    // 地面发光尖头引导线模板（由两翼拼成指向 +Z 的醒目荧光箭头，不再使用蓝色方块）
    const dotMat = this.getInstancedMaterial('#00E5FF', true, 235);
    this.guideDotTemplate = new Node('GuideDotTemplate');
    const leftWing = this.spawnMeshNode('WingL', this.guideDotTemplate, this.boxMesh!, dotMat, -0.45, 0, -0.1, 0.26, 0.08, 1.45);
    leftWing.setRotationFromEuler(0, 42, 0);
    const rightWing = this.spawnMeshNode('WingR', this.guideDotTemplate, this.boxMesh!, dotMat, 0.45, 0, -0.1, 0.26, 0.08, 1.45);
    rightWing.setRotationFromEuler(0, -42, 0);
  }

  private updateBeaconVisual(poi: POIItem, kind: string): void {
    if (!this.beaconNode || !this.beaconPillarMat) return;
    this.beaconNode.active = true;
    this.beaconNode.setPosition(poi.x, 4.0, poi.z);

    const color = new Color();
    // 接客绿(#00E676) / 送达金黄(#FFD54F) / 服务青(#40C4FF)
    const hex = kind === 'pickup' ? '#00E676' : kind === 'dropoff' ? '#FFD54F' : '#40C4FF';
    Color.fromHEX(color, hex);
    color.a = 140;
    this.beaconPillarMat.setProperty('mainColor', color);
  }

  private create3DPassenger(): void {
    const root = this.cityRoot!;
    this.passengerRoot = new Node('Passenger3D');
    root.addChild(this.passengerRoot);

    const skinMat = this.getInstancedMaterial('#FFCC80');
    const hairMat = this.getInstancedMaterial('#212121');
    const coatMat = this.getInstancedMaterial('#1E88E5');
    const pantsMat = this.getInstancedMaterial('#37474F');
    const suitcaseMat = this.getInstancedMaterial('#4E342E');
    const taxiBubbleMat = this.getInstancedMaterial('#FFD54F', true);

    // 躯干 (风衣/西装)
    this.spawnMeshNode('Torso', this.passengerRoot, this.boxMesh!, coatMat, 0, 1.05, 0, 0.52, 0.72, 0.36);
    // 头部与头发
    this.spawnMeshNode('Head', this.passengerRoot, this.boxMesh!, skinMat, 0, 1.55, 0, 0.36, 0.38, 0.36);
    this.spawnMeshNode('Hair', this.passengerRoot, this.boxMesh!, hairMat, 0, 1.76, 0, 0.38, 0.16, 0.38);

    // 双腿
    this.spawnMeshNode('LegL', this.passengerRoot, this.boxMesh!, pantsMat, -0.15, 0.35, 0, 0.18, 0.70, 0.20);
    this.spawnMeshNode('LegR', this.passengerRoot, this.boxMesh!, pantsMat, 0.15, 0.35, 0, 0.18, 0.70, 0.20);

    // 左臂 (垂落)
    this.spawnMeshNode('ArmL', this.passengerRoot, this.boxMesh!, coatMat, -0.34, 1.05, 0, 0.14, 0.65, 0.16);

    // 右臂 (枢轴招手动作)
    const armRPivot = new Node('ArmRPivot');
    this.passengerRoot.addChild(armRPivot);
    armRPivot.setPosition(0.34, 1.35, 0);
    this.passengerArmR = armRPivot;
    this.spawnMeshNode('ArmR', armRPivot, this.boxMesh!, coatMat, 0, -0.32, 0, 0.14, 0.65, 0.16);

    // 随身行李箱
    this.passengerSuitcase = this.spawnMeshNode('Suitcase', this.passengerRoot, this.boxMesh!, suitcaseMat, 0.48, 0.32, 0.1, 0.28, 0.58, 0.42);

    // 头顶打车呼叫叹号/气泡
    this.passengerMarker = this.spawnMeshNode('TaxiMarker', this.passengerRoot, this.boxMesh!, taxiBubbleMat, 0, 2.3, 0, 0.45, 0.45, 0.45);

    this.passengerRoot.active = false;
  }

  private updatePassengerPresence(poi: POIItem, kind: string): void {
    if (!this.passengerRoot) return;

    if (kind === 'pickup') {
      this.passengerRoot.active = true;
      this.isPassengerBoarding = false;
      // 站立在接客 POI 旁的人行道边沿，面朝道路
      this.passengerOriginX = poi.x + 3.8;
      this.passengerOriginZ = poi.z;
      this.passengerRoot.setPosition(this.passengerOriginX, 0.11, this.passengerOriginZ);
      this.passengerRoot.setRotationFromEuler(0, -90, 0);
    } else {
      // 送达或服务站时，乘客已在车内
      this.passengerRoot.active = false;
    }
  }

  private rebuildGuideDots(): void {
    this.recycleGuideDots();
    if (!this.cityRoot || !this.guideDotTemplate || this.activePath.length < 2) return;

    const laneOffset = this.graph.roadWidth * 0.24;
    for (let i = 0; i < this.activePath.length - 1; i++) {
      const a = this.activePath[i];
      const b = this.activePath[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 1.0) continue;

      const dirX = dx / dist;
      const dirZ = dz / dist;
      // 右手靠右车道偏移，避免引导玩家压道路中心双黄线
      const rightX = -dirZ;
      const rightZ = dirX;
      const startOff = i === 0 ? 0 : laneOffset;
      const endOff = i === this.activePath.length - 2 ? 0 : laneOffset;

      const steps = Math.max(1, Math.floor(dist / 6.5));
      const yawDeg = (Math.atan2(dx, dz) * 180) / Math.PI;
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const curOff = startOff + (endOff - startOff) * t;
        const dot = PoolMgr.acquireFromTemplate('guide_dot', this.guideDotTemplate);
        dot.name = `GuideDot_${i}`;
        this.cityRoot.addChild(dot);
        dot.setPosition(
          a.x + dx * t + rightX * curOff,
          0.08,
          a.z + dz * t + rightZ * curOff
        );
        dot.setRotationFromEuler(0, yawDeg, 0);
        this.guideDots.push(dot);
      }
    }
  }

  private trimPassedGuideDots(): void {
    const keep: Node[] = [];
    for (let i = 0; i < this.guideDots.length; i++) {
      const dot = this.guideDots[i];
      const segIdx = Number(dot.name.split('_')[1] ?? '0');
      if (segIdx < this.currentWaypointIdx - 1) {
        PoolMgr.release('guide_dot', dot);
      } else {
        keep.push(dot);
      }
    }
    this.guideDots = keep;
  }

  private recycleGuideDots(): void {
    for (let i = 0; i < this.guideDots.length; i++) {
      PoolMgr.release('guide_dot', this.guideDots[i]);
    }
    this.guideDots = [];
  }

  applyDayNightVisuals(isNight: boolean): void {
    if (this.mainLight) {
      const c = new Color();
      Color.fromHEX(c, isNight ? '#7986CB' : '#FFF8E1');
      this.mainLight.color = c;
      this.mainLight.illuminance = isNight ? 22000 : 65000;
    }
    for (let i = 0; i < this.streetLampNodes.length; i++) {
      this.streetLampNodes[i].active = isNight;
    }
  }
}
