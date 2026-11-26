import type {
  DailyBillSummary,
  GameSettings,
  OrderCardOffer,
  OrderState,
  PauseEventKind,
  SettlementSummary,
  ViolationRecord,
} from '../data/ConfigTypes';

export interface GameEventMap {
  'car:speed_changed': { speed: number; maxSpeed: number; isReversing: boolean; inSpeedLimitZone: boolean; speedLimit: number };
  'car:collision': { impactSpeed: number; targetTag: 'building' | 'curb' | 'traffic' | 'prop'; normalX: number; normalZ: number };
  'car:hard_brake': { decel: number };
  'car:hard_turn': { steer: number; speed: number };
  'car:solid_line': { duration: number; crossedCenter: boolean };
  'car:red_light_cross': { nodeId: string; speed: number; hadRecentRearEnd: boolean; wasStoppedBefore: boolean };
  'car:position_updated': { x: number; y: number; z: number; yawDeg: number; speed: number };

  'nav:route_updated': { targetX: number; targetZ: number; distanceMeters: number; remainingMeters: number; waypointCount: number };
  'nav:landmark_passed': { poiId: string; name: string };
  'nav:beacon_entered': { kind: 'pickup' | 'dropoff' | 'charge' | 'wash' | 'repair'; poiId: string };

  'order:state_changed': { prev: OrderState; next: OrderState; reason?: string };
  'order:offers_ready': { offers: OrderCardOffer[]; countdownSec: number };
  'order:offer_countdown': { remainingSec: number; shake: boolean };
  'order:accepted': { offer: OrderCardOffer };
  'order:passenger_boarded': { offer: OrderCardOffer; entryLine: string };
  'order:dialogue_bubble': { speaker: string; text: string; mood?: 'normal' | 'warn' | 'happy' };
  'order:rule_progress': { pluginType: string; label: string; value: number; maxValue: number; warning: boolean; extraText?: string };
  'order:settlement_ready': { summary: SettlementSummary };
  'order:daily_bill_ready': { bill: DailyBillSummary };
  'order:event_pause': { kind: PauseEventKind; cost: number; message: string };

  'violation:recorded': ViolationRecord;
  'violation:platform_warning': { streak: number; message: string };

  'economy:coins_changed': { coins: number; delta: number };
  'economy:battery_changed': { battery: number; maxBattery: number; lowWarning: boolean };
  'economy:damage_changed': { damage: number; maxDamage: number; degraded: boolean };
  'economy:car_changed': { carId: string };
  'economy:upgrade_bought': { carId: string; lineId: string; level: number };

  'tutorial:step_changed': { step: number; completed: boolean };
  'settings:changed': GameSettings;
  'ui:open_garage': undefined;
  'ui:open_settings': undefined;
  'ui:open_bill': undefined;
  'ui:open_lobby': undefined;
  'ui:start_driving': undefined;
  'ui:request_back_confirm': undefined;
  'ui:toast': { message: string; isError?: boolean };
  'traffic:pedestrian_bubble': { text: string };
  'order:voice_subtitle': { text: string };
  'camera:toggle_view': undefined;
  'camera:view_mode_changed': { mode: 'third' | 'first' };
  'time:slot_changed': { isNight: boolean; orderIndexInDay: number };
}

type Listener<T> = (payload: T) => void;

/**
 * 全局事件总线：各业务模块仅通过事件通信，严禁循环/直接耦合（第 8.3 节）
 */
export class EventBus {
  private readonly listeners = new Map<keyof GameEventMap, Set<Listener<unknown>>>();

  on<K extends keyof GameEventMap>(event: K, fn: Listener<GameEventMap[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const wrapped = fn as Listener<unknown>;
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  }

  off<K extends keyof GameEventMap>(event: K, fn: Listener<GameEventMap[K]>): void {
    this.listeners.get(event)?.delete(fn as Listener<unknown>);
  }

  emit<K extends keyof GameEventMap>(event: K, payload: GameEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    for (const fn of Array.from(set)) {
      (fn as Listener<GameEventMap[K]>)(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}

export const EventMgr = new EventBus();
