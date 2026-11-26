import { Graphics, Label, Node, UITransform } from 'cc';
import { AudioMgr } from '../core/AudioMgr';
import { EventMgr } from '../core/EventMgr';
import { ConfigMgr } from '../data/ConfigMgr';
import type { CarConfigItem, DailyBillSummary, UpgradeLineId } from '../data/ConfigTypes';
import { SaveMgr } from '../data/SaveMgr';
import { TutorialMgr } from '../data/TutorialMgr';
import { OrderMgr } from '../gameplay/OrderMgr';
import { PlatformMgr } from '../platform/PlatformMgr';
import {
  createBadge,
  createLabelNode,
  createModalContainer,
  createUINode,
  drawProgressBar,
  drawStyledPanel,
  hexColor,
  makeButton,
} from './UIHelper';
import { drawCarSilhouette, drawCoinIcon } from './UIIcons';
import { UI_COLORS } from './UITheme';

/**
 * 车库商店、每日账单、设置与暂停弹窗视图构建器
 */
export class GarageBillSettingsViews {
  // 车库
  public garageRoot!: Node;
  private garageCard!: Node;
  private garageCoinsLabel!: Label;
  private garageLeftRoot!: Node;
  private garageRightRoot!: Node;
  private selectedPreviewCarId: string | null = null;

  // 每日账单
  public billRoot!: Node;
  private billCard!: Node;
  private billContent!: Node;
  private latestBill: DailyBillSummary | null = null;

  // 设置
  public settingsRoot!: Node;
  private settingsCard!: Node;
  private settingsContent!: Node;
  private isFirstPersonView = false;

  constructor(
    parent: Node,
    private readonly onCloseAny: () => void,
    private readonly onReturnLobby: () => void
  ) {
    this.buildGarage(parent);
    this.buildBill(parent);
    this.buildSettings(parent);
  }

  // =========================================================================
  // 1. 车库与单车升级页
  // =========================================================================
  private buildGarage(parent: Node): void {
    const { root, card } = createModalContainer('Popup_Garage', parent, 88, 84, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 248,
      radius: 20,
      strokeHex: UI_COLORS.cyan,
      strokeWidth: 2,
      accentTopHex: UI_COLORS.cyanBright,
    });
    this.garageRoot = root;
    this.garageCard = card;

    const cUi = card.getComponent(UITransform)!;
    const cw = cUi.width;
    const ch = cUi.height;

