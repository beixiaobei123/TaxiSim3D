import { _decorator, Camera, Color, Component, Graphics, Label, Node, UITransform, Vec3 } from 'cc';
import { AudioMgr } from '../core/AudioMgr';
import { EventMgr } from '../core/EventMgr';
import { ConfigMgr } from '../data/ConfigMgr';
import { SaveMgr } from '../data/SaveMgr';
import { TutorialMgr } from '../data/TutorialMgr';
import { CarController } from '../gameplay/CarController';
import { CityNavMgr } from '../gameplay/CityNavMgr';
import { OrderMgr } from '../gameplay/OrderMgr';
import { CockpitOverlay } from './CockpitOverlay';
import {
  createBadge,
  createLabelNode,
  createPercentNode,
  createUINode,
  drawProgressBar,
  drawStyledPanel,
  hexColor,
  makeButton,
} from './UIHelper';
import {
  drawBatteryIcon,
  drawCargoIcon,
  drawCoinIcon,
  drawPassengerAvatar,
  drawPauseIcon,
  drawPedalIcon,
  drawSpeedLimitSign,
  drawSteeringArrow,
  drawSunMoonIcon,
  drawWrenchIcon,
} from './UIIcons';
import { HUD_LAYOUT, UI_COLORS } from './UITheme';

const { ccclass } = _decorator;

/**
 * 规范化高颜值横屏驾驶 HUD（严格遵循《开发手册》第 7.1 节 & 附录 D 表 D2）
 */
@ccclass('HUDController')
export class HUDController extends Component {
  private carCtrl: CarController | null = null;
  private navMgr: CityNavMgr | null = null;
  private mainCam: Camera | null = null;

  // 左上状态卡
  private coinsLabel!: Label;
  private dayOrderLabel!: Label;
  private dayIconG!: Graphics;
  private batteryLabel!: Label;
  private batteryFillG!: Graphics;
  private batteryIconG!: Graphics;
  private damageLabel!: Label;
  private damageFillG!: Graphics;
  private damageIconG!: Graphics;

  // 顶部中央乘客气泡 & 规则条
  private bubbleBox!: Node;
  private passengerAvatarG!: Graphics;
  private passengerTagBadge!: Label;
  private passengerTagNode!: Node;
  private cargoIconNode!: Node;
  private cargoIconG!: Graphics;
  private bubbleLabel!: Label;
  private ruleLabel!: Label;
  private ruleFillNode!: Node;
  private ruleFillG!: Graphics;

  // 导航条 & 辅助小地图
  private navDotG!: Graphics;
  private navDistLabel!: Label;
  private minimapGraphics!: Graphics;
  private minimapSize = 140;

  // 车速表与限速牌
  private speedBox!: Node;
  private speedLimitNode!: Node;
  private speedLimitG!: Graphics;
  private speedLimitNumLabel!: Label;
  private speedValLabel!: Label;
  private speedSubLabel!: Label;
  private speedBarG!: Graphics;
  private wasOverspeed = false;

  // 提示条与路人冒泡
  private toastBox!: Node;
  private toastLabel!: Label;
  private pedBubbleBox!: Node;
  private pedBubbleLabel!: Label;
  private pedBubbleTimer = 0;

  // 前方路口红绿灯提示器
  private signalBox!: Node;
  private signalBulbsG!: Graphics;
  private signalTitleLabel!: Label;
  private signalStateLabel!: Label;
  private lastSignalVisualKey = '';

  // 输入态
  private leftPressed = false;
  private rightPressed = false;
  private gasPressed = false;
  private brakePressed = false;
  private toastTimer = 0;
  private blinkAcc = 0;
  private lowBattery = false;
  private targetX = 0;
  private targetZ = 0;
  private targetName = '';
  private targetKind: 'pickup' | 'dropoff' | 'service' = 'pickup';
  private hasNavTarget = false;
  private playerX = 0;
  private playerZ = 0;
  private playerYawDeg = 0;

  // 3D 世界坐标投影到屏幕的悬浮标识牌池（零 update 内存分配）
  private worldLabelsLayer!: Node;
  private worldTagPool: Array<{ node: Node; bg: Node; label: Label; lastKey: string }> = [];
  private readonly tmpWorldPos = new Vec3();
  private readonly tmpScreenPos = new Vec3();
  private readonly tmpCamPos = new Vec3();
  private readonly tmpDiff = new Vec3();

  // 第一人称驾驶舱与视角切换
  private cockpit!: CockpitOverlay;
  private viewToggleLabel!: Label;
  private viewMode: 'third' | 'first' = 'third';
  private thirdPersonNodes: Node[] = [];

  init(carCtrl: CarController, navMgr: CityNavMgr, mainCam: Camera | null = null): void {
    this.carCtrl = carCtrl;
    this.navMgr = navMgr;
    this.mainCam = mainCam;
    this.buildHUD();
    this.bindEvents();
    this.refreshTopLeft();
  }

  private buildHUD(): void {
    // 0. 3D 站点/光柱悬浮文字标签底层（置于所有 HUD 控件之下，避免遮挡按键）
    const hudUi = this.node.getComponent(UITransform)!;
    this.worldLabelsLayer = createUINode('WorldLabelsLayer', this.node, hudUi.width, hudUi.height);
    for (let i = 0; i < 8; i++) {
      const tagNode = createUINode(`WorldTag_${i}`, this.worldLabelsLayer, 168, 28);
      drawStyledPanel(tagNode, {
        fillHex: UI_COLORS.bgPanel,
        alpha: 230,
        radius: 12,
        strokeHex: UI_COLORS.cyanBright,
        strokeWidth: 1.5,
        shadowOffsetY: 2,
      });
      const lbl = createLabelNode('Txt', tagNode, '', 12, UI_COLORS.textPrimary, Label.HorizontalAlign.CENTER, {
        width: 156,
        height: 24,
        bold: true,
      });
      tagNode.active = false;
      this.worldTagPool.push({ node: tagNode, bg: tagNode, label: lbl, lastKey: '' });
    }

    // 0b. 第一人称驾驶舱 UI 层（置于 3D 悬浮标签之上，顶部通用栏之下）
    this.cockpit = new CockpitOverlay(
      this.node,
      (dir) => {
        this.leftPressed = dir === -1;
        this.rightPressed = dir === 1;
        this.pushTouchInputs();
      },
      (down) => {
        this.gasPressed = down;
        this.pushTouchInputs();
      },
      (down) => {
        this.brakePressed = down;
        OrderMgr.setInputBraking(down);
        this.pushTouchInputs();
      }
    );

    // 1. 左上：金币 + 日程 + 电量 + 车损 (x 2%-26%, y 2%-13.5%)
    const topLeft = createPercentNode('HUD_TopLeft', this.node, HUD_LAYOUT.topLeftStatus);
    const tlUi = topLeft.getComponent(UITransform)!;
    const tlw = tlUi.width;
    const tlh = tlUi.height;
    drawStyledPanel(topLeft, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 230,
      radius: 14,
      strokeHex: UI_COLORS.borderSubtle,
      accentTopHex: UI_COLORS.gold,
    });

