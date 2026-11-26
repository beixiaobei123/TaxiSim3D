import { Graphics } from 'cc';
import { hexColor } from './UIHelper';
import { UI_COLORS } from './UITheme';

/**
 * 纯矢量 UI 图标与插画库（零外部贴图依赖，任意分辨率清晰锐利）
 */
export function drawCoinIcon(g: Graphics, radius = 11): void {
  g.clear();
  g.fillColor = hexColor('#FFA000', 255);
  g.circle(0, 0, radius);
  g.fill();

  g.fillColor = hexColor('#FFD54F', 255);
  g.circle(0, 0, radius * 0.8);
  g.fill();

  g.strokeColor = hexColor('#FFF8E1', 210);
  g.lineWidth = 1.4;
  g.circle(0, 0, radius * 0.62);
  g.stroke();

  // 简化 ¥ 符号横竖线
  g.strokeColor = hexColor('#8D5500', 255);
  g.lineWidth = 1.8;
  const r = radius * 0.36;
  g.moveTo(-r, r * 0.9);
  g.lineTo(0, 0);
  g.lineTo(r, r * 0.9);
  g.moveTo(0, 0);
  g.lineTo(0, -r);
  g.moveTo(-r * 0.9, -r * 0.25);
  g.lineTo(r * 0.9, -r * 0.25);
  g.stroke();
}

export function drawBatteryIcon(g: Graphics, w = 16, h = 24, pct = 1, low = false): void {
  g.clear();
  const capH = 3;
  const bodyH = h - capH;
  // 电池正极帽
  g.fillColor = hexColor(low ? UI_COLORS.red : '#CFD8DC', 255);
  g.roundRect(-w * 0.24, h * 0.5 - capH, w * 0.48, capH, 1.5);
  g.fill();

  // 外框
  g.strokeColor = hexColor(low ? UI_COLORS.red : '#90A4AE', 255);
  g.lineWidth = 1.8;
  g.roundRect(-w * 0.5, -h * 0.5, w, bodyH, 3);
  g.stroke();

  // 电量填充
  const innerH = Math.max(2, (bodyH - 5) * Math.max(0, Math.min(1, pct)));
  g.fillColor = hexColor(low ? UI_COLORS.red : pct > 0.4 ? UI_COLORS.green : UI_COLORS.gold, 255);
  g.roundRect(-w * 0.5 + 2.5, -h * 0.5 + 2.5, w - 5, innerH, 1.5);
  g.fill();
}

export function drawWrenchIcon(g: Graphics, size = 18, alert = false): void {
  g.clear();
  const col = hexColor(alert ? UI_COLORS.red : '#90A4AE', 255);
  g.strokeColor = col;
  g.lineWidth = 2.6;
  const r = size * 0.4;
  g.moveTo(-r, -r);
  g.lineTo(r * 0.5, r * 0.5);
  g.stroke();

  g.fillColor = col;
  g.circle(r * 0.65, r * 0.65, size * 0.22);
  g.fill();
  g.fillColor = hexColor(UI_COLORS.bgPanel, 255);
  g.circle(r * 0.8, r * 0.8, size * 0.11);
  g.fill();
}

export function drawSteeringArrow(g: Graphics, dir: 'left' | 'right', size = 28): void {
  g.clear();
  const s = dir === 'left' ? -1 : 1;
  g.fillColor = hexColor('#FFFFFF', 240);
  g.moveTo(s * size * 0.55, 0);
  g.lineTo(-s * size * 0.35, size * 0.46);
  g.lineTo(-s * size * 0.18, size * 0.16);
  g.lineTo(-s * size * 0.55, size * 0.16);
  g.lineTo(-s * size * 0.55, -size * 0.16);
  g.lineTo(-s * size * 0.18, -size * 0.16);
  g.lineTo(-s * size * 0.35, -size * 0.46);
  g.close();
  g.fill();
}

export function drawPedalIcon(g: Graphics, kind: 'gas' | 'brake', w = 36, h = 24): void {
  g.clear();
  if (kind === 'gas') {
    // 双层向上速度箭头
    g.strokeColor = hexColor('#E8F5E9', 245);
    g.lineWidth = 3.2;
    for (const dy of [-5, 5]) {
      g.moveTo(-w * 0.32, dy - 4);
      g.lineTo(0, dy + 6);
      g.lineTo(w * 0.32, dy - 4);
    }
    g.stroke();
  } else {
    // 刹车踏板横纹 + 向下倒车箭头
    g.fillColor = hexColor('#FFEBEE', 230);
    g.roundRect(-w * 0.36, 0, w * 0.72, h * 0.34, 3);
    g.fill();
    g.strokeColor = hexColor('#FFCDD2', 245);
    g.lineWidth = 2.8;
    g.moveTo(-w * 0.28, -2);
    g.lineTo(0, -10);
    g.lineTo(w * 0.28, -2);
    g.stroke();
  }
}

