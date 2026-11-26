import { _decorator, Camera, Component, Node, Vec3 } from 'cc';
import { EventMgr } from '../core/EventMgr';
import { CarController } from './CarController';
import { expDampFactor } from './CarPhysicsMath';

const { ccclass, property } = _decorator;

export type CameraViewMode = 'third' | 'first';

/**
 * 车载跟随相机（支持第三人称俯瞰追尾 + 第一人称驾驶舱视角一键切换）
 */
@ccclass('FollowCamera')
export class FollowCamera extends Component {
  @property(Node)
  target: Node | null = null;

  @property
  followDistance = 10.2;

  @property
  followHeight = 4.6;

  @property
  lookAheadDistance = 9.0;

  @property
  fovMin = 56;

  @property
  fovMax = 68;

  private cam: Camera | null = null;
  private carCtrl: CarController | null = null;
  private smoothedYawDeg = 0;
  private initialized = false;
  private viewMode: CameraViewMode = 'third';

  // Pre-allocated scratch vectors
  private readonly desiredPos = new Vec3();
  private readonly currentPos = new Vec3();
  private readonly lookAtPos = new Vec3();

  get currentViewMode(): CameraViewMode {
    return this.viewMode;
  }

  onLoad(): void {
    this.cam = this.getComponent(Camera);
    if (this.cam) {
      this.cam.fov = this.fovMin;
      this.cam.near = 0.8;
      this.cam.far = 150;
    }
    EventMgr.on('camera:toggle_view', () => {
      this.toggleViewMode();
    });
  }

  setViewMode(mode: CameraViewMode): void {
    if (this.viewMode === mode) return;
    this.viewMode = mode;
    this.initialized = false;
    if (this.cam) {
      this.cam.near = mode === 'first' ? 0.25 : 0.8;
    }
    this.carCtrl?.setFirstPersonVisual(mode === 'first');
    EventMgr.emit('camera:view_mode_changed', { mode });
  }

  toggleViewMode(): CameraViewMode {
    const next: CameraViewMode = this.viewMode === 'third' ? 'first' : 'third';
    this.setViewMode(next);
    return next;
  }

  bindTarget(carNode: Node): void {
    this.target = carNode;
    this.carCtrl = carNode.getComponent(CarController);
    this.smoothedYawDeg = this.carCtrl ? this.carCtrl.yawDeg : 0;
    this.initialized = false;
    this.carCtrl?.setFirstPersonVisual(this.viewMode === 'first');
  }

  lateUpdate(dt: number): void {
    if (!this.target) return;
    if (!this.carCtrl) {
      this.carCtrl = this.target.getComponent(CarController);
    }

    const targetYaw = this.carCtrl ? this.carCtrl.yawDeg : 0;
    const speed = this.carCtrl ? Math.abs(this.carCtrl.currentSpeed) : 0;
    const tp = this.target.worldPosition;

    if (this.viewMode === 'first') {
      // 第一人称驾驶位视角：位于前排主驾位置，视野贴近真实挡风玻璃与前路
      this.smoothedYawDeg = targetYaw;
      const rad = (targetYaw * Math.PI) / 180;
      const fwdX = -Math.sin(rad);
      const fwdZ = -Math.cos(rad);
      const rightX = Math.cos(rad);
      const rightZ = -Math.sin(rad);
      const seatRightOffset = -0.22;
      const pitchDip = this.carCtrl ? this.carCtrl.bodyPitchDeg * 0.04 : 0;

      this.desiredPos.set(
        tp.x + rightX * seatRightOffset - fwdX * 0.05,
        tp.y + 1.24 - pitchDip * 0.25,
        tp.z + rightZ * seatRightOffset - fwdZ * 0.05
      );
      this.node.setPosition(this.desiredPos);

      this.lookAtPos.set(
        this.desiredPos.x + fwdX * 32,
        1.15 - pitchDip,
        this.desiredPos.z + fwdZ * 32
      );
      this.node.lookAt(this.lookAtPos);

      if (this.cam) {
        const speedT = Math.min(1, speed / 30);
        const targetFov = 62 + 10 * speedT;
        this.cam.fov += (targetFov - this.cam.fov) * expDampFactor(6.0, dt);
      }
      return;
    }

    if (!this.initialized) {
      this.smoothedYawDeg = targetYaw;
    } else {
      // 约 0.15s 级延迟跟随转弯，避免相机硬绑车头
      let yawDiff = targetYaw - this.smoothedYawDeg;
      while (yawDiff > 180) yawDiff -= 360;
      while (yawDiff < -180) yawDiff += 360;
      this.smoothedYawDeg += yawDiff * expDampFactor(6.8, dt);
    }

    const rad = (this.smoothedYawDeg * Math.PI) / 180;
    const fwdX = -Math.sin(rad);
    const fwdZ = -Math.cos(rad);

    this.desiredPos.set(
      tp.x - fwdX * this.followDistance,
      tp.y + this.followHeight,
      tp.z - fwdZ * this.followDistance
    );

    if (!this.initialized) {
      this.node.setPosition(this.desiredPos);
      this.initialized = true;
    } else {
      this.node.getPosition(this.currentPos);
      const posFactor = expDampFactor(9.5, dt);
      Vec3.lerp(this.currentPos, this.currentPos, this.desiredPos, posFactor);
      this.node.setPosition(this.currentPos);
    }

    this.lookAtPos.set(
      tp.x + fwdX * this.lookAheadDistance,
      tp.y + 1.4,
      tp.z + fwdZ * this.lookAheadDistance
    );
    this.node.lookAt(this.lookAtPos);

    if (this.cam) {
      const speedT = Math.min(1, speed / 30);
      const targetFov = this.fovMin + (this.fovMax - this.fovMin) * speedT;
      this.cam.fov += (targetFov - this.cam.fov) * expDampFactor(5.0, dt);
    }
  }
}
