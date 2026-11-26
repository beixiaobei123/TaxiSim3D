import {
  _decorator,
  BoxCollider,
  Camera,
  Canvas,
  Color,
  Component,
  DirectionalLight,
  Layers,
  Material,
  MeshRenderer,
  Node,
  primitives,
  UITransform,
  utils,
  view,
  Widget,
} from 'cc';
import { AudioMgr } from './AudioMgr';
import { EventMgr } from './EventMgr';
import { ConfigMgr } from '../data/ConfigMgr';
import { SaveMgr } from '../data/SaveMgr';
import { TutorialMgr } from '../data/TutorialMgr';
import { CarController } from '../gameplay/CarController';
import { getCarMeshSet } from '../gameplay/CarMeshBuilder';
import { CityNavMgr } from '../gameplay/CityNavMgr';
import { FollowCamera } from '../gameplay/FollowCamera';
import { OrderMgr } from '../gameplay/OrderMgr';
import { TrafficMgr } from '../gameplay/TrafficMgr';
import { ViolationMgr } from '../gameplay/ViolationMgr';
import { PlatformMgr } from '../platform/PlatformMgr';
import { HUDController } from '../ui/HUDController';
import { PopupsController } from '../ui/PopupsController';

const { ccclass } = _decorator;

/**
 * 主场景入口调度器：
 * - 初始化平台适配、本地双备份存档、配置表与音频
 * - 应用引擎保命渲染参数（线性 Fog 60~140、关闭全局 ShadowMap、相机 Far=135）
 * - 构建微缩城市、主角白盒车辆、AI 车流与横屏 HUD/弹窗
 */
@ccclass('GameApp')
export class GameApp extends Component {
  private cityNavMgr!: CityNavMgr;
  private trafficMgr!: TrafficMgr;
  private carCtrl!: CarController;
  private followCam!: FollowCamera;
  private hudCtrl!: HUDController;
  private popupsCtrl!: PopupsController;
  private playerCarBodyMat: Material | null = null;
  private playerTaillightMat: Material | null = null;
  private playerBodyMr: MeshRenderer | null = null;
  private playerGlassMr: MeshRenderer | null = null;
  private playerTrimMr: MeshRenderer | null = null;
  private playerTaxiSignNode: Node | null = null;
  private playerTaillightNode: Node | null = null;
  private playerPlateFrontNode: Node | null = null;
  private playerPlateRearNode: Node | null = null;
  private playerHeadlightNodes: Node[] = [];
  private cityMode: 'mvp' | 'full' = 'full';
  private lastPlayerX = 0;
  private lastPlayerZ = -35;
  private lastPlayerSpeed = 0;

  async start(): Promise<void> {
    PlatformMgr.init();
    const save = SaveMgr.load();
    PlatformMgr.setVibrationEnabled(save.settings.vibrationEnabled);
    PlatformMgr.setTargetFps(save.settings.fpsMode);

    await ConfigMgr.loadFromBundle('bundle_base');
    AudioMgr.attachToNode(this.node);
    AudioMgr.setSettings(save.settings.musicVolume, save.settings.sfxVolume, save.settings.voiceEnabled);

    this.configureSceneRendering();
    this.setupWorldAndPlayer();
    this.setupUI();

    TutorialMgr.init();
    OrderMgr.bindNavigation(this.cityNavMgr, this.cityMode === 'mvp');
    // 初始化时先停留在首页大厅，由玩家点击「出车接单」后再正式触发派单循环
    OrderMgr.setOfferTickPaused(true);
    EventMgr.emit('ui:open_lobby', undefined);

    PlatformMgr.onBackPressed(() => {
      EventMgr.emit('ui:request_back_confirm', undefined);
    });
    PlatformMgr.onAppLifecycle(
      () => {
        SaveMgr.saveImmediate();
        this.carCtrl.setPaused(true);
        this.trafficMgr.setPaused(true);
      },
      () => {
        PlatformMgr.lockSensorLandscape();
        this.carCtrl.setPaused(false);
        this.trafficMgr.setPaused(false);
      }
    );

    EventMgr.on('ui:start_driving', () => {
      OrderMgr.setOfferTickPaused(false);
      if (OrderMgr.orderState === 'IDLE') {
        OrderMgr.startCruise(false);
      }
      if (!TutorialMgr.isCompleted && TutorialMgr.currentStep === 1) {
        TutorialMgr.onClickStartButton();
      }
    });
    EventMgr.on('ui:open_lobby', () => {
      OrderMgr.setOfferTickPaused(true);
    });
    EventMgr.on('economy:car_changed', () => this.refreshPlayerCarAppearance());
    EventMgr.on('car:position_updated', (ev) => {
      this.checkStopLineCrossing(ev.x, ev.z, ev.speed);
      this.lastPlayerX = ev.x;
      this.lastPlayerZ = ev.z;
      this.lastPlayerSpeed = ev.speed;
    });

    AudioMgr.playBgm('drive');
  }