export function drawPauseIcon(g: Graphics, size = 18): void {
  g.clear();
  g.fillColor = hexColor('#FFFFFF', 245);
  const bw = size * 0.24;
  const bh = size * 0.78;
  g.roundRect(-bw * 1.45, -bh * 0.5, bw, bh, 2);
  g.roundRect(bw * 0.45, -bh * 0.5, bw, bh, 2);
  g.fill();
}

export function drawSunMoonIcon(g: Graphics, radius = 9, isNight = false): void {
  g.clear();
  if (isNight) {
    g.fillColor = hexColor('#FFD54F', 255);
    g.circle(0, 0, radius);
    g.fill();
    g.fillColor = hexColor(UI_COLORS.bgPanel, 255);
    g.circle(radius * 0.42, radius * 0.22, radius * 0.78);
    g.fill();
  } else {
    g.fillColor = hexColor('#FFCA28', 255);
    g.circle(0, 0, radius * 0.65);
    g.fill();
    g.strokeColor = hexColor('#FFE082', 230);
    g.lineWidth = 1.6;
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      g.moveTo(Math.cos(a) * radius * 0.8, Math.sin(a) * radius * 0.8);
      g.lineTo(Math.cos(a) * radius * 1.15, Math.sin(a) * radius * 1.15);
    }
    g.stroke();
  }
}

export function drawSpeedLimitSign(g: Graphics, radius = 16): void {
  g.clear();
  g.fillColor = hexColor('#FFFFFF', 255);
  g.circle(0, 0, radius);
  g.fill();
  g.strokeColor = hexColor('#E53935', 255);
  g.lineWidth = 3.5;
  g.circle(0, 0, radius - 1.5);
  g.stroke();
}

export function drawCargoIcon(g: Graphics, size = 20, alert = false): void {
  g.clear();
  g.fillColor = hexColor(alert ? '#FF5252' : '#FFB74D', 255);
  g.roundRect(-size * 0.45, -size * 0.4, size * 0.9, size * 0.8, 3);
  g.fill();
  g.strokeColor = hexColor('#3E2723', 200);
  g.lineWidth = 1.4;
  g.moveTo(-size * 0.45, size * 0.08);
  g.lineTo(size * 0.45, size * 0.08);
  g.moveTo(0, size * 0.4);
  g.lineTo(0, -size * 0.05);
  g.stroke();
}

export function drawCarSilhouette(g: Graphics, w = 120, h = 54, bodyHex: string, tier = 'T1'): void {
  g.clear();
  // 地面投影
  g.fillColor = hexColor('#000000', 110);
  g.roundRect(-w * 0.46, -h * 0.46, w * 0.92, h * 0.14, 4);
  g.fill();

  // 车身主体
  g.fillColor = hexColor(bodyHex, 255);
  g.roundRect(-w * 0.44, -h * 0.25, w * 0.88, h * 0.34, 8);
  g.fill();

  // 车舱轮廓（按档位区分微车/轿车/商务/旗舰比例）
  const cabinW = tier === 'T1' ? w * 0.52 : tier === 'T3' ? w * 0.62 : w * 0.56;
  const cabinH = tier === 'T1' ? h * 0.32 : h * 0.28;
  g.fillColor = hexColor(bodyHex, 235);
  g.roundRect(-cabinW * 0.54, h * 0.05, cabinW, cabinH, 7);
  g.fill();

  // 车窗玻璃
  g.fillColor = hexColor('#1A2A3A', 240);
  g.roundRect(-cabinW * 0.44, h * 0.09, cabinW * 0.8, cabinH * 0.72, 4);
  g.fill();

  // 车顶网约车小顶灯
  g.fillColor = hexColor('#FFD54F', 255);
  g.roundRect(-w * 0.1, h * 0.05 + cabinH, w * 0.18, h * 0.1, 2);
  g.fill();

  // 前大灯与尾灯
  g.fillColor = hexColor('#FFF9C4', 255);
  g.roundRect(-w * 0.45, -h * 0.12, w * 0.07, h * 0.1, 2);
  g.fill();
  g.fillColor = hexColor('#FF5252', 255);
  g.roundRect(w * 0.38, -h * 0.12, w * 0.07, h * 0.1, 2);
  g.fill();

  // 双车轮
  const wheelR = h * 0.19;
  for (const wx of [-w * 0.26, w * 0.26]) {
    g.fillColor = hexColor('#1C2228', 255);
    g.circle(wx, -h * 0.26, wheelR);
    g.fill();
    g.fillColor = hexColor('#CFD8DC', 255);
    g.circle(wx, -h * 0.26, wheelR * 0.52);
    g.fill();
  }
}

