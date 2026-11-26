import {
  _decorator,
  BoxCollider,
  Component,
  EventKeyboard,
  geometry,
  ICollisionEvent,
  Input,
  input,
  KeyCode,
  Node,
  PhysicsSystem,
  Vec3,
} from 'cc';
import { AudioMgr } from '../core/AudioMgr';
import { EventMgr } from '../core/EventMgr';
import { ConfigMgr } from '../data/ConfigMgr';
import { SaveMgr } from '../data/SaveMgr';
import { PlatformMgr } from '../platform/PlatformMgr';
import {
  type AABB2D,
  type CarKinematicsState,
  type CarPhysicsParams,
  resolveAabbPushOut,
  stepCarKinematics,
} from './CarPhysicsMath';

const { ccclass, property } = _decorator;

/**
 * 假物理车辆控制器（第 4 章修订版）：
 * - 只管输入、速度、转向、碰撞推挤/回滚与车身假动作
 * - 不直接发金币或弹 UI，所有跨模块通知均通过 EventMgr
 */
@ccclass('CarController')
export class CarController extends Component {
  @property(Node)
  carBody: Node | null = null;

  @property([Node])
  frontWheels: Node[] = [];

  @property([Node])
  allWheels: Node[] = [];

  @property(Node)
  navArrow: Node | null = null;

  private readonly state: CarKinematicsState = {
    x: 0,
    z: 0,
    yawDeg: 0,
    currentSpeed: 0,
    reverseHoldTimer: 0,
    isReversing: false,
    bodyRollDeg: 0,
    bodyPitchDeg: 0,
    wheelSteerDeg: 0,
  };

  private readonly params: CarPhysicsParams = {
    maxSpeed: 20,
    acceleration: 14,
    brakeForce: 32,
    turnSpeedDeg: 115,
    naturalDampingK: 2.5,
    reverseHoldDelaySec: 0.3,
    reverseMaxSpeed: -6,
    stopSpeedThreshold: 0.5,
  };

  // Touch + Keyboard input channels
  private touchThrottle = 0;
  private touchBrake = 0;
  private touchSteer = 0;
  private keyThrottle = 0;
  private keyBrake = 0;
  private keyLeft = 0;
  private keyRight = 0;

  private popupSlowStop = false;
  private paused = false;
  private inStrictLimitZone = false;
  private activeSpeedLimit = 999;

  // Collision & static AABB list
  private staticAABBs: AABB2D[] = [];
  private cityHalfBound = 160;
  private lastValidX = 0;
  private lastValidZ = 0;
  private preStepSpeed = 0;
  private collisionCooldown = 0;
  private reverseBeepTimer = 0;
  private brakeSfxCooldown = 0;
  private hardEventCooldown = 0;

  // Pre-allocated scratch objects (第 8.4 节：update 内禁止 new 对象)
  private readonly tmpPos = new Vec3();
  private readonly tmpEuler = new Vec3();
  private readonly tmpRay = new geometry.Ray();
  private boxCollider: BoxCollider | null = null;
  private wheelSpinDeg = 0;

  get currentSpeed(): number {
    return this.state.currentSpeed;
  }

  get yawDeg(): number {
    return this.state.yawDeg;
  }

  get worldX(): number {
    return this.state.x;
  }

  get worldZ(): number {
    return this.state.z;
  }

  get isBraking(): boolean {
    return Math.max(this.touchBrake, this.keyBrake) > 0.05 || this.popupSlowStop;
  }

  get isReversing(): boolean {
    return this.state.isReversing;
  }

  get wheelSteerDeg(): number {
    return this.state.wheelSteerDeg;
  }

  get bodyRollDeg(): number {
    return this.state.bodyRollDeg;
  }

  get bodyPitchDeg(): number {
    return this.state.bodyPitchDeg;
  }

  setFirstPersonVisual(isFirstPerson: boolean): void {
    if (!this.carBody) return;
    for (const child of this.carBody.children) {
      if (child.name === 'NavArrow') {
        child.setPosition(0, isFirstPerson ? 2.05 : 2.25, isFirstPerson ? -3.4 : 0);
        child.setScale(isFirstPerson ? 0.65 : 1.0, isFirstPerson ? 0.65 : 1.0, isFirstPerson ? 0.65 : 1.0);
        continue;
      }
      child.active = !isFirstPerson;
    }
  }