    const coinIconNode = createUINode('CoinIcon', topLeft, 22, 22);
    coinIconNode.setPosition(-tlw * 0.5 + 20, tlh * 0.5 - 22, 0);
    drawCoinIcon(coinIconNode.addComponent(Graphics), 10);

    this.coinsLabel = createLabelNode('Coins', topLeft, '¥ 0', 20, UI_COLORS.gold, Label.HorizontalAlign.LEFT, {
      width: 118,
      height: 28,
      bold: true,
    });
    this.coinsLabel.node.setPosition(-tlw * 0.5 + 94, tlh * 0.5 - 22, 0);

    const dayNode = createUINode('DayInfo', topLeft, 118, 22);
    dayNode.setPosition(tlw * 0.5 - 66, tlh * 0.5 - 22, 0);
    const dayIconNode = createUINode('DayIcon', dayNode, 18, 18);
    dayIconNode.setPosition(-46, 0, 0);
    this.dayIconG = dayIconNode.addComponent(Graphics);
    this.dayOrderLabel = createLabelNode('DayOrder', dayNode, '第1天 · 0/8', 12, UI_COLORS.cyanSoft, Label.HorizontalAlign.RIGHT, {
      width: 90,
      height: 20,
      bold: true,
    });
    this.dayOrderLabel.node.setPosition(10, 0, 0);

