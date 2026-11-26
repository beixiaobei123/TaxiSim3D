import {
  BlockInputEvents,
  Button,
  Color,
  Graphics,
  HorizontalTextAlignment,
  Label,
  LabelOutline,
  Layers,
  Node,
  UITransform,
  Widget,
  view,
} from 'cc';
import { PlatformMgr, type SafeAreaInsets } from '../platform/PlatformMgr';
import { UI_COLORS } from './UITheme';

export interface PercentBox {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

export interface StyledPanelOptions {
  fillHex?: string;
  alpha?: number;
  radius?: number;
  strokeHex?: string;
  strokeWidth?: number;
  sheenAlpha?: number;
  shadowOffsetY?: number;
  accentTopHex?: string;
}

export function hexColor(hex: string, alpha?: number): Color {
  const c = new Color();
  Color.fromHEX(c, hex);
  if (alpha !== undefined) {
    c.a = alpha;
  } else if (hex.length <= 7) {
    c.a = 255;
  }
  return c;
}

export function getDesignScreenSize(): { width: number; height: number } {
  const vs = view.getVisibleSize();
  return {
    width: vs.width > 0 ? vs.width : 1280,
    height: vs.height > 0 ? vs.height : 720,
  };
}

export function createUINode(name: string, parent?: Node, width?: number, height?: number): Node {
  const node = new Node(name);
  node.layer = Layers.Enum.UI_2D;
  if (parent) {
    parent.addChild(node);
  }
  if (width !== undefined && height !== undefined) {
    node.addComponent(UITransform).setContentSize(width, height);
  }
  return node;
}

export function addFullStretchWidget(node: Node): Widget {
  const w = node.getComponent(Widget) ?? node.addComponent(Widget);
  w.isAlignLeft = true;
  w.isAlignRight = true;
  w.isAlignTop = true;
  w.isAlignBottom = true;
  w.left = 0;
  w.right = 0;
  w.top = 0;
  w.bottom = 0;
  w.alignMode = Widget.AlignMode.ON_WINDOW_RESIZE;
  return w;
}

/**
 * 根据附录 D 表 D2（左上角锚点百分比 + 安全区内缩）创建 UI 节点
 */
export function createPercentNode(
  name: string,
  parent: Node,
  box: PercentBox,
  respectSafeArea = true
): Node {
  const { width, height } = getDesignScreenSize();
  const safe: SafeAreaInsets = respectSafeArea
    ? PlatformMgr.getSafeAreaInsets()
    : { leftPx: 0, rightPx: 0, topPx: 0, bottomPx: 0 };

  const usableW = Math.max(320, width - safe.leftPx - safe.rightPx);
  const usableH = Math.max(240, height - safe.topPx - safe.bottomPx);

  const wPx = Math.round((box.wPct / 100) * usableW);
  const hPx = Math.round((box.hPct / 100) * usableH);

  const node = createUINode(name, parent, wPx, hPx);
  const widget = node.addComponent(Widget);
  widget.alignMode = Widget.AlignMode.ON_WINDOW_RESIZE;

  if (box.xPct > 45) {
    widget.isAlignRight = true;
    widget.isAlignLeft = false;
    const rightOffsetPct = Math.max(0, 100 - (box.xPct + box.wPct));
    widget.right = safe.rightPx + (rightOffsetPct / 100) * usableW;
  } else {
    widget.isAlignLeft = true;
    widget.isAlignRight = false;
    widget.left = safe.leftPx + (box.xPct / 100) * usableW;
  }

  if (box.yPct > 45) {
    widget.isAlignBottom = true;
    widget.isAlignTop = false;
    const bottomOffsetPct = Math.max(0, 100 - (box.yPct + box.hPct));
    widget.bottom = safe.bottomPx + (bottomOffsetPct / 100) * usableH;
  } else {
    widget.isAlignTop = true;
    widget.isAlignBottom = false;
    widget.top = safe.topPx + (box.yPct / 100) * usableH;
  }

  return node;
}

export function createCenteredNode(name: string, parent: Node, wPct: number, hPct: number): Node {
  const { width, height } = getDesignScreenSize();
  const wPx = Math.round((wPct / 100) * width);
  const hPx = Math.round((hPct / 100) * height);
  const node = createUINode(name, parent, wPx, hPx);
  const widget = node.addComponent(Widget);
  widget.isAlignHorizontalCenter = true;
  widget.isAlignVerticalCenter = true;
  widget.alignMode = Widget.AlignMode.ON_WINDOW_RESIZE;
  return node;
}

/**
 * 创建带全屏暗色遮罩与事件阻断的弹窗根容器
 */
export function createModalContainer(
  name: string,
  parent: Node,
  wPct: number,
  hPct: number,
  panelOpts?: StyledPanelOptions
): { root: Node; card: Node } {
  const { width, height } = getDesignScreenSize();
  const root = createUINode(name, parent, width, height);
  addFullStretchWidget(root);
  root.addComponent(BlockInputEvents);

  const scrim = root.addComponent(Graphics);
  scrim.fillColor = hexColor('#050A10', 185);
  scrim.rect(-width, -height, width * 2, height * 2);
  scrim.fill();

  const card = createCenteredNode(`${name}_Card`, root, wPct, hPct);
  drawStyledPanel(card, panelOpts);
  return { root, card };
}

/**
 * 绘制带软阴影、顶部高光与描边的高质感面板
 */
export function drawStyledPanel(node: Node, opts: StyledPanelOptions = {}): Graphics {
  const {
    fillHex = UI_COLORS.bgPanel,
    alpha = 238,
    radius = 16,
    strokeHex = UI_COLORS.borderSubtle,
    strokeWidth = 1.8,
    sheenAlpha = 22,
    shadowOffsetY = 5,
    accentTopHex,
  } = opts;

  const ui = node.getComponent(UITransform) ?? node.addComponent(UITransform);
  const g = node.getComponent(Graphics) ?? node.addComponent(Graphics);
  const w = ui.width;
  const h = ui.height;
  g.clear();

  // 1. 底部投影
  if (shadowOffsetY > 0) {
    g.fillColor = hexColor('#02060B', Math.min(165, Math.round(alpha * 0.65)));
    g.roundRect(-w * 0.5 + 2, -h * 0.5 - shadowOffsetY, w, h, radius);
    g.fill();
  }

  // 2. 主体底色
  g.fillColor = hexColor(fillHex, alpha);
  g.roundRect(-w * 0.5, -h * 0.5, w, h, radius);
  g.fill();

  // 3. 顶部微高光带（模拟玻璃反光）
  if (sheenAlpha > 0 && h >= 28) {
    g.fillColor = hexColor('#FFFFFF', sheenAlpha);
    const sheenH = Math.min(26, h * 0.34);
    g.roundRect(-w * 0.5 + 2, h * 0.5 - sheenH - 1, w - 4, sheenH, Math.max(4, radius - 3));
    g.fill();
  }

  // 4. 可选顶部装饰色条
  if (accentTopHex) {
    g.fillColor = hexColor(accentTopHex, 240);
    g.roundRect(-w * 0.5 + 10, h * 0.5 - 5, w - 20, 4, 2);
    g.fill();
  }

  // 5. 精致边框
  if (strokeHex && strokeWidth > 0) {
    g.strokeColor = hexColor(strokeHex, 255);
    g.lineWidth = strokeWidth;
    g.roundRect(-w * 0.5, -h * 0.5, w, h, radius);
    g.stroke();
  }

  return g;
}

export function drawRoundedBox(
  node: Node,
  fillHex: string,
  alpha = 225,
  radius = 14,
  strokeHex?: string,
  strokeWidth = 1.8
): Graphics {
  return drawStyledPanel(node, {
    fillHex,
    alpha,
    radius,
    strokeHex: strokeHex ?? '',
    strokeWidth: strokeHex ? strokeWidth : 0,
    sheenAlpha: 18,
    shadowOffsetY: 3,
  });
}

export function drawProgressBar(
  g: Graphics,
  width: number,
  height: number,
  ratio: number,
  fillHex: string,
  trackHex = UI_COLORS.bgTrack,
  radius?: number
): void {
  const clamped = Math.max(0, Math.min(1, ratio));
  const r = radius ?? height * 0.5;
  g.clear();

  g.fillColor = hexColor(trackHex, 235);
  g.roundRect(-width * 0.5, -height * 0.5, width, height, r);
  g.fill();

  g.strokeColor = hexColor(UI_COLORS.borderSubtle, 160);
  g.lineWidth = 1;
  g.roundRect(-width * 0.5, -height * 0.5, width, height, r);
  g.stroke();

  if (clamped > 0.01) {
    const fillW = Math.max(height, width * clamped);
    g.fillColor = hexColor(fillHex, 255);
    g.roundRect(-width * 0.5, -height * 0.5, Math.min(width, fillW), height, r);
    g.fill();

    g.fillColor = hexColor('#FFFFFF', 55);
    g.roundRect(-width * 0.5 + 2, 0, Math.max(4, Math.min(width, fillW) - 4), height * 0.35, Math.max(1, r * 0.4));
    g.fill();
  }
}

export function createLabelNode(
  name: string,
  parent: Node,
  text: string,
  fontSize = 18,
  colorHex: string = UI_COLORS.textPrimary,
  align: HorizontalTextAlignment = HorizontalTextAlignment.CENTER,
  options?: {
    width?: number;
    height?: number;
    bold?: boolean;
    outlineHex?: string;
    outlineWidth?: number;
    overflow?: number;
  }
): Label {
  const pUi = parent.getComponent(UITransform);
  const w = options?.width ?? (pUi ? Math.max(40, pUi.width - 16) : 300);
  const h = options?.height ?? (pUi ? Math.max(24, pUi.height - 8) : 40);
  const node = createUINode(name, parent, w, h);

  const label = node.addComponent(Label);
  label.string = text;
  label.fontSize = fontSize;
  label.lineHeight = Math.round(fontSize * 1.32);
  label.horizontalAlign = align;
  label.verticalAlign = Label.VerticalAlign.CENTER;
  label.isBold = options?.bold ?? false;
  label.overflow = options?.overflow ?? Label.Overflow.SHRINK;
  label.color = hexColor(colorHex, 255);

  if (options?.outlineHex) {
    const out = node.addComponent(LabelOutline);
    out.color = hexColor(options.outlineHex, 220);
    out.width = options.outlineWidth ?? 1.5;
  }
  return label;
}

export function createBadge(
  name: string,
  parent: Node,
  text: string,
  w: number,
  h: number,
  fillHex: string,
  textHex = '#FFFFFF',
  fontSize = 12,
  strokeHex?: string
): { node: Node; label: Label } {
  const node = createUINode(name, parent, w, h);
  drawStyledPanel(node, {
    fillHex,
    alpha: 245,
    radius: h * 0.5,
    strokeHex: strokeHex ?? '',
    strokeWidth: strokeHex ? 1.2 : 0,
    sheenAlpha: 30,
    shadowOffsetY: 0,
  });
  const label = createLabelNode('Text', node, text, fontSize, textHex, Label.HorizontalAlign.CENTER, {
    width: w - 8,
    height: h - 2,
    bold: true,
  });
  return { node, label };
}

export function makeButton(
  node: Node,
  fillHex: string,
  labelText: string,
  fontSize: number,
  onClick: () => void,
  strokeHex?: string,
  options?: {
    radius?: number;
    textHex?: string;
    bold?: boolean;
    alpha?: number;
    outlineHex?: string;
  }
): { btn: Button; label: Label } {
  drawStyledPanel(node, {
    fillHex,
    alpha: options?.alpha ?? 242,
    radius: options?.radius ?? 14,
    strokeHex: strokeHex ?? UI_COLORS.borderSubtle,
    strokeWidth: 1.6,
    sheenAlpha: 28,
    shadowOffsetY: 4,
  });
  const ui = node.getComponent(UITransform);
  const label = createLabelNode('Label', node, labelText, fontSize, options?.textHex ?? '#FFFFFF', Label.HorizontalAlign.CENTER, {
    width: ui ? Math.max(32, ui.width - 14) : 160,
    height: ui ? Math.max(24, ui.height - 8) : 40,
    bold: options?.bold ?? true,
    outlineHex: options?.outlineHex ?? '#060D14',
    outlineWidth: 1.2,
  });
  const btn = node.getComponent(Button) ?? node.addComponent(Button);
  btn.transition = Button.Transition.SCALE;
  btn.zoomScale = 0.94;
  node.on(Button.EventType.CLICK, onClick);
  return { btn, label };
}
