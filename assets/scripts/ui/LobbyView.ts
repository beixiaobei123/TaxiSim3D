import { BlockInputEvents, Graphics, Label, Node, Tween, UITransform, Vec3, tween } from 'cc';
import { AudioMgr } from '../core/AudioMgr';
import { EventMgr } from '../core/EventMgr';
import { ConfigMgr } from '../data/ConfigMgr';
import { SaveMgr } from '../data/SaveMgr';
import { TutorialMgr } from '../data/TutorialMgr';
import { OrderMgr } from '../gameplay/OrderMgr';
import {
  addFullStretchWidget,
  createBadge,
  createCenteredNode,
  createLabelNode,
  createUINode,
  drawProgressBar,
  drawStyledPanel,
  getDesignScreenSize,
  hexColor,
  makeButton,
} from './UIHelper';
import {
  drawBatteryIcon,
  drawCarSilhouette,
  drawCoinIcon,
  drawSunMoonIcon,
  drawWrenchIcon,
} from './UIIcons';
import { UI_COLORS } from './UITheme';

/**
 * 首页出车大厅（浮于实时 3D 城市场景之上）：
 * 提供完整的「进入驾驶 / 车库升级 / 每日账单 / 设置」完整页面入口与当前资产/攒车进度展示
 */
export class LobbyView {
  public readonly root: Node;

  private dayLabel!: Label;
  private dayIcon!: Graphics;
  private coinsLabel!: Label;
  private carNameLabel!: Label;
  private carTierBadge!: Label;
  private carPreviewG!: Graphics;
  private carStatsLabel!: Label;
  private batteryTextLabel!: Label;
  private batteryBarG!: Graphics;
  private batteryIconG!: Graphics;
  private damageTextLabel!: Label;
  private damageBarG!: Graphics;
  private damageIconG!: Graphics;
  private goalTitleLabel!: Label;
  private goalProgressG!: Graphics;
  private goalDetailLabel!: Label;
  private startBtnNode!: Node;
  private startBtnLabel!: Label;
  private pulseTween: Tween<Node> | null = null;

  constructor(
    parent: Node,
    private readonly onStartDriving: () => void,
    private readonly onOpenGarage: () => void,
    private readonly onOpenBill: () => void,
    private readonly onOpenSettings: () => void
  ) {
    const { width, height } = getDesignScreenSize();
    this.root = createUINode('LobbyView', parent, width, height);
    addFullStretchWidget(this.root);
    this.root.addComponent(BlockInputEvents);

    // 柔和半透明渐层遮罩，保留 3D 城市透视感
    const scrim = this.root.addComponent(Graphics);
    scrim.fillColor = hexColor('#060D16', 145);
    scrim.rect(-width, -height, width * 2, height * 2);
    scrim.fill();

    this.buildLayout();
  }

  private buildLayout(): void {
    const container = createCenteredNode('LobbyContainer', this.root, 88, 84);
    const cUi = container.getComponent(UITransform)!;
    const cw = cUi.width;
    const ch = cUi.height;

    // 1. 顶部栏：品牌标题 + 时段 + 金币
    const topBar = createUINode('LobbyTopBar', container, cw, 64);
    topBar.setPosition(0, ch * 0.5 - 32, 0);
    drawStyledPanel(topBar, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 235,
      radius: 16,
      strokeHex: UI_COLORS.borderSubtle,
      accentTopHex: UI_COLORS.gold,
    });

    const titleBadge = createBadge('BrandTag', topBar, 'TAXI SIM 3D', 112, 28, UI_COLORS.gold, '#102027', 12);
    titleBadge.node.setPosition(-cw * 0.5 + 72, 0, 0);