  private configureSceneRendering(): void {
    const scene = this.node.scene;
    if (!scene) return;
    const globals = scene.globals;
    const econ = ConfigMgr.all.economy.physicsBaseline;

    // 第 8.1 节：关全局 ShadowMap，开线性雾 Fog 起 60 / 止 140
    globals.shadows.enabled = false;
    globals.fog.enabled = true;
    globals.fog.fogStart = econ.fogStart;
    globals.fog.fogEnd = econ.fogEnd;
    globals.fog.fogColor = new Color(195, 222, 240, 255);
  }

  private setupWorldAndPlayer(): void {
    const scene = this.node.scene!;

    // 删除默认示例 Cube（若存在）
    const defaultCube = scene.getChildByName('Cube');
    if (defaultCube) defaultCube.destroy();

    const lightNode = scene.getChildByName('Main Light');
    const dirLight = lightNode?.getComponent(DirectionalLight) ?? null;

    // 1. 城市与导航系统
    const cityNode = new Node('CityNavMgr');
    scene.addChild(cityNode);
    this.cityNavMgr = cityNode.addComponent(CityNavMgr);
    this.cityNavMgr.mainLight = dirLight;

    // 2. 主角车辆节点层级（第 4.1 节：PlayerCar -> CarBody -> 四轮 + FakeShadow + NavArrow）
    const playerCar = this.buildPlayerCarNode();
    scene.addChild(playerCar);
    this.carCtrl = playerCar.getComponent(CarController)!;
    this.cityNavMgr.navArrow = this.carCtrl.navArrow;

    // 3. 交通与行人系统
    const trafficNode = new Node('TrafficMgr');
    scene.addChild(trafficNode);
    this.trafficMgr = trafficNode.addComponent(TrafficMgr);
    this.cityNavMgr.trafficMgr = this.trafficMgr;

    this.rebuildCity(this.cityMode);

    // 4. 跟随相机
    const camNode = scene.getChildByName('Main Camera') ?? new Node('Main Camera');
    if (!camNode.parent) scene.addChild(camNode);
    if (!camNode.getComponent(Camera)) camNode.addComponent(Camera);
    this.followCam = camNode.getComponent(FollowCamera) ?? camNode.addComponent(FollowCamera);
    this.followCam.bindTarget(playerCar);
  }

  private getMainCamera(): Camera | null {
    const camNode = this.node.scene?.getChildByName('Main Camera');
    return camNode?.getComponent(Camera) ?? null;
  }

  private rebuildCity(mode: 'mvp' | 'full'): void {
    this.cityMode = mode;
    this.cityNavMgr.buildCity(mode);
    this.trafficMgr.initTraffic(this.cityNavMgr.roadGraph, mode);
    this.carCtrl.setCityColliders(this.cityNavMgr.getBuildingAABBs(), this.cityNavMgr.getCityHalfBound());
    this.carCtrl.refreshStatsFromConfig();
    // 出生在右行车道中央（而非道路中心双黄线上），避免开局即压线
    const rightLaneOffset = this.cityNavMgr.roadGraph.roadWidth * 0.24;
    this.carCtrl.setPositionAndYaw(rightLaneOffset, -35, 0);
    OrderMgr.bindNavigation(this.cityNavMgr, mode === 'mvp');
    this.refreshPlayerCarAppearance();
  }

