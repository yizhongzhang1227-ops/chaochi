# 潮尺 Chaochi

[预警复演、测试记录与 AI 使用说明](DEMO.md)

**在本机看清一个区域里有多少人、多少人通过了入口，以及客流怎样变化。**

Chaochi is a local-first pedestrian flow workbench. It processes video, camera frames and image sequences on your computer with ONNX Runtime. The interface is in Simplified Chinese. [English quick start](README.en.md)

一个人进门后又原路返回，当前人数回到起点，通行记录会留下 **1 进、1 出**。潮尺把这两种统计分开显示，便于复核拥挤时段、出入口和停留情况。

## 模型与引用

[按功能查论文和权重](CITATIONS.md) · [下载 BibTeX](references.bib) · [本机文件与校验值](models.json)

| 版本 | 画面怎样分析 | 依据 |
| --- | --- | --- |
| 公开基础版 | YOLOX-S 看全图与远景分块。D-FINE-S 检测行人，量化版 D-FINE nano 检测头部位置。 | [1](CITATIONS.md#ref-1)、[2](CITATIONS.md#ref-2) |
| 本机增强版 | ZIP-T 估计区域密度，PET 提供头部候选点，DINOv2 和 TinyCLIP 辅助检查背景及画面类型。近垂直画面可使用潮尺自训俯拍模型。 | [3](CITATIONS.md#ref-3)、[4](CITATIONS.md#ref-4)、[5](CITATIONS.md#ref-5)、[6](CITATIONS.md#ref-6)、[7](CITATIONS.md#ref-7) |
| 可选文字问答 | SAIG 通道标识为 `deepseek-v4.1-flash-1214`。它辅助理解问题，人数由本机视觉分析计算。 | [14 · 接口实现](CITATIONS.md#ref-14) |

在程序中打开「工作原理 → 模型引用」也能查阅。引用编号和权重版本统一见 [CITATIONS.md](CITATIONS.md)。

## 5.2.0 · 本机历史

点击 **本机历史**，按分析日期和素材类型查询客流、过线、预警、人工复核与研究帧。保存机位配置后可在换片时核对并手动恢复。

SQLite 默认在本机自动保存结构化记录，直到用户手动移除。数据库不加密，不记录视频、截图、文件名、轨迹和自由备注。请勿用个人信息命名机位。测试时使用独立的 `CHAOCHI_DB` 文件。详见 [数据库与复测](HISTORY.md) 及 [版本与提交记录](CHANGELOG.md)。

## 公开源码与模型范围

- 这里提供实时视频分析、区域计数、进出统计、热图、可调四级预警、趋势、逐帧研究和人工复核的源码。默认进入空白工作台。选择自己的授权视频，按空格播放或暂停，按 F 打开逐帧研究。优先使用 H.264 MP4。
- 基础安装下载三个公开模型。另有 19 个增强模式文件仅在研究环境使用，未随仓库提供。缺少增强参数时自动使用基础检测。已有合法完整资源的用户可将文件放入本机 models 目录，并用 `python setup_models.py --check --full` 验证 22 项。工作原理页中的历史研究结果及样例依赖对应实验环境。陌生机位的误差无法保证在 10% 内。
- 值班问答支持仅本机查询。若有 SAIG 官方通道权限，可在启动进程的环境中配置 `SAIG_API_KEY`。选择在线问答并主动发送后，处理过的问题文本和上一话题代码会传给第三方文字服务。不要在问题中输入敏感信息。此版不读取本机凭据文件。请勿将密钥写入代码或版本库。

## 快速开始

建议使用 **Python 3.12** 和桌面 Chrome。已在 Apple 芯片 Mac 上验证，支持 Core ML 加速，也可使用 CPU。浏览器端无需构建。请使用有权处理的素材。

```bash
git clone https://github.com/yizhongzhang1227-ops/chaochi.git
cd chaochi
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python setup_models.py
python server.py --open
```

Windows PowerShell 可用 `py -3.12 -m venv .venv` 创建环境，随后把每条命令开头的 `python` 换成 `.\.venv\Scripts\python.exe`。Windows 尚未实机验证。

首次安装需联网。下载脚本从上游获取三个模型，共约 86 MB，并按 [models.json](models.json) 核对大小和 SHA-256。已有模型可用 `python setup_models.py --check` 离线校验。安装完成后，常规分析不需要联网或 API 密钥。

默认地址为 [http://127.0.0.1:18130/](http://127.0.0.1:18130/)。若端口已占用，以终端打印的地址为准。关闭服务按 `Control + C`。不要直接打开 `web/index.html`。

## 第一次分析

1. 点击 **导入素材**，选择本地视频、单张图片或来自同一机位的连续图片。也可以将文件直接拖到画面中。
2. 先用固定机位的短片，选择 **街景快检** 或 **远景增强**。按空格播放或暂停，向右箭头前进一个采样点。
3. 在 **区域** 里圈定观察范围。在 **出入口** 里画一条线，核对箭头方向。箭头指向进入的一侧。
4. 点击事件回看发生时间附近的原片。用 **人工核数** 记录独立清点结果，在 **值班报告** 导出 HTML、CSV、JSON，或通过浏览器打印为 PDF。

切换素材、模式、计数线或跳转时间会重新计数。先导出需要保留的记录。实时播放时程序优先分析最新可用帧，低采样频率可能漏过快速移动的人。可尝试慢放复核。

| 使用场景 | 建议模式 | 取舍 |
| --- | --- | --- |
| 移动较快的近景 | 全图高速 | 单次人体检测，减少等待 |
| 远处的人看起来很小 | 远景增强 | 同时采用全图和六个重叠区域的检测结果，去除重复框 |
| 一般街道、部分遮挡 | 街景快检 | 使用更宽画幅的 D-FINE-S 行人模型 |
| 身体被遮挡、头部可见 | 遮挡优先 | 用头部中心估计人数 |
| 密集人群的局部复核 | 密集精查 | 在多个分区做头部检测，适合暂停或慢放 |

## 数据怎样流动

```mermaid
flowchart LR
    A[本地视频、图片或相机] --> B[浏览器按时间采样]
    B -->|单帧| C[本机 Python 服务]
    C --> D[ONNX Runtime]
    D -->|位置与分数| B
    B --> E[短时轨迹、区域和双向计数]
    E --> F[热图、趋势和人工复核]
    F --> G[手动导出报告]
```

- **画面处理**　服务只监听本机回环地址。常规识别时，浏览器在本机解码并发送采样帧给本机服务。macOS 兼容转码需要单独确认，使用系统 `avconvert` 和临时文件，正常完成后清理。
- **临时轨迹**　只在当前机位与片段内关联位置。没有人脸识别、身份匹配或跨镜头再识别。相机使用前需要授权，不采集音频。
- **区域与趋势**　支持最多六个区域、四条计数线。面积未经现场标定时只能作示意。十分钟趋势需至少 30 秒且覆盖六个时间段的有效历史，参考带不代表统计置信区间。
- **边界**　遮挡、变焦、画面切换与远景都可能引起误差。请人工复核提示，不要据此自动采取处置措施。公开仓库不附带现场影像、预训练权重或个人数据。

## 开发与复测

```bash
python -m unittest discover -s tests -v
node --test tests/*.test.js
```

Node.js 20 或更高版本仅用于运行 JS 测试。Python 测试使用合成输入，缺少本地模型时会跳过完整推理用例。JS 测试覆盖过线、遮挡、时间跳变、地面标定和预警。测试通过不等同于现场精度保证。

| 核心文件 | 用途 |
| --- | --- |
| [server.py](server.py) | 本机服务、静态界面、帧推理与可选转码 |
| [vision.py](vision.py) | 模型预处理、分区推理与去重 |
| [web/analytics.js](web/analytics.js) | 几何、临时轨迹、越线确认、预警与趋势 |
| [web/app.js](web/app.js) | 播放、画面叠加、交互绘制与报告 |
| [setup_models.py](setup_models.py) | 模型下载与完整性检查 |

如果模型下载受网络限制，可按 [清单](models.json) 从上游取得对应文件，放入 `models/` 下再执行 `python setup_models.py --check`。请保留清单中的文件名。需要强制使用 CPU 时，可在启动前设置环境变量 `TIDE_CPU=1`。

## 许可

项目源代码采用 [MIT](LICENSE)。模型权重、依赖与上游项目分别遵循各自许可证，详见 [第三方说明](THIRD_PARTY.md)。提交问题时请使用合成数据或获准公开的最小示例，不要上传真实拍摄对象的信息。
