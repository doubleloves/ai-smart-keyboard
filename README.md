# AI 智能键盘（KEYBOARD Rev0.12）

> 78 键热插拔三模机械键盘 4 层 PCB 硬件设计工程（ESP32-S3 + 2.8" 电容触摸屏 + USB-C PD 升降压快充 + 10A 同步升压 RGB 供电）

[rev0.12/preview/pcb.png]

## 一、项目概览

- **当前最新版本**：`Rev0.12`（工程路径：[rev0.12/project/KEYBOARD.eprj3](rev0.12/project/KEYBOARD.eprj3)）
- **板框与层叠**：`368 × 132 mm`，4 层板（`L1` 顶层器件与开关节点、`L15` Inner1 完整 GND 地平面、`L16` Inner2 36-mil 5V RGB 双主干闭环电源与 USB 差分对、`L2` 底层热插拔轴座与矩阵走线）
- **主控与无线**：`ESP32-S3-WROOM-1-N16R16V`（`U1`，右侧四层天线净空 + RF 屏蔽过孔）
- **人机交互**：
  - 78 键热插拔机械轴（`K1`–`K78`，`MX_HOTSWAP_BOT`）+ 5 组 PCB 卫星轴孔 + 79 颗 `SK6812MINI-E` RGB LED
  - **硬件全键无冲（NKRO）**：`78 / 78` 颗轴体均串联独立 `1N4148WS` 防鬼键二极管（8 行 × 10 列矩阵）
  - **2.8" 电容触摸屏**：适配微雪 Waveshare `2.8inch Capacitive Touch LCD`（SKU `27579`，`ST7789` SPI + `CST328/CST3530` I2C 触摸），主板直出 `J2` 18P 0.5mm FPC 接口
- **电源与充电架构**：
  - `J1` USB-C（`TYPE-C-31-M-12`）+ `U5`（`FUSB302TVMPX` PD 控制）+ `D_VBUS`（`SMF24A` 24V TVS）+ `U9`（`USBLC6-2SC6` ESD）
  - `U2` TI `BQ25792RQMR` 升降压充电管理 + `D_CHG` 充电状态指示灯 + `U6` `MAX17048` 电量计
  - `J3` JST `VH3.96` 3P（10A）大电流电池座 + `U10` `XB8886A` 板载 1S 8–10A 锂电保护 + `RT1` 10k NTC
  - `U3` TI `TPS61088RHLR`（10A 同步升压）输出 5V 供 RGB 矩阵，`U7` TI `TPS62827DMQR` 降压输出 3.3V
- **自动化验证状态（Rev0.12）**：
  - **布通率**：`230 / 230` 网络 100% 连通（`5,747` 段走线、`982` 颗过孔、`9` 个 GND 铺铜区）
  - **DRC 门禁**：`100 / 100`（0 error，0 warning）
  - **几何间距门禁（`padcheck.js`）**：`0 SHORT / 0 VIA_VIA / 0 HOLE_HOLE / 0 BODY / 0 VIA_IN_PAD`，最小异网间距 `≥ 0.178 mm`
  - **电气强化**：四大开关节点（`BQ_SW1`、`BQ_SW2`、`BUCK_SW`、`BST_SW`）全部 L1 单层 0 过孔；`5V` 矩阵供电采用 `L16` 36-mil 左右双主干闭环；`USB_DP`/`USB_DM` 总长差 `0.57 mm`

---

## 二、目录结构与设计文件汇总

### 1. 设计与评审文档
| 文件 | 说明 |
|---|---|
| [00_需求与架构_SPEC.md](00_需求与架构_SPEC.md) | 总体需求规格与系统硬件架构 |
| [01_87键配列与PCB布局规划.md](01_87键配列与PCB布局规划.md) | 配列定义与整板空间规划 |
| [02_引脚分配与器件清单.md](02_引脚分配与器件清单.md) | MCU 引脚分配与核心 BOM 规划 |
| [04_进度_Rev0.1.md](04_进度_Rev0.1.md) ~ [05_进度_Rev0.4_ESP32S3.md](05_进度_Rev0.4_ESP32S3.md) | 早期方案演进与切换 ESP32-S3 记录 |
| [06_布线状态说明.md](06_布线状态说明.md) / [08_布线尝试记录.md](08_布线尝试记录.md) | 布线策略迭代与调试记录 |
| [07_交付说明_Rev0.5.md](07_交付说明_Rev0.5.md) ~ [14_交付说明_Rev0.11.md](14_交付说明_Rev0.11.md) | `Rev0.5` 至 `Rev0.11` 各版本交付说明 |
| [15_评审报告_Rev0.11.md](15_评审报告_Rev0.11.md) | Rev0.11 深度硬件与 DFM 评审报告 |
| **[16_交付说明_Rev0.12.md](16_交付说明_Rev0.12.md)** | **最新版 Rev0.12 完整交付说明、电气/NKRO 验收与投板前核验清单** |

### 2. PCB 工程与版本演进
- **`rev0.12/`（当前主版本）**：
  - `project/KEYBOARD.eprj3`、`project/pcb/PCB1.epcb2`、`project/sch/`：嘉立创 EDA 专业版工程文件
  - `design.json`：结构化原理图/PCB/BOM 设计定义
  - `drc_report.txt`：DRC `100/100` 门禁报告
  - `preview/pcb.png`：四层 PCB 中文标注预览图
- **`rev0.1_stage1/` ~ `rev0.11/`**：完整保留的历史迭代版本，便于追溯器件与布线变更。
- **`layout/`**：配列与机械布局参考文件。
- **`scripts/`**：自动化生成、布线与导出脚本（核心为 `gen_rev12.py`、`route_rev12_std.js`、`emit_rev12.js`）。

---

## 三、投板前必做核验（嘉立创 EDA 专业版）

1. 使用 **嘉立创 EDA 专业版** 打开 `rev0.12/project/KEYBOARD.eprj3` 及 `PCB1`；
2. 按 **`Shift+B`** 重建全部铺铜，确认 `L1`/`L2`/`L15` GND 铺铜正确避让所有走线、过孔及右侧 `ESP32-S3 天线净空区`；
3. 运行客户端原生 **DRC**，确认 0 严重错误、0 未连接飞线；
4. 在 3D 预览中核对 `U1`/`U2`/`U3`/`U10`/`J1`/`J2` 封装 1 脚朝向与机械干涉，确认微雪 2.8" 屏（SKU `27579`）18P FPC 排线方向；
5. 导出 **Gerber + 钻孔 + BOM + 坐标文件（CPL）**；若电池包内置 10k NTC，贴片时将 `RT1` 设为 DNP。