  private buildPlayerCarNode(): Node {
    const root = new Node('PlayerCar');
    const boxCol = root.addComponent(BoxCollider);
    boxCol.isTrigger = true;
    boxCol.size.set(1.85, 1.4, 4.4);

    const ctrl = root.addComponent(CarController);
    const boxMesh = utils.MeshUtils.createMesh(primitives.box({ width: 1, height: 1, length: 1 }));
    const tireMesh = utils.MeshUtils.createMesh(
      primitives.cylinder(0.35, 0.35, 0.25, { radialSegments: 24 })
    );
    const rimMesh = utils.MeshUtils.createMesh(
      primitives.cylinder(0.22, 0.22, 0.06, { radialSegments: 16 })
    );

    const carBody = new Node('CarBody');
    root.addChild(carBody);
    ctrl.carBody = carBody;

    const initialMeshes = getCarMeshSet('T1');

    // 1. 车身主体材质（低粗糙度金属车漆质感，按当前车辆动态切换颜色与网格）
    this.playerCarBodyMat = new Material();
    this.playerCarBodyMat.initialize({ effectName: 'builtin-standard' });
    this.playerCarBodyMat.setProperty('albedo', new Color(110, 198, 255, 255));
    this.playerCarBodyMat.setProperty('roughness', 0.32);
    this.playerCarBodyMat.setProperty('metallic', 0.25);

    const bodyNode = new Node('CarBodyShell');
    carBody.addChild(bodyNode);
    this.playerBodyMr = bodyNode.addComponent(MeshRenderer);
    this.playerBodyMr.mesh = initialMeshes.bodyMesh;
    this.playerBodyMr.material = this.playerCarBodyMat;

    // 2. 深色玻璃座舱（带反光高光质感）
    const glassMat = new Material();
    glassMat.initialize({ effectName: 'builtin-standard' });
    glassMat.setProperty('albedo', new Color(18, 28, 40, 255));
    glassMat.setProperty('roughness', 0.12);
    glassMat.setProperty('metallic', 0.65);

    const glassNode = new Node('CarGlass');
    carBody.addChild(glassNode);
    this.playerGlassMr = glassNode.addComponent(MeshRenderer);
    this.playerGlassMr.mesh = initialMeshes.glassMesh;
    this.playerGlassMr.material = glassMat;

    // 3. 黑色运动下包围、前格栅、扩散器与轮拱内衬
    const trimMat = new Material();
    trimMat.initialize({ effectName: 'builtin-standard' });
    trimMat.setProperty('albedo', new Color(26, 32, 38, 255));
    trimMat.setProperty('roughness', 0.72);

    const trimNode = new Node('CarTrim');
    carBody.addChild(trimNode);
    this.playerTrimMr = trimNode.addComponent(MeshRenderer);
    this.playerTrimMr.mesh = initialMeshes.trimMesh;
    this.playerTrimMr.material = trimMat;

    // 4. 两侧后视镜
    for (const side of [-0.96, 0.96]) {
      const mirror = new Node(`Mirror_${side > 0 ? 'R' : 'L'}`);
      carBody.addChild(mirror);
      mirror.setPosition(side, 0.84, -0.58);
      mirror.setScale(0.16, 0.09, 0.20);
      const mMr = mirror.addComponent(MeshRenderer);
      mMr.mesh = boxMesh;
      mMr.material = this.playerCarBodyMat;
    }

    // 5. 车顶发光「TAXI / 网约车」梯形顶灯
    const taxiSignMat = new Material();
    taxiSignMat.initialize({ effectName: 'builtin-unlit' });
    taxiSignMat.setProperty('mainColor', new Color(255, 213, 79, 255));
    const taxiSign = new Node('TaxiRoofSign');
    carBody.addChild(taxiSign);
    taxiSign.setPosition(0, 1.44, 0.08);
    const signBase = new Node('SignBase');
    taxiSign.addChild(signBase);
    signBase.setPosition(0, -0.06, 0);
    signBase.setScale(0.76, 0.06, 0.34);
    const sbMr = signBase.addComponent(MeshRenderer);
    sbMr.mesh = boxMesh;
    sbMr.material = trimMat;
    const signGlow = new Node('SignGlow');
    taxiSign.addChild(signGlow);
    signGlow.setPosition(0, 0.03, 0);
    signGlow.setScale(0.68, 0.14, 0.26);
    const tsMr = signGlow.addComponent(MeshRenderer);
    tsMr.mesh = boxMesh;
    tsMr.material = taxiSignMat;
    this.playerTaxiSignNode = taxiSign;

    // 6. 前大灯 (LED 犀利灯组)
    const headlightMat = new Material();
    headlightMat.initialize({ effectName: 'builtin-unlit' });
    headlightMat.setProperty('mainColor', new Color(255, 253, 231, 255));
    this.playerHeadlightNodes = [];
    for (const side of [-0.56, 0.56]) {
      const hl = new Node(`Headlight_${side > 0 ? 'R' : 'L'}`);
      carBody.addChild(hl);
      hl.setPosition(side, 0.44, -1.94);
      hl.setRotationFromEuler(0, side > 0 ? -12 : 12, 0);
      hl.setScale(0.32, 0.10, 0.08);
      const hlMr = hl.addComponent(MeshRenderer);
      hlMr.mesh = boxMesh;
      hlMr.material = headlightMat;
      this.playerHeadlightNodes.push(hl);
    }

    // 7. 贯穿式尾灯 / 刹车灯（联动 isBraking 动态变亮）
    this.playerTaillightMat = new Material();
    this.playerTaillightMat.initialize({ effectName: 'builtin-unlit' });
    this.playerTaillightMat.setProperty('mainColor', new Color(183, 28, 28, 255));
    const taillight = new Node('Taillight');
    carBody.addChild(taillight);
    taillight.setPosition(0, 0.62, 1.94);
    taillight.setScale(1.36, 0.09, 0.06);
    const tlMr = taillight.addComponent(MeshRenderer);
    tlMr.mesh = boxMesh;
    tlMr.material = this.playerTaillightMat;
    this.playerTaillightNode = taillight;

    // 8. 前后新能源绿牌
    const plateMat = new Material();
    plateMat.initialize({ effectName: 'builtin-unlit' });
    plateMat.setProperty('mainColor', new Color(0, 200, 83, 255));
    const plateFront = new Node('PlateFront');
    carBody.addChild(plateFront);
    plateFront.setPosition(0, 0.30, -1.97);
    plateFront.setScale(0.56, 0.15, 0.04);
    const pfMr = plateFront.addComponent(MeshRenderer);
    pfMr.mesh = boxMesh;
    pfMr.material = plateMat;
    this.playerPlateFrontNode = plateFront;

    const plateRear = new Node('PlateRear');
    carBody.addChild(plateRear);
    plateRear.setPosition(0, 0.42, 1.95);
    plateRear.setScale(0.56, 0.15, 0.04);
    const prMr = plateRear.addComponent(MeshRenderer);
    prMr.mesh = boxMesh;
    prMr.material = plateMat;
    this.playerPlateRearNode = plateRear;

    // 10. 四轮（主控节点负责滚动/转向，子节点旋转90度倒在轮轴上，保证绝对圆轮且正常向前滚动）
    const tireMat = new Material();
    tireMat.initialize({ effectName: 'builtin-standard' });
    tireMat.setProperty('albedo', new Color(24, 26, 28, 255));
    tireMat.setProperty('roughness', 0.85);

    const rimMat = new Material();
    rimMat.initialize({ effectName: 'builtin-standard' });
    rimMat.setProperty('albedo', new Color(220, 226, 232, 255));
    rimMat.setProperty('metallic', 0.8);
    rimMat.setProperty('roughness', 0.25);

    const wheelPositions: Array<[string, number, number, boolean]> = [
      ['WheelFL', -0.86, -1.14, true],
      ['WheelFR', 0.86, -1.14, true],
      ['WheelRL', -0.86, 1.14, false],
      ['WheelRR', 0.86, 1.14, false],
    ];
    for (const [wName, wx, wz, isFront] of wheelPositions) {
      const wNode = new Node(wName);
      carBody.addChild(wNode);
      wNode.setPosition(wx, 0.35, wz);

      const tireMeshNode = new Node('TireMesh');
      wNode.addChild(tireMeshNode);
      tireMeshNode.setRotationFromEuler(0, 0, 90);
      const mr = tireMeshNode.addComponent(MeshRenderer);
      mr.mesh = tireMesh;
      mr.material = tireMat;

      const rimMeshNode = new Node('RimMesh');
      wNode.addChild(rimMeshNode);
      rimMeshNode.setRotationFromEuler(0, 0, 90);
      rimMeshNode.setPosition(wx > 0 ? 0.11 : -0.11, 0, 0);
      const rimMr = rimMeshNode.addComponent(MeshRenderer);
      rimMr.mesh = rimMesh;
      rimMr.material = rimMat;

      ctrl.allWheels.push(wNode);
      if (isFront) ctrl.frontWheels.push(wNode);
    }

    // 11. FakeShadow 假阴影（软阴影底板）
    const shadowMat = new Material();
    shadowMat.initialize({
      effectName: 'builtin-unlit',
      states: { blendState: { targets: [{ blend: true }] }, depthStencilState: { depthWrite: false } },
    });
    shadowMat.setProperty('mainColor', new Color(12, 16, 20, 130));
    const shadow = new Node('FakeShadow');
    carBody.addChild(shadow);
    shadow.setPosition(0, 0.04, 0);
    shadow.setScale(2.1, 0.02, 4.4);
    const sMr = shadow.addComponent(MeshRenderer);
    sMr.mesh = boxMesh;
    sMr.material = shadowMat;

    // 12. 车顶 3D 立体导航箭头（箭头杆 + 圆锥箭头尖端沿 -Z 指向前方）
    const arrowMat = new Material();
    arrowMat.initialize({ effectName: 'builtin-unlit' });
    arrowMat.setProperty('mainColor', new Color(0, 230, 118, 255));
    const arrowHeadMat = new Material();
    arrowHeadMat.initialize({ effectName: 'builtin-unlit' });
    arrowHeadMat.setProperty('mainColor', new Color(255, 213, 79, 255));

    const coneMesh = utils.MeshUtils.createMesh(primitives.cone(0.55, 0.95, { radialSegments: 16 }));
    const navArrow = new Node('NavArrow');
    carBody.addChild(navArrow);
    navArrow.setPosition(0, 2.25, 0);

    const shaft = new Node('ArrowShaft');
    navArrow.addChild(shaft);
    shaft.setPosition(0, 0, 0.35);
    shaft.setScale(0.30, 0.16, 0.95);
    const shaftMr = shaft.addComponent(MeshRenderer);
    shaftMr.mesh = boxMesh;
    shaftMr.material = arrowMat;

    const head = new Node('ArrowHead');
    navArrow.addChild(head);
    head.setPosition(0, 0, -0.45);
    head.setRotationFromEuler(-90, 0, 0);
    const headMr = head.addComponent(MeshRenderer);
    headMr.mesh = coneMesh;
    headMr.material = arrowHeadMat;

    navArrow.active = false;
    ctrl.navArrow = navArrow;

    return root;
  }