    // 电量子条
    const batIconNode = createUINode('BatIcon', topLeft, 18, 22);
    batIconNode.setPosition(-tlw * 0.5 + 18, -4, 0);
    this.batteryIconG = batIconNode.addComponent(Graphics);
    this.batteryLabel = createLabelNode('BatteryText', topLeft, '100%', 12, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
      width: 110,
      height: 18,
      bold: true,
    });
    this.batteryLabel.node.setPosition(-tlw * 0.5 + 88, 2, 0);

    const batBarW = Math.round(tlw * 0.43);
    const batBarNode = createUINode('BatteryBar', topLeft, batBarW, 7);
    batBarNode.setPosition(-tlw * 0.5 + 32 + batBarW * 0.5, -13, 0);
    this.batteryFillG = batBarNode.addComponent(Graphics);

    // 车损子条
    const dmgIconNode = createUINode('DmgIcon', topLeft, 18, 18);
    dmgIconNode.setPosition(14, -4, 0);
    this.damageIconG = dmgIconNode.addComponent(Graphics);
    this.damageLabel = createLabelNode('DamageText', topLeft, '车损 0%', 12, UI_COLORS.textSecondary, Label.HorizontalAlign.LEFT, {
      width: 105,
      height: 18,
      bold: true,
    });
    this.damageLabel.node.setPosition(80, 2, 0);

    const dmgBarW = Math.round(tlw * 0.36);
    const dmgBarNode = createUINode('DamageBar', topLeft, dmgBarW, 7);
    dmgBarNode.setPosition(28 + dmgBarW * 0.5, -13, 0);
    this.damageFillG = dmgBarNode.addComponent(Graphics);

    // 1b. 左上快捷操作栏 (车库 / 账单 / 大厅)
    const actionBar = createPercentNode('HUD_TopLeftActions', this.node, HUD_LAYOUT.topLeftActions);
    const abUi = actionBar.getComponent(UITransform)!;
    const btnGap = 6;
    const btnW = Math.floor((abUi.width - btnGap * 2) / 3);
    const btnH = abUi.height;

    const quickBtns: Array<{ name: string; text: string; color: string; stroke: string; fn: () => void }> = [
      {
        name: 'Btn_Garage',
        text: '车库升级',
        color: '#1565C0',
        stroke: UI_COLORS.cyanBright,
        fn: () => {
          AudioMgr.playSfx('click');
          EventMgr.emit('ui:open_garage', undefined);
        },
      },
      {
        name: 'Btn_Bill',
        text: '今日账单',
        color: '#283593',
        stroke: '#7986CB',
        fn: () => {
          AudioMgr.playSfx('click');
          EventMgr.emit('ui:open_bill', undefined);
        },
      },
      {
        name: 'Btn_Lobby',
        text: '返回大厅',
        color: '#263238',
        stroke: '#78909C',
        fn: () => {
          AudioMgr.playSfx('click');
          EventMgr.emit('ui:open_lobby', undefined);
        },
      },
    ];
    quickBtns.forEach((b, idx) => {
      const node = createUINode(b.name, actionBar, btnW, btnH);
      node.setPosition((idx - 1) * (btnW + btnGap), 0, 0);
      makeButton(node, b.color, b.text, 13, b.fn, b.stroke, { radius: 10 });
    });

    // 2. 顶部中央：乘客气泡 + 规则条 (x 28%-72%, y 2%-16%)
    this.bubbleBox = createPercentNode('HUD_PassengerBar', this.node, HUD_LAYOUT.passengerBar);
    const bbUi = this.bubbleBox.getComponent(UITransform)!;
    const bbw = bbUi.width;
    const bbh = bbUi.height;
    drawStyledPanel(this.bubbleBox, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 230,
      radius: 16,
      strokeHex: '#5C6BC0',
      accentTopHex: UI_COLORS.cyanBright,
    });

    const avatarNode = createUINode('PassengerAvatar', this.bubbleBox, 52, 52);
    avatarNode.setPosition(-bbw * 0.5 + 38, 2, 0);
    this.passengerAvatarG = avatarNode.addComponent(Graphics);
    drawPassengerAvatar(this.passengerAvatarG, 24, 'avatar_p01', false);

    const tagObj = createBadge('RuleTag', this.bubbleBox, '巡游听单', 82, 22, '#1E3A5F', UI_COLORS.cyanSoft, 11, UI_COLORS.cyan);
    tagObj.node.setPosition(-bbw * 0.5 + 116, bbh * 0.5 - 20, 0);
    this.passengerTagNode = tagObj.node;
    this.passengerTagBadge = tagObj.label;

    // 货箱图标（仅货运单激活时显示）
    this.cargoIconNode = createUINode('CargoIcon', this.bubbleBox, 24, 24);
    this.cargoIconNode.setPosition(bbw * 0.5 - 28, bbh * 0.5 - 20, 0);
    this.cargoIconG = this.cargoIconNode.addComponent(Graphics);
    drawCargoIcon(this.cargoIconG, 20, false);
    this.cargoIconNode.active = false;

    this.ruleLabel = createLabelNode('RuleText', this.bubbleBox, '等待平台派单…', 13, UI_COLORS.gold, Label.HorizontalAlign.LEFT, {
      width: bbw - 210,
      height: 22,
      bold: true,
    });
    this.ruleLabel.node.setPosition(64, bbh * 0.5 - 20, 0);

    this.bubbleLabel = createLabelNode('BubbleText', this.bubbleBox, '空闲巡游中，正在搜索附近实时单…', 16, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
      width: bbw - 98,
      height: 30,
    });
    this.bubbleLabel.node.setPosition(34, -2, 0);

    this.ruleFillNode = createUINode('RuleBar', this.bubbleBox, bbw - 98, 9);
    this.ruleFillNode.setPosition(34, -bbh * 0.5 + 14, 0);
    this.ruleFillG = this.ruleFillNode.addComponent(Graphics);
    this.ruleFillNode.active = false;

    // 3. 顶部中央下方：导航目的地 + 剩余距离 (x 38%-62%, y 17%-23%)
    const navBar = createPercentNode('HUD_NavInfo', this.node, HUD_LAYOUT.navInfo);
    const nbUi = navBar.getComponent(UITransform)!;
    drawStyledPanel(navBar, {
      fillHex: '#0A1622',
      alpha: 215,
      radius: 12,
      strokeHex: UI_COLORS.borderSubtle,
      shadowOffsetY: 2,
    });
    const navDotNode = createUINode('NavDot', navBar, 14, 14);
    navDotNode.setPosition(-nbUi.width * 0.5 + 18, 0, 0);
    this.navDotG = navDotNode.addComponent(Graphics);
    this.drawNavDot(UI_COLORS.cyanBright);
    this.navDistLabel = createLabelNode('NavDist', navBar, '导航待命', 14, UI_COLORS.cyanSoft, Label.HorizontalAlign.CENTER, {
      width: nbUi.width - 36,
      height: 24,
      bold: true,
    });
    this.navDistLabel.node.setPosition(6, 0, 0);

    // 4. 右上：视角切换 + 暂停 / 设置
    const viewBtn = createPercentNode('HUD_ViewToggle', this.node, { xPct: 74, yPct: 2, wPct: 13, hPct: 9 });
    const vtRes = makeButton(viewBtn, '#1565C0', '视角：第三人称', 13, () => {
      AudioMgr.playSfx('click');
      EventMgr.emit('camera:toggle_view', undefined);
    }, UI_COLORS.cyanBright, { radius: 12 });
    this.viewToggleLabel = vtRes.label;

    const pauseBtn = createPercentNode('HUD_Pause', this.node, HUD_LAYOUT.pauseBtn);
    const pbUi = pauseBtn.getComponent(UITransform)!;
    makeButton(pauseBtn, '#243444', '   暂停/设置', 14, () => {
      AudioMgr.playSfx('click');
      EventMgr.emit('ui:open_settings', undefined);
    }, UI_COLORS.borderSubtle, { radius: 12 });
    const pauseIconNode = createUINode('PauseIcon', pauseBtn, 20, 20);
    pauseIconNode.setPosition(-pbUi.width * 0.5 + 18, 0, 0);
    drawPauseIcon(pauseIconNode.addComponent(Graphics), 15);

    // 5. 右上暂停键下方：真实路网小地图 (x 84%-98%, y 13%-34%)
    const miniNode = createPercentNode('HUD_Minimap', this.node, HUD_LAYOUT.minimap);
    const mmUi = miniNode.getComponent(UITransform)!;
    drawStyledPanel(miniNode, {
      fillHex: '#09141F',
      alpha: 230,
      radius: 14,
      strokeHex: UI_COLORS.cyan,
      strokeWidth: 1.6,
    });
    this.minimapSize = Math.min(mmUi.width - 14, mmUi.height - 20);
    const mapCanvas = createUINode('MinimapCanvas', miniNode, this.minimapSize, this.minimapSize);
    mapCanvas.setPosition(0, -4, 0);
    this.minimapGraphics = mapCanvas.addComponent(Graphics);
    const mapBadge = createLabelNode('MapTag', miniNode, '城市雷达', 10, UI_COLORS.textMuted, Label.HorizontalAlign.CENTER, {
      width: mmUi.width - 10,
      height: 16,
    });
    mapBadge.node.setPosition(0, mmUi.height * 0.5 - 10, 0);

    // 5b. 小地图下方图例条：明确标示各种颜色光柱/站点含义
    const legendNode = createPercentNode('HUD_MinimapLegend', this.node, { xPct: 84, yPct: 34.5, wPct: 14, hPct: 6.5 });
    const lgUi = legendNode.getComponent(UITransform)!;
    drawStyledPanel(legendNode, {
      fillHex: '#09141F',
      alpha: 220,
      radius: 8,
      strokeHex: UI_COLORS.borderSubtle,
      strokeWidth: 1.2,
      shadowOffsetY: 1,
    });
    const legendLbl = createLabelNode(
      'LegendTxt',
      legendNode,
      '绿:接/充  黄:送客\n蓝:洗车  橙:修车',
      10,
      UI_COLORS.textSecondary,
      Label.HorizontalAlign.CENTER,
      { width: lgUi.width - 8, height: lgUi.height - 4 }
    );
    legendLbl.node.setPosition(0, 0, 0);

    // 6. 右下按键上方：车速表 + 限速牌 (x 80%-98%, y 43%-55%)
    this.speedBox = createPercentNode('HUD_Speedometer', this.node, HUD_LAYOUT.speedometer);
    const sbUi = this.speedBox.getComponent(UITransform)!;
    drawStyledPanel(this.speedBox, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 232,
      radius: 14,
      strokeHex: UI_COLORS.cyan,
      strokeWidth: 1.8,
    });

    this.speedLimitNode = createUINode('SpeedLimitSign', this.speedBox, 38, 38);
    this.speedLimitNode.setPosition(-sbUi.width * 0.5 + 28, 4, 0);
    this.speedLimitG = this.speedLimitNode.addComponent(Graphics);
    drawSpeedLimitSign(this.speedLimitG, 17);
    this.speedLimitNumLabel = createLabelNode('LimitNum', this.speedLimitNode, '12', 13, '#102027', Label.HorizontalAlign.CENTER, {
      width: 28,
      height: 22,
      bold: true,
    });
    this.speedLimitNode.active = false;

    this.speedValLabel = createLabelNode('SpeedVal', this.speedBox, '0 km/h', 24, UI_COLORS.textPrimary, Label.HorizontalAlign.RIGHT, {
      width: sbUi.width - 66,
      height: 32,
      bold: true,
    });
    this.speedValLabel.node.setPosition(20, 12, 0);

    this.speedSubLabel = createLabelNode('SpeedSub', this.speedBox, '0 m/s · D档前进', 12, UI_COLORS.cyanSoft, Label.HorizontalAlign.RIGHT, {
      width: sbUi.width - 66,
      height: 18,
    });
    this.speedSubLabel.node.setPosition(20, -10, 0);

    const speedBarNode = createUINode('SpeedBar', this.speedBox, sbUi.width - 24, 6);
    speedBarNode.setPosition(0, -sbUi.height * 0.5 + 10, 0);
    this.speedBarG = speedBarNode.addComponent(Graphics);
    drawProgressBar(this.speedBarG, sbUi.width - 24, 6, 0, UI_COLORS.cyanBright);

    // 7. 左下：左转 / 右转键 (x 2%-24%, y 73%-97%, 两键间隔 2%)
    const leftBtn = createPercentNode('HUD_BtnLeft', this.node, HUD_LAYOUT.leftSteer);
    const lbUi = leftBtn.getComponent(UITransform)!;
    makeButton(leftBtn, '#1C2B3A', '', 16, () => {}, UI_COLORS.cyan, { radius: 18 });
    const lArrow = createUINode('ArrowL', leftBtn, 48, 48);
    lArrow.setPosition(0, 14, 0);
    drawSteeringArrow(lArrow.addComponent(Graphics), 'left', 34);
    const lText = createLabelNode('TxtL', leftBtn, '左转', 15, UI_COLORS.cyanSoft, Label.HorizontalAlign.CENTER, { width: lbUi.width - 10, height: 22, bold: true });
    lText.node.setPosition(0, -lbUi.height * 0.5 + 22, 0);
    this.bindHoldEvents(leftBtn, (down) => {
      this.leftPressed = down;
      this.setHoldVisual(leftBtn, down);
      this.pushTouchInputs();
    });

    const rightBtn = createPercentNode('HUD_BtnRight', this.node, HUD_LAYOUT.rightSteer);
    const rbUi = rightBtn.getComponent(UITransform)!;
    makeButton(rightBtn, '#1C2B3A', '', 16, () => {}, UI_COLORS.cyan, { radius: 18 });
    const rArrow = createUINode('ArrowR', rightBtn, 48, 48);
    rArrow.setPosition(0, 14, 0);
    drawSteeringArrow(rArrow.addComponent(Graphics), 'right', 34);
    const rText = createLabelNode('TxtR', rightBtn, '右转', 15, UI_COLORS.cyanSoft, Label.HorizontalAlign.CENTER, { width: rbUi.width - 10, height: 22, bold: true });
    rText.node.setPosition(0, -rbUi.height * 0.5 + 22, 0);
    this.bindHoldEvents(rightBtn, (down) => {
      this.rightPressed = down;
      this.setHoldVisual(rightBtn, down);
      this.pushTouchInputs();
    });

    // 8. 右下：油门(上) / 刹车倒车(下) 位置永不移位
    const gasBtn = createPercentNode('HUD_BtnGas', this.node, HUD_LAYOUT.gasPedal);
    const gbUi = gasBtn.getComponent(UITransform)!;
    makeButton(gasBtn, '#1B5E20', '', 18, () => {}, UI_COLORS.greenBorder, { radius: 18 });
    const gIcon = createUINode('GasIcon', gasBtn, 48, 32);
    gIcon.setPosition(-gbUi.width * 0.25, 0, 0);
    drawPedalIcon(gIcon.addComponent(Graphics), 'gas', 38, 24);
    const gText = createLabelNode('TxtGas', gasBtn, '油门加速', 18, '#E8F5E9', Label.HorizontalAlign.LEFT, { width: gbUi.width * 0.58, height: 32, bold: true });
    gText.node.setPosition(gbUi.width * 0.16, 0, 0);
    this.bindHoldEvents(gasBtn, (down) => {
      this.gasPressed = down;
      this.setHoldVisual(gasBtn, down);
      this.pushTouchInputs();
    });

    const brakeBtn = createPercentNode('HUD_BtnBrake', this.node, HUD_LAYOUT.brakePedal);
    const brUi = brakeBtn.getComponent(UITransform)!;
    makeButton(brakeBtn, '#B71C1C', '', 16, () => {}, UI_COLORS.redBorder, { radius: 18 });
    const brIcon = createUINode('BrakeIcon', brakeBtn, 48, 32);
    brIcon.setPosition(-brUi.width * 0.25, 0, 0);
    drawPedalIcon(brIcon.addComponent(Graphics), 'brake', 38, 24);
    const brText = createLabelNode('TxtBrake', brakeBtn, '刹车 / 倒车', 16, '#FFEBEE', Label.HorizontalAlign.LEFT, { width: brUi.width * 0.58, height: 32, bold: true });
    brText.node.setPosition(brUi.width * 0.16, 0, 0);
    this.bindHoldEvents(brakeBtn, (down) => {
      this.brakePressed = down;
      OrderMgr.setInputBraking(down);
      this.setHoldVisual(brakeBtn, down);
      this.pushTouchInputs();
    });

    // 9. 顶部 Toast 提示条
    this.toastBox = createPercentNode('HUD_Toast', this.node, HUD_LAYOUT.toast);
    const tbUi = this.toastBox.getComponent(UITransform)!;
    drawStyledPanel(this.toastBox, {
      fillHex: '#1A1F29',
      alpha: 242,
      radius: 14,
      strokeHex: UI_COLORS.gold,
      strokeWidth: 1.8,
    });
    this.toastLabel = createLabelNode('ToastText', this.toastBox, '', 15, '#FFF59D', Label.HorizontalAlign.CENTER, {
      width: tbUi.width - 24,
      height: tbUi.height - 6,
      bold: true,
    });
    this.toastBox.active = false;

    // 10. 底部中央：路人闪避搞笑气泡（不抢占顶部乘客栏）
    this.pedBubbleBox = createPercentNode('HUD_PedBubble', this.node, HUD_LAYOUT.pedBubble);
    const pb2Ui = this.pedBubbleBox.getComponent(UITransform)!;
    drawStyledPanel(this.pedBubbleBox, {
      fillHex: '#1B2838',
      alpha: 230,
      radius: 16,
      strokeHex: UI_COLORS.gold,
      strokeWidth: 1.4,
    });
    this.pedBubbleLabel = createLabelNode('PedText', this.pedBubbleBox, '', 14, '#FFF8E1', Label.HorizontalAlign.CENTER, {
      width: pb2Ui.width - 24,
      height: pb2Ui.height - 6,
    });
    this.pedBubbleBox.active = false;

    // 11. 前方路口红绿灯实时提示卡（在第三/第一视角下均处于顶部右侧空隙）
    this.signalBox = createPercentNode('HUD_SignalAid', this.node, { xPct: 62.5, yPct: 14, wPct: 16, hPct: 9 });
    const sigUi = this.signalBox.getComponent(UITransform)!;
    drawStyledPanel(this.signalBox, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 235,
      radius: 12,
      strokeHex: UI_COLORS.borderSubtle,
      strokeWidth: 1.6,
    });
    const bulbsNode = createUINode('Bulbs', this.signalBox, 72, 26);
    bulbsNode.setPosition(-sigUi.width * 0.5 + 42, 0, 0);
    this.signalBulbsG = bulbsNode.addComponent(Graphics);

    this.signalTitleLabel = createLabelNode('SigDist', this.signalBox, '前方路口', 11, UI_COLORS.textSecondary, Label.HorizontalAlign.LEFT, {
      width: sigUi.width - 88,
      height: 18,
    });
    this.signalTitleLabel.node.setPosition(34, 12, 0);

    this.signalStateLabel = createLabelNode('SigState', this.signalBox, '绿灯 5s', 14, UI_COLORS.green, Label.HorizontalAlign.LEFT, {
      width: sigUi.width - 88,
      height: 22,
      bold: true,
    });
    this.signalStateLabel.node.setPosition(34, -9, 0);
    this.signalBox.active = false;

    // 收集第三人称专属 HUD 控件，切换第一视角时整体隐藏让位给驾驶舱
    const names = [
      'HUD_PassengerBar',
      'HUD_NavInfo',
      'HUD_Minimap',
      'HUD_MinimapLegend',
      'HUD_Speedometer',
      'HUD_BtnLeft',
      'HUD_BtnRight',
      'HUD_BtnGas',
      'HUD_BtnBrake',
    ];
    this.thirdPersonNodes = names
      .map((n) => this.node.getChildByName(n))
      .filter((n): n is Node => n !== null);
  }

  private applyViewModeUI(mode: 'third' | 'first'): void {
    this.viewMode = mode;
    const isFirst = mode === 'first';
    this.viewToggleLabel.string = isFirst ? '视角：第一人称' : '视角：第三人称';
    for (const n of this.thirdPersonNodes) {
      n.active = !isFirst;
    }
    this.cockpit.root.active = isFirst;
  }

  private setHoldVisual(node: Node, down: boolean): void {
    node.setScale(down ? new Vec3(0.95, 0.95, 1) : new Vec3(1, 1, 1));
  }

  private drawNavDot(colorHex: string): void {
    this.navDotG.clear();
    this.navDotG.fillColor = hexColor(colorHex, 255);
    this.navDotG.circle(0, 0, 5.5);
    this.navDotG.fill();
  }

  private bindHoldEvents(node: Node, onToggle: (down: boolean) => void): void {
    node.on(Node.EventType.TOUCH_START, () => onToggle(true));
    node.on(Node.EventType.TOUCH_END, () => onToggle(false));
    node.on(Node.EventType.TOUCH_CANCEL, () => onToggle(false));
    node.on(Node.EventType.MOUSE_DOWN, () => onToggle(true));
    node.on(Node.EventType.MOUSE_UP, () => onToggle(false));
    node.on(Node.EventType.MOUSE_LEAVE, () => onToggle(false));
  }

  private pushTouchInputs(): void {
    const steer = (this.rightPressed ? 1 : 0) - (this.leftPressed ? 1 : 0);
    if (steer !== 0) TutorialMgr.onSteerInput(steer);
    this.carCtrl?.setTouchInput(this.gasPressed ? 1 : 0, this.brakePressed ? 1 : 0, steer);
  }

  private bindEvents(): void {
    EventMgr.on('economy:coins_changed', () => this.refreshTopLeft());
    EventMgr.on('economy:battery_changed', (ev) => {
      this.lowBattery = ev.lowWarning;
      this.refreshTopLeft();
    });
    EventMgr.on('economy:damage_changed', () => this.refreshTopLeft());
    EventMgr.on('economy:car_changed', () => this.refreshTopLeft());
    EventMgr.on('time:slot_changed', () => this.refreshTopLeft());

    EventMgr.on('car:speed_changed', (ev) => {
      const absSpd = Math.abs(ev.speed);
      const kmh = Math.round(absSpd * 3.6);
      const ratio = ev.maxSpeed > 0 ? Math.min(1, absSpd / ev.maxSpeed) : 0;
      const overspeed = ev.inSpeedLimitZone && absSpd > ev.speedLimit;
      const sbUi = this.speedBox.getComponent(UITransform)!;

      this.speedLimitNode.active = ev.inSpeedLimitZone;
      if (ev.inSpeedLimitZone) {
        this.speedLimitNumLabel.string = `${ev.speedLimit}`;
      }

      if (overspeed !== this.wasOverspeed) {
        this.wasOverspeed = overspeed;
        drawStyledPanel(this.speedBox, {
          fillHex: overspeed ? '#4A1216' : UI_COLORS.bgPanel,
          alpha: 235,
          radius: 14,
          strokeHex: overspeed ? UI_COLORS.red : UI_COLORS.cyan,
          strokeWidth: overspeed ? 2.4 : 1.8,
        });
      }

      this.speedValLabel.string = ev.isReversing ? `R ${kmh} km/h` : `${kmh} km/h`;
      this.speedValLabel.color = hexColor(
        overspeed ? UI_COLORS.red : ev.isReversing ? UI_COLORS.gold : UI_COLORS.textPrimary
      );
      this.speedSubLabel.string = ev.isReversing
        ? `${absSpd.toFixed(1)} m/s · 倒车中`
        : ev.inSpeedLimitZone
          ? `${absSpd.toFixed(1)} m/s · 限速 ${ev.speedLimit} m/s`
          : `${absSpd.toFixed(1)} m/s · 正常行驶`;
      this.speedSubLabel.color = hexColor(overspeed ? UI_COLORS.redBorder : UI_COLORS.cyanSoft);

      drawProgressBar(
        this.speedBarG,
        sbUi.width - 24,
        6,
        ratio,
        overspeed ? UI_COLORS.red : ev.isReversing ? UI_COLORS.gold : UI_COLORS.cyanBright
      );

      this.cockpit.updateSpeedAndBattery(ev.speed, ev.isReversing, ev.inSpeedLimitZone, ev.speedLimit);
    });

    EventMgr.on('camera:view_mode_changed', (ev) => {
      this.applyViewModeUI(ev.mode);
    });

    EventMgr.on('car:position_updated', (ev) => {
      this.playerX = ev.x;
      this.playerZ = ev.z;
      this.playerYawDeg = ev.yawDeg;
      if (this.hasNavTarget) {
        const d = Math.round(Math.hypot(this.targetX - ev.x, this.targetZ - ev.z));
        const prefix = this.targetName ? `${this.targetName} · ` : '';
        this.navDistLabel.string = `${prefix}距目标 ${d} m`;
        if (OrderMgr.orderState !== 'DRIVING') {
          this.cockpit.updateOrderAndRule(d, this.targetName);
        }
      } else if (OrderMgr.orderState === 'IDLE') {
        this.cockpit.updateOrderAndRule(null, '');
      }
    });

    EventMgr.on('nav:route_updated', (ev) => {
      this.targetX = ev.targetX;
      this.targetZ = ev.targetZ;
      this.hasNavTarget = true;
      const ord = OrderMgr.currentOrder;
      if (OrderMgr.orderState === 'PICKUP' && ord) {
        this.targetKind = 'pickup';
        this.targetName = ord.pickupPlaceName;
        this.drawNavDot(UI_COLORS.green);
      } else if (OrderMgr.orderState === 'DRIVING' && ord) {
        this.targetKind = 'dropoff';
        this.targetName = ord.dropoffPlaceName;
        this.drawNavDot(UI_COLORS.gold);
      } else {
        this.targetKind = 'service';
        this.targetName = '最近服务点';
        this.drawNavDot(UI_COLORS.cyanBright);
      }
      this.navDistLabel.string = `${this.targetName} · ${Math.round(ev.remainingMeters)} m`;
      this.cockpit.updateOrderAndRule(ev.remainingMeters, this.targetName);
    });

    EventMgr.on('order:state_changed', (ev) => {
      this.refreshTopLeft();
      if (ev.next === 'IDLE') {
        this.hasNavTarget = false;
        this.cargoIconNode.active = false;
        this.navDistLabel.string = '空车巡游 · 导航待命';
        this.drawNavDot(UI_COLORS.cyanBright);
        this.ruleFillNode.active = false;
        this.passengerTagBadge.string = '巡游听单';
        this.ruleLabel.string = '系统自动听单中';
        this.bubbleLabel.string = '正在附近搜索实时单（2-3秒）…';
        drawPassengerAvatar(this.passengerAvatarG, 24, 'avatar_p01', false);
      } else if (ev.next === 'PICKUP') {
        const ord = OrderMgr.currentOrder;
        this.cargoIconNode.active = false;
        this.passengerTagBadge.string = '前往接客';
        this.ruleLabel.string = ord ? `乘客：${ord.passenger.name}` : '前往接客点';
        this.bubbleLabel.string = '已接单！请跟随车顶 3D 箭头与地面亮线前往绿色光柱';
        if (ord) {
          drawPassengerAvatar(this.passengerAvatarG, 24, ord.passenger.avatarKey, ord.isMystery);
        }
      } else if (ev.next === 'DRIVING') {
        const ord = OrderMgr.currentOrder;
        if (ord) {
          drawPassengerAvatar(this.passengerAvatarG, 24, ord.passenger.avatarKey, false);
          const pluginMap: Record<string, string> = {
            SpeedRule: '赶时间',
            DrunkRule: '醉酒护送',
            SafeRule: '安全平稳',
            ComfortRule: '舒适专车',
            TourRule: '观光打卡',
            CargoRule: '大件限速',
          };
          this.passengerTagBadge.string = pluginMap[ord.passenger.pluginType] ?? '载客中';
          this.cargoIconNode.active = ord.passenger.pluginType === 'CargoRule';
        }
      } else if (ev.next === 'CANCELLED' || ev.next === 'FAILED') {
        this.cargoIconNode.active = false;
        this.showToast(ev.reason ?? '订单已结束', true);
      }
    });

    EventMgr.on('order:dialogue_bubble', (ev) => {
      this.bubbleLabel.string = `${ev.speaker}：“${ev.text}”`;
      if (this.viewMode === 'first') {
        this.cockpit.showDialogue(ev.speaker, ev.text);
      }
    });

    EventMgr.on('order:rule_progress', (ev) => {
      this.ruleFillNode.active = true;
      const bbUi = this.bubbleBox.getComponent(UITransform)!;
      this.ruleLabel.string = `${ev.label} · ${ev.extraText ?? ''}`;
      const ratio = ev.maxValue > 0 ? ev.value / ev.maxValue : 0;
      drawProgressBar(this.ruleFillG, bbUi.width - 98, 9, ratio, ev.warning ? UI_COLORS.red : UI_COLORS.cyanBright);

      if (ev.pluginType === 'CargoRule') {
        this.cargoIconNode.active = true;
        drawCargoIcon(this.cargoIconG, 20, ev.warning);
      }

      const dist = this.hasNavTarget ? Math.round(Math.hypot(this.targetX - this.playerX, this.targetZ - this.playerZ)) : null;
      this.cockpit.updateOrderAndRule(dist, this.targetName, `${ev.label} ${ev.extraText ?? ''}`, ratio, ev.warning);
    });

    EventMgr.on('traffic:pedestrian_bubble', (ev) => {
      this.pedBubbleLabel.string = `路人：“${ev.text}”`;
      this.pedBubbleBox.active = true;
      this.pedBubbleTimer = 2.6;
    });

    EventMgr.on('violation:recorded', (ev) => {
      if (ev.fine > 0) {
        this.showToast(`违章扣款：${ev.detail}（-¥${ev.fine}）`, true);
      } else if (ev.damageDelta > 0) {
        this.showToast(`${ev.detail}：车损 +${ev.damageDelta}%`, true);
      }
    });

    EventMgr.on('violation:platform_warning', (ev) => {
      this.showToast(ev.message, true);
    });

    EventMgr.on('ui:toast', (ev) => this.showToast(ev.message, ev.isError));
  }

  private refreshTopLeft(): void {
    const save = SaveMgr.data;
    const car = ConfigMgr.isLoaded ? ConfigMgr.getCar(save.currentCarId) : null;
    const maxBat = car ? car.batteryCapacity : 60;
    const batPct = Math.max(0, Math.min(1, save.battery / maxBat));
    const perDay = ConfigMgr.isLoaded ? ConfigMgr.all.economy.dayCycle.ordersPerDay : 8;

    const topLeft = this.node.getChildByName('HUD_TopLeft');
    const tlw = topLeft?.getComponent(UITransform)?.width ?? 300;

    this.coinsLabel.string = `¥ ${save.coins}`;
    this.dayOrderLabel.string = `第${save.dailyProgress.dayIndex}天 · ${save.dailyProgress.ordersCompletedToday}/${perDay}`;
    drawSunMoonIcon(this.dayIconG, 7.5, OrderMgr.isNightTime);

    this.lowBattery = batPct < 0.2;
    drawBatteryIcon(this.batteryIconG, 14, 19, batPct, this.lowBattery);
    this.batteryLabel.string = this.lowBattery
      ? `低电 ${Math.round(batPct * 100)}%`
      : `电量 ${Math.round(batPct * 100)}%`;
    drawProgressBar(
      this.batteryFillG,
      Math.round(tlw * 0.43),
      7,
      batPct,
      this.lowBattery ? UI_COLORS.red : UI_COLORS.green
    );

    const dmgPct = Math.max(0, Math.min(1, save.carDamage / 100));
    const highDmg = save.carDamage >= 80;
    drawWrenchIcon(this.damageIconG, 15, highDmg);
    this.damageLabel.string =
      save.carDamage >= 100 ? '损坏需修' : `车损 ${save.carDamage}%`;
    this.damageLabel.color = hexColor(highDmg ? UI_COLORS.red : UI_COLORS.textSecondary);
    drawProgressBar(
      this.damageFillG,
      Math.round(tlw * 0.36),
      7,
      dmgPct,
      highDmg ? UI_COLORS.red : save.carDamage > 40 ? UI_COLORS.gold : '#607D8B'
    );
  }

  private showToast(message: string, isError = false): void {
    this.toastLabel.string = message;
    this.toastLabel.color = hexColor(isError ? UI_COLORS.redBorder : '#FFF59D');
    drawStyledPanel(this.toastBox, {
      fillHex: isError ? '#3A1418' : '#182430',
      alpha: 242,
      radius: 14,
      strokeHex: isError ? UI_COLORS.red : UI_COLORS.gold,
      strokeWidth: 1.8,
    });
    this.toastBox.active = true;
    this.toastTimer = 3.0;
  }

  update(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastBox.active = false;
    }
    if (this.pedBubbleTimer > 0) {
      this.pedBubbleTimer -= dt;
      if (this.pedBubbleTimer <= 0) this.pedBubbleBox.active = false;
    }

    if (this.lowBattery) {
      this.blinkAcc += dt * 6;
      this.batteryLabel.color = hexColor(Math.sin(this.blinkAcc) > 0 ? UI_COLORS.red : '#FFFFFF');
    } else {
      this.batteryLabel.color = hexColor(UI_COLORS.textPrimary);
    }

    if (this.viewMode === 'first' && this.carCtrl && this.navMgr) {
      this.cockpit.tick(
        dt,
        this.carCtrl,
        this.navMgr,
        this.playerX,
        this.playerZ,
        this.playerYawDeg,
        this.hasNavTarget,
        this.targetX,
        this.targetZ,
        this.targetKind
      );
    } else {
      this.drawMinimap();
    }
    this.updateApproachSignalAid();
    this.updateWorldFloatingLabels();
  }

  private updateWorldFloatingLabels(): void {
    const cam = this.mainCam;
    const nav = this.navMgr;
    if (!cam || !nav || !this.worldLabelsLayer) return;

    cam.node.getWorldPosition(this.tmpCamPos);
    const camFwd = cam.node.forward;
    const activeTarget = nav.getActiveTargetInfo();
    const hudUi = this.worldLabelsLayer.getComponent(UITransform)!;
    const maxX = hudUi.width * 0.5 - 92;
    const maxY = hudUi.height * 0.5 - 48;

    let slot = 0;
    const assignTag = (wx: number, wy: number, wz: number, text: string, strokeHex: string, fillHex: string) => {
      if (slot >= this.worldTagPool.length) return;
      this.tmpWorldPos.set(wx, wy, wz);
      Vec3.subtract(this.tmpDiff, this.tmpWorldPos, this.tmpCamPos);
      const fwdDist = Vec3.dot(this.tmpDiff, camFwd);
      if (fwdDist < 2.0 || fwdDist > 85) return;

      cam.convertToUINode(this.tmpWorldPos, this.worldLabelsLayer, this.tmpScreenPos);
      if (Math.abs(this.tmpScreenPos.x) > maxX || Math.abs(this.tmpScreenPos.y) > maxY) {
        return;
      }

      const item = this.worldTagPool[slot++];
      item.node.active = true;
      item.node.setPosition(this.tmpScreenPos.x, this.tmpScreenPos.y, 0);
      item.label.string = text;
      const key = `${strokeHex}_${fillHex}`;
      if (item.lastKey !== key) {
        item.lastKey = key;
        drawStyledPanel(item.bg, {
          fillHex,
          alpha: 232,
          radius: 11,
          strokeHex,
          strokeWidth: 1.6,
          shadowOffsetY: 2,
        });
      }
    };

    // 1. 当前激活的接客 / 送达光柱悬浮标识
    if (activeTarget && (activeTarget.kind === 'pickup' || activeTarget.kind === 'dropoff')) {
      const isPickup = activeTarget.kind === 'pickup';
      const dist = Math.round(Math.hypot(activeTarget.poi.x - this.playerX, activeTarget.poi.z - this.playerZ));
      assignTag(
        activeTarget.poi.x,
        6.2,
        activeTarget.poi.z,
        `${isPickup ? '上车点' : '送达点'} · ${dist}m`,
        isPickup ? UI_COLORS.green : UI_COLORS.gold,
        isPickup ? '#0B2D1B' : '#332506'
      );
    }

    // 2. 路边功能站点与打卡地标悬浮标识
    const isTour = OrderMgr.currentOrder?.passenger.pluginType === 'TourRule';
    const pois = nav.getActivePois();
    for (let i = 0; i < pois.length && slot < this.worldTagPool.length; i++) {
      const poi = pois[i];
      if (poi.type === 'passenger') continue;
      if (poi.type === 'charge') {
        assignTag(poi.x, 3.6, poi.z, '充电站 · 补电', UI_COLORS.green, '#0B2D1B');
      } else if (poi.type === 'wash') {
        assignTag(poi.x, 3.8, poi.z, '洗车点 · ¥30', UI_COLORS.cyanBright, '#0B2536');
      } else if (poi.type === 'repair') {
        assignTag(poi.x, 4.0, poi.z, '修车点 · ¥40', '#FFAB40', '#33200B');
      } else if (poi.type === 'landmark') {
        assignTag(
          poi.x,
          4.0,
          poi.z,
          isTour ? `观光地标(+¥5)` : `地标：${poi.name}`,
          '#FF80AB',
          '#331022'
        );
      }
    }

    for (let i = slot; i < this.worldTagPool.length; i++) {
      this.worldTagPool[i].node.active = false;
    }
  }

  private updateApproachSignalAid(): void {
    const graph = this.navMgr?.roadGraph;
    const traffic = this.navMgr?.trafficMgr;
    if (!graph || !traffic) {
      this.signalBox.active = false;
      return;
    }

    const rad = (this.playerYawDeg * Math.PI) / 180;
    const fwdX = -Math.sin(rad);
    const fwdZ = -Math.cos(rad);
    const axis: 'NS' | 'EW' = Math.abs(fwdZ) >= Math.abs(fwdX) ? 'NS' : 'EW';
    const laneMaxSide = graph.roadWidth * 0.65;

    let bestDist = Infinity;
    for (const node of graph.nodes.values()) {
      const dx = node.x - this.playerX;
      const dz = node.z - this.playerZ;
      const proj = dx * fwdX + dz * fwdZ;
      const perp = Math.abs(dx * -fwdZ + dz * fwdX);
      if (proj >= 8.5 && proj <= 54 && perp <= laneMaxSide && proj < bestDist) {
        bestDist = proj;
      }
    }

    if (!Number.isFinite(bestDist)) {
      this.signalBox.active = false;
      this.lastSignalVisualKey = '';
      return;
    }

    this.signalBox.active = true;
    const info = traffic.getAxisSignalInfo(axis);
    const stopDist = Math.max(1, Math.round(bestDist - graph.roadWidth * 0.5 - 1.5));
    this.signalTitleLabel.string = `前方路口 · ${stopDist}m`;
    this.signalStateLabel.string =
      info.state === 'red'
        ? `红灯禁行 ${info.remainingSec}s`
        : info.state === 'yellow'
          ? `黄灯减速 ${info.remainingSec}s`
          : `绿灯通行 ${info.remainingSec}s`;

    const stateHex =
      info.state === 'red' ? '#FF5252' : info.state === 'yellow' ? '#FFD600' : '#00E676';
    this.signalStateLabel.color = hexColor(stateHex);

    if (this.lastSignalVisualKey !== info.state) {
      this.lastSignalVisualKey = info.state;
      drawStyledPanel(this.signalBox, {
        fillHex: info.state === 'red' ? '#331218' : UI_COLORS.bgPanel,
        alpha: 240,
        radius: 12,
        strokeHex: stateHex,
        strokeWidth: info.state === 'red' ? 2.2 : 1.6,
      });

      const g = this.signalBulbsG;
      g.clear();
      const xs = [-20, 0, 20];
      const colors: Array<{ key: 'red' | 'yellow' | 'green'; on: string; off: string }> = [
        { key: 'red', on: '#FF1744', off: '#4A1216' },
        { key: 'yellow', on: '#FFD600', off: '#4A3D08' },
        { key: 'green', on: '#00E676', off: '#0D3B22' },
      ];
      colors.forEach((c, i) => {
        const active = info.state === c.key;
        g.fillColor = hexColor(active ? c.on : c.off, 255);
        g.circle(xs[i], 0, active ? 9 : 7);
        g.fill();
        if (active) {
          g.strokeColor = hexColor('#FFFFFF', 220);
          g.lineWidth = 1.4;
          g.circle(xs[i], 0, 9);
          g.stroke();
        }
      });
    }
  }

  private drawMinimap(): void {
    const g = this.minimapGraphics;
    if (!g || !this.navMgr || !this.navMgr.roadGraph) return;
    const bound = Math.max(60, this.navMgr.getCityHalfBound());
    const halfMap = this.minimapSize * 0.46;
    const scale = halfMap / bound;

    g.clear();

    // 1. 城市街区与中央公园底色
    g.fillColor = hexColor('#102233', 220);
    g.roundRect(-halfMap, -halfMap, halfMap * 2, halfMap * 2, 6);
    g.fill();

    // 2. 绘制实际道路网格（RoadGraph 边线）
    const graph = this.navMgr.roadGraph;
    g.strokeColor = hexColor('#3E5871', 235);
    g.lineWidth = 4.5;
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

    // 3. 标注服务站点（充电=绿、洗车=蓝、修车=橙）
    for (const poi of this.navMgr.getActivePois()) {
      if (poi.type === 'charge' || poi.type === 'wash' || poi.type === 'repair') {
        const hex = poi.type === 'charge' ? UI_COLORS.green : poi.type === 'wash' ? UI_COLORS.cyanBright : '#FFAB40';
        g.fillColor = hexColor(hex, 230);
        g.circle(poi.x * scale, -poi.z * scale, 2.8);
        g.fill();
      }
    }

    // 4. 目标光柱点与脉冲圈
    if (this.hasNavTarget) {
      const tx = this.targetX * scale;
      const ty = -this.targetZ * scale;
      const tHex = this.targetKind === 'pickup' ? UI_COLORS.green : this.targetKind === 'dropoff' ? UI_COLORS.gold : UI_COLORS.cyanBright;
      const pulse = 5 + ((Date.now() % 900) / 900) * 5;
      g.strokeColor = hexColor(tHex, 180);
      g.lineWidth = 1.6;
      g.circle(tx, ty, pulse);
      g.stroke();
      g.fillColor = hexColor(tHex, 255);
      g.circle(tx, ty, 4.5);
      g.fill();
    }

    // 5. 玩家方向三角箭头（随车头朝向旋转）
    const px = this.playerX * scale;
    const py = -this.playerZ * scale;
    const rad = (this.playerYawDeg * Math.PI) / 180;
    // 世界坐标车头前向为 (-sin(rad), -cos(rad))，映射到小地图 Y=-Z 即 (-sin(rad), +cos(rad))
    const fx = -Math.sin(rad);
    const fy = Math.cos(rad);
    const rx = fy;
    const ry = -fx;

    g.fillColor = hexColor('#FFFFFF', 255);
    g.moveTo(px + fx * 7.5, py + fy * 7.5);
    g.lineTo(px - fx * 4.5 + rx * 4.8, py - fy * 4.5 + ry * 4.8);
    g.lineTo(px - fx * 4.5 - rx * 4.8, py - fy * 4.5 - ry * 4.8);
    g.close();
    g.fill();

    g.fillColor = hexColor(UI_COLORS.cyanBright, 255);
    g.moveTo(px + fx * 6, py + fy * 6);
    g.lineTo(px - fx * 3.5 + rx * 3.6, py - fy * 3.5 + ry * 3.6);
    g.lineTo(px - fx * 3.5 - rx * 3.6, py - fy * 3.5 - ry * 3.6);
    g.close();
    g.fill();

    void Color;
  }
}
