# 模拟网约车 3D Android 游戏开发目标与里程碑（基于手册 V1.3）

> 对齐文档：`../ride-hailing-3d-minigame-dev-manual.pdf`（V1.3，2026 年 11 月）
> 目标平台：**Android 原生 APK（侧载安装，不上架任何商店）** + **Cocos Creator 3.8.8 LTS 编辑器预览（Web）**
> 屏幕方向：**强制横屏（`sensorLandscape`）**

---

## 一、 开发环境核对（第 9 章）

| 工具 | 手册要求 | 当前本机环境核对 | 状态 |
| :--- | :--- | :--- | :--- |
| Cocos Creator | 3.8.x（3.8.8） | `E:\cocos\editors\Creator\3.8.8\CocosCreator.exe` | 已就绪 |
| JDK | JDK 17（`JAVA_HOME`） | `E:\java\JDK17` 存在（当前 `JAVA_HOME` 指向 `jdk-21.0.8+9`，打包 Android 前建议切至 `JDK17`） | 需切换环境变量 |
| Android SDK | API 26 / 28+，Build-Tools，Platform-Tools，CMake | `D:\SoftWare\AndroidStudioSDK`（含 `android-29/33/34/35/36`、`cmake`、`adb`） | 已就绪（建议设置 `ANDROID_SDK_ROOT`） |
| NDK | r21 - r23 任一版本 | `D:\SoftWare\AndroidStudioSDK\ndk\21.4.7075529`（r21） | 已就绪（需在 Creator 偏好设置指向或设置 `NDK_ROOT`） |
| Node.js | LTS（配置表校验与模拟脚本） | Node `v26.3.1` | 已就绪 |

---

## 二、 引擎保命配置清单（第 8.1 节，需在 Cocos Creator 编辑器中确认）

1. **物理引擎**：`项目设置 -> 功能裁剪 -> 3D 物理` 选择 **Builtin**（仅触发检测，禁用 PhysX / Ammo / Cannon）。
2. **模块裁剪**：关闭 2D 物理、Spine、DragonBones、TiledMap、VideoPlayer、WebView、Terrain。
3. **渲染设置**：关闭全局 ShadowMap（改用假阴影面片）；开启线性 Fog（Start `60`，End `140`）；主相机 `Far = 135`；建筑共用材质勾选 `USE INSTANCING`。
4. **屏幕方向**：构建面板起始方向选 **横屏**，运行时由 `PlatformMgr` 锁定 `sensorLandscape`；`包名` 固定为 `com.taxishim.ridehailing`（全程不改）；CPU 架构必选 `arm64-v8a`；最低 API `26`。
5. **本地 Bundle**：将 `assets/bundle_base`、`assets/bundle_cars`、`assets/bundle_audio_voice` 在属性检查器中勾选为 **Bundle**（本地按需加载）。

---

## 三、 核心架构与目录规范（第 8.2 - 8.4 节）

```text
assets/
  boot/                 启动场景 (boot.scene) + BootController (进度条与预加载)
  scripts/
    core/               EventMgr / PoolMgr / AudioMgr / GameApp
    platform/           PlatformMgr (web / android 双分支)
    gameplay/           CarController / FollowCamera / CityNavMgr / TrafficMgr / OrderMgr / ViolationMgr / Rules/*
    data/               ConfigTypes / ConfigMgr / SaveMgr / EconomyCalc / TutorialMgr
    ui/                 HUD / OrderCardPopup / PassengerBar / SettlementPopup / GaragePopup / DailyBillPopup / SettingsPopup / TutorialOverlay / DebugPanel
  bundle_base/          本地 Bundle: 配置表 JSON + 基础城市场景材质/预制体 + 核心音效
  bundle_cars/          本地 Bundle: T1-T4 车辆模型与参数配置（按需加载）
  bundle_audio_voice/   本地 Bundle: 订单语音播报包（按需加载）
tools/
  validate-configs.mjs  构建前配置表完整性与引用校验脚本
  sim-economy.mjs       附录 A 经济闭环复跑验算脚本（T2 第 2 天 / T3 第 7 天 / T4 第 18 天）
tests/                  自动化单元测试与集成验收仿真
```

---

## 四、 分阶段里程碑与验收映射（第 13 章 & 附录 E）

- **M0 手感验证**
  - `CarController` 假物理：油门/刹车分离、停稳 0.3s 后倒车（下限 `-6`、转向反向）、指数阻尼 `1 - exp(-k * dt)`、转向随速先升后抑。
  - 碰撞处理（第 4.3 节）：`lastValidPos` 回滚 + AABB 推挤（`onTriggerEnter` & `onTriggerStay`）+ 车头 1.2m 短射线预检，确保绝不穿模卡死。
  - 横屏相机跟随：Vec3 阻尼跟随 + 0.15s 转弯延迟感 + FOV 55~68 随速缩放。
  - 对应验收：`AC-DRV-01 ~ 04`、`AC-HUD-01`。
- **M1 街区与导航**
  - 2x2 街区（3x3 路口节点）MVP 城市 + 4x4 正式版扩展；`CityNavMgr` 路口图 A* 寻路（`< 1ms`、偏航 >15m 重算）、车顶 3D 箭头 + 地面发光引导线（驶过回收）、6m 色盲友好光柱（车速 <5 触发）。
  - `TrafficMgr` 对象池管理社会车（同屏 <=20，遇红灯/前车刹停）、红绿灯（12-18s 周期，黄灯 2s）、行人（<=15，仅闪避冒泡，零受害表现）。
  - 对应验收：`AC-NAV-01 ~ 03`、`AC-TRAF-01`、`AC-CITY-01`。
- **M2 核心闭环 MVP**
  - `OrderMgr` 完整状态机（`IDLE -> SELECT -> PICKUP -> DRIVING -> SETTLEMENT / EVENT_PAUSE / CANCELLED / FAILED`），来单 2-3s、2-3 张卡、8s 倒计时末 3s 抖动、连续 3 次拒单保底、去重规则（同乘客 10 单、同起终点 5 单）。
  - 规则插件架构 + 全 6 种插件（`SpeedRule` / `DrunkRule` / `SafeRule` / `ComfortRule` / `TourRule` / `CargoRule`）。
  - 结算、每日账单、存档双备份迁移、8 步新手引导、横屏 HUD 与设置页默认值。
  - 对应验收：`AC-CORE-01 ~ 04`、`AC-ORD-01 ~ 05`、`AC-PAS-01 ~ 05`、`AC-TUT-01`、`AC-SAVE-01 ~ 02`。
- **M3 内容补全与数值冻结**
  - 全部 8 辆 T1-T4 车（表 A1）、3 条升级线 x 5 级（表 A2）、12 位首发乘客（附录 B）、违章判定（附录 C1-C4）、全套文案库（30 地名 / 乘客台词 / 10 行人气泡 / 30 系统提示）。
  - 经济验算：每日 8 单、初始 200 元，T2 第 2 天可购、T3 第 5-7 天可购、T4 第 14-20 天可购。
  - 对应验收：`AC-ECO-01 ~ 02`、`AC-NUM-01 ~ 03`、`AC-VIO-01 ~ 03`、`AC-PAS-06`。
- **M4/M5 本地试玩与真机验收**
  - `PlatformMgr`（web/android）、返回键暂停确认、切后台保活、刘海安全区内缩、开发调试面板开关、Android APK 构建与 `adb install -r` 真机回归清单。
  - 对应验收：`AC-PERF-01 ~ 03`、`AC-STAB-01 ~ 02`。