  private refreshPlayerCarAppearance(): void {
    if (!this.playerCarBodyMat || !ConfigMgr.isLoaded) return;
    const car = ConfigMgr.getCar(SaveMgr.data.currentCarId);
    const c = new Color();
    Color.fromHEX(c, car.bodyColor);
    this.playerCarBodyMat.setProperty('albedo', c);

    // 根据车辆档位动态切换 3D 车型网格与车灯/轮距比例
    const meshes = getCarMeshSet(car.tier);
    if (this.playerBodyMr) this.playerBodyMr.mesh = meshes.bodyMesh;
    if (this.playerGlassMr) this.playerGlassMr.mesh = meshes.glassMesh;
    if (this.playerTrimMr) this.playerTrimMr.mesh = meshes.trimMesh;

    const lenScale = car.tier === 'T1' ? 0.86 : car.tier === 'T4' ? 1.06 : 1.0;
    const roofH = car.tier === 'T1' ? 1.38 : car.tier === 'T2' || car.tier === 'T4' ? 1.24 : 1.30;
    const halfW = car.tier === 'T1' ? 0.86 : car.tier === 'T4' ? 0.96 : 0.92;

    if (this.playerTaxiSignNode) this.playerTaxiSignNode.setPosition(0, roofH + 0.08, 0.08);
    if (this.playerTaillightNode) this.playerTaillightNode.setPosition(0, 0.62, 2.26 * lenScale);
    if (this.playerPlateFrontNode) this.playerPlateFrontNode.setPosition(0, 0.30, -2.29 * lenScale);
    if (this.playerPlateRearNode) this.playerPlateRearNode.setPosition(0, 0.42, 2.27 * lenScale);
    this.playerHeadlightNodes.forEach((hl, i) => {
      const side = i === 0 ? -0.58 : 0.58;
      hl.setPosition(side, 0.44, -2.24 * lenScale);
    });
    const wheelZ = 1.32 * lenScale;
    this.carCtrl.allWheels.forEach((w) => {
      const isLeft = w.name.endsWith('L');
      const isFront = w.name.includes('F');
      w.setPosition(isLeft ? -halfW : halfW, 0.35, isFront ? -wheelZ : wheelZ);
    });
  }

