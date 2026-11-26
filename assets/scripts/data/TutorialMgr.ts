import { EventMgr } from '../core/EventMgr';
import { ConfigMgr } from './ConfigMgr';
import { SaveMgr } from './SaveMgr';

export interface TutorialStepSpec {
  step: number;
  prompt: string;
  actionLabel?: string;
}

const TUTORIAL_STEPS: TutorialStepSpec[] = [
  { step: 1, prompt: '欢迎来到微缩星城！点击「开始接单」开启你的网约车逆袭之路', actionLabel: '开始接单' },
  { step: 2, prompt: '按住左下「左转 / 右转」完成一次左转和一次右转（自动巡航已开启）' },
  { step: 3, prompt: '刹车只减速不自动倒车，停稳后再按才是倒车。加速到 10m/s 后刹停一次！' },
  { step: 4, prompt: '叮咚！教学订单来了，点击订单卡片接单吧' },
  { step: 5, prompt: '跟着车顶 3D 箭头和地面亮线开到绿色接客光柱，减速停下接乘客' },
  { step: 6, prompt: '乘客已上车！注意顶部气泡与规则条，稳稳送到黄色送达光柱' },
  { step: 7, prompt: '送达成功！点击「领取」入账（赠送 200 元新人启动金）' },
  { step: 8, prompt: '打开车库看看下一辆目标车辆进度，或直接继续接单！' },
];

/**
 * 8 步新手引导管理器（附录 D 表 D1）：
 * - 引导期间不计罚款、不触发失败态
 * - 进度实时入存档，中途退出重进从未完成步继续
 * - 任一步 20 秒无操作触发高亮闪烁提示
 */
class TutorialManager {
  private didTurnLeft = false;
  private didTurnRight = false;
  private reachedTenMps = false;
  private idleSec = 0;
  private hintShown = false;

  get currentStep(): number {
    return SaveMgr.data.tutorialStep;
  }

  get isCompleted(): boolean {
    return SaveMgr.data.tutorialCompleted;
  }

  getSpec(step = this.currentStep): TutorialStepSpec | null {
    return TUTORIAL_STEPS.find((s) => s.step === step) ?? null;
  }

  init(): void {
    this.didTurnLeft = false;
    this.didTurnRight = false;
    this.reachedTenMps = false;
    this.idleSec = 0;
    this.hintShown = false;

    EventMgr.on('car:speed_changed', (ev) => {
      if (this.isCompleted) return;
      if (this.currentStep === 3) {
        if (ev.speed >= 10) this.reachedTenMps = true;
        if (this.reachedTenMps && Math.abs(ev.speed) <= 0.4) {
          this.advanceTo(4);
        }
      }
    });

    EventMgr.on('order:accepted', () => {
      if (!this.isCompleted && this.currentStep === 4) {
        this.advanceTo(5);
      }
    });

    EventMgr.on('order:passenger_boarded', () => {
      if (!this.isCompleted && this.currentStep === 5) {
        this.advanceTo(6);
      }
    });

    EventMgr.on('order:settlement_ready', () => {
      if (!this.isCompleted && this.currentStep === 6) {
        this.advanceTo(7);
      }
    });
  }

  startOver(): void {
    SaveMgr.data.tutorialCompleted = false;
    SaveMgr.data.tutorialStep = 1;
    this.didTurnLeft = false;
    this.didTurnRight = false;
    this.reachedTenMps = false;
    SaveMgr.saveImmediate();
    EventMgr.emit('tutorial:step_changed', { step: 1, completed: false });
  }

  skipTutorial(): void {
    SaveMgr.data.tutorialCompleted = true;
    SaveMgr.data.tutorialStep = 8;
    if (SaveMgr.data.coins < 200) {
      SaveMgr.data.coins += 200;
      EventMgr.emit('economy:coins_changed', { coins: SaveMgr.data.coins, delta: 200 });
    }
    SaveMgr.saveImmediate();
    EventMgr.emit('tutorial:step_changed', { step: 8, completed: true });
  }

  onClickStartButton(): void {
    if (!this.isCompleted && this.currentStep === 1) {
      this.advanceTo(2);
    }
  }

  onSteerInput(steer: number): void {
    if (this.isCompleted || this.currentStep !== 2) return;
    if (steer < -0.2) this.didTurnLeft = true;
    if (steer > 0.2) this.didTurnRight = true;
    if (this.didTurnLeft && this.didTurnRight) {
      this.advanceTo(3);
    }
  }

  onClaimTutorialSettlement(): void {
    if (!this.isCompleted && this.currentStep === 7) {
      const reward = ConfigMgr.isLoaded ? ConfigMgr.all.economy.dayCycle.tutorialInitialCoins : 200;
      SaveMgr.data.coins += reward;
      EventMgr.emit('economy:coins_changed', { coins: SaveMgr.data.coins, delta: reward });
      this.advanceTo(8);
    }
  }

  onGarageOpenedOrContinue(): void {
    if (!this.isCompleted && this.currentStep === 8) {
      SaveMgr.data.tutorialCompleted = true;
      SaveMgr.saveImmediate();
      EventMgr.emit('tutorial:step_changed', { step: 8, completed: true });
    }
  }

  tick(dt: number): boolean {
    if (this.isCompleted) return false;
    this.idleSec += dt;
    if (this.idleSec >= 20 && !this.hintShown) {
      this.hintShown = true;
      return true;
    }
    return false;
  }

  private advanceTo(nextStep: number): void {
    this.idleSec = 0;
    this.hintShown = false;
    SaveMgr.data.tutorialStep = nextStep;
    SaveMgr.saveImmediate();
    EventMgr.emit('tutorial:step_changed', { step: nextStep, completed: false });
  }
}

export const TutorialMgr = new TutorialManager();