    const title = createLabelNode('Title', card, '车库与单车改装（升级单车独立生效）', 22, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
      width: 460,
      height: 36,
      bold: true,
    });
    title.node.setPosition(-cw * 0.5 + 255, ch * 0.5 - 36, 0);

    const coinPill = createUINode('CoinPill', card, 170, 36);
    coinPill.setPosition(cw * 0.5 - 235, ch * 0.5 - 36, 0);
    drawStyledPanel(coinPill, { fillHex: UI_COLORS.bgCard, alpha: 245, radius: 18, strokeHex: UI_COLORS.goldDeep, shadowOffsetY: 0 });
    const coinIcon = createUINode('CoinIcon', coinPill, 22, 22);
    coinIcon.setPosition(-64, 0, 0);
    drawCoinIcon(coinIcon.addComponent(Graphics), 10);
    this.garageCoinsLabel = createLabelNode('Coins', coinPill, '¥ 0', 17, UI_COLORS.gold, Label.HorizontalAlign.LEFT, {
      width: 112,
      height: 26,
      bold: true,
    });
    this.garageCoinsLabel.node.setPosition(16, 0, 0);

    const closeBtn = createUINode('Btn_Close', card, 110, 38);
    closeBtn.setPosition(cw * 0.5 - 78, ch * 0.5 - 36, 0);
    makeButton(closeBtn, UI_COLORS.redBtn, '关闭', 15, () => {
      AudioMgr.playSfx('click');
      this.garageRoot.active = false;
      TutorialMgr.onGarageOpenedOrContinue();
      this.onCloseAny();
    }, UI_COLORS.redBorder, { radius: 12 });

    this.garageLeftRoot = createUINode('GarageLeft', card);
    this.garageRightRoot = createUINode('GarageRight', card);
    this.garageRoot.active = false;
  }

  public showGarage(): void {
    this.selectedPreviewCarId = SaveMgr.data.currentCarId;
    this.refreshGarage();
    if (this.garageRoot.parent) {
      this.garageRoot.setSiblingIndex(this.garageRoot.parent.children.length - 1);
    }
    this.garageRoot.active = true;
  }

  public refreshGarage(): void {
    const save = SaveMgr.data;
    const cars = ConfigMgr.all.cars.cars;
    const cUi = this.garageCard.getComponent(UITransform)!;
    const cw = cUi.width;
    const ch = cUi.height;

    this.garageCoinsLabel.string = `¥ ${save.coins}`;
    this.garageLeftRoot.destroyAllChildren();
    this.garageRightRoot.destroyAllChildren();

    if (!this.selectedPreviewCarId) {
      this.selectedPreviewCarId = save.currentCarId;
    }
    const previewCar = ConfigMgr.getCar(this.selectedPreviewCarId);

    // 左侧：2列4行 8 辆首发车型阶梯
    const leftAreaW = Math.round(cw * 0.55);
    const cardW = Math.floor((leftAreaW - 36) / 2);
    const cardH = Math.floor((ch - 108) / 4) - 8;

    cars.forEach((car, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = -cw * 0.5 + 24 + cardW * 0.5 + col * (cardW + 12);
      const y = ch * 0.5 - 78 - cardH * 0.5 - row * (cardH + 8);

      const owned = save.ownedCars.indexOf(car.id) >= 0;
      const equipped = save.currentCarId === car.id;
      const selected = previewCar.id === car.id;

      const item = createUINode(`CarCard_${car.id}`, this.garageLeftRoot, cardW, cardH);
      item.setPosition(x, y, 0);

      const stroke = selected ? UI_COLORS.gold : equipped ? UI_COLORS.green : owned ? UI_COLORS.cyan : UI_COLORS.borderSubtle;
      makeButton(item, equipped ? '#133322' : selected ? '#1D354E' : UI_COLORS.bgCard, '', 13, () => {
        AudioMgr.playSfx('click');
        this.selectedPreviewCarId = car.id;
        if (owned && !equipped) {
          OrderMgr.buyOrSelectCar(car.id);
        }
        this.refreshGarage();
      }, stroke, { radius: 12 });

      // 微型车身轮廓
      const miniCar = createUINode('MiniCar', item, 74, 34);
      miniCar.setPosition(-cardW * 0.5 + 46, 12, 0);
      drawCarSilhouette(miniCar.addComponent(Graphics), 66, 30, car.bodyColor, car.tier);

      const tierColor = car.tier === 'T1' ? '#29B6F6' : car.tier === 'T2' ? '#66BB6A' : car.tier === 'T3' ? '#AB47BC' : '#FFA000';
      const tierBadge = createBadge('Tier', item, car.tier, 36, 20, tierColor, '#102027', 11);
      tierBadge.node.setPosition(-cardW * 0.5 + 26, -cardH * 0.5 + 18, 0);

      const nameLbl = createLabelNode('Name', item, car.name, 14, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
        width: cardW - 96,
        height: 22,
        bold: true,
      });
      nameLbl.node.setPosition(38, 18, 0);

      const statLbl = createLabelNode('Stat', item, `极速${car.maxSpeed} · 倍率x${car.fareMultiplier}`, 11, UI_COLORS.textSecondary, Label.HorizontalAlign.LEFT, {
        width: cardW - 96,
        height: 18,
      });
      statLbl.node.setPosition(38, -2, 0);

      const statusTxt = equipped ? '驾驶中' : owned ? '已拥有 · 换乘' : `¥${car.price}`;
      const statusHex = equipped ? UI_COLORS.green : owned ? UI_COLORS.cyanBright : save.coins >= car.price ? UI_COLORS.gold : UI_COLORS.redBorder;
      const statusLbl = createLabelNode('Status', item, statusTxt, 12, statusHex, Label.HorizontalAlign.RIGHT, {
        width: cardW - 60,
        height: 20,
        bold: true,
      });
      statusLbl.node.setPosition(18, -cardH * 0.5 + 18, 0);
    });

    // 右侧上方：选中车辆详情卡（含未解锁条件与购买/出战 CTA）
    const rightW = Math.round(cw * 0.41);
    const rightX = cw * 0.5 - rightW * 0.5 - 22;
    const topH = Math.round((ch - 96) * 0.44);
    const previewCard = createUINode('CarPreviewCard', this.garageRightRoot, rightW, topH);
    previewCard.setPosition(rightX, ch * 0.5 - 74 - topH * 0.5, 0);
    drawStyledPanel(previewCard, {
      fillHex: UI_COLORS.bgCard,
      alpha: 238,
      radius: 14,
      strokeHex: UI_COLORS.cyanBright,
      strokeWidth: 1.5,
      shadowOffsetY: 0,
    });

    const pOwned = save.ownedCars.indexOf(previewCar.id) >= 0;
    const pEquipped = save.currentCarId === previewCar.id;

    const pTitle = createLabelNode('PTitle', previewCard, `${previewCar.tier} · ${previewCar.name}`, 18, UI_COLORS.gold, Label.HorizontalAlign.LEFT, {
      width: rightW - 28,
      height: 26,
      bold: true,
    });
    pTitle.node.setPosition(0, topH * 0.5 - 24, 0);

    const pArt = createUINode('PArt', previewCard, 128, 56);
    pArt.setPosition(-rightW * 0.5 + 76, 16, 0);
    drawCarSilhouette(pArt.addComponent(Graphics), 116, 50, previewCar.bodyColor, previewCar.tier);

    const unlockStr = this.formatCarUnlockDesc(previewCar);
    const pSpecs = createLabelNode(
      'PSpecs',
      previewCard,
      `极速 ${previewCar.maxSpeed} m/s  |  电量 ${previewCar.batteryCapacity}\n日租 ¥${previewCar.dailyRent}  |  维护 ¥${previewCar.dailyMaintenance}\n${unlockStr}`,
      12,
      UI_COLORS.textSecondary,
      Label.HorizontalAlign.LEFT,
      { width: rightW - 156, height: 70 }
    );
    pSpecs.node.setPosition(64, 14, 0);

    const ctaBtn = createUINode('Btn_CarAction', previewCard, rightW - 32, 38);
    ctaBtn.setPosition(0, -topH * 0.5 + 28, 0);
    const ctaText = pEquipped
      ? '当前正在驾驶'
      : pOwned
        ? '设为当前出勤座驾'
        : save.coins >= previewCar.price
          ? `立即提车（¥${previewCar.price}）`
          : `金币不足（需 ¥${previewCar.price}，还差 ¥${previewCar.price - save.coins}）`;
    const ctaFill = pEquipped ? '#263238' : pOwned ? '#1565C0' : save.coins >= previewCar.price ? UI_COLORS.greenBtn : '#4E342E';
    makeButton(ctaBtn, ctaFill, ctaText, 14, () => {
      if (pEquipped) return;
      if (OrderMgr.buyOrSelectCar(previewCar.id)) {
        AudioMgr.playSfx('coin');
        this.refreshGarage();
      }
    }, pOwned || save.coins >= previewCar.price ? UI_COLORS.gold : UI_COLORS.redBorder, { radius: 10 });

    // 右侧下方：当前驾驶车辆 3 条升级线（每条 5 级）
    const upgrades = SaveMgr.getCarUpgrades(save.currentCarId);
    const curCar = ConfigMgr.getCar(save.currentCarId);
    const upgAreaTop = ch * 0.5 - 84 - topH;

    const upgHeader = createLabelNode('UpgHeader', this.garageRightRoot, `当前座驾改装：${curCar.name}（仅本车生效）`, 14, UI_COLORS.cyanSoft, Label.HorizontalAlign.LEFT, {
      width: rightW - 8,
      height: 22,
      bold: true,
    });
    upgHeader.node.setPosition(rightX, upgAreaTop - 10, 0);

    const lines = ConfigMgr.all.economy.upgrades.lines;
    const rowH = Math.floor((ch - 130 - topH) / 3) - 4;
    lines.forEach((line, idx) => {
      const lv = upgrades[line.id];
      const isMax = lv >= line.maxLevel;
      const nextCost = isMax ? 0 : line.costs[lv];
      const ry = upgAreaTop - 30 - rowH * 0.5 - idx * (rowH + 6);

      const rowNode = createUINode(`UpgRow_${line.id}`, this.garageRightRoot, rightW, rowH);
      rowNode.setPosition(rightX, ry, 0);
      drawStyledPanel(rowNode, { fillHex: UI_COLORS.bgCard, alpha: 228, radius: 12, strokeHex: UI_COLORS.borderSubtle, shadowOffsetY: 0 });

      const nameL = createLabelNode('Name', rowNode, `${line.name}  Lv.${lv}/${line.maxLevel}`, 14, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
        width: rightW - 140,
        height: 20,
        bold: true,
      });
      nameL.node.setPosition(-54, rowH * 0.5 - 18, 0);

      const descL = createLabelNode('Desc', rowNode, line.effectDesc, 11, UI_COLORS.textSecondary, Label.HorizontalAlign.LEFT, {
        width: rightW - 140,
        height: 18,
      });
      descL.node.setPosition(-54, -2, 0);

      // 5 格升级进度条
      const pipsNode = createUINode('Pips', rowNode, rightW - 150, 10);
      pipsNode.setPosition(-54, -rowH * 0.5 + 15, 0);
      const pg = pipsNode.addComponent(Graphics);
      const pipW = Math.floor((rightW - 170) / line.maxLevel);
      for (let i = 0; i < line.maxLevel; i++) {
        pg.fillColor = hexColor(i < lv ? UI_COLORS.green : '#1E3246', 255);
        pg.roundRect(-(rightW - 150) * 0.5 + i * (pipW + 4), -4, pipW, 8, 3);
        pg.fill();
      }

      const upBtn = createUINode(`Btn_Up_${line.id}`, rowNode, 116, rowH - 14);
      upBtn.setPosition(rightW * 0.5 - 66, 0, 0);
      const canBuy = !isMax && save.coins >= nextCost;
      makeButton(
        upBtn,
        isMax ? '#37474F' : canBuy ? '#00695C' : '#3E2723',
        isMax ? '已满级' : `升级\n¥${nextCost}`,
        13,
        () => {
          if (OrderMgr.buyUpgrade(line.id as UpgradeLineId)) {
            this.refreshGarage();
          }
        },
        canBuy ? UI_COLORS.greenBorder : UI_COLORS.borderSubtle,
        { radius: 10 }
      );
    });
  }

  private formatCarUnlockDesc(car: CarConfigItem): string {
    const map: Record<string, string> = { normal: '普通单', rush: '加急单', mystery: '神秘单' };
    const orders = car.unlockedOrders.map((o) => map[o] ?? o).join('/');
    const unlockRule = ConfigMgr.all.levels.unlocks.find((u) => u.tier === car.tier);
    const pCount = unlockRule ? unlockRule.unlockedPassengers.length : 12;
    return `解锁：${orders} · ${pCount}位乘客`;
  }

  // =========================================================================
  // 2. 每日收车账单页
  // =========================================================================
  private buildBill(parent: Node): void {
    const { root, card } = createModalContainer('Popup_DailyBill', parent, 62, 76, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 248,
      radius: 20,
      strokeHex: UI_COLORS.gold,
      strokeWidth: 2,
      accentTopHex: UI_COLORS.gold,
    });
    this.billRoot = root;
    this.billCard = card;
    this.billContent = createUINode('BillContent', card);
    this.billRoot.active = false;
  }

  public showBill(bill: DailyBillSummary, isManualPreview = false): void {
    this.latestBill = bill;
    this.billContent.destroyAllChildren();

    const cUi = this.billCard.getComponent(UITransform)!;
    const cw = cUi.width;
    const ch = cUi.height;

    const title = createLabelNode('Title', this.billContent, `第 ${bill.dayIndex} 天 · 收车结算账单`, 24, UI_COLORS.gold, Label.HorizontalAlign.LEFT, {
      width: 380,
      height: 36,
      bold: true,
    });
    title.node.setPosition(-cw * 0.5 + 215, ch * 0.5 - 38, 0);

    const ordBadge = createBadge('OrdBadge', this.billContent, `今日完成 ${bill.ordersCompleted} 单`, 132, 28, '#1E3A5F', UI_COLORS.cyanSoft, 12, UI_COLORS.cyan);
    ordBadge.node.setPosition(cw * 0.5 - 92, ch * 0.5 - 38, 0);

    // 明细账本卡
    const ledgerH = ch - 235;
    const ledger = createUINode('LedgerCard', this.billContent, cw - 52, ledgerH);
    ledger.setPosition(0, 42, 0);
    drawStyledPanel(ledger, { fillHex: UI_COLORS.bgCard, alpha: 230, radius: 14, strokeHex: UI_COLORS.borderSubtle, shadowOffsetY: 0 });

    const rows: Array<{ label: string; val: string; color: string }> = [
      { label: '营业毛收入（含车费与小费）', val: `+¥${bill.grossIncome}`, color: UI_COLORS.green },
      { label: '车辆日租（按当前座驾档位）', val: `-¥${bill.rentCost}`, color: UI_COLORS.orangeSoft },
      { label: '电力消耗费用（0.2元/单位）', val: `-¥${bill.electricityCost}`, color: UI_COLORS.orangeSoft },
      { label: '基础车辆维护摊销', val: `-¥${bill.maintenanceCost}`, color: UI_COLORS.orangeSoft },
      { label: '违章罚款 + 洗修/救援费用', val: `-¥${bill.finesCost + bill.serviceCost}`, color: UI_COLORS.redBorder },
    ];

    const lw = cw - 92;
    const rowStep = Math.floor((ledgerH - 64) / rows.length);
    rows.forEach((r, idx) => {
      const y = ledgerH * 0.5 - 26 - idx * rowStep;
      const lLbl = createLabelNode(`L_${idx}`, ledger, r.label, 14, UI_COLORS.textSecondary, Label.HorizontalAlign.LEFT, {
        width: lw * 0.68,
        height: 24,
      });
      lLbl.node.setPosition(-lw * 0.16, y, 0);
      const rLbl = createLabelNode(`R_${idx}`, ledger, r.val, 15, r.color, Label.HorizontalAlign.RIGHT, {
        width: lw * 0.32,
        height: 24,
        bold: true,
      });
      rLbl.node.setPosition(lw * 0.34, y, 0);
    });

    // 净收入对比底栏
    const diff = bill.netIncome - bill.yesterdayNetIncome;
    const diffStr = diff >= 0 ? `▲ 较昨日 +¥${diff}` : `▼ 较昨日 -¥${Math.abs(diff)}`;
    const netLbl = createLabelNode('NetIncome', ledger, `今日净收入：¥${bill.netIncome}`, 22, bill.netIncome >= 0 ? UI_COLORS.gold : UI_COLORS.red, Label.HorizontalAlign.LEFT, {
      width: lw * 0.56,
      height: 32,
      bold: true,
    });
    netLbl.node.setPosition(-lw * 0.22, -ledgerH * 0.5 + 26, 0);

    const diffLbl = createLabelNode('Diff', ledger, diffStr, 14, diff >= 0 ? UI_COLORS.green : UI_COLORS.redBorder, Label.HorizontalAlign.RIGHT, {
      width: lw * 0.42,
      height: 26,
      bold: true,
    });
    diffLbl.node.setPosition(lw * 0.29, -ledgerH * 0.5 + 26, 0);

    // 攒车进度条卡
    const goalCard = createUINode('GoalCard', this.billContent, cw - 52, 74);
    goalCard.setPosition(0, -ch * 0.5 + 128, 0);
    drawStyledPanel(goalCard, { fillHex: UI_COLORS.bgCard, alpha: 230, radius: 14, strokeHex: UI_COLORS.goldDeep, shadowOffsetY: 0 });

    const goalRatio = bill.nextCarPrice > 0 ? Math.min(1, bill.currentCoins / bill.nextCarPrice) : 1;
    const goalTitle = createLabelNode(
      'GoalTitle',
      goalCard,
      `攒车进度 · 目标「${bill.nextCarName}」：¥${bill.currentCoins} / ¥${bill.nextCarPrice}`,
      14,
      UI_COLORS.gold,
      Label.HorizontalAlign.LEFT,
      { width: cw - 92, height: 22, bold: true }
    );
    goalTitle.node.setPosition(0, 16, 0);

    const goalBar = createUINode('GoalBar', goalCard, cw - 92, 12);
    goalBar.setPosition(0, -14, 0);
    drawProgressBar(goalBar.addComponent(Graphics), cw - 92, 12, goalRatio, goalRatio >= 1 ? UI_COLORS.green : UI_COLORS.gold);

    // 底部按钮
    if (isManualPreview) {
      const closeBtn = createUINode('Btn_CloseBill', this.billContent, 180, 48);
      closeBtn.setPosition(-120, -ch * 0.5 + 44, 0);
      makeButton(closeBtn, '#37474F', '暂不收车，返回', 16, () => {
        AudioMgr.playSfx('click');
        this.billRoot.active = false;
        this.onCloseAny();
      }, UI_COLORS.borderSubtle, { radius: 12 });

      const settleBtn = createUINode('Btn_ConfirmBill', this.billContent, 240, 48);
      settleBtn.setPosition(110, -ch * 0.5 + 44, 0);
      makeButton(settleBtn, UI_COLORS.greenBtn, '主动收车并开启新一天', 16, () => {
        this.confirmAndCloseBill();
      }, UI_COLORS.greenBorder, { radius: 12 });
    } else {
      const okBtn = createUINode('Btn_ConfirmBill', this.billContent, 280, 50);
      okBtn.setPosition(0, -ch * 0.5 + 44, 0);
      makeButton(okBtn, UI_COLORS.greenBtn, '结算入账并开启新的一天', 18, () => {
        this.confirmAndCloseBill();
      }, UI_COLORS.greenBorder, { radius: 14 });
    }

    if (this.billRoot.parent) {
      this.billRoot.setSiblingIndex(this.billRoot.parent.children.length - 1);
    }
    this.billRoot.active = true;
  }

  private confirmAndCloseBill(): void {
    if (!this.latestBill) return;
    const net = this.latestBill.netIncome;
    AudioMgr.playSfx('coin');
    this.billRoot.active = false;
    OrderMgr.confirmDailyBill(net);
    this.onCloseAny();
  }

  // =========================================================================
  // 3. 设置与暂停页（独立音乐/音效滑块 + 表 D3 默认项）
  // =========================================================================
  private buildSettings(parent: Node): void {
    const { root, card } = createModalContainer('Popup_Settings', parent, 68, 80, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 248,
      radius: 20,
      strokeHex: UI_COLORS.borderBright,
      strokeWidth: 2,
      accentTopHex: UI_COLORS.cyanBright,
    });
    this.settingsRoot = root;
    this.settingsCard = card;
    const cUi = card.getComponent(UITransform)!;
    const cw = cUi.width;
    const ch = cUi.height;

    const title = createLabelNode('Title', card, '设置与驾驶偏好', 24, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
      width: 340,
      height: 36,
      bold: true,
    });
    title.node.setPosition(-cw * 0.5 + 195, ch * 0.5 - 38, 0);

    const resumeBtn = createUINode('Btn_Resume', card, 160, 42);
    resumeBtn.setPosition(cw * 0.5 - 104, ch * 0.5 - 38, 0);
    makeButton(resumeBtn, UI_COLORS.greenBtn, '继续驾驶', 16, () => {
      AudioMgr.playSfx('click');
      this.settingsRoot.active = false;
      this.onCloseAny();
    }, UI_COLORS.greenBorder, { radius: 12 });

    this.settingsContent = createUINode('SettingsContent', card);
    this.settingsRoot.active = false;
    EventMgr.on('camera:view_mode_changed', (ev) => {
      this.isFirstPersonView = ev.mode === 'first';
      if (this.settingsRoot.active) {
        this.refreshSettings();
      }
    });
  }

  public showSettings(): void {
    this.refreshSettings();
    if (this.settingsRoot.parent) {
      this.settingsRoot.setSiblingIndex(this.settingsRoot.parent.children.length - 1);
    }
    this.settingsRoot.active = true;
  }

  private refreshSettings(): void {
    const s = SaveMgr.data.settings;
    const cUi = this.settingsCard.getComponent(UITransform)!;
    const cw = cUi.width;
    const ch = cUi.height;
    this.settingsContent.destroyAllChildren();

    // 1. 音乐与音效独立进度条调节行
    const sliders: Array<{ label: string; value: number; onDelta: (d: number) => void }> = [
      {
        label: '背景音乐音量',
        value: s.musicVolume,
        onDelta: (d) => {
          s.musicVolume = Math.round(Math.max(0, Math.min(1, s.musicVolume + d)) * 10) / 10;
          this.applyAndSaveSettings();
        },
      },
      {
        label: '游戏音效音量',
        value: s.sfxVolume,
        onDelta: (d) => {
          s.sfxVolume = Math.round(Math.max(0, Math.min(1, s.sfxVolume + d)) * 10) / 10;
          this.applyAndSaveSettings();
        },
      },
    ];

    const sliderW = cw - 56;
    sliders.forEach((sl, idx) => {
      const y = ch * 0.5 - 98 - idx * 62;
      const row = createUINode(`SliderRow_${idx}`, this.settingsContent, sliderW, 52);
      row.setPosition(0, y, 0);
      drawStyledPanel(row, { fillHex: UI_COLORS.bgCard, alpha: 230, radius: 12, strokeHex: UI_COLORS.borderSubtle, shadowOffsetY: 0 });

      const lbl = createLabelNode('Lbl', row, `${sl.label}：${Math.round(sl.value * 100)}%`, 15, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
        width: 200,
        height: 28,
        bold: true,
      });
      lbl.node.setPosition(-sliderW * 0.5 + 118, 0, 0);

      const minusBtn = createUINode('Minus', row, 42, 34);
      minusBtn.setPosition(-sliderW * 0.5 + 240, 0, 0);
      makeButton(minusBtn, '#263238', '-', 18, () => sl.onDelta(-0.1), UI_COLORS.borderSubtle, { radius: 8 });

      const barW = sliderW - 360;
      const bar = createUINode('Bar', row, barW, 12);
      bar.setPosition(56, 0, 0);
      drawProgressBar(bar.addComponent(Graphics), barW, 12, sl.value, UI_COLORS.cyanBright);

      const plusBtn = createUINode('Plus', row, 42, 34);
      plusBtn.setPosition(sliderW * 0.5 - 38, 0, 0);
      makeButton(plusBtn, '#263238', '+', 18, () => sl.onDelta(0.1), UI_COLORS.borderSubtle, { radius: 8 });
    });

    // 2. 开关网格
    const toggles: Array<{ title: string; stateText: string; active: boolean; fn: () => void }> = [
      {
        title: '自动巡航辅助',
        stateText: s.autoCruise ? '已开启' : '已关闭',
        active: s.autoCruise,
        fn: () => {
          s.autoCruise = !s.autoCruise;
          this.applyAndSaveSettings();
        },
      },
      {
        title: '转向自动回正',
        stateText: s.autoCenter ? '已开启' : '已关闭',
        active: s.autoCenter,
        fn: () => {
          s.autoCenter = !s.autoCenter;
          this.applyAndSaveSettings();
        },
      },
      {
        title: '订单语音播报',
        stateText: s.voiceEnabled ? '已开启' : '已关闭',
        active: s.voiceEnabled,
        fn: () => {
          s.voiceEnabled = !s.voiceEnabled;
          this.applyAndSaveSettings();
        },
      },
      {
        title: '碰撞/抢单震动',
        stateText: s.vibrationEnabled ? '已开启' : '已关闭',
        active: s.vibrationEnabled,
        fn: () => {
          s.vibrationEnabled = !s.vibrationEnabled;
          this.applyAndSaveSettings();
        },
      },
      {
        title: '画面帧率模式',
        stateText: s.fpsMode === 'auto' ? '自动 (60)' : `${s.fpsMode} FPS`,
        active: s.fpsMode !== '30',
        fn: () => {
          s.fpsMode = s.fpsMode === 'auto' ? '30' : s.fpsMode === '30' ? '60' : 'auto';
          this.applyAndSaveSettings();
        },
      },
      {
        title: '驾驶视角模式',
        stateText: this.isFirstPersonView ? '第一人称' : '第三人称',
        active: this.isFirstPersonView,
        fn: () => {
          EventMgr.emit('camera:toggle_view', undefined);
        },
      },
    ];

    const colW = Math.floor((sliderW - 14) / 2);
    toggles.forEach((t, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = -sliderW * 0.5 + colW * 0.5 + col * (colW + 14);
      const y = ch * 0.5 - 230 - row * 60;

      const cardBtn = createUINode(`Toggle_${idx}`, this.settingsContent, colW, 50);
      cardBtn.setPosition(x, y, 0);
      makeButton(cardBtn, UI_COLORS.bgCard, '', 14, () => {
        AudioMgr.playSfx('click');
        t.fn();
      }, t.active ? UI_COLORS.cyan : UI_COLORS.borderSubtle, { radius: 12 });

      const tl = createLabelNode('TL', cardBtn, t.title, 15, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
        width: colW - 120,
        height: 26,
        bold: true,
      });
      tl.node.setPosition(-42, 0, 0);

      const badge = createBadge('State', cardBtn, t.stateText, 86, 26, t.active ? UI_COLORS.greenBtn : '#37474F', '#FFFFFF', 12);
      badge.node.setPosition(colW * 0.5 - 54, 0, 0);
    });

    // 3. 底部功能操作按钮
    const footerActions: Array<{ text: string; color: string; stroke: string; fn: () => void }> = [
      {
        text: '主动收车结算',
        color: '#283593',
        stroke: '#7986CB',
        fn: () => {
          this.settingsRoot.active = false;
          OrderMgr.triggerDailyBill();
        },
      },
      {
        text: '重看新手引导',
        color: '#00695C',
        stroke: UI_COLORS.greenBorder,
        fn: () => {
          this.settingsRoot.active = false;
          TutorialMgr.startOver();
          this.onCloseAny();
        },
      },
      {
        text: '返回首页大厅',
        color: '#37474F',
        stroke: '#90A4AE',
        fn: () => {
          this.settingsRoot.active = false;
          this.onReturnLobby();
        },
      },
    ];

    const fw = Math.floor((sliderW - 20) / 3);
    footerActions.forEach((f, idx) => {
      const btn = createUINode(`Footer_${idx}`, this.settingsContent, fw, 46);
      btn.setPosition((idx - 1) * (fw + 10), -ch * 0.5 + 42, 0);
      makeButton(btn, f.color, f.text, 14, f.fn, f.stroke, { radius: 12 });
    });
  }

  private applyAndSaveSettings(): void {
    const s = SaveMgr.data.settings;
    AudioMgr.setSettings(s.musicVolume, s.sfxVolume, s.voiceEnabled);
    PlatformMgr.setVibrationEnabled(s.vibrationEnabled);
    PlatformMgr.setTargetFps(s.fpsMode);
    SaveMgr.saveImmediate();
    EventMgr.emit('settings:changed', { ...s });
    this.refreshSettings();
  }
}
