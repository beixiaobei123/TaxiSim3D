import {
  _decorator,
  Component,
  Graphics,
  Label,
  Node,
  UITransform,
  Vec3,
  director,
  tween,
} from 'cc';
import { AudioMgr } from '../core/AudioMgr';
import { EventMgr } from '../core/EventMgr';
import { ConfigMgr } from '../data/ConfigMgr';
import type { OrderCardOffer, SettlementSummary } from '../data/ConfigTypes';
import { SaveMgr } from '../data/SaveMgr';
import { TutorialMgr } from '../data/TutorialMgr';
import { CarController } from '../gameplay/CarController';
import { computeDailyBill } from '../data/EconomyCalc';
import { OrderMgr } from '../gameplay/OrderMgr';
import { PlatformMgr } from '../platform/PlatformMgr';
import { GarageBillSettingsViews } from './GarageBillSettingsViews';
import { LobbyView } from './LobbyView';
import {
  createBadge,
  createLabelNode,
  createModalContainer,
  createPercentNode,
  createUINode,
  drawProgressBar,
  drawStyledPanel,
  hexColor,
  makeButton,
} from './UIHelper';
import { drawCoinIcon, drawPassengerAvatar } from './UIIcons';
import { UI_COLORS } from './UITheme';

const { ccclass } = _decorator;

/**
 * 正式发布试玩 APK 前设为 false 以关闭调试面板（第 10.4 节）
 */
export const DEV_DEBUG_ENABLED = true;

/**
 * 完整页面与弹窗调度控制器：
 * - 严格管理弹窗层级与互斥锁（绝不出现后台派单弹窗叠在退出确认/设置弹窗后的问题）
 * - 涵盖：调试面板(最底层折叠) -> 新手引导 -> 派单弹窗 -> 结算页 -> 车库/账单/设置 -> 事件暂停 -> 退出确认 -> 首页大厅
 */
@ccclass('PopupsController')
export class PopupsController extends Component {
  private carCtrl: CarController | null = null;
  private onToggleCityMode: ((mode: 'mvp' | 'full') => void) | null = null;

  private lobbyView!: LobbyView;
  private subViews!: GarageBillSettingsViews;

  // 派单弹窗
  private orderRoot!: Node;
  private orderCardPanel!: Node;
  private orderCountdownLabel!: Label;
  private orderCountdownBarG!: Graphics;
  private orderSubtitleLabel!: Label;
  private orderCardsRoot!: Node;
  private orderTotalCountdown = 8;

  // 结算弹窗
  private settlementRoot!: Node;
  private settlementCard!: Node;
  private settlementHeaderLabel!: Label;
  private settlementAvatarG!: Graphics;
  private settlementStarLabels: Label[] = [];
  private settlementReviewLabel!: Label;
  private settlementBreakdownRoot!: Node;
  private settlementTotalLabel!: Label;
  private latestSummary: SettlementSummary | null = null;

  // 事件暂停 & 返回确认
  private eventPauseRoot!: Node;
  private eventPauseLabel!: Label;
  private backConfirmRoot!: Node;

  // 新手引导
  private tutorialOverlay!: Node;
  private tutorialPromptLabel!: Label;
  private tutorialActionBtn!: Node;
  private tutorialHintLabel!: Label;

  // 折叠式开发调试面板
  private debugRoot!: Node;
  private debugMenuNode!: Node;
  private debugStatsLabel!: Label;
  private debugExpanded = false;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;
  private cityMode: 'mvp' | 'full' = 'full';

  init(carCtrl: CarController, onToggleCityMode: (mode: 'mvp' | 'full') => void): void {
    this.carCtrl = carCtrl;
    this.onToggleCityMode = onToggleCityMode;

    // 节点创建顺序即渲染从底到顶层级：Debug(最底) -> Tutorial -> LobbyView -> 业务弹窗(Order/Settlement/Garage/Bill/Settings) -> EventPause -> BackConfirm
    if (DEV_DEBUG_ENABLED) {
      this.buildDebugPanel();
    }
    this.buildTutorialOverlay();
    this.lobbyView = new LobbyView(
      this.node,
      () => {
        EventMgr.emit('ui:start_driving', undefined);
        this.syncPauseAndOfferState();
      },
      () => {
        this.subViews.showGarage();
        this.syncPauseAndOfferState();
      },
      () => this.openManualBill(),
      () => {
        this.subViews.showSettings();
        this.syncPauseAndOfferState();
      }
    );
    this.buildOrderPopup();
    this.buildSettlementPopup();
    this.subViews = new GarageBillSettingsViews(
      this.node,
      () => this.syncPauseAndOfferState(),
      () => this.openLobby()
    );
    this.buildEventPausePopup();
    this.buildBackConfirmPopup();

    this.bindEvents();
    this.refreshTutorialUI();
    this.openLobby();
  }