  private setupUI(): void {
    const scene = this.node.scene!;
    const canvasNode = new Node('Canvas');
    canvasNode.layer = Layers.Enum.UI_2D;
    scene.addChild(canvasNode);
    const vs = view.getVisibleSize();
    canvasNode.addComponent(UITransform).setContentSize(vs.width || 1280, vs.height || 720);
    const canvas = canvasNode.addComponent(Canvas);
    const camNode = scene.getChildByName('Main Camera');
    if (camNode) {
      const uiCamNode = new Node('UICamera');
      uiCamNode.layer = Layers.Enum.UI_2D;
      canvasNode.addChild(uiCamNode);
      const uiCam = uiCamNode.addComponent(Camera);
      uiCam.projection = Camera.ProjectionType.ORTHO;
      uiCam.priority = 100;
      uiCam.clearFlags = Camera.ClearFlag.DEPTH_ONLY;
      uiCam.visibility = 1 << 25; // UI_2D layer
      canvas.cameraComponent = uiCam;
    }

    // HUD 控制器节点（赋予全屏 UITransform 和贴边 Widget，确保所有子元素精确定位）
    const hudNode = new Node('HUDController');
    hudNode.layer = Layers.Enum.UI_2D;
    canvasNode.addChild(hudNode);
    const hudUi = hudNode.addComponent(UITransform);
    hudUi.setContentSize(vs.width || 1280, vs.height || 720);
    const hudWidget = hudNode.addComponent(Widget);
    hudWidget.isAlignLeft = true;
    hudWidget.isAlignRight = true;
    hudWidget.isAlignTop = true;
    hudWidget.isAlignBottom = true;
    hudWidget.left = 0;
    hudWidget.right = 0;
    hudWidget.top = 0;
    hudWidget.bottom = 0;
    hudWidget.alignMode = Widget.AlignMode.ON_WINDOW_RESIZE;
    this.hudCtrl = hudNode.addComponent(HUDController);
    this.hudCtrl.init(this.carCtrl, this.cityNavMgr, this.getMainCamera());

    // 弹窗控制器节点
    const popupsNode = new Node('PopupsController');
    popupsNode.layer = Layers.Enum.UI_2D;
    canvasNode.addChild(popupsNode);
    const popUi = popupsNode.addComponent(UITransform);
    popUi.setContentSize(vs.width || 1280, vs.height || 720);
    const popWidget = popupsNode.addComponent(Widget);
    popWidget.isAlignLeft = true;
    popWidget.isAlignRight = true;
    popWidget.isAlignTop = true;
    popWidget.isAlignBottom = true;
    popWidget.left = 0;
    popWidget.right = 0;
    popWidget.top = 0;
    popWidget.bottom = 0;
    popWidget.alignMode = Widget.AlignMode.ON_WINDOW_RESIZE;
    this.popupsCtrl = popupsNode.addComponent(PopupsController);
    this.popupsCtrl.init(this.carCtrl, (mode) => this.rebuildCity(mode));
  }

