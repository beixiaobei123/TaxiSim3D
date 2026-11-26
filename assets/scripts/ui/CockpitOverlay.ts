import { Graphics, Label, Node, UITransform, Vec3 } from 'cc';
import { AudioMgr } from '../core/AudioMgr';
import { ConfigMgr } from '../data/ConfigMgr';
import { SaveMgr } from '../data/SaveMgr';
import { CarController } from '../gameplay/CarController';
import { CityNavMgr } from '../gameplay/CityNavMgr';
import { OrderMgr } from '../gameplay/OrderMgr';
import {
  addFullStretchWidget,
  createLabelNode,
  createPercentNode,
  createUINode,
  drawProgressBar,
  drawStyledPanel,
  getDesignScreenSize,
  hexColor,
  makeButton,
} from './UIHelper';
import {
  drawBatteryIcon,
  drawPassengerAvatar,
  drawSpeedLimitSign,
  drawSteeringArrow,
} from './UIIcons';
import { UI_COLORS } from './UITheme';

/**
 * 第一人称驾驶舱沉浸 UI（仿真实网约车第一视角）：
 * - 顶部中央：实时动态后视镜（透视道路 + 后方 AI 来车动态投影）+ 随转向晃动红绳「平安」挂坠
 * - 底部边框：仪表台遮光罩、左右 A 柱与远光/雨刮拨杆
 * - 左下角：随转向实时旋转的 3 辐方向盘 + 中心可按「喇叭」+ 转向触控区
 * - 右侧车载手机支架：实时导航路线/城市雷达图 + 当前乘客状态与规则条
 * - 右下角：R/D 档位指示灯、数字车速表/限速牌、电量提示、防滑横纹「刹车/油门」踏板
 */
export class CockpitOverlay {
  public readonly root: Node;

  // 后视镜与平安吊坠
  private mirrorCanvasG!: Graphics;
  private mirrorW = 252;
  private mirrorH = 58;
  private pendantNode!: Node;
  private pendantPhase = 0;

  // 方向盘
  private wheelRotNode!: Node;

  // 车载导航手机
  private phoneNavHeaderLabel!: Label;
  private phoneDestLabel!: Label;
  private phoneMapG!: Graphics;
  private phoneMapSize = 112;
  private phoneAvatarG!: Graphics;
  private phonePasNameLabel!: Label;
  private phoneRuleTextLabel!: Label;
  private phoneRuleBarG!: Graphics;
  private phoneRuleBarW = 140;

  // 右下数字仪表与 R/D 档
  private dashSpeedLabel!: Label;
  private dashLimitNode!: Node;
  private dashLimitNumLabel!: Label;
  private dashBatteryIconG!: Graphics;
  private dashBatteryLabel!: Label;
  private gearRBox!: Node;
  private gearRLabel!: Label;
  private gearDBox!: Node;
  private gearDLabel!: Label;
  private wasReversing: boolean | null = null;

  // 乘客台词悬浮气泡（第一视角专用，位于平安符下方）
  private cockpitBubbleBox!: Node;
  private cockpitBubbleLabel!: Label;
  private cockpitBubbleTimer = 0;

  constructor(
    parent: Node,
    private readonly onSteerInput: (dir: -1 | 0 | 1) => void,
    private readonly onGasInput: (down: boolean) => void,
    private readonly onBrakeInput: (down: boolean) => void
  ) {
    const { width, height } = getDesignScreenSize();
    this.root = createUINode('CockpitOverlay', parent, width, height);
    addFullStretchWidget(this.root);

    this.buildFrameAndDash();
    this.buildRearviewMirrorAndCharm();
    this.buildSteeringWheel();
    this.buildDashPhone();
    this.buildRightClusterAndPedals();
    this.buildCockpitBubble();

    this.root.active = false;
  }