  private hasBlockingModalOpen(): boolean {
    return (
      this.lobbyView?.root.active ||
      this.subViews?.garageRoot.active ||
      this.subViews?.billRoot.active ||
      this.subViews?.settingsRoot.active ||
      this.eventPauseRoot?.active ||
      this.backConfirmRoot?.active ||
      this.settlementRoot?.active
    );
  }

  private syncPauseAndOfferState(): void {
    const blocked = this.hasBlockingModalOpen();
    this.carCtrl?.setPaused(blocked);
    OrderMgr.setOfferTickPaused(blocked);
    if (this.lobbyView?.root.active) {
      this.lobbyView.refresh();
    }
  }

  private openLobby(): void {
    if (OrderMgr.orderState === 'SELECT') {
      OrderMgr.skipOffers();
    }
    this.orderRoot.active = false;
    this.settlementRoot.active = false;
    this.subViews.garageRoot.active = false;
    this.subViews.billRoot.active = false;
    this.subViews.settingsRoot.active = false;
    this.carCtrl?.setPopupSlowStop(false);
    this.lobbyView.show();
    this.syncPauseAndOfferState();
  }

  private openManualBill(): void {
    const save = SaveMgr.data;
    const car = ConfigMgr.getCar(save.currentCarId);
    const bill = computeDailyBill({
      daily: save.dailyProgress,
      car,
      allCars: ConfigMgr.all.cars.cars,
      ownedCars: save.ownedCars,
      currentCoins: save.coins,
      econ: ConfigMgr.all.economy,
    });
    this.subViews.showBill(bill, true);
    this.syncPauseAndOfferState();
  }

  // =========================================================================
  // 1. 订单推送弹窗（2-3张丰富卡片 + 倒计时条 + 同步语音字幕 + 跳过按钮）
  // =========================================================================
  private buildOrderPopup(): void {
    const { root, card } = createModalContainer('Popup_Orders', this.node, 78, 68, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 246,
      radius: 20,
      strokeHex: UI_COLORS.cyanBright,
      strokeWidth: 2,
      accentTopHex: UI_COLORS.gold,
    });
    this.orderRoot = root;
    this.orderCardPanel = card;

    const cUi = card.getComponent(UITransform)!;
    const cw = cUi.width;
    const ch = cUi.height;

    const title = createLabelNode('Title', card, '新订单推送（点击卡片立即抢单）', 22, UI_COLORS.gold, Label.HorizontalAlign.LEFT, {
      width: 380,
      height: 32,
      bold: true,
    });
    title.node.setPosition(-cw * 0.5 + 215, ch * 0.5 - 32, 0);

    this.orderCountdownLabel = createLabelNode('Countdown', card, '8s', 18, UI_COLORS.cyanBright, Label.HorizontalAlign.RIGHT, {
      width: 160,
      height: 28,
      bold: true,
    });
    this.orderCountdownLabel.node.setPosition(cw * 0.5 - 104, ch * 0.5 - 32, 0);

    // 倒计时进度条
    const barNode = createUINode('CountdownBar', card, cw - 52, 10);
    barNode.setPosition(0, ch * 0.5 - 58, 0);
    this.orderCountdownBarG = barNode.addComponent(Graphics);
    drawProgressBar(this.orderCountdownBarG, cw - 52, 10, 1, UI_COLORS.cyanBright);

    // 语音播报同步字幕条（第 7.1 节必备）
    const subBar = createUINode('VoiceSubtitleBar', card, cw - 52, 32);
    subBar.setPosition(0, ch * 0.5 - 86, 0);
    drawStyledPanel(subBar, { fillHex: '#0A1622', alpha: 230, radius: 10, strokeHex: UI_COLORS.borderSubtle, shadowOffsetY: 0 });
    this.orderSubtitleLabel = createLabelNode('SubText', subBar, '播报中：等待实时订单…', 13, UI_COLORS.cyanSoft, Label.HorizontalAlign.CENTER, {
      width: cw - 80,
      height: 24,
    });

    this.orderCardsRoot = createUINode('CardsRow', card);
    this.orderCardsRoot.setPosition(0, -14, 0);

    const skipBtn = createUINode('Btn_SkipOrders', card, 210, 40);
    skipBtn.setPosition(0, -ch * 0.5 + 32, 0);
    makeButton(skipBtn, '#263238', '暂不接单（跳过本轮）', 14, () => {
      AudioMgr.playSfx('click');
      OrderMgr.skipOffers();
    }, UI_COLORS.borderSubtle, { radius: 12 });

