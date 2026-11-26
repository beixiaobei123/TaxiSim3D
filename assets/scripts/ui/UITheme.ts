import type { PercentBox } from './UIHelper';

/**
 * 统一视觉设计令牌与附录 D 横屏 HUD 规范（表 D2）
 */
export const UI_COLORS = {
  // 品牌与功能语义色
  gold: '#FFD54F',
  goldDeep: '#FFA000',
  cyan: '#29B6F6',
  cyanBright: '#4FC3F7',
  cyanSoft: '#B3E5FC',
  green: '#00E676',
  greenBtn: '#2E7D32',
  greenBorder: '#69F0AE',
  red: '#FF5252',
  redBtn: '#C62828',
  redBorder: '#FF8A80',
  orange: '#FF7043',
  orangeSoft: '#FFAB91',
  purple: '#AB47BC',
  purpleSoft: '#E1BEE7',

  // 表面层次色（玻璃拟态深空灰蓝体系）
  bgDeep: '#09131D',
  bgPanel: '#101F2E',
  bgCard: '#16293D',
  bgCardHover: '#1D354E',
  bgTrack: '#0A141E',
  borderSubtle: '#2C4A66',
  borderBright: '#4FC3F7',
  textPrimary: '#F5FAFF',
  textSecondary: '#B0C4D8',
  textMuted: '#78909C',
} as const;

/**
 * 严格遵循《开发手册》附录 D 表 D2 的横屏百分比锚点
 */
export const HUD_LAYOUT: Record<string, PercentBox> = {
  // 左上：金币 + 电量 + 车损 (x 2%-26%, y 2%-12%, 宽 24%)
  topLeftStatus: { xPct: 2, yPct: 2, wPct: 24, hPct: 11.5 },
  // 左上状态栏下方快捷功能条
  topLeftActions: { xPct: 2, yPct: 14.5, wPct: 24, hPct: 6.5 },
  // 顶部中央：乘客气泡 + 规则条 (x 28%-72%, y 2%-16%, 宽 44%)
  passengerBar: { xPct: 28, yPct: 2, wPct: 44, hPct: 14 },
  // 顶部中央规则条下方：剩余距离 / 目标 (x 38%-62%, y 17%-23%, 宽 24%)
  navInfo: { xPct: 38, yPct: 17, wPct: 24, hPct: 6 },
  // 右上：暂停 / 设置 (x 88%-98%, y 2%-11%)
  pauseBtn: { xPct: 88, yPct: 2, wPct: 10, hPct: 9 },
  // 右上暂停键下方：辅助小地图 (x 84%-98%, y 13%-34%, 宽 14%)
  minimap: { xPct: 84, yPct: 13, wPct: 14, hPct: 21 },
  // 右下按键上方：车速表 (x 80%-98%, y 44%-56%, 宽 18%)
  speedometer: { xPct: 80, yPct: 43, wPct: 18, hPct: 12 },
  // 左下：左转 / 右转键 (x 2%-24%, y 62%-98%, 间隔 >= 2%)
  leftSteer: { xPct: 2, yPct: 73, wPct: 10, hPct: 24 },
  rightSteer: { xPct: 14, yPct: 73, wPct: 10, hPct: 24 },
  // 右下：油门(上) / 刹车倒车(下) (x 76%-98%, y 58%-98%)
  gasPedal: { xPct: 82, yPct: 58, wPct: 16, hPct: 18.5 },
  brakePedal: { xPct: 82, yPct: 78.5, wPct: 16, hPct: 19 },
  // Toast 提示条与路人冒泡区
  toast: { xPct: 29, yPct: 24.5, wPct: 42, hPct: 6.5 },
  pedBubble: { xPct: 32, yPct: 84, wPct: 36, hPct: 7 },
};