  private buildFrameAndDash(): void {
    const { width, height } = getDesignScreenSize();

    // 1. 左右微倾 A 柱遮框
    const pillarL = createUINode('PillarL', this.root, 26, height);
    pillarL.setPosition(-width * 0.5 + 13, 0, 0);
    const pgL = pillarL.addComponent(Graphics);
    pgL.fillColor = hexColor('#0C1118', 235);
    pgL.rect(-13, -height * 0.5, 26, height);
    pgL.fill();

    const pillarR = createUINode('PillarR', this.root, 26, height);
    pillarR.setPosition(width * 0.5 - 13, 0, 0);
    const pgR = pillarR.addComponent(Graphics);
    pgR.fillColor = hexColor('#0C1118', 235);
    pgR.rect(-13, -height * 0.5, 26, height);
    pgR.fill();

    // 2. 底部中控台与微弧引擎盖轮廓
    const dashH = Math.round(height * 0.21);
    const dash = createUINode('DashboardCowl', this.root, width, dashH);
    dash.setPosition(0, -height * 0.5 + dashH * 0.5, 0);
    const dg = dash.addComponent(Graphics);

    // 微微露出的前机盖阴影弧线
    dg.fillColor = hexColor('#1A2430', 145);
    dg.ellipse(0, dashH * 0.5 + 4, width * 0.24, 24);
    dg.fill();

    // 深酒红/深炭灰中控台护板
    dg.fillColor = hexColor('#29181E', 242);
    dg.roundRect(-width * 0.5 - 10, -dashH * 0.5, width + 20, dashH, 28);
    dg.fill();

    dg.fillColor = hexColor('#12171F', 248);
    dg.roundRect(-width * 0.5 - 10, -dashH * 0.5, width + 20, dashH - 14, 22);
    dg.fill();

    dg.strokeColor = hexColor('#5D3A43', 210);
    dg.lineWidth = 2;
    dg.moveTo(-width * 0.5, dashH * 0.5 - 8);
    dg.lineTo(width * 0.5, dashH * 0.5 - 8);
    dg.stroke();
  }

  private buildRearviewMirrorAndCharm(): void {
    // 顶部居中内后视镜 (yPct: 2%, wPct: 22%, hPct: 11%)
    const mirror = createPercentNode('Cockpit_RearMirror', this.root, { xPct: 39, yPct: 2, wPct: 22, hPct: 11 });
    const mUi = mirror.getComponent(UITransform)!;
    drawStyledPanel(mirror, {
      fillHex: '#0F1720',
      alpha: 250,
      radius: 16,
      strokeHex: '#607D8B',
      strokeWidth: 3,
      sheenAlpha: 12,
      shadowOffsetY: 4,
    });

    this.mirrorW = Math.max(120, mUi.width - 18);
    this.mirrorH = Math.max(40, mUi.height - 14);
    const canvasNode = createUINode('MirrorView', mirror, this.mirrorW, this.mirrorH);
    this.mirrorCanvasG = canvasNode.addComponent(Graphics);

    // 挂坠连接杆与红绳「平安」护身符
    this.pendantNode = createUINode('PeaceCharm', mirror, 44, 78);
    this.pendantNode.setPosition(0, -mUi.height * 0.5 - 32, 0);
    const cg = this.pendantNode.addComponent(Graphics);
    // 红绳
    cg.strokeColor = hexColor('#E53935', 255);
    cg.lineWidth = 3;
    cg.moveTo(0, 38);
    cg.lineTo(0, 14);
    cg.stroke();
    // 平安符金边红牌
    cg.fillColor = hexColor('#C62828', 255);
    cg.roundRect(-14, -18, 28, 34, 5);
    cg.fill();
    cg.strokeColor = hexColor('#FFD54F', 240);
    cg.lineWidth = 1.8;
    cg.roundRect(-14, -18, 28, 34, 5);
    cg.stroke();
    // 底部双红流苏
    cg.fillColor = hexColor('#D32F2F', 255);
    cg.rect(-8, -30, 5, 12);
    cg.rect(3, -30, 5, 12);
    cg.fill();

    const charmLbl = createLabelNode('CharmText', this.pendantNode, '平\n安', 10, '#FFD54F', Label.HorizontalAlign.CENTER, {
      width: 24,
      height: 30,
      bold: true,
    });
    charmLbl.lineHeight = 12;
    charmLbl.node.setPosition(0, -1, 0);
  }