    const title = createLabelNode('GameTitle', topBar, '微缩星城 · 模拟网约车', 24, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
      width: 340,
      height: 38,
      bold: true,
    });
    title.node.setPosition(-cw * 0.5 + 310, 0, 0);

    // 右侧时段与金币胶囊
    const dayPill = createUINode('DayPill', topBar, 190, 38);
    dayPill.setPosition(cw * 0.5 - 310, 0, 0);
    drawStyledPanel(dayPill, { fillHex: UI_COLORS.bgCard, alpha: 240, radius: 19, strokeHex: UI_COLORS.borderSubtle, shadowOffsetY: 0 });
    const dayIconNode = createUINode('DayIcon', dayPill, 22, 22);
    dayIconNode.setPosition(-72, 0, 0);
    this.dayIcon = dayIconNode.addComponent(Graphics);
    this.dayLabel = createLabelNode('DayText', dayPill, '第 1 天 · 0/8 单', 14, UI_COLORS.cyanSoft, Label.HorizontalAlign.LEFT, {
      width: 140,
      height: 26,
      bold: true,
    });
    this.dayLabel.node.setPosition(14, 0, 0);

    const coinPill = createUINode('CoinPill', topBar, 170, 38);
    coinPill.setPosition(cw * 0.5 - 108, 0, 0);
    drawStyledPanel(coinPill, { fillHex: UI_COLORS.bgCard, alpha: 240, radius: 19, strokeHex: UI_COLORS.goldDeep, shadowOffsetY: 0 });
    const coinIconNode = createUINode('CoinIcon', coinPill, 24, 24);
    coinIconNode.setPosition(-64, 0, 0);
    drawCoinIcon(coinIconNode.addComponent(Graphics), 11);
    this.coinsLabel = createLabelNode('Coins', coinPill, '¥ 0', 18, UI_COLORS.gold, Label.HorizontalAlign.LEFT, {
      width: 112,
      height: 28,
      bold: true,
    });
    this.coinsLabel.node.setPosition(16, 0, 0);

    // 2. 左侧主展示卡：当前车辆 + 状态仪表 + 下一辆车攒车目标
    const leftW = Math.round(cw * 0.56);
    const bodyH = ch - 84;
    const leftCard = createUINode('VehicleShowcaseCard', container, leftW, bodyH);
    leftCard.setPosition(-cw * 0.5 + leftW * 0.5, -40, 0);
    drawStyledPanel(leftCard, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 235,
      radius: 18,
      strokeHex: UI_COLORS.cyan,
      strokeWidth: 1.8,
      accentTopHex: UI_COLORS.cyanBright,
    });

    const carHeader = createLabelNode('ShowcaseLabel', leftCard, '当前执勤座驾', 14, UI_COLORS.cyanBright, Label.HorizontalAlign.LEFT, {
      width: leftW - 44,
      height: 24,
      bold: true,
    });
    carHeader.node.setPosition(0, bodyH * 0.5 - 30, 0);

    this.carNameLabel = createLabelNode('CarName', leftCard, 'T1 小电豆', 26, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
      width: leftW - 150,
      height: 36,
      bold: true,
    });
    this.carNameLabel.node.setPosition(-45, bodyH * 0.5 - 64, 0);

    const tierObj = createBadge('TierBadge', leftCard, 'T1 新手车', 92, 26, '#1565C0', '#FFFFFF', 12, UI_COLORS.cyanBright);
    tierObj.node.setPosition(leftW * 0.5 - 68, bodyH * 0.5 - 64, 0);
    this.carTierBadge = tierObj.label;

    // 车辆矢量展示区
    const stage = createUINode('CarStage', leftCard, leftW - 40, 128);
    stage.setPosition(0, bodyH * 0.5 - 154, 0);
    drawStyledPanel(stage, { fillHex: UI_COLORS.bgCard, alpha: 225, radius: 14, strokeHex: UI_COLORS.borderSubtle, shadowOffsetY: 0 });

    const carDraw = createUINode('CarArt', stage, 200, 92);
    carDraw.setPosition(-leftW * 0.2, 4, 0);
    this.carPreviewG = carDraw.addComponent(Graphics);

    this.carStatsLabel = createLabelNode('CarStats', stage, '', 14, UI_COLORS.textSecondary, Label.HorizontalAlign.LEFT, {
      width: Math.round(leftW * 0.44),
      height: 100,
    });
    this.carStatsLabel.node.setPosition(leftW * 0.22, 0, 0);

    // 电量与车损双仪表条
    const metricsY = -36;
    const halfCardW = Math.round((leftW - 56) * 0.5);

    const batBox = createUINode('BatteryBox', leftCard, halfCardW, 74);
    batBox.setPosition(-halfCardW * 0.5 - 8, metricsY, 0);
    drawStyledPanel(batBox, { fillHex: UI_COLORS.bgCard, alpha: 215, radius: 12, strokeHex: UI_COLORS.borderSubtle, shadowOffsetY: 0 });
    const batIconNode = createUINode('BatIcon', batBox, 22, 26);
    batIconNode.setPosition(-halfCardW * 0.5 + 24, 12, 0);
    this.batteryIconG = batIconNode.addComponent(Graphics);
    this.batteryTextLabel = createLabelNode('BatTxt', batBox, '电量 100%', 14, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
      width: halfCardW - 54,
      height: 24,
      bold: true,
    });
    this.batteryTextLabel.node.setPosition(18, 12, 0);
    const batBarNode = createUINode('BatBar', batBox, halfCardW - 28, 10);
    batBarNode.setPosition(0, -16, 0);
    this.batteryBarG = batBarNode.addComponent(Graphics);

    const dmgBox = createUINode('DamageBox', leftCard, halfCardW, 74);
    dmgBox.setPosition(halfCardW * 0.5 + 8, metricsY, 0);
    drawStyledPanel(dmgBox, { fillHex: UI_COLORS.bgCard, alpha: 215, radius: 12, strokeHex: UI_COLORS.borderSubtle, shadowOffsetY: 0 });
    const dmgIconNode = createUINode('DmgIcon', dmgBox, 22, 22);
    dmgIconNode.setPosition(-halfCardW * 0.5 + 24, 12, 0);
    this.damageIconG = dmgIconNode.addComponent(Graphics);
    this.damageTextLabel = createLabelNode('DmgTxt', dmgBox, '车损 0%', 14, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
      width: halfCardW - 54,
      height: 24,
      bold: true,
    });
    this.damageTextLabel.node.setPosition(18, 12, 0);
    const dmgBarNode = createUINode('DmgBar', dmgBox, halfCardW - 28, 10);
    dmgBarNode.setPosition(0, -16, 0);
    this.damageBarG = dmgBarNode.addComponent(Graphics);

    // 攒车目标进度条区
    const goalBox = createUINode('GoalBox', leftCard, leftW - 40, 88);
    goalBox.setPosition(0, -bodyH * 0.5 + 62, 0);
    drawStyledPanel(goalBox, { fillHex: UI_COLORS.bgCard, alpha: 225, radius: 14, strokeHex: UI_COLORS.goldDeep, shadowOffsetY: 0 });

    this.goalTitleLabel = createLabelNode('GoalTitle', goalBox, '下一辆目标座驾', 15, UI_COLORS.gold, Label.HorizontalAlign.LEFT, {
      width: leftW - 72,
      height: 24,
      bold: true,
    });
    this.goalTitleLabel.node.setPosition(0, 22, 0);

    const goalBarNode = createUINode('GoalBar', goalBox, leftW - 72, 12);
    goalBarNode.setPosition(0, -2, 0);
    this.goalProgressG = goalBarNode.addComponent(Graphics);

    this.goalDetailLabel = createLabelNode('GoalDetail', goalBox, '', 13, UI_COLORS.textSecondary, Label.HorizontalAlign.LEFT, {
      width: leftW - 72,
      height: 22,
    });
    this.goalDetailLabel.node.setPosition(0, -24, 0);

    // 3. 右侧出车操作栈
    const rightW = cw - leftW - 18;
    const rightCol = createUINode('LobbyActions', container, rightW, bodyH);
    rightCol.setPosition(cw * 0.5 - rightW * 0.5, -40, 0);
    drawStyledPanel(rightCol, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 235,
      radius: 18,
      strokeHex: UI_COLORS.borderSubtle,
    });

    const motto = createLabelNode('Motto', rightCol, '听单 · 接客 · 整活 · 逆袭换豪车', 15, UI_COLORS.cyanSoft, Label.HorizontalAlign.CENTER, {
      width: rightW - 36,
      height: 28,
      bold: true,
    });
    motto.node.setPosition(0, bodyH * 0.5 - 38, 0);

    // 主 CTA：开始接单 / 继续出车
    this.startBtnNode = createUINode('Btn_StartDrive', rightCol, rightW - 44, 96);
    this.startBtnNode.setPosition(0, bodyH * 0.5 - 116, 0);
    const startRes = makeButton(
      this.startBtnNode,
      UI_COLORS.greenBtn,
      '出车接单',
      26,
      () => {
        AudioMgr.playSfx('accept');
        this.hide();
        this.onStartDriving();
      },
      UI_COLORS.greenBorder,
      { radius: 18, outlineHex: '#0A2912' }
    );
    this.startBtnLabel = startRes.label;

    const subActions: Array<{ text: string; color: string; stroke: string; y: number; fn: () => void }> = [
      {
        text: '车库与单车升级',
        color: '#1565C0',
        stroke: UI_COLORS.cyanBright,
        y: -12,
        fn: () => {
          AudioMgr.playSfx('click');
          this.onOpenGarage();
        },
      },
      {
        text: '查看今日收车账单',
        color: '#283593',
        stroke: '#7986CB',
        y: -86,
        fn: () => {
          AudioMgr.playSfx('click');
          this.onOpenBill();
        },
      },
      {
        text: '驾驶手感与音频设置',
        color: '#263238',
        stroke: '#78909C',
        y: -160,
        fn: () => {
          AudioMgr.playSfx('click');
          this.onOpenSettings();
        },
      },
    ];

    for (const act of subActions) {
      const btn = createUINode(`LobbyBtn_${act.text}`, rightCol, rightW - 44, 60);
      btn.setPosition(0, act.y, 0);
      makeButton(btn, act.color, act.text, 18, act.fn, act.stroke, { radius: 14 });
    }
  }

  show(): void {
    this.root.active = true;
    this.refresh();
    OrderMgr.setOfferTickPaused(true);

    if (this.pulseTween) {
      this.pulseTween.stop();
    }
    this.startBtnNode.setScale(1, 1, 1);
    this.pulseTween = tween(this.startBtnNode)
      .repeatForever(
        tween(this.startBtnNode)
          .to(0.85, { scale: new Vec3(1.03, 1.03, 1) })
          .to(0.85, { scale: new Vec3(1, 1, 1) })
      )
      .start();
  }

  hide(): void {
    if (this.pulseTween) {
      this.pulseTween.stop();
      this.pulseTween = null;
    }
    this.root.active = false;
  }

  refresh(): void {
    if (!ConfigMgr.isLoaded) return;
    const save = SaveMgr.data;
    const car = ConfigMgr.getCar(save.currentCarId);
    const econ = ConfigMgr.all.economy;
    const perDay = econ.dayCycle.ordersPerDay;
    const isNight = OrderMgr.isNightTime;

    this.coinsLabel.string = `¥ ${save.coins}`;
    this.dayLabel.string = `第 ${save.dailyProgress.dayIndex} 天 · ${save.dailyProgress.ordersCompletedToday}/${perDay}单`;
    drawSunMoonIcon(this.dayIcon, 9, isNight);

    this.carNameLabel.string = car.name;
    this.carTierBadge.string = `${car.tier} 座驾`;
    drawCarSilhouette(this.carPreviewG, 180, 78, car.bodyColor, car.tier);
    const upg = SaveMgr.getCarUpgrades(car.id);
    this.carStatsLabel.string =
      `极速 ${car.maxSpeed} m/s  |  日租 ¥${car.dailyRent}\n` +
      `车费倍率 x${car.fareMultiplier.toFixed(2)}  |  完成 ${save.totalOrders} 单\n` +
      `改装：动力Lv.${upg.power} · 减震Lv.${upg.suspension} · 内饰Lv.${upg.interior}`;

    const batPct = Math.max(0, Math.min(1, save.battery / car.batteryCapacity));
    const lowBat = batPct < 0.2;
    drawBatteryIcon(this.batteryIconG, 16, 22, batPct, lowBat);
    this.batteryTextLabel.string = `电量 ${Math.round(batPct * 100)}% (${save.battery}/${car.batteryCapacity})`;
    drawProgressBar(this.batteryBarG, 240, 10, batPct, lowBat ? UI_COLORS.red : UI_COLORS.green);

    const dmgPct = Math.max(0, Math.min(1, save.carDamage / 100));
    const highDmg = save.carDamage >= 80;
    drawWrenchIcon(this.damageIconG, 18, highDmg);
    this.damageTextLabel.string =
      save.carDamage >= 100 ? '车损 100% (极速-30%)' : `车损 ${save.carDamage}% (${save.carDamage === 0 ? '完好' : '可维修'})`;
    drawProgressBar(this.damageBarG, 240, 10, dmgPct, highDmg ? UI_COLORS.red : save.carDamage > 40 ? UI_COLORS.gold : '#607D8B');

    // 下一辆未拥有车辆进度
    const nextCar =
      ConfigMgr.all.cars.cars.find((c) => save.ownedCars.indexOf(c.id) < 0 && c.price > 0) ?? null;
    if (nextCar) {
      const ratio = Math.min(1, save.coins / nextCar.price);
      const lack = Math.max(0, nextCar.price - save.coins);
      this.goalTitleLabel.string = `攒车目标：${nextCar.tier} ${nextCar.name}（¥${nextCar.price}）`;
      drawProgressBar(this.goalProgressG, 520, 12, ratio, ratio >= 1 ? UI_COLORS.green : UI_COLORS.gold);
      this.goalDetailLabel.string =
        lack === 0
          ? `金币已达标！可前往车库直接提车`
          : `当前 ¥${save.coins} / ¥${nextCar.price}（还差 ¥${lack}）`;
    } else {
      this.goalTitleLabel.string = '车库全收集达成！';
      drawProgressBar(this.goalProgressG, 520, 12, 1, UI_COLORS.green);
      this.goalDetailLabel.string = '已拥有全部首发车型，尽情接单冲刺日收入吧！';
    }

    if (!TutorialMgr.isCompleted) {
      this.startBtnLabel.string = '开始新手接单';
    } else {
      this.startBtnLabel.string = OrderMgr.orderState === 'IDLE' ? '出车接单' : '回到驾驶';
    }
    void EventMgr;
  }
}