  update(dt: number): void {
    if (!ConfigMgr.isLoaded) return;
    OrderMgr.tick(dt);

    if (this.playerTaillightMat && this.carCtrl) {
      const isBrake = this.carCtrl.isBraking;
      const c = new Color();
      Color.fromHEX(c, isBrake ? '#FF1744' : '#B71C1C');
      this.playerTaillightMat.setProperty('mainColor', c);
    }

    // 严管路段与货运限速检测（附录 C4）
    const inStrict = this.cityNavMgr.isPointInStrictZone(this.carCtrl.worldX, this.carCtrl.worldZ);
    const isCargo = OrderMgr.currentOrder?.passenger.pluginType === 'CargoRule';
    const econ = ConfigMgr.all.economy.violations.speeding;
    const speedLimit = isCargo ? econ.cargoDefaultLimit : inStrict ? econ.strictZoneLimit : 999;
    this.carCtrl.setSpeedLimitZone(speedLimit < 100, speedLimit);

    // 实线压线检测（基于路口车道几何简化判定：非合法近路与接送区时，偏离道路中心越入对向车道 > 1.2m）
    const roadHalf = this.cityNavMgr.roadGraph.roadWidth * 0.5;
    const blockSize = this.cityNavMgr.roadGraph.blockSize;
    const nearestRoadDistX = Math.abs(((this.carCtrl.worldX % blockSize) + blockSize) % blockSize);
    const distFromCenterX = Math.min(nearestRoadDistX, blockSize - nearestRoadDistX);
    const nearestRoadDistZ = Math.abs(((this.carCtrl.worldZ % blockSize) + blockSize) % blockSize);
    const distFromCenterZ = Math.min(nearestRoadDistZ, blockSize - nearestRoadDistZ);

    const onRoadX = distFromCenterX <= roadHalf;
    const onRoadZ = distFromCenterZ <= roadHalf;
    const inIntersection = onRoadX && onRoadZ;
    const targetPoi = OrderMgr.currentOrder
      ? OrderMgr.orderState === 'PICKUP'
        ? OrderMgr.currentOrder.pickupPoi
        : OrderMgr.orderState === 'DRIVING'
          ? OrderMgr.currentOrder.dropoffPoi
          : null
      : null;
    const nearBeacon = targetPoi
      ? Math.hypot(this.carCtrl.worldX - targetPoi.x, this.carCtrl.worldZ - targetPoi.z) <= 8.5
      : false;
    const nearDoubleYellow =
      !inIntersection &&
      !nearBeacon &&
      ((onRoadX && distFromCenterX < 0.65) || (onRoadZ && distFromCenterZ < 0.65)) &&
      Math.abs(this.carCtrl.currentSpeed) > 3;

    ViolationMgr.tick(dt, this.carCtrl.currentSpeed, nearDoubleYellow, 0, inIntersection || nearBeacon, speedLimit);
  }