  private buildSteeringWheel(): void {
    // 左下方向盘控制总成
    const wheelZone = createPercentNode('Cockpit_WheelZone', this.root, { xPct: 2, yPct: 50, wPct: 24, hPct: 48 });
    const wzUi = wheelZone.getComponent(UITransform)!;

    // 转向灯与雨刮拨杆（装饰）
    const stalks = createUINode('Stalks', wheelZone, 220, 42);
    stalks.setPosition(0, 48, 0);
    const sg = stalks.addComponent(Graphics);
    sg.fillColor = hexColor('#263238', 255);
    sg.roundRect(-102, -6, 64, 12, 5);
    sg.roundRect(38, -6, 64, 12, 5);
    sg.fill();
    const stalkL = createLabelNode('StalkL', stalks, 'AUTO', 9, '#CFD8DC', Label.HorizontalAlign.CENTER, { width: 46, height: 14, bold: true });
    stalkL.node.setPosition(-72, 0, 0);
    const stalkR = createLabelNode('StalkR', stalks, 'MIST', 9, '#CFD8DC', Label.HorizontalAlign.CENTER, { width: 46, height: 14, bold: true });
    stalkR.node.setPosition(72, 0, 0);

    // 旋转方向盘本体
    const radius = Math.min(86, Math.round(wzUi.height * 0.28));
    this.wheelRotNode = createUINode('SteeringWheel', wheelZone, radius * 2, radius * 2);
    this.wheelRotNode.setPosition(0, -14, 0);
    const wg = this.wheelRotNode.addComponent(Graphics);

    // 三辐条
    wg.strokeColor = hexColor('#2A343E', 255);
    wg.lineWidth = 18;
    wg.moveTo(-radius + 14, 6);
    wg.lineTo(radius - 14, 6);
    wg.moveTo(0, 0);
    wg.lineTo(0, -radius + 14);
    wg.stroke();

    // 外圈轮辐
    wg.strokeColor = hexColor('#1A2026', 255);
    wg.lineWidth = 19;
    wg.circle(0, 0, radius - 10);
    wg.stroke();

    wg.strokeColor = hexColor('#455A64', 180);
    wg.lineWidth = 2;
    wg.circle(0, 0, radius - 1);
    wg.stroke();

    // 12 点钟橙色回正标
    wg.fillColor = hexColor('#FF7043', 255);
    wg.roundRect(-5, radius - 20, 10, 19, 3);
    wg.fill();

    // 中心安全气囊喇叭按钮（固定可点）
    const hornBtn = createUINode('Btn_Horn', wheelZone, 60, 60);
    hornBtn.setPosition(0, -14, 0);
    makeButton(hornBtn, '#263238', '喇叭', 14, () => {
      AudioMgr.playSfx('horn');
    }, '#546E7A', { radius: 30 });

    // 左右透明触控转向区（位于方向盘下方左右两侧，操作跟手不遮挡轮圈）
    const padY = -wzUi.height * 0.5 + 30;
    const padW = Math.floor((wzUi.width - 14) * 0.46);

    const leftPad = createUINode('Cockpit_SteerL', wheelZone, padW, 50);
    leftPad.setPosition(-padW * 0.5 - 6, padY, 0);
    makeButton(leftPad, '#1C2B3A', '  左转', 13, () => {}, UI_COLORS.cyan, { radius: 12, alpha: 215 });
    const lArr = createUINode('ArrL', leftPad, 22, 22);
    lArr.setPosition(-padW * 0.5 + 18, 0, 0);
    drawSteeringArrow(lArr.addComponent(Graphics), 'left', 16);
    this.bindHoldEvents(leftPad, (down) => {
      leftPad.setScale(down ? new Vec3(0.95, 0.95, 1) : new Vec3(1, 1, 1));
      this.onSteerInput(down ? -1 : 0);
    });

    const rightPad = createUINode('Cockpit_SteerR', wheelZone, padW, 50);
    rightPad.setPosition(padW * 0.5 + 6, padY, 0);
    makeButton(rightPad, '#1C2B3A', '右转  ', 13, () => {}, UI_COLORS.cyan, { radius: 12, alpha: 215 });
    const rArr = createUINode('ArrR', rightPad, 22, 22);
    rArr.setPosition(padW * 0.5 - 18, 0, 0);
    drawSteeringArrow(rArr.addComponent(Graphics), 'right', 16);
    this.bindHoldEvents(rightPad, (down) => {
      rightPad.setScale(down ? new Vec3(0.95, 0.95, 1) : new Vec3(1, 1, 1));
      this.onSteerInput(down ? 1 : 0);
    });
  }