export function drawPassengerAvatar(g: Graphics, radius = 26, avatarKey: string, isMystery = false): void {
  g.clear();
  if (isMystery) {
    g.fillColor = hexColor('#2A1B3D', 255);
    g.circle(0, 0, radius);
    g.fill();
    g.strokeColor = hexColor('#CE93D8', 255);
    g.lineWidth = 2;
    g.circle(0, 0, radius);
    g.stroke();

    // 剪影头肩
    g.fillColor = hexColor('#6A1B9A', 220);
    g.circle(0, radius * 0.18, radius * 0.34);
    g.fill();
    g.roundRect(-radius * 0.48, -radius * 0.66, radius * 0.96, radius * 0.46, radius * 0.22);
    g.fill();
    return;
  }

  const palette: Record<string, { bg: string; coat: string; hair: string; accent: string }> = {
    avatar_p01: { bg: '#1A3A52', coat: '#37474F', hair: '#263238', accent: '#4FC3F7' }, // 社畜
    avatar_p02: { bg: '#3E2723', coat: '#8D6E63', hair: '#3E2723', accent: '#FF7043' }, // 醉酒
    avatar_p03: { bg: '#263238', coat: '#78909C', hair: '#ECEFF1', accent: '#B0BEC5' }, // 老人
    avatar_p04: { bg: '#1B5E20', coat: '#43A047', hair: '#3E2723', accent: '#FFD54F' }, // 家长
    avatar_p05: { bg: '#4A148C', coat: '#EC407A', hair: '#212121', accent: '#F8BBD0' }, // 妈妈
    avatar_p06: { bg: '#1C263B', coat: '#263238', hair: '#1A1A1A', accent: '#FFC107' }, // 老板
    avatar_p07: { bg: '#880E4F', coat: '#FFFFFF', hair: '#3E2723', accent: '#FF80AB' }, // 新娘
    avatar_p08: { bg: '#311B92', coat: '#5E35B1', hair: '#212121', accent: '#FFD54F' }, // 演员
    avatar_p09: { bg: '#004D40', coat: '#26A69A', hair: '#5D4037', accent: '#FFCC80' }, // 宠物
    avatar_p10: { bg: '#0277BD', coat: '#FFA726', hair: '#263238', accent: '#FFF59D' }, // 游客
    avatar_p11: { bg: '#E65100', coat: '#FB8C00', hair: '#212121', accent: '#FFE0B2' }, // 搬家
    avatar_p12: { bg: '#0D1B2A', coat: '#3949AB', hair: '#1A237E', accent: '#80DEEA' }, // 加班族
  };
  const pal = palette[avatarKey] ?? palette.avatar_p01;

  g.fillColor = hexColor(pal.bg, 255);
  g.circle(0, 0, radius);
  g.fill();
  g.strokeColor = hexColor(pal.accent, 230);
  g.lineWidth = 2;
  g.circle(0, 0, radius);
  g.stroke();

  // 衣领肩膀
  g.fillColor = hexColor(pal.coat, 255);
  g.roundRect(-radius * 0.56, -radius * 0.72, radius * 1.12, radius * 0.5, radius * 0.24);
  g.fill();

  // 头部与头发
  g.fillColor = hexColor('#FFCC80', 255);
  g.circle(0, radius * 0.14, radius * 0.34);
  g.fill();

  g.fillColor = hexColor(pal.hair, 255);
  g.arc(0, radius * 0.18, radius * 0.36, 0, Math.PI, false);
  g.fill();
}

export function drawCitySkyline(g: Graphics, width: number, height: number): void {
  g.clear();
  const baseY = -height * 0.5;
  const buildings = [
    { x: -0.48, w: 0.09, h: 0.32, col: '#132638' },
    { x: -0.38, w: 0.08, h: 0.46, col: '#18324A' },
    { x: -0.29, w: 0.1, h: 0.28, col: '#112233' },
    { x: -0.18, w: 0.09, h: 0.55, col: '#1B3A57' },
    { x: -0.07, w: 0.11, h: 0.38, col: '#152B40' },
    { x: 0.05, w: 0.08, h: 0.5, col: '#1A3550' },
    { x: 0.14, w: 0.1, h: 0.3, col: '#122436' },
    { x: 0.25, w: 0.09, h: 0.44, col: '#18324A' },
    { x: 0.35, w: 0.12, h: 0.36, col: '#132638' },
  ];
  for (const b of buildings) {
    const bx = b.x * width;
    const bw = b.w * width;
    const bh = b.h * height;
    g.fillColor = hexColor(b.col, 210);
    g.rect(bx, baseY, bw, bh);
    g.fill();

    // 窗户暖光点缀
    g.fillColor = hexColor('#FFD54F', 80);
    for (let wy = 18; wy < bh - 16; wy += 22) {
      for (let wx = 10; wx < bw - 12; wx += 18) {
        if (((wx + wy) % 3) !== 0) {
          g.rect(bx + wx, baseY + wy, 7, 10);
        }
      }
    }
    g.fill();
  }
}