  private checkStopLineCrossing(x: number, z: number, speed: number): void {
    if (!this.trafficMgr || !this.cityNavMgr) return;
    const graph = this.cityNavMgr.roadGraph;
    const stopOffset = graph.roadWidth * 0.5 + 1.5;

    for (const n of graph.nodes.values()) {
      // 检测沿 NS 轴越过路口停止线
      if (Math.abs(x - n.x) <= graph.roadWidth * 0.5) {
        const crossedSouth = this.lastPlayerZ < n.z - stopOffset && z >= n.z - stopOffset;
        const crossedNorth = this.lastPlayerZ > n.z + stopOffset && z <= n.z + stopOffset;
        if (crossedSouth || crossedNorth) {
          ViolationMgr.onRedLightCross(
            !this.trafficMgr.isAxisGreen('NS') && !this.trafficMgr.isAxisYellow('NS'),
            this.trafficMgr.isAxisYellow('NS'),
            Math.abs(speed),
            Math.abs(this.lastPlayerSpeed) <= 2.0
          );
        }
      }
      // 检测沿 EW 轴越过路口停止线
      if (Math.abs(z - n.z) <= graph.roadWidth * 0.5) {
        const crossedWest = this.lastPlayerX < n.x - stopOffset && x >= n.x - stopOffset;
        const crossedEast = this.lastPlayerX > n.x + stopOffset && x <= n.x + stopOffset;
        if (crossedWest || crossedEast) {
          ViolationMgr.onRedLightCross(
            !this.trafficMgr.isAxisGreen('EW') && !this.trafficMgr.isAxisYellow('EW'),
            this.trafficMgr.isAxisYellow('EW'),
            Math.abs(speed),
            Math.abs(this.lastPlayerSpeed) <= 2.0
          );
        }
      }
    }
  }
}