  private buildDashPhone(): void {
    // 右侧车载接单手机支架 (xPct: 79.5%, yPct: 15%, wPct: 18.5%, hPct: 47%)
    const phone = createPercentNode('Cockpit_Phone', this.root, { xPct: 79.5, yPct: 15, wPct: 18.5, hPct: 47 });
    const pUi = phone.getComponent(UITransform)!;
    const pw = pUi.width;
    const ph = pUi.height;

    drawStyledPanel(phone, {
      fillHex: '#0A0F14',
      alpha: 248,
      radius: 20,
      strokeHex: '#607D8B',
      strokeWidth: 3,
      shadowOffsetY: 6,
    });

    // 手机内屏白底地图区 + 顶栏
    const screenW = pw - 16;
    const screenH = ph - 20;
    const screen = createUINode('PhoneScreen', phone, screenW, screenH);
    drawStyledPanel(screen, { fillHex: '#111C28', alpha: 255, radius: 14, strokeHex: '#243447', strokeWidth: 1, shadowOffsetY: 0 });

    // 状态栏
    const statusLbl = createLabelNode('StatusBar', screen, '16:00              5G ●●●', 10, UI_COLORS.textSecondary, Label.HorizontalAlign.CENTER, {
      width: screenW - 14,
      height: 16,
    });
    statusLbl.node.setPosition(0, screenH * 0.5 - 11, 0);

    // 绿色导航头栏
    const navBanner = createUINode('NavBanner', screen, screenW - 10, 48);
    navBanner.setPosition(0, screenH * 0.5 - 44, 0);
    drawStyledPanel(navBanner, { fillHex: '#0B6E43', alpha: 255, radius: 10, strokeHex: UI_COLORS.green, strokeWidth: 1, shadowOffsetY: 0 });
    this.phoneNavHeaderLabel = createLabelNode('NavDist', navBanner, '待命听单中', 14, '#FFFFFF', Label.HorizontalAlign.LEFT, {
      width: screenW - 24,
      height: 20,
      bold: true,
    });
    this.phoneNavHeaderLabel.node.setPosition(0, 10, 0);
    this.phoneDestLabel = createLabelNode('NavDest', navBanner, '等待平台派发附近订单', 11, '#C8E6C9', Label.HorizontalAlign.LEFT, {
      width: screenW - 24,
      height: 18,
    });
    this.phoneDestLabel.node.setPosition(0, -10, 0);

    // 手机内嵌实时导航小地图
    this.phoneMapSize = Math.min(screenW - 16, Math.max(96, screenH - 168));
    const mapBox = createUINode('PhoneMap', screen, screenW - 12, this.phoneMapSize + 8);
    mapBox.setPosition(0, 10, 0);
    drawStyledPanel(mapBox, { fillHex: '#0B1622', alpha: 255, radius: 10, strokeHex: UI_COLORS.borderSubtle, shadowOffsetY: 0 });
    const mapCanvas = createUINode('Canvas', mapBox, this.phoneMapSize, this.phoneMapSize);
    this.phoneMapG = mapCanvas.addComponent(Graphics);

    // 手机底部乘客状态/耐心规则卡
    const pasCard = createUINode('PasCard', screen, screenW - 10, 78);
    pasCard.setPosition(0, -screenH * 0.5 + 44, 0);
    drawStyledPanel(pasCard, { fillHex: '#172638', alpha: 245, radius: 10, strokeHex: UI_COLORS.borderSubtle, shadowOffsetY: 0 });

    const av = createUINode('Avatar', pasCard, 36, 36);
    av.setPosition(-(screenW - 10) * 0.5 + 24, 10, 0);
    this.phoneAvatarG = av.addComponent(Graphics);
    drawPassengerAvatar(this.phoneAvatarG, 16, 'avatar_p01', false);

    this.phonePasNameLabel = createLabelNode('PasName', pasCard, '当前暂无乘客', 12, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
      width: screenW - 68,
      height: 18,
      bold: true,
    });
    this.phonePasNameLabel.node.setPosition(18, 19, 0);

    this.phoneRuleTextLabel = createLabelNode('RuleTxt', pasCard, '平稳巡游搜索中…', 11, UI_COLORS.gold, Label.HorizontalAlign.LEFT, {
      width: screenW - 68,
      height: 18,
    });
    this.phoneRuleTextLabel.node.setPosition(18, 0, 0);

