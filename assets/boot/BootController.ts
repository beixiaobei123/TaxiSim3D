import {
  _decorator,
  Camera,
  Canvas,
  Color,
  Component,
  Graphics,
  Label,
  Layers,
  Node,
  UITransform,
  assetManager,
  director,
  view,
} from 'cc';
import { PlatformMgr } from '../scripts/platform/PlatformMgr';
import {
  createBadge,
  createLabelNode,
  createUINode,
  drawProgressBar,
  drawStyledPanel,
  hexColor,
} from '../scripts/ui/UIHelper';
import { drawCarSilhouette, drawCitySkyline } from '../scripts/ui/UIIcons';
import { UI_COLORS } from '../scripts/ui/UITheme';

const { ccclass } = _decorator;

/**
 * 启动引导场景控制器（assets/boot/boot.scene）：
 * - 城市剪影背景 + 品牌 Logo + 可视化进度条 + 预加载本地 bundle_base
 */
@ccclass('BootController')
export class BootController extends Component {
  private progressLabel!: Label;
  private progressFill!: Graphics;
  private progressBarW = 480;

  start(): void {
    PlatformMgr.init();
    this.buildLoadingUI();
    void this.preloadAndEnterMain();
  }

  private buildLoadingUI(): void {
    const scene = this.node.scene!;
    const canvasNode = createUINode('BootCanvas');
    scene.addChild(canvasNode);
    const vs = view.getVisibleSize();
    const w = vs.width || 1280;
    const h = vs.height || 720;
    canvasNode.addComponent(UITransform).setContentSize(w, h);
    const canvas = canvasNode.addComponent(Canvas);

    const camNode = createUINode('BootUICamera', canvasNode);
    const cam = camNode.addComponent(Camera);
    cam.projection = Camera.ProjectionType.ORTHO;
    cam.clearFlags = Camera.ClearFlag.SOLID_COLOR;
    cam.clearColor = new Color(9, 19, 29, 255);
    canvas.cameraComponent = cam;

    // 城市天际线剪影背景
    const bgNode = createUINode('SkylineBG', canvasNode, w, h);
    const bgG = bgNode.addComponent(Graphics);
    drawCitySkyline(bgG, w, h);

    // 居中主卡片
    const card = createUINode('BootCard', canvasNode, 620, 320);
    drawStyledPanel(card, {
      fillHex: UI_COLORS.bgPanel,
      alpha: 242,
      radius: 22,
      strokeHex: UI_COLORS.cyanBright,
      strokeWidth: 2,
      accentTopHex: UI_COLORS.gold,
    });

    const badge = createBadge('Tag', card, '3D 微缩都市模拟经营', 176, 26, UI_COLORS.bgCard, UI_COLORS.cyanBright, 12, UI_COLORS.cyan);
    badge.node.setPosition(0, 112, 0);

    const logo = createLabelNode('Logo', card, '微缩星城 · 模拟网约车', 36, UI_COLORS.gold, Label.HorizontalAlign.CENTER, {
      width: 560,
      height: 52,
      bold: true,
      outlineHex: '#050A10',
      outlineWidth: 2,
    });
    logo.node.setPosition(0, 62, 0);

    const carIcon = createUINode('CarPreview', card, 130, 58);
    carIcon.setPosition(0, 4, 0);
    drawCarSilhouette(carIcon.addComponent(Graphics), 120, 52, '#6EC6FF', 'T1');

    // 进度条底框与动态填充
    const barNode = createUINode('ProgressBar', card, this.progressBarW, 18);
    barNode.setPosition(0, -64, 0);
    this.progressFill = barNode.addComponent(Graphics);
    drawProgressBar(this.progressFill, this.progressBarW, 18, 0.25, UI_COLORS.gold);

    this.progressLabel = createLabelNode('ProgressText', card, '正在加载城市地图与车辆配置… 25%', 16, UI_COLORS.cyanSoft, Label.HorizontalAlign.CENTER, {
      width: 540,
      height: 28,
    });
    this.progressLabel.node.setPosition(0, -100, 0);

    const tip = createLabelNode('Tip', card, '提示：遵守信号灯与限速，平稳驾驶可获得更高小费！', 13, UI_COLORS.textMuted, Label.HorizontalAlign.CENTER, {
      width: 540,
      height: 24,
    });
    tip.node.setPosition(0, -130, 0);
    void Layers;
    void hexColor;
  }

  private async preloadAndEnterMain(): Promise<void> {
    try {
      await new Promise<void>((resolve, reject) => {
        assetManager.loadBundle('bundle_base', (err, bundle) => {
          if (err || !bundle) reject(err ?? new Error('bundle_base load failed'));
          else {
            drawProgressBar(this.progressFill, this.progressBarW, 18, 1.0, UI_COLORS.green);
            this.progressLabel.string = '城市与车辆就绪，正在进入微缩星城… 100%';
            resolve();
          }
        });
      });
    } catch {
      drawProgressBar(this.progressFill, this.progressBarW, 18, 0.9, UI_COLORS.cyanBright);
      this.progressLabel.string = '准备进入主场景…';
    }
    director.loadScene('main');
  }
}