  onLoad(): void {
    this.boxCollider = this.getComponent(BoxCollider);
    if (this.boxCollider) {
      this.boxCollider.on('onTriggerEnter', this.onTriggerEnter, this);
      this.boxCollider.on('onTriggerStay', this.onTriggerStay, this);
    }

    input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.on(Input.EventType.KEY_UP, this.onKeyUp, this);

    EventMgr.on('economy:car_changed', () => this.refreshStatsFromConfig());
    EventMgr.on('economy:upgrade_bought', () => this.refreshStatsFromConfig());
    EventMgr.on('economy:damage_changed', () => this.refreshStatsFromConfig());
  }

  onDestroy(): void {
    if (this.boxCollider) {
      this.boxCollider.off('onTriggerEnter', this.onTriggerEnter, this);
      this.boxCollider.off('onTriggerStay', this.onTriggerStay, this);
    }
    input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.off(Input.EventType.KEY_UP, this.onKeyUp, this);
  }

  setCityColliders(boxes: AABB2D[], halfBound: number): void {
    this.staticAABBs = boxes;
    this.cityHalfBound = halfBound;
  }

  setPositionAndYaw(x: number, z: number, yawDeg: number): void {
    this.state.x = x;
    this.state.z = z;
    this.state.yawDeg = yawDeg;
    this.state.currentSpeed = 0;
    this.state.reverseHoldTimer = 0;
    this.state.isReversing = false;
    this.lastValidX = x;
    this.lastValidZ = z;
    this.node.setPosition(x, 0, z);
    this.node.setRotationFromEuler(0, yawDeg, 0);
  }

  setTouchInput(throttle: number, brake: number, steer: number): void {
    this.touchThrottle = throttle;
    this.touchBrake = brake;
    this.touchSteer = steer;
  }