    this.phoneRuleBarW = screenW - 28;
    const barNode = createUINode('RuleBar', pasCard, this.phoneRuleBarW, 7);
    barNode.setPosition(0, -24, 0);
    this.phoneRuleBarG = barNode.addComponent(Graphics);
    drawProgressBar(this.phoneRuleBarG, this.phoneRuleBarW, 7, 0, UI_COLORS.cyanBright);
  }

  private buildRightClusterAndPedals(): void {
    // 1. 中右数字车速表 + 限速牌 + 电量 (xPct: 55%, yPct: 79%, wPct: 19%, hPct: 18%)
    const cluster = createPercentNode('Cockpit_Cluster', this.root, { xPct: 55, yPct: 79, wPct: 19, hPct: 18 });
    const clUi = cluster.getComponent(UITransform)!;
    drawStyledPanel(cluster, {
      fillHex: '#0F1822',
      alpha: 235,
      radius: 14,
      strokeHex: UI_COLORS.cyan,
      strokeWidth: 1.5,
      shadowOffsetY: 2,
    });

    this.dashSpeedLabel = createLabelNode('SpdVal', cluster, '0 km/h', 24, UI_COLORS.gold, Label.HorizontalAlign.LEFT, {
      width: clUi.width - 70,
      height: 34,
      bold: true,
    });
    this.dashSpeedLabel.node.setPosition(-18, 14, 0);

    this.dashLimitNode = createUINode('LimitSign', cluster, 34, 34);
    this.dashLimitNode.setPosition(clUi.width * 0.5 - 26, 14, 0);
    drawSpeedLimitSign(this.dashLimitNode.addComponent(Graphics), 15);
    this.dashLimitNumLabel = createLabelNode('Num', this.dashLimitNode, '12', 12, '#102027', Label.HorizontalAlign.CENTER, {
      width: 24,
      height: 18,
      bold: true,
    });
    this.dashLimitNode.active = false;

    const batIcon = createUINode('BatIcon', cluster, 16, 20);
    batIcon.setPosition(-clUi.width * 0.5 + 22, -20, 0);
    this.dashBatteryIconG = batIcon.addComponent(Graphics);
    this.dashBatteryLabel = createLabelNode('BatTxt', cluster, '电量 100%', 13, UI_COLORS.green, Label.HorizontalAlign.LEFT, {
      width: clUi.width - 54,
      height: 20,
      bold: true,
    });
    this.dashBatteryLabel.node.setPosition(14, -20, 0);

    // 2. R / D 档位指示器 (xPct: 75%, yPct: 75%, wPct: 5.5%, hPct: 22%)
    const gearBox = createPercentNode('Cockpit_Gear', this.root, { xPct: 75, yPct: 75, wPct: 5.5, hPct: 22 });
    const gbUi = gearBox.getComponent(UITransform)!;
    drawStyledPanel(gearBox, { fillHex: '#151E28', alpha: 240, radius: 12, strokeHex: '#455A64', shadowOffsetY: 2 });

    const pillH = Math.floor((gbUi.height - 16) / 2);
    this.gearRBox = createUINode('GearR', gearBox, gbUi.width - 10, pillH);
    this.gearRBox.setPosition(0, pillH * 0.5 + 3, 0);
    this.gearRLabel = createLabelNode('TxtR', this.gearRBox, 'R', 18, UI_COLORS.textMuted, Label.HorizontalAlign.CENTER, {
      width: gbUi.width - 14,
      height: pillH - 4,
      bold: true,
    });

    this.gearDBox = createUINode('GearD', gearBox, gbUi.width - 10, pillH);
    this.gearDBox.setPosition(0, -pillH * 0.5 - 3, 0);
    this.gearDLabel = createLabelNode('TxtD', this.gearDBox, 'D', 18, '#102027', Label.HorizontalAlign.CENTER, {
      width: gbUi.width - 14,
      height: pillH - 4,
      bold: true,
    });
    this.applyGearVisual(false);

    // 3. 刹车/倒车踏板 (xPct: 81.5%, yPct: 74%, wPct: 8%, hPct: 23%)
    const brakePedal = createPercentNode('Cockpit_Brake', this.root, { xPct: 81.5, yPct: 74, wPct: 8, hPct: 23 });
    const bpUi = brakePedal.getComponent(UITransform)!;
    makeButton(brakePedal, '#262C34', '', 14, () => {}, '#607D8B', { radius: 12 });
    this.drawPedalRibs(brakePedal, bpUi.width, bpUi.height, '#3B4450');
    const brLbl = createLabelNode('Lbl', brakePedal, '刹车/倒车', 13, '#FFCDD2', Label.HorizontalAlign.CENTER, {
      width: bpUi.width - 8,
      height: 22,
      bold: true,
    });
    brLbl.node.setPosition(0, -bpUi.height * 0.5 + 16, 0);
    this.bindHoldEvents(brakePedal, (down) => {
      brakePedal.setScale(down ? new Vec3(0.95, 0.92, 1) : new Vec3(1, 1, 1));
      this.onBrakeInput(down);
    });

    // 4. 油门踏板（橙金边框长踏板，xPct: 90.5%, yPct: 68%, wPct: 7.5%, hPct: 29%）
    const gasPedal = createPercentNode('Cockpit_Gas', this.root, { xPct: 90.5, yPct: 68, wPct: 7.5, hPct: 29 });
    const gpUi = gasPedal.getComponent(UITransform)!;
    makeButton(gasPedal, '#23282E', '', 14, () => {}, UI_COLORS.goldDeep, { radius: 12 });
    this.drawPedalRibs(gasPedal, gpUi.width, gpUi.height, '#4E4330');
    const gsLbl = createLabelNode('Lbl', gasPedal, '油门', 15, UI_COLORS.gold, Label.HorizontalAlign.CENTER, {
      width: gpUi.width - 8,
      height: 24,
      bold: true,
    });
    gsLbl.node.setPosition(0, -gpUi.height * 0.5 + 18, 0);
    this.bindHoldEvents(gasPedal, (down) => {
      gasPedal.setScale(down ? new Vec3(0.95, 0.92, 1) : new Vec3(1, 1, 1));
      this.onGasInput(down);
    });
  }

  private buildCockpitBubble(): void {
    this.cockpitBubbleBox = createPercentNode('Cockpit_PasBubble', this.root, { xPct: 30, yPct: 22, wPct: 40, hPct: 7 });
    const ui = this.cockpitBubbleBox.getComponent(UITransform)!;
    drawStyledPanel(this.cockpitBubbleBox, {
      fillHex: '#111E2E',
      alpha: 230,
      radius: 14,
      strokeHex: UI_COLORS.cyanBright,
      strokeWidth: 1.5,
    });
    this.cockpitBubbleLabel = createLabelNode('Txt', this.cockpitBubbleBox, '', 14, '#FFFFFF', Label.HorizontalAlign.CENTER, {
      width: ui.width - 24,
      height: ui.height - 6,
    });
    this.cockpitBubbleBox.active = false;
  }

  private drawPedalRibs(parent: Node, w: number, h: number, hex: string): void {
    const ribs = createUINode('Ribs', parent, w, h);
    const g = ribs.addComponent(Graphics);
    g.fillColor = hexColor(hex, 220);
    for (let y = h * 0.5 - 20; y > -h * 0.5 + 32; y -= 13) {
      g.roundRect(-w * 0.36, y, w * 0.72, 6, 3);
    }
    g.fill();
  }

  private applyGearVisual(isReversing: boolean): void {
    if (this.wasReversing === isReversing) return;
    this.wasReversing = isReversing;
    drawStyledPanel(this.gearRBox, {
      fillHex: isReversing ? '#D32F2F' : '#1E2833',
      alpha: 255,
      radius: 8,
      strokeHex: isReversing ? '#FF8A80' : '',
      strokeWidth: isReversing ? 1.5 : 0,
      shadowOffsetY: 0,
    });
    this.gearRLabel.color = hexColor(isReversing ? '#FFFFFF' : UI_COLORS.textMuted);

    drawStyledPanel(this.gearDBox, {
      fillHex: !isReversing ? '#ECEFF1' : '#1E2833',
      alpha: 255,
      radius: 8,
      strokeHex: !isReversing ? '#FFFFFF' : '',
      strokeWidth: !isReversing ? 1.5 : 0,
      shadowOffsetY: 0,
    });
    this.gearDLabel.color = hexColor(!isReversing ? '#102027' : UI_COLORS.textMuted);
  }

  private bindHoldEvents(node: Node, onToggle: (down: boolean) => void): void {
    node.on(Node.EventType.TOUCH_START, () => onToggle(true));
    node.on(Node.EventType.TOUCH_END, () => onToggle(false));
    node.on(Node.EventType.TOUCH_CANCEL, () => onToggle(false));
    node.on(Node.EventType.MOUSE_DOWN, () => onToggle(true));
    node.on(Node.EventType.MOUSE_UP, () => onToggle(false));
    node.on(Node.EventType.MOUSE_LEAVE, () => onToggle(false));
  }

  public showDialogue(speaker: string, text: string): void {
    this.cockpitBubbleLabel.string = `${speaker}：“${text}”`;
    this.cockpitBubbleBox.active = true;
    this.cockpitBubbleTimer = 4.5;
  }

  public updateSpeedAndBattery(
    speedMps: number,
    isReversing: boolean,
    inSpeedLimitZone: boolean,
    speedLimit: number
  ): void {
    const absSpd = Math.abs(speedMps);
    const kmh = Math.round(absSpd * 3.6);
    const overspeed = inSpeedLimitZone && absSpd > speedLimit;

    this.dashSpeedLabel.string = `${kmh} km/h`;
    this.dashSpeedLabel.color = hexColor(
      overspeed ? UI_COLORS.red : isReversing ? UI_COLORS.orangeSoft : UI_COLORS.gold
    );
    this.dashLimitNode.active = inSpeedLimitZone;
    if (inSpeedLimitZone) {
      this.dashLimitNumLabel.string = `${speedLimit}`;
    }
    this.applyGearVisual(isReversing);

    if (ConfigMgr.isLoaded) {
      const save = SaveMgr.data;
      const car = ConfigMgr.getCar(save.currentCarId);
      const pct = Math.max(0, Math.min(1, save.battery / car.batteryCapacity));
      const low = pct < 0.2;
      drawBatteryIcon(this.dashBatteryIconG, 13, 18, pct, low);
      this.dashBatteryLabel.string = `电量 ${Math.round(pct * 100)}%`;
      this.dashBatteryLabel.color = hexColor(low ? UI_COLORS.red : UI_COLORS.green);
    }
  }

  public updateOrderAndRule(
    navDistMeters: number | null,
    targetName: string,
    ruleLabel?: string,
    ruleRatio?: number,
    ruleWarning?: boolean
  ): void {
    const ord = OrderMgr.currentOrder;
    if (navDistMeters !== null) {
      this.phoneNavHeaderLabel.string = `↑ 距目标 ${Math.round(navDistMeters)} 米`;
      this.phoneDestLabel.string = targetName || '沿前方引导前行';
    } else {
      this.phoneNavHeaderLabel.string = '空闲听单中';
      this.phoneDestLabel.string = '等待平台派发附近订单';
    }

    if (ord) {
      drawPassengerAvatar(
        this.phoneAvatarG,
        16,
        ord.passenger.avatarKey,
        ord.isMystery && OrderMgr.orderState === 'PICKUP'
      );
      this.phonePasNameLabel.string = ord.passenger.name;
      if (ruleLabel !== undefined && ruleRatio !== undefined) {
        this.phoneRuleTextLabel.string = ruleLabel;
        drawProgressBar(
          this.phoneRuleBarG,
          this.phoneRuleBarW,
          7,
          ruleRatio,
          ruleWarning ? UI_COLORS.red : UI_COLORS.green
        );
      } else {
        this.phoneRuleTextLabel.string =
          OrderMgr.orderState === 'PICKUP' ? '正在赶往乘客上车点…' : '行驶中';
        drawProgressBar(this.phoneRuleBarG, this.phoneRuleBarW, 7, 1, UI_COLORS.cyanBright);
      }
    } else {
      drawPassengerAvatar(this.phoneAvatarG, 16, 'avatar_p01', false);
      this.phonePasNameLabel.string = '暂无乘客';
      this.phoneRuleTextLabel.string = '搜索附近订单中…';
      drawProgressBar(this.phoneRuleBarG, this.phoneRuleBarW, 7, 0, UI_COLORS.cyanBright);
    }
  }

  public tick(
    dt: number,
    carCtrl: CarController,
    navMgr: CityNavMgr,
    playerX: number,
    playerZ: number,
    playerYawDeg: number,
    hasNavTarget: boolean,
    targetX: number,
    targetZ: number,
    targetKind: 'pickup' | 'dropoff' | 'service'
  ): void {
    if (!this.root.active) return;

    if (this.cockpitBubbleTimer > 0) {
      this.cockpitBubbleTimer -= dt;
      if (this.cockpitBubbleTimer <= 0) this.cockpitBubbleBox.active = false;
    }

    // 1. 方向盘随前轮转向角丝滑转动（±110°）
    const wheelAngle = carCtrl.wheelSteerDeg * 4.2;
    this.wheelRotNode.setRotationFromEuler(0, 0, wheelAngle);

    // 2. 「平安」吊坠随转弯离心力轻盈摆动
    this.pendantPhase += dt * 3.0;
    const sway = -carCtrl.bodyRollDeg * 3.2 + Math.sin(this.pendantPhase) * 3.5;
    this.pendantNode.setRotationFromEuler(0, 0, sway);

    // 3. 更新车载手机路网地图 & 顶部实时动态后视镜
    this.drawPhoneMap(navMgr, playerX, playerZ, playerYawDeg, hasNavTarget, targetX, targetZ, targetKind);
    this.drawRearviewMirror(navMgr, playerX, playerZ, playerYawDeg);
  }

  private drawPhoneMap(
    navMgr: CityNavMgr,
    playerX: number,
    playerZ: number,
    playerYawDeg: number,
    hasNavTarget: boolean,
    targetX: number,
    targetZ: number,
    targetKind: 'pickup' | 'dropoff' | 'service'
  ): void {
    const g = this.phoneMapG;
    const graph = navMgr.roadGraph;
    if (!g || !graph) return;
    const bound = Math.max(60, navMgr.getCityHalfBound());
    const half = this.phoneMapSize * 0.46;
    const scale = half / bound;

    g.clear();
    g.strokeColor = hexColor('#3A556E', 240);
    g.lineWidth = 4;
    for (const node of graph.nodes.values()) {
      for (const nid of node.neighbors) {
        if (node.id < nid) {
          const nb = graph.nodes.get(nid);
          if (nb) {
            g.moveTo(node.x * scale, -node.z * scale);
            g.lineTo(nb.x * scale, -nb.z * scale);
          }
        }
      }
    }
    g.stroke();

    if (hasNavTarget) {
      const tx = targetX * scale;
      const ty = -targetZ * scale;
      const tHex =
        targetKind === 'pickup'
          ? UI_COLORS.green
          : targetKind === 'dropoff'
            ? UI_COLORS.gold
            : UI_COLORS.cyanBright;
      g.fillColor = hexColor(tHex, 255);
      g.circle(tx, ty, 4.5);
      g.fill();
    }

    const px = playerX * scale;
    const py = -playerZ * scale;
    const rad = (playerYawDeg * Math.PI) / 180;
    const fx = -Math.sin(rad);
    const fy = Math.cos(rad);
    const rx = fy;
    const ry = -fx;

    g.fillColor = hexColor('#00E5FF', 255);
    g.moveTo(px + fx * 6.5, py + fy * 6.5);
    g.lineTo(px - fx * 3.8 + rx * 3.8, py - fy * 3.8 + ry * 3.8);
    g.lineTo(px - fx * 3.8 - rx * 3.8, py - fy * 3.8 - ry * 3.8);
    g.close();
    g.fill();
  }

  private drawRearviewMirror(
    navMgr: CityNavMgr,
    playerX: number,
    playerZ: number,
    playerYawDeg: number
  ): void {
    const g = this.mirrorCanvasG;
    if (!g) return;
    const hw = this.mirrorW * 0.5;
    const hh = this.mirrorH * 0.5;
    const horizonY = 4;

    g.clear();
    // 镜内天空与地面透视
    g.fillColor = hexColor('#8BC6E8', 255);
    g.rect(-hw, horizonY, this.mirrorW, hh - horizonY);
    g.fill();

    // 远景建筑剪影
    g.fillColor = hexColor('#4E677A', 240);
    g.rect(-hw, horizonY, 34, 16);
    g.rect(-hw + 42, horizonY, 28, 22);
    g.rect(hw - 68, horizonY, 30, 19);
    g.rect(hw - 32, horizonY, 32, 14);
    g.fill();

    // 后方沥青路面梯形透视
    g.fillColor = hexColor('#2F3B45', 255);
    g.moveTo(-hw, -hh);
    g.lineTo(hw, -hh);
    g.lineTo(28, horizonY);
    g.lineTo(-28, horizonY);
    g.close();
    g.fill();

    // 路中央双黄线透视
    g.strokeColor = hexColor('#FFD54F', 235);
    g.lineWidth = 2;
    g.moveTo(-2, -hh);
    g.lineTo(-1, horizonY);
    g.moveTo(2, -hh);
    g.lineTo(1, horizonY);
    g.stroke();

    // 实时投影后方交通车辆（从 TrafficMgr 获取车辆列表）
    const traffic = navMgr.trafficMgr;
    if (!traffic) return;
    const rad = (playerYawDeg * Math.PI) / 180;
    const fwdX = -Math.sin(rad);
    const fwdZ = -Math.cos(rad);
    const rightX = Math.cos(rad);
    const rightZ = -Math.sin(rad);

    for (const c of traffic.getActiveTrafficCars()) {
      const dx = c.x - playerX;
      const dz = c.z - playerZ;
      const rearDist = -(dx * fwdX + dz * fwdZ);
      if (rearDist < 3 || rearDist > 75) continue;

      const sideOffset = dx * rightX + dz * rightZ;
      if (Math.abs(sideOffset) > 16) continue;

      const depthT = Math.max(0.12, Math.min(1, 1 - rearDist / 75));
      const carY = horizonY - (horizonY + hh - 6) * depthT * depthT;
      // 镜面左右镜像映射后方来车横向位置
      const carX = -sideOffset * 4.5 * depthT;
      const cw = 26 * depthT + 4;
      const ch = 12 * depthT + 3;

      g.fillColor = hexColor('#CFD8DC', 255);
      g.roundRect(carX - cw * 0.5, carY, cw, ch, 2);
      g.fill();
      g.fillColor = hexColor('#1A2633', 255);
      g.roundRect(carX - cw * 0.36, carY + ch * 0.52, cw * 0.72, ch * 0.45, 2);
      g.fill();
      // 车头双大灯光点
      g.fillColor = hexColor('#FFF9C4', 255);
      g.circle(carX - cw * 0.32, carY + ch * 0.28, Math.max(1.2, 2.2 * depthT));
      g.circle(carX + cw * 0.32, carY + ch * 0.28, Math.max(1.2, 2.2 * depthT));
      g.fill();
    }
  }
}
