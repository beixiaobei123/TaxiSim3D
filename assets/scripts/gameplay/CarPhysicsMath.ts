export interface AABB2D {
  id: string;
  tag: 'building' | 'curb' | 'prop';
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface CarStepInput {
  throttle: number;
  brake: number;
  steer: number;
  autoCruise: boolean;
  autoCenter: boolean;
  popupSlowStop: boolean;
  dt: number;
}

export interface CarKinematicsState {
  x: number;
  z: number;
  yawDeg: number;
  currentSpeed: number;
  reverseHoldTimer: number;
  isReversing: boolean;
  bodyRollDeg: number;
  bodyPitchDeg: number;
  wheelSteerDeg: number;
}

export interface CarPhysicsParams {
  maxSpeed: number;
  acceleration: number;
  brakeForce: number;
  turnSpeedDeg: number;
  naturalDampingK: number;
  reverseHoldDelaySec: number;
  reverseMaxSpeed: number;
  stopSpeedThreshold: number;
}

/**
 * 帧率无关指数阻尼系数: 1 - exp(-k * dt)（第 4.2 节评审修正）
 */
export function expDampFactor(k: number, dt: number): number {
  return 1 - Math.exp(-Math.max(0, k) * Math.max(0, dt));
}

/**
 * 假物理车辆单步更新：严格分离油门、刹车与倒车（第 4.2 节）
 */
export function stepCarKinematics(
  state: CarKinematicsState,
  input: CarStepInput,
  params: CarPhysicsParams
): { decelRate: number; steerRate: number } {
  const dt = Math.min(0.05, Math.max(0, input.dt));
  if (dt <= 0) return { decelRate: 0, steerRate: 0 };

  const prevSpeed = state.currentSpeed;
  const throttle = input.popupSlowStop ? 0 : Math.max(0, Math.min(1, input.throttle));
  const brake = input.popupSlowStop ? 0.6 : Math.max(0, Math.min(1, input.brake));
  const rawSteer = input.popupSlowStop ? 0 : Math.max(-1, Math.min(1, input.steer));

  // 自动巡航：起步后保持适中舒适巡航速度（约 55% 极速），主动踩油门才全力提速
  const cruiseSpeedCap = params.maxSpeed * 0.56;
  const effectiveThrottle =
    throttle > 0.01
      ? throttle
      : input.autoCruise &&
          state.currentSpeed > params.stopSpeedThreshold &&
          state.currentSpeed < cruiseSpeedCap &&
          brake <= 0.01 &&
          !input.popupSlowStop &&
          !state.isReversing
        ? 0.38
        : 0;

  if (brake > 0.05) {
    if (state.currentSpeed > params.stopSpeedThreshold) {
      // 刹车仅减速到 0，绝不直接滑向倒车
      state.currentSpeed = Math.max(0, state.currentSpeed - params.brakeForce * brake * dt);
      state.reverseHoldTimer = 0;
      state.isReversing = false;
    } else if (!input.popupSlowStop) {
      // 停稳 0.3 秒后才进入倒车，下限 -6
      if (state.currentSpeed > 0) {
        state.currentSpeed = 0;
      }
      state.reverseHoldTimer += dt;
      if (state.reverseHoldTimer >= params.reverseHoldDelaySec) {
        state.isReversing = true;
        state.currentSpeed = Math.max(
          params.reverseMaxSpeed,
          state.currentSpeed - params.brakeForce * 0.4 * brake * dt
        );
      }
    } else {
      state.currentSpeed = Math.max(0, state.currentSpeed - params.brakeForce * brake * dt);
    }
  } else if (effectiveThrottle > 0.01) {
    state.reverseHoldTimer = 0;
    state.isReversing = false;
    // 渐进平顺加速曲线：起步温和线性，随车速升高扭矩自然衰减，避免瞬间飙到极速撞墙
    const speedRatio = Math.max(0, Math.min(1, state.currentSpeed / Math.max(1, params.maxSpeed)));
    const torqueCurve = 0.42 * (1 - 0.48 * speedRatio);
    state.currentSpeed = Math.min(
      params.maxSpeed,
      state.currentSpeed + params.acceleration * torqueCurve * effectiveThrottle * dt
    );
  } else {
    state.reverseHoldTimer = 0;
    const damp = Math.exp(-params.naturalDampingK * dt);
    state.currentSpeed *= damp;
    if (Math.abs(state.currentSpeed) < 0.05) {
      state.currentSpeed = 0;
      state.isReversing = false;
    }
  }

  // 转向：静止不转；随速先升后抑（高速抑制约 35% 防失控）；倒车反向
  const absSpeed = Math.abs(state.currentSpeed);
  let angularVelDeg = 0;
  if (absSpeed >= 0.25) {
    const speedRatio = Math.min(1, absSpeed / Math.max(1, params.maxSpeed));
    const lowSpeedRamp = Math.min(1, absSpeed / 4.0);
    const highSpeedSuppress = 1 - 0.35 * Math.max(0, (speedRatio - 0.4) / 0.6);
    const steerEfficiency = lowSpeedRamp * highSpeedSuppress;
    const reverseSign = state.currentSpeed < -0.1 ? -1 : 1;
    // 左转增加 yaw（右手坐标系 Y 轴朝上，-Z 为前方时，向左偏转 yaw 增大）
    angularVelDeg = -rawSteer * params.turnSpeedDeg * steerEfficiency * reverseSign;
    state.yawDeg += angularVelDeg * dt;

    // 自动回正与车道辅助对齐（仅在前进、无转向输入且速度 > 4 m/s 时轻柔辅助对正 90 度方向）
    if (input.autoCenter && Math.abs(rawSteer) < 0.05 && state.currentSpeed > 4) {
      const nearest90 = Math.round(state.yawDeg / 90) * 90;
      let diff = nearest90 - state.yawDeg;
      while (diff > 180) diff -= 360;
      while (diff < -180) diff += 360;
      if (Math.abs(diff) < 18) {
        state.yawDeg += diff * expDampFactor(3.5, dt);
      }
    }
  }

  // 位置前推（Cocos 默认局部 -Z 为车头前方，yawDeg=0 朝向 -Z）
  const rad = (state.yawDeg * Math.PI) / 180;
  const dirX = -Math.sin(rad);
  const dirZ = -Math.cos(rad);
  state.x += dirX * state.currentSpeed * dt;
  state.z += dirZ * state.currentSpeed * dt;

  // 假悬挂动作（侧倾、点头、前轮转角）
  const targetRoll = rawSteer * Math.min(1, absSpeed / 12) * 5.5;
  const decelRate = (prevSpeed - state.currentSpeed) / dt;
  const targetPitch = Math.max(-4, Math.min(4, decelRate * 0.18));
  const targetWheelSteer = -rawSteer * 26;
  const suspFactor = expDampFactor(10, dt);
  state.bodyRollDeg += (targetRoll - state.bodyRollDeg) * suspFactor;
  state.bodyPitchDeg += (targetPitch - state.bodyPitchDeg) * suspFactor;
  state.wheelSteerDeg += (targetWheelSteer - state.wheelSteerDeg) * expDampFactor(14, dt);

  return {
    decelRate: Math.max(0, decelRate),
    steerRate: Math.abs(rawSteer),
  };
}

/**
 * AABB 推挤求解（第 4.3 节）：穿透时沿最浅轴推出，确保零穿模停留
 */
export function resolveAabbPushOut(
  cx: number,
  cz: number,
  carRadiusX: number,
  carRadiusZ: number,
  boxes: readonly AABB2D[]
): { collided: boolean; x: number; z: number; normalX: number; normalZ: number; tag: 'building' | 'curb' | 'prop' } {
  let x = cx;
  let z = cz;
  let collided = false;
  let normalX = 0;
  let normalZ = 0;
  let hitTag: 'building' | 'curb' | 'prop' = 'building';

  const r = Math.max(carRadiusX, carRadiusZ);
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    const minX = b.minX - r;
    const maxX = b.maxX + r;
    const minZ = b.minZ - r;
    const maxZ = b.maxZ + r;

    if (x > minX && x < maxX && z > minZ && z < maxZ) {
      collided = true;
      hitTag = b.tag;
      const penLeft = x - minX;
      const penRight = maxX - x;
      const penBottom = z - minZ;
      const penTop = maxZ - z;

      const minPen = Math.min(penLeft, penRight, penBottom, penTop);
      if (minPen === penLeft) {
        x = minX - 0.02;
        normalX = -1;
        normalZ = 0;
      } else if (minPen === penRight) {
        x = maxX + 0.02;
        normalX = 1;
        normalZ = 0;
      } else if (minPen === penBottom) {
        z = minZ - 0.02;
        normalX = 0;
        normalZ = -1;
      } else {
        z = maxZ + 0.02;
        normalX = 0;
        normalZ = 1;
      }
    }
  }

  return { collided, x, z, normalX, normalZ, tag: hitTag };
}