    this.orderRoot.active = false;
  }

  private showOrderOffers(offers: OrderCardOffer[], countdownSec: number): void {
    if (this.hasBlockingModalOpen()) {
      return;
    }
    this.orderTotalCountdown = Math.max(1, countdownSec);
    this.orderCardsRoot.destroyAllChildren();

    const cUi = this.orderCardPanel.getComponent(UITransform)!;
    const cw = cUi.width;
    const count = offers.length;
    const cardW = count === 1 ? 400 : count === 2 ? 350 : Math.floor((cw - 92) / 3);
    const cardH = 268;
    const spacing = cardW + 18;

    offers.forEach((offer, idx) => {
      const cardNode = createUINode(`OrderCard_${idx}`, this.orderCardsRoot, cardW, cardH);
      const offsetX = (idx - (count - 1) * 0.5) * spacing;
      cardNode.setPosition(offsetX, 0, 0);

      const isRush = offer.orderType === 'rush';
      const isMys = offer.orderType === 'mystery';
      const accentHex = isRush ? UI_COLORS.orange : isMys ? UI_COLORS.purple : UI_COLORS.cyanBright;
      const typeLabel = isRush ? '加急单' : isMys ? '神秘单' : '普通单';

      makeButton(cardNode, UI_COLORS.bgCard, '', 14, () => {
        OrderMgr.acceptOffer(offer.offerId);
      }, accentHex, { radius: 16 });

      // 顶部类型徽章
      const badge = createBadge('TypeBadge', cardNode, typeLabel, 82, 24, accentHex, '#102027', 12);
      badge.node.setPosition(-cardW * 0.5 + 54, cardH * 0.5 - 24, 0);

      const distBadge = createBadge('DistBadge', cardNode, `${offer.distanceKm.toFixed(1)} km`, 74, 24, '#0D1E2E', UI_COLORS.cyanSoft, 12, UI_COLORS.borderSubtle);
      distBadge.node.setPosition(cardW * 0.5 - 50, cardH * 0.5 - 24, 0);

      // 乘客头像 / 神秘剪影 + 姓名
      const avatarNode = createUINode('Avatar', cardNode, 48, 48);
      avatarNode.setPosition(-cardW * 0.5 + 38, cardH * 0.5 - 70, 0);
      drawPassengerAvatar(avatarNode.addComponent(Graphics), 22, offer.passenger.avatarKey, offer.isMystery);

      const pName = createLabelNode('PName', cardNode, offer.isMystery ? '神秘乘客（上车揭晓）' : offer.passenger.name, 16, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
        width: cardW - 84,
        height: 24,
        bold: true,
      });
      pName.node.setPosition(28, cardH * 0.5 - 60, 0);

      const ruleNameMap: Record<string, string> = {
        SpeedRule: '限时送达',
        DrunkRule: '防摇晃护送',
        SafeRule: '零违章挑战',
        ComfortRule: '平稳舒适',
        TourRule: '地标观光',
        CargoRule: '大件限速',
      };
      const ruleTag = createLabelNode('RuleTag', cardNode, `要求：${ruleNameMap[offer.passenger.pluginType] ?? offer.passenger.pluginType}`, 12, accentHex, Label.HorizontalAlign.LEFT, {
        width: cardW - 84,
        height: 20,
      });
      ruleTag.node.setPosition(28, cardH * 0.5 - 82, 0);

      // 起终点路线时间轴
      const routePanel = createUINode('RouteBox', cardNode, cardW - 24, 68);
      routePanel.setPosition(0, 6, 0);
      drawStyledPanel(routePanel, { fillHex: '#0D1926', alpha: 225, radius: 10, strokeHex: UI_COLORS.borderSubtle, shadowOffsetY: 0 });
      const rg = routePanel.addComponent(Graphics);
      const rx = -(cardW - 24) * 0.5 + 16;
      rg.fillColor = hexColor(UI_COLORS.green, 255);
      rg.circle(rx, 15, 4.5);
      rg.fill();
      rg.fillColor = hexColor(UI_COLORS.gold, 255);
      rg.circle(rx, -15, 4.5);
      rg.fill();
      rg.strokeColor = hexColor(UI_COLORS.textMuted, 180);
      rg.lineWidth = 1.5;
      rg.moveTo(rx, 8);
      rg.lineTo(rx, -8);
      rg.stroke();

      const startL = createLabelNode('StartL', routePanel, offer.pickupPlaceName, 14, UI_COLORS.textPrimary, Label.HorizontalAlign.LEFT, {
        width: cardW - 64,
        height: 22,
      });
      startL.node.setPosition(10, 15, 0);
      const endL = createLabelNode('EndL', routePanel, offer.dropoffPlaceName, 14, UI_COLORS.gold, Label.HorizontalAlign.LEFT, {
        width: cardW - 64,
        height: 22,
      });
      endL.node.setPosition(10, -15, 0);

      // 价格区
      const fareText = offer.isMystery ? '收益未知（高倍区间）' : `预估 ¥${offer.estimatedBaseFare}`;
      const fareLbl = createLabelNode('Fare', cardNode, fareText, 20, offer.isMystery ? UI_COLORS.purpleSoft : UI_COLORS.gold, Label.HorizontalAlign.LEFT, {
        width: cardW - 28,
        height: 28,
        bold: true,
      });
      fareLbl.node.setPosition(0, -48, 0);

      if (offer.estimatedBonus > 0) {
        const bonusLbl = createLabelNode('Bonus', cardNode, `+准时奖 ¥${offer.estimatedBonus}`, 12, UI_COLORS.orangeSoft, Label.HorizontalAlign.RIGHT, {
          width: cardW - 28,
          height: 22,
          bold: true,
        });
        bonusLbl.node.setPosition(0, -48, 0);
      }

      // 特殊说明（固定高度与宽度 CLAMP，杜绝孤立括号换行）
      const noteLbl = createLabelNode('Note', cardNode, offer.specialNote, 12, UI_COLORS.textSecondary, Label.HorizontalAlign.LEFT, {
        width: cardW - 26,
        height: 36,
        overflow: Label.Overflow.SHRINK,
      });
      noteLbl.node.setPosition(0, -82, 0);

      // 底部按钮提示条
      const ctaPill = createBadge('CTA', cardNode, '点击接单', cardW - 28, 30, isRush ? '#D84315' : isMys ? '#6A1B9A' : '#0277BD', '#FFFFFF', 13);
      ctaPill.node.setPosition(0, -cardH * 0.5 + 24, 0);
    });

    this.orderCardPanel.setPosition(0, 0, 0);
    this.orderRoot.setSiblingIndex(this.node.children.length - 1);
    this.orderRoot.active = true;
    this.carCtrl?.setPopupSlowStop(true);
  }

  // =========================================================================
  // 2. 行程结算页（星星依次点亮 + 评语气泡 + 分栏明细 + 飞金币动效）
  // =========================================================================
  private buildSettlementPopup(): void {
    const { root, card } = createModalContainer('Popup_Settlement', this.node, 64, 76, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 248,
      radius: 20,
      strokeHex: UI_COLORS.gold,
      strokeWidth: 2,
      accentTopHex: UI_COLORS.gold,
    });
    this.settlementRoot = root;
    this.settlementCard = card;

    const cUi = card.getComponent(UITransform)!;
    const cw = cUi.width;
    const ch = cUi.height;

    this.settlementHeaderLabel = createLabelNode('Title', card, '行程结算', 24, UI_COLORS.gold, Label.HorizontalAlign.CENTER, {
      width: cw - 60,
      height: 34,
      bold: true,
    });
    this.settlementHeaderLabel.node.setPosition(0, ch * 0.5 - 34, 0);

    // 5 颗星级动画节点
    this.settlementStarLabels = [];
    for (let i = 0; i < 5; i++) {
      const sNode = createUINode(`Star_${i}`, card, 44, 44);
      sNode.setPosition((i - 2) * 52, ch * 0.5 - 78, 0);
      const lbl = createLabelNode('Glyph', sNode, '★', 34, UI_COLORS.gold, Label.HorizontalAlign.CENTER, { width: 42, height: 42, bold: true });
      this.settlementStarLabels.push(lbl);
    }

    // 乘客头像 + 评语气泡卡
    const reviewBox = createUINode('ReviewBox', card, cw - 56, 66);
    reviewBox.setPosition(0, ch * 0.5 - 140, 0);
    drawStyledPanel(reviewBox, { fillHex: UI_COLORS.bgCard, alpha: 235, radius: 14, strokeHex: UI_COLORS.cyan, shadowOffsetY: 0 });

    const avNode = createUINode('Avatar', reviewBox, 48, 48);
    avNode.setPosition(-(cw - 56) * 0.5 + 36, 0, 0);
    this.settlementAvatarG = avNode.addComponent(Graphics);

    this.settlementReviewLabel = createLabelNode('Review', reviewBox, '', 15, UI_COLORS.cyanSoft, Label.HorizontalAlign.LEFT, {
      width: cw - 146,
      height: 52,
    });
    this.settlementReviewLabel.node.setPosition(28, 0, 0);

    // 明细账单区域
    const detailH = ch - 306;
    const detailBox = createUINode('DetailBox', card, cw - 56, detailH);
    detailBox.setPosition(0, -18, 0);
    drawStyledPanel(detailBox, { fillHex: '#0D1926', alpha: 230, radius: 14, strokeHex: UI_COLORS.borderSubtle, shadowOffsetY: 0 });
    this.settlementBreakdownRoot = createUINode('Rows', detailBox);

    this.settlementTotalLabel = createLabelNode('TotalIncome', card, '本单入账：¥0', 22, UI_COLORS.gold, Label.HorizontalAlign.CENTER, {
      width: cw - 60,
      height: 32,
      bold: true,
    });
    this.settlementTotalLabel.node.setPosition(0, -ch * 0.5 + 98, 0);

    const claimBtn = createUINode('Btn_Claim', card, 250, 48);
    claimBtn.setPosition(90, -ch * 0.5 + 42, 0);
    makeButton(claimBtn, UI_COLORS.greenBtn, '领取并继续接单', 17, () => {
      this.claimCurrentSettlement(false);
    }, UI_COLORS.greenBorder, { radius: 14 });

    const lobbyBtn = createUINode('Btn_ToLobby', card, 150, 48);
    lobbyBtn.setPosition(-130, -ch * 0.5 + 42, 0);
    makeButton(lobbyBtn, '#37474F', '领完回大厅', 15, () => {
      this.claimCurrentSettlement(true);
    }, UI_COLORS.borderSubtle, { radius: 14 });

    this.settlementRoot.active = false;
  }

  private showSettlement(s: SettlementSummary): void {
    this.latestSummary = s;
    const passenger = ConfigMgr.getPassenger(s.passengerId);
    this.settlementHeaderLabel.string = `送达完成 · ${s.passengerName}`;
    drawPassengerAvatar(this.settlementAvatarG, 22, passenger.avatarKey, false);
    this.settlementReviewLabel.string = `“${s.reviewText}”`;
    this.settlementTotalLabel.string = `本单净入账：+¥${s.totalIncome}`;

    // 星星逐颗弹出动画（第 3.3 节）
    this.settlementStarLabels.forEach((lbl, idx) => {
      const lit = idx < s.stars;
      lbl.color = hexColor(lit ? UI_COLORS.gold : '#37474F');
      lbl.node.parent!.setScale(0.2, 0.2, 1);
      tween(lbl.node.parent!)
        .delay(idx * 0.08)
        .to(0.18, { scale: new Vec3(lit ? 1.15 : 0.9, lit ? 1.15 : 0.9, 1) })
        .to(0.1, { scale: new Vec3(1, 1, 1) })
        .start();
    });

    // 逐行明细
    this.settlementBreakdownRoot.destroyAllChildren();
    const cUi = this.settlementCard.getComponent(UITransform)!;
    const lw = cUi.width - 96;
    const detailH = cUi.height - 306;
    const rows: Array<{ k: string; v: string; col: string }> = [
      { k: '基础车费', v: `+¥${s.baseFare}`, col: UI_COLORS.textPrimary },
      { k: '准时奖励', v: `+¥${s.onTimeBonus}`, col: s.onTimeBonus > 0 ? UI_COLORS.green : UI_COLORS.textMuted },
      { k: '乘客小费', v: `+¥${s.tip}`, col: s.tip > 0 ? UI_COLORS.gold : UI_COLORS.textMuted },
      { k: '违规扣款', v: `-¥${s.violationFines}`, col: s.violationFines > 0 ? UI_COLORS.redBorder : UI_COLORS.textMuted },
      { k: '洗车/货损成本', v: `-¥${s.extraCosts}`, col: s.extraCosts > 0 ? UI_COLORS.redBorder : UI_COLORS.textMuted },
      { k: '规则评价', v: s.ruleSummary, col: UI_COLORS.cyanSoft },
    ];
    const stepY = Math.floor((detailH - 24) / rows.length);
    rows.forEach((r, idx) => {
      const y = detailH * 0.5 - 24 - idx * stepY;
      const kl = createLabelNode(`K_${idx}`, this.settlementBreakdownRoot, r.k, 14, UI_COLORS.textSecondary, Label.HorizontalAlign.LEFT, {
        width: lw * 0.45,
        height: 22,
      });
      kl.node.setPosition(-lw * 0.27, y, 0);

      const vl = createLabelNode(`V_${idx}`, this.settlementBreakdownRoot, r.v, 14, r.col, Label.HorizontalAlign.RIGHT, {
        width: lw * 0.55,
        height: 22,
        bold: true,
      });
      vl.node.setPosition(lw * 0.22, y, 0);
    });

    this.settlementRoot.setSiblingIndex(this.node.children.length - 1);
    this.settlementRoot.active = true;
    this.syncPauseAndOfferState();
  }

  private claimCurrentSettlement(goLobby: boolean): void {
    if (!this.latestSummary) return;
    const summary = this.latestSummary;
    this.latestSummary = null;
    this.settlementRoot.active = false;
    this.carCtrl?.setPopupSlowStop(false);
    AudioMgr.playSfx('coin');
    this.playFlyingCoinsEffect();

    if (summary.isTutorialOrder) {
      TutorialMgr.onClaimTutorialSettlement();
    }
    OrderMgr.claimSettlement(summary);
    if (goLobby && !this.subViews.billRoot.active && !this.eventPauseRoot.active) {
      this.openLobby();
    } else {
      this.syncPauseAndOfferState();
    }
  }

  private playFlyingCoinsEffect(): void {
    for (let i = 0; i < 6; i++) {
      const coin = createUINode(`FlyCoin_${i}`, this.node, 24, 24);
      coin.setPosition((i - 2.5) * 28, -40, 0);
      drawCoinIcon(coin.addComponent(Graphics), 10);
      tween(coin)
        .delay(i * 0.04)
        .to(0.45, { position: new Vec3(-480, 290, 0), scale: new Vec3(0.5, 0.5, 1) })
        .call(() => coin.destroy())
        .start();
    }
  }

  // =========================================================================
  // 3. 事件暂停 & 返回确认弹窗
  // =========================================================================
  private buildEventPausePopup(): void {
    const { root, card } = createModalContainer('Popup_EventPause', this.node, 52, 44, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 248,
      radius: 18,
      strokeHex: UI_COLORS.orange,
      strokeWidth: 2,
      accentTopHex: UI_COLORS.orange,
    });
    this.eventPauseRoot = root;
    const cUi = card.getComponent(UITransform)!;

    const title = createLabelNode('Title', card, '突发事件暂停', 22, UI_COLORS.orangeSoft, Label.HorizontalAlign.CENTER, {
      width: cUi.width - 40,
      height: 30,
      bold: true,
    });
    title.node.setPosition(0, cUi.height * 0.5 - 38, 0);

    this.eventPauseLabel = createLabelNode('Msg', card, '', 17, UI_COLORS.textPrimary, Label.HorizontalAlign.CENTER, {
      width: cUi.width - 56,
      height: 80,
    });
    this.eventPauseLabel.node.setPosition(0, 10, 0);

    const btn = createUINode('Btn_Resolve', card, 220, 48);
    btn.setPosition(0, -cUi.height * 0.5 + 48, 0);
    makeButton(btn, '#E65100', '确认处理并恢复', 17, () => {
      AudioMgr.playSfx('click');
      this.eventPauseRoot.active = false;
      OrderMgr.resolveEventPause();
      this.syncPauseAndOfferState();
    }, UI_COLORS.gold, { radius: 12 });

    this.eventPauseRoot.active = false;
  }

  private buildBackConfirmPopup(): void {
    const { root, card } = createModalContainer('Popup_BackConfirm', this.node, 48, 38, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 248,
      radius: 18,
      strokeHex: UI_COLORS.gold,
      strokeWidth: 2,
      accentTopHex: UI_COLORS.gold,
    });
    this.backConfirmRoot = root;
    const cUi = card.getComponent(UITransform)!;

    const msg = createLabelNode(
      'Msg',
      card,
      '确定要暂停或退出当前出车吗？\n（当前订单进度与金币将自动保留）',
      17,
      UI_COLORS.textPrimary,
      Label.HorizontalAlign.CENTER,
      { width: cUi.width - 48, height: 74 }
    );
    msg.node.setPosition(0, 42, 0);

    const cancelBtn = createUINode('Btn_CancelExit', card, 168, 46);
    cancelBtn.setPosition(-120, -64, 0);
    makeButton(cancelBtn, UI_COLORS.greenBtn, '继续接单', 16, () => {
      this.backConfirmRoot.active = false;
      this.syncPauseAndOfferState();
    }, UI_COLORS.greenBorder, { radius: 12 });

    const exitBtn = createUINode('Btn_ConfirmExit', card, 168, 46);
    exitBtn.setPosition(120, -64, 0);
    makeButton(exitBtn, UI_COLORS.redBtn, '退出应用', 16, () => {
      SaveMgr.saveImmediate();
      PlatformMgr.exitApp();
    }, UI_COLORS.redBorder, { radius: 12 });

    this.backConfirmRoot.active = false;
  }

  // =========================================================================
  // 4. 8 步新手引导条（非遮挡、带步骤编号与跳过按钮）
  // =========================================================================
  private buildTutorialOverlay(): void {
    this.tutorialOverlay = createPercentNode('HUD_Tutorial', this.node, { xPct: 27, yPct: 24.5, wPct: 46, hPct: 16 });
    const tuUi = this.tutorialOverlay.getComponent(UITransform)!;
    drawStyledPanel(this.tutorialOverlay, {
      fillHex: '#0A3B32',
      alpha: 238,
      radius: 14,
      strokeHex: UI_COLORS.green,
      strokeWidth: 1.8,
    });

    this.tutorialPromptLabel = createLabelNode('Prompt', this.tutorialOverlay, '', 14, '#FFFFFF', Label.HorizontalAlign.CENTER, {
      width: tuUi.width - 28,
      height: 44,
      bold: true,
    });
    this.tutorialPromptLabel.node.setPosition(0, 22, 0);

    this.tutorialHintLabel = createLabelNode('Hint', this.tutorialOverlay, '▶ 请按上方提示操作高亮按键！', 13, UI_COLORS.gold, Label.HorizontalAlign.CENTER, {
      width: tuUi.width - 28,
      height: 22,
      bold: true,
    });
    this.tutorialHintLabel.node.setPosition(0, -32, 0);
    this.tutorialHintLabel.node.active = false;

    this.tutorialActionBtn = createUINode('Btn_TutStart', this.tutorialOverlay, 150, 34);
    this.tutorialActionBtn.setPosition(-90, -28, 0);
    makeButton(this.tutorialActionBtn, '#00C853', '开始练习', 14, () => {
      TutorialMgr.onClickStartButton();
      this.refreshTutorialUI();
    }, UI_COLORS.greenBorder, { radius: 10 });

    const skipBtn = createUINode('Btn_TutSkip', this.tutorialOverlay, 150, 34);
    skipBtn.setPosition(90, -28, 0);
    makeButton(skipBtn, '#37474F', '跳过新手教学', 13, () => {
      TutorialMgr.skipTutorial();
      this.refreshTutorialUI();
      OrderMgr.startCruise(true);
    }, UI_COLORS.borderSubtle, { radius: 10 });
  }

  private refreshTutorialUI(): void {
    if (TutorialMgr.isCompleted) {
      this.tutorialOverlay.active = false;
      return;
    }
    const spec = TutorialMgr.getSpec();
    if (!spec) {
      this.tutorialOverlay.active = false;
      return;
    }
    this.tutorialOverlay.active = true;
    this.tutorialPromptLabel.string = `新手引导 (${spec.step}/8)：${spec.prompt}`;
    this.tutorialActionBtn.active = Boolean(spec.actionLabel);
    this.tutorialHintLabel.node.active = false;
  }

  // =========================================================================
  // 5. 可折叠开发调试面板（置于底层，默认收起为小胶囊，绝不遮挡订单弹窗）
  // =========================================================================
  private buildDebugPanel(): void {
    this.debugRoot = createPercentNode('DebugPanel', this.node, { xPct: 2, yPct: 22, wPct: 16, hPct: 5 });
    const toggleBtn = createUINode('DbgToggle', this.debugRoot, 148, 30);
    toggleBtn.setPosition(-28, 0, 0);
    const { label } = makeButton(toggleBtn, '#212121', 'DEV 60FPS · 展开', 11, () => {
      this.debugExpanded = !this.debugExpanded;
      this.debugMenuNode.active = this.debugExpanded;
    }, '#FF9800', { radius: 8 });
    this.debugStatsLabel = label;

    this.debugMenuNode = createUINode('DbgMenu', this.debugRoot, 180, 186);
    this.debugMenuNode.setPosition(-12, -112, 0);
    drawStyledPanel(this.debugMenuNode, { fillHex: '#181818', alpha: 230, radius: 10, strokeHex: '#FF9800', strokeWidth: 1.4 });

    const actions: Array<{ text: string; fn: () => void }> = [
      { text: '+500 金币', fn: () => OrderMgr.addCoins(500) },
      { text: '立即派单', fn: () => OrderMgr.generateAndShowOffers() },
      {
        text: '切城市(MVP/4x4)',
        fn: () => {
          this.cityMode = this.cityMode === 'mvp' ? 'full' : 'mvp';
          this.onToggleCityMode?.(this.cityMode);
        },
      },
      {
        text: '满电+修车',
        fn: () => {
          const car = ConfigMgr.getCar(SaveMgr.data.currentCarId);
          SaveMgr.data.battery = car.batteryCapacity;
          SaveMgr.data.carDamage = 0;
          EventMgr.emit('economy:battery_changed', { battery: car.batteryCapacity, maxBattery: car.batteryCapacity, lowWarning: false });
          EventMgr.emit('economy:damage_changed', { damage: 0, maxDamage: 100, degraded: false });
        },
      },
    ];

    actions.forEach((a, i) => {
      const btn = createUINode(`DbgBtn_${i}`, this.debugMenuNode, 160, 34);
      btn.setPosition(0, 62 - i * 42, 0);
      makeButton(btn, '#37474F', a.text, 12, a.fn, '#FF9800', { radius: 8 });
    });

    this.debugMenuNode.active = false;
  }

  // =========================================================================
  // 6. 事件绑定
  // =========================================================================
  private bindEvents(): void {
    EventMgr.on('order:voice_subtitle', (ev) => {
      this.orderSubtitleLabel.string = `🔊 播报：${ev.text}`;
    });

    EventMgr.on('order:offers_ready', (ev) => {
      this.showOrderOffers(ev.offers, ev.countdownSec);
    });

    EventMgr.on('order:offer_countdown', (ev) => {
      const sec = Math.ceil(ev.remainingSec);
      this.orderCountdownLabel.string = `抢单倒计时：${sec}s`;
      this.orderCountdownLabel.color = hexColor(ev.shake ? UI_COLORS.red : UI_COLORS.cyanBright);
      const cUi = this.orderCardPanel.getComponent(UITransform)!;
      drawProgressBar(
        this.orderCountdownBarG,
        cUi.width - 52,
        10,
        ev.remainingSec / this.orderTotalCountdown,
        ev.shake ? UI_COLORS.red : UI_COLORS.cyanBright
      );
      if (ev.shake) {
        this.orderCardPanel.setPosition(Math.sin(ev.remainingSec * 32) * 5, 0, 0);
      } else {
        this.orderCardPanel.setPosition(0, 0, 0);
      }
    });

    EventMgr.on('order:state_changed', (ev) => {
      if (ev.next !== 'SELECT' && this.orderRoot.active) {
        this.orderRoot.active = false;
        this.carCtrl?.setPopupSlowStop(false);
      }
    });

    EventMgr.on('order:settlement_ready', (ev) => {
      this.showSettlement(ev.summary);
    });

    EventMgr.on('order:daily_bill_ready', (ev) => {
      this.subViews.showBill(ev.bill, false);
      this.syncPauseAndOfferState();
    });

    EventMgr.on('order:event_pause', (ev) => {
      this.eventPauseLabel.string = ev.message;
      this.eventPauseRoot.setSiblingIndex(this.node.children.length - 1);
      this.eventPauseRoot.active = true;
      this.syncPauseAndOfferState();
    });

    EventMgr.on('ui:open_garage', () => {
      this.subViews.showGarage();
      this.syncPauseAndOfferState();
    });

    EventMgr.on('ui:open_bill', () => {
      this.openManualBill();
    });

    EventMgr.on('ui:open_settings', () => {
      this.subViews.showSettings();
      this.syncPauseAndOfferState();
    });

    EventMgr.on('ui:open_lobby', () => {
      this.openLobby();
    });

    EventMgr.on('ui:request_back_confirm', () => {
      // Esc / 返回键智能关闭当前顶层弹窗，防止多弹窗叠罗汉
      if (this.backConfirmRoot.active) {
        this.backConfirmRoot.active = false;
        this.syncPauseAndOfferState();
        return;
      }
      if (this.subViews.settingsRoot.active) {
        this.subViews.settingsRoot.active = false;
        this.syncPauseAndOfferState();
        return;
      }
      if (this.subViews.garageRoot.active) {
        this.subViews.garageRoot.active = false;
        this.syncPauseAndOfferState();
        return;
      }
      if (this.subViews.billRoot.active) {
        this.subViews.billRoot.active = false;
        this.syncPauseAndOfferState();
        return;
      }
      if (this.orderRoot.active) {
        OrderMgr.skipOffers();
        return;
      }
      this.backConfirmRoot.setSiblingIndex(this.node.children.length - 1);
      this.backConfirmRoot.active = true;
      this.syncPauseAndOfferState();
    });

    EventMgr.on('tutorial:step_changed', () => {
      this.refreshTutorialUI();
      if (!TutorialMgr.isCompleted && TutorialMgr.currentStep === 4) {
        OrderMgr.generateAndShowOffers('p01_worker');
      }
    });
  }

  update(dt: number): void {
    if (!this.hasBlockingModalOpen() && TutorialMgr.tick(dt)) {
      this.tutorialHintLabel.node.active = true;
    }

    if (DEV_DEBUG_ENABLED && this.debugStatsLabel) {
      this.fpsAccum += dt;
      this.fpsFrames++;
      if (this.fpsAccum >= 0.5) {
        this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
        this.fpsAccum = 0;
        this.fpsFrames = 0;
        const dc = (director.root?.device as { numDrawCalls?: number } | undefined)?.numDrawCalls ?? 0;
        const tag = this.debugExpanded ? '收起' : '展开';
        this.debugStatsLabel.string = `DEV ${this.currentFps}FPS DC:${dc} · ${tag}`;
      }
    }
  }
}
