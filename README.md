# 模拟网约车 3D · TaxiSim3D

一款轻度 3D 模拟经营 Android 游戏：玩家扮演网约车司机，在一座中国风微缩城市里听单、抢单、接送形形色色的乘客，在搞笑互动和准时送达中赚钱，还清车租，逐步换上更好的车。

> 当前状态：开发中。工程骨架与开发目标已建立（2026-11-26），按下方 M0 → M5 里程碑推进。
> 开发需求以《模拟网约车 3D Android 游戏完整开发手册》V1.3（34 页）为准，可直接作为需求文档使用。

## 玩法

- **核心循环**：叮咚来单（2–3 秒）→ 选单 → 导航接客 → 乘客上车给规则 → 送达 → 星级 + 神评语 + 金币入账 → 再接一单
- **一单 60–120 秒**，一次会话 5–10 分钟；长期目标是车辆与收入的阶梯成长
- **横屏操作**：左下转向，右下油门 / 刹车，带自动巡航与自动回正辅助（只做横屏，不做竖屏）
- **订单**：同时弹出 2–3 张订单卡，8 秒倒计时；连续 3 次拒单有保底
- **乘客**：12 位首发乘客，各有规则插件（超速 / 酒醉 / 安全 / 舒适 / 观光 / 载货，共 6 种）
- **养成**：8 辆 T1–T4 车、3 条升级线 × 5 级；经济验算：每日 8 单、初始 200 元，T2 第 2 天可购、T3 第 5–7 天可购、T4 第 14–20 天可购
- **城市**：MVP 为 2×2 街区（3×3 路口节点），路口图 A* 导航、红绿灯、社会车流与行人
- **结算**：星级、评语、车费、小费、违规扣款逐项弹出；每日账单、存档双备份

## 技术

- **引擎**：Cocos Creator 3.8.8 LTS（Windows 11 开发），3D 物理用 Builtin（仅触发检测）
- **目标平台**：Android 原生 APK，侧载安装（`adb install -r`），不上架任何应用商店，不做微信 / 抖音小游戏
- **包名**：`com.taxishim.ridehailing`（全程不改）· CPU 架构 `arm64-v8a` · 最低 API 26 · 强制横屏 `sensorLandscape`

## 开发环境

| 工具 | 要求 |
| --- | --- |
| Cocos Creator | 3.8.8 |
| JDK | JDK 17（`JAVA_HOME` 需指向 JDK 17；当前本机指向 jdk-21，打包 Android 前请先切换） |
| Android SDK | API 26 / 28+，Build-Tools，Platform-Tools，CMake |
| NDK | r21–r23（本机 r21） |
| Node.js | LTS（配置表校验与模拟脚本） |

## 目录结构

```
assets/
  boot/                 启动场景 + BootController（进度条与预加载）
  scripts/
    core/               EventMgr / PoolMgr / AudioMgr / GameApp
    platform/           PlatformMgr（web / android 双分支）
    gameplay/           CarController / FollowCamera / CityNavMgr / TrafficMgr / OrderMgr / ViolationMgr / Rules/*
    data/               ConfigTypes / ConfigMgr / SaveMgr / EconomyCalc / TutorialMgr
    ui/                 HUD / OrderCardPopup / PassengerBar / SettlementPopup / GaragePopup / DailyBillPopup / SettingsPopup / TutorialOverlay / DebugPanel
  bundle_base/          本地 Bundle：配置表 JSON + 基础城市场景材质 / 预制体 + 核心音效
  bundle_cars/          本地 Bundle：T1–T4 车辆模型与参数配置（按需加载）
  bundle_audio_voice/   本地 Bundle：订单语音播报包（按需加载）
tools/
  validate-configs.mjs  构建前配置表完整性与引用校验脚本
  sim-economy.mjs       附录 A 经济闭环复跑验算脚本
tests/                  自动化单元测试与集成验收仿真
```

## 里程碑

- **M0 手感验证**：假物理车辆控制器、碰撞回滚、横屏相机跟随（验收 `AC-DRV-01 ~ 04`、`AC-HUD-01`）
- **M1 街区与导航**：MVP 城市、A* 寻路、车流与红绿灯（验收 `AC-NAV-01 ~ 03`、`AC-TRAF-01`、`AC-CITY-01`）
- **M2 核心闭环 MVP**：订单状态机、规则插件、结算与新手引导（验收 `AC-CORE-01 ~ 04`、`AC-ORD-01 ~ 05`、`AC-PAS-01 ~ 05`、`AC-TUT-01`、`AC-SAVE-01 ~ 02`）
- **M3 内容补全与数值冻结**：全部车辆、乘客、违章判定与文案库（验收 `AC-ECO-01 ~ 02`、`AC-NUM-01 ~ 03`、`AC-VIO-01 ~ 03`、`AC-PAS-06`）
- **M4 / M5 本地试玩与真机验收**：双平台分支、真机回归（验收 `AC-PERF-01 ~ 03`、`AC-STAB-01 ~ 02`）

逐项验收以手册附录 E 验收表单为准（最小可玩版 21 项、9 项一票否决；完整版 22 项、8 项一票否决）。

## 本阶段不做

广告、审核、资质、分享传播与应用商店上架；大型开放世界、真实物理翻滚、写实画风、实时多人。