  setPopupSlowStop(active: boolean): void {
    this.popupSlowStop = active;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  setSpeedLimitZone(inZone: boolean, limit: number): void {
    this.inStrictLimitZone = inZone;
    this.activeSpeedLimit = limit;
  }

  refreshStatsFromConfig(): void {
    if (!ConfigMgr.isLoaded) return;
    const save = SaveMgr.data;
    const car = ConfigMgr.getCar(save.currentCarId);
    const econ = ConfigMgr.all.economy;
    const upgrades = SaveMgr.getCarUpgrades(car.id);

    const powerLine = econ.upgrades.lines.find((l) => l.id === 'power');
    const accelBonus = 1 + upgrades.power * (powerLine?.accelBonusPerLevel ?? 0.06);
    const speedBonus = 1 + upgrades.power * (powerLine?.maxSpeedBonusPerLevel ?? 0.03);
    const damageScale =
      save.carDamage >= econ.violations.collision.maxDamage
        ? econ.violations.collision.damagedSpeedScale
        : 1.0;

    this.params.maxSpeed = car.maxSpeed * speedBonus * damageScale;
    this.params.acceleration = car.acceleration * accelBonus;
    this.params.brakeForce = car.brakeForce;
    this.params.turnSpeedDeg = car.turnSpeed;
    this.params.naturalDampingK = econ.physicsBaseline.naturalDampingK;
    this.params.reverseHoldDelaySec = econ.physicsBaseline.reverseHoldDelaySec;
    this.params.reverseMaxSpeed = econ.physicsBaseline.reverseMaxSpeed;
    this.params.stopSpeedThreshold = econ.physicsBaseline.stopSpeedThreshold;
  }

  update(dt: number): void {
    if (this.paused) return;

    this.collisionCooldown = Math.max(0, this.collisionCooldown - dt);
    this.brakeSfxCooldown = Math.max(0, this.brakeSfxCooldown - dt);
    this.hardEventCooldown = Math.max(0, this.hardEventCooldown - dt);

    // 1. 记录上一帧合法位置与碰前速度（防推挤回滚污染读数，第 4.3 节 & 附录 C3）
    this.lastValidX = this.state.x;
    this.lastValidZ = this.state.z;
    this.preStepSpeed = this.state.currentSpeed;

    const throttle = Math.max(this.touchThrottle, this.keyThrottle);
    const brake = Math.max(this.touchBrake, this.keyBrake);
    const keySteer = this.keyRight - this.keyLeft;
    const steer = Math.abs(this.touchSteer) > 0.01 ? this.touchSteer : keySteer;

    // 2. 移动前短射线预检（1.2 米射线命中建筑时提前阻挡限速，第 4.3 节）
    if (this.state.currentSpeed > 4 && PhysicsSystem.instance) {
      const rad = (this.state.yawDeg * Math.PI) / 180;
      this.tmpRay.o.set(this.state.x, 0.7, this.state.z);
      this.tmpRay.d.set(-Math.sin(rad), 0, -Math.cos(rad));
      if (PhysicsSystem.instance.raycastClosest(this.tmpRay, 0xffffffff, 1.2, true)) {
        const hitNode = PhysicsSystem.instance.raycastClosestResult.collider?.node;
        if (hitNode && hitNode !== this.node && hitNode.name.startsWith('Building_')) {
          this.state.currentSpeed = Math.min(this.state.currentSpeed, 4);
        }
      }
    }

    const settings = SaveMgr.data.settings;
    const metrics = stepCarKinematics(
      this.state,
      {
        throttle,
        brake,
        steer,
        autoCruise: settings.autoCruise,
        autoCenter: settings.autoCenter,
        popupSlowStop: this.popupSlowStop,
        dt,
      },
      this.params
    );

    // 3. 城市边界约束
    const bound = this.cityHalfBound;
    if (this.state.x < -bound) {
      this.state.x = -bound;
      this.state.currentSpeed *= 0.3;
    } else if (this.state.x > bound) {
      this.state.x = bound;
      this.state.currentSpeed *= 0.3;
    }
    if (this.state.z < -bound) {
      this.state.z = -bound;
      this.state.currentSpeed *= 0.3;
    } else if (this.state.z > bound) {
      this.state.z = bound;
      this.state.currentSpeed *= 0.3;
    }

    // 4. AABB 推挤求解，使用合理车身包围半径，避免转弯挂碰远端墙角（第 4.3 节）
    const push = resolveAabbPushOut(this.state.x, this.state.z, 1.05, 1.05, this.staticAABBs);
    if (push.collided) {
      this.state.x = push.x;
      this.state.z = push.z;
      this.handleCollisionImpact(Math.abs(this.preStepSpeed), push.tag, push.normalX, push.normalZ);
    }

    // 5. 应用变换与车身假悬挂动画
    this.tmpPos.set(this.state.x, 0, this.state.z);
    this.node.setPosition(this.tmpPos);
    this.tmpEuler.set(0, this.state.yawDeg, 0);
    this.node.setRotationFromEuler(this.tmpEuler);

    if (this.carBody) {
      this.tmpEuler.set(this.state.bodyPitchDeg, 0, this.state.bodyRollDeg);
      this.carBody.setRotationFromEuler(this.tmpEuler);
    }

    this.wheelSpinDeg = (this.wheelSpinDeg - this.state.currentSpeed * dt * 130) % 360;
    for (let i = 0; i < this.frontWheels.length; i++) {
      this.tmpEuler.set(this.wheelSpinDeg, this.state.wheelSteerDeg, 0);
      this.frontWheels[i].setRotationFromEuler(this.tmpEuler);
    }
    for (let i = 0; i < this.allWheels.length; i++) {
      const w = this.allWheels[i];
      if (this.frontWheels.indexOf(w) < 0) {
        this.tmpEuler.set(this.wheelSpinDeg, 0, 0);
        w.setRotationFromEuler(this.tmpEuler);
      }
    }

    // 6. 音效与事件反馈
    if (brake > 0.2 && this.preStepSpeed > 8 && this.brakeSfxCooldown <= 0) {
      this.brakeSfxCooldown = 0.6;
      AudioMgr.playSfx('brake');
    }
    if (this.state.isReversing && this.state.currentSpeed < -0.5) {
      this.reverseBeepTimer -= dt;
      if (this.reverseBeepTimer <= 0) {
        this.reverseBeepTimer = 0.75;
        AudioMgr.playSfx('reverse_beep');
      }
    } else {
      this.reverseBeepTimer = 0;
    }

    if (this.hardEventCooldown <= 0) {
      if (metrics.decelRate >= 12 && this.preStepSpeed > 8) {
        this.hardEventCooldown = 0.55;
        EventMgr.emit('car:hard_brake', { decel: metrics.decelRate });
      } else if (metrics.steerRate >= 0.7 && Math.abs(this.state.currentSpeed) >= 10) {
        this.hardEventCooldown = 0.55;
        EventMgr.emit('car:hard_turn', { steer: metrics.steerRate, speed: Math.abs(this.state.currentSpeed) });
      }
    }

    EventMgr.emit('car:speed_changed', {
      speed: this.state.currentSpeed,
      maxSpeed: this.params.maxSpeed,
      isReversing: this.state.isReversing,
      inSpeedLimitZone: this.inStrictLimitZone,
      speedLimit: this.activeSpeedLimit,
    });
    EventMgr.emit('car:position_updated', {
      x: this.state.x,
      y: 0,
      z: this.state.z,
      yawDeg: this.state.yawDeg,
      speed: this.state.currentSpeed,
    });
  }

  private handleCollisionImpact(
    impactSpeed: number,
    tag: 'building' | 'curb' | 'traffic' | 'prop',
    normalX: number,
    normalZ: number
  ): void {
    // 速度小幅反弹或清零，防止连续吃入墙壁
    this.state.currentSpeed = -Math.sign(this.preStepSpeed || 1) * Math.min(3.5, impactSpeed * 0.28);

    if (this.collisionCooldown > 0) return;
    this.collisionCooldown = 0.55;

    AudioMgr.playSfx('collision');
    PlatformMgr.vibrateShort(impactSpeed > 12 ? 65 : 35);
    EventMgr.emit('car:collision', {
      impactSpeed,
      targetTag: tag,
      normalX,
      normalZ,
    });
  }

  private onTriggerEnter(event: ICollisionEvent): void {
    this.handleTriggerCollision(event, true);
  }

  private onTriggerStay(event: ICollisionEvent): void {
    this.handleTriggerCollision(event, false);
  }

  private handleTriggerCollision(event: ICollisionEvent, isEnter: boolean): void {
    const otherName = event.otherCollider?.node?.name ?? '';
    if (!otherName) return;

    if (otherName.startsWith('Building_') || otherName.startsWith('TrafficCar_')) {
      const otherPos = event.otherCollider.node.worldPosition;
      let dx = this.state.x - otherPos.x;
      let dz = this.state.z - otherPos.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;

      // 上一帧合法位置回滚 + 轻量推挤，保证绝不穿进建筑/社会车
      this.state.x = this.lastValidX + dx * 0.25;
      this.state.z = this.lastValidZ + dz * 0.25;
      this.node.setPosition(this.state.x, 0, this.state.z);

      if (isEnter) {
        const tag = otherName.startsWith('TrafficCar_') ? 'traffic' : 'building';
        this.handleCollisionImpact(Math.abs(this.preStepSpeed), tag, dx, dz);
      }
    } else if (otherName.startsWith('Prop_') && isEnter) {
      this.handleCollisionImpact(Math.min(4, Math.abs(this.preStepSpeed)), 'prop', 0, 1);
    }
  }

  private onKeyDown(event: EventKeyboard): void {
    switch (event.keyCode) {
      case KeyCode.KEY_W:
      case KeyCode.ARROW_UP:
        this.keyThrottle = 1;
        break;
      case KeyCode.KEY_S:
      case KeyCode.ARROW_DOWN:
        this.keyBrake = 1;
        break;
      case KeyCode.KEY_A:
      case KeyCode.ARROW_LEFT:
        this.keyLeft = 1;
        break;
      case KeyCode.KEY_D:
      case KeyCode.ARROW_RIGHT:
        this.keyRight = 1;
        break;
      case KeyCode.KEY_V:
        EventMgr.emit('camera:toggle_view', undefined);
        break;
      case KeyCode.KEY_H:
        AudioMgr.playSfx('horn');
        break;
    }
  }

  private onKeyUp(event: EventKeyboard): void {
    switch (event.keyCode) {
      case KeyCode.KEY_W:
      case KeyCode.ARROW_UP:
        this.keyThrottle = 0;
        break;
      case KeyCode.KEY_S:
      case KeyCode.ARROW_DOWN:
        this.keyBrake = 0;
        break;
      case KeyCode.KEY_A:
      case KeyCode.ARROW_LEFT:
        this.keyLeft = 0;
        break;
      case KeyCode.KEY_D:
      case KeyCode.ARROW_RIGHT:
        this.keyRight = 0;
        break;
    }
  }
}
