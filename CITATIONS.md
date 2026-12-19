# 潮尺 5.2.0 | 模型、权重与参考文献

默认装好三个公开检测器即可使用基础版。增强版还需要 19 个文件，包括 9 个转换件和 10 个本地训练或拟合的参数文件。**22 是本机文件数**，同一组权重可以有多种转换格式，程序按画面和模式选择分支。

数字引用指向论文、数据集或实现记录，W 编号指向具体权重。可下载 [BibTeX](references.bib)，在 [模型清单](models.json) 核对完整 SHA-256、来源及转换前哈希，在 [许可说明](THIRD_PARTY.md) 查阅使用范围。

## 如何得到画面里的数字

视频帧先定位行人 [[1]](#ref-1) [[2]](#ref-2)。遇到远处遮挡，增强版可结合密度图 [[3]](#ref-3) 和头部候选点 [[4]](#ref-4) 估计区域人数。[融合器](crowd5.py) 按证据分配权重，同一个人可能同时被多种方法看到，所以不能相加。DINOv2 [[5]](#ref-5) 与 TinyCLIP [[6]](#ref-6) 提供辅助检查。

过线人次来自同机位短时轨迹。潮尺的 [过线逻辑](web/analytics.js) 参考 ByteTrack 的高低分匹配思路 [[13]](#ref-13)，另参考 [Kestrel](https://github.com/shahriar-ahmed-seam/kestrel) 与 [LineZone](https://supervision.roboflow.com/latest/detection/tools/line_zone/)。区域分级和十分钟趋势在浏览器中计算。SQLite 用于本机历史，ONNX Runtime、Core ML 和 MLX 用于模型执行。

**可选值班问答**。本项目请求的 SAIG 通道标识为 `deepseek-v4.1-flash-1214` [[14]](#ref-14)。用户选择在线模式并发送时，服务只接收处理后的问题文本和上一话题代码。人数、事件与时间取自本机分析；离线规则问答不调用大模型。[14] 引用可复查的接口配置，不能据此推断服务端底座、权重或训练方式。

## 文件与用途

基础版只下载下表的三个基础文件。增强版的模型和本地参数未随 GitHub 分发。表中的“本地拟合”行引用特征、数据或输入来源，拟合逻辑归属潮尺。

### 基础

| 功能与实现 | 模型与依据 | 本机文件 | 实际用途 |
|---|---|---|---|
| [全图高速、远景增强](vision.py) | YOLOX-S [[1]](#ref-1) · [W1](#w-1) | `body.onnx` | 人体框。远景模式把整图和六块局部映射回原画面，再合并重复框。 |
| [遮挡优先、密集精查](vision.py) | D-FINE nano · INT8 [[2]](#ref-2) · [W2](#w-2) | `head.onnx` | 检测头部位置。单图选择遮挡优先时也会分区检测。 |
| [街景快检](vision.py) | D-FINE-S Person · FP32 [[2]](#ref-2) · [W3](#w-3) | `crowd.onnx` | 检测行人。增强模式也用这些框做短时关联和过线统计。 |

### 增强

| 功能与实现 | 模型与依据 | 本机文件 | 实际用途 |
|---|---|---|---|
| [多尺度客流密度](lenses.py) | ZIP-T [[3]](#ref-3) [[10]](#ref-10) [[11]](#ref-11) [[12]](#ref-12) · [W4](#w-4) | `sha-nae.onnx`<br>`shb-mae.onnx`<br>`nwpu-nae.onnx`<br>`qnrf-mae.onnx` | 上海 A / B、NWPU、QNRF 四个检查点。动态估算先用前三个；精查按需增加视图。 |
| [原比例复核](detail.py) | ZIP-T · MLX [[3]](#ref-3) · [W4](#w-4) | `detail-nwpu.safetensors`<br>`detail-qnrf.safetensors` | 复用 NWPU 和 QNRF 的源权重，以较高分辨率重算。两个文件是转换件。 |
| [密集画面点位](pointmap.py) | PET · Awiros 微调版 [[4]](#ref-4) · [W5](#w-5) | `points.safetensors` | 输出头部候选点，与人体框及密度图融合。候选点不直接产生过线事件。 |
| [场景与视角](scene.py) | DINOv2 ViT-S/14 [[5]](#ref-5) · [W6](#w-6) | `scene.safetensors` | 提取画面及局部特征，供背景、俯拍和候选框检查使用。 |
| [异常纹理提示](material.py) | TinyCLIP ViT-8M/16 [[6]](#ref-6) · [W7](#w-7) | `material.safetensors` | 检查插画、座椅等易误检纹理，提示人工复核。 |

### 本地拟合

| 功能与实现 | 模型与依据 | 本机文件 | 实际用途 |
|---|---|---|---|
| [高位俯拍](sky_model.py) | 潮尺 Overhead 卷积回归器 [[7]](#ref-7) | `overhead.safetensors` | 用 DroneCrowd 的 38 段开发序列拟合，估计近垂直俯拍的人群密度。[7] 是数据出处。 |
| [人数融合与空场](mixer.py) | 数值树模型 [[1]](#ref-1) [[2]](#ref-2) [[3]](#ref-3) [[4]](#ref-4) | `motion.npz`<br>`motion-empty.npz`<br>`still.npz`<br>`still-empty.npz` | 按模式融合检测框、密度及点位证据；空场判别器辅助过滤。 |
| [高分辨率权重](detail.py) | 原比例视图选择器 [[3]](#ref-3) | `detail.npz` | 在初估与两份原比例结果之间分配权重。 |
| [背景与机位](scene.py) | 场景及视角线性分类器 [[5]](#ref-5) | `presence.npz`<br>`angle.npz` | 在 DINOv2 特征上判断是否有人、是否适合俯拍分支。 |
| [跨分块去重](recheck.py) | 稀疏框校准 [[8]](#ref-8) [[9]](#ref-9) | `sparse.npy` | 根据整图与分块的重复观测给候选框评分，使用 Open Images 和 MIAP 标注。 |
| [局部复核](patchcheck.py) | 局部线性分类器 [[5]](#ref-5) [[8]](#ref-8) [[9]](#ref-9) | `patch.npz` | 利用 DINOv2 局部特征复核弱候选。全图估计也显著偏低时才允许减少原有框数。 |

## 权重出处与许可

以下指向固定版本，年份按对应修订日期或模型文件版本标识。许可列按上游模型卡或 LICENSE 记录，适用范围需结合数据和转换件条件核对。潮尺自有代码采用 MIT，本地拟合参数限非商业本机评估。

<a id="w-1"></a>
**[W1]** OpenCV Zoo (2022). [YOLOX-S · 2022nov](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/object_detection_yolox). Apache-2.0 · `48b10fa505ae`
上游文件　`object_detection_yolox_2022nov.onnx`

<a id="w-2"></a>
**[W2]** tinylens (2026). [head-detector-small · D-FINE nano INT8](https://huggingface.co/tinylens/head-detector-small/tree/c9ec90d7414daf7e2453577437ccd18dd392ae4d). Apache-2.0 · `c9ec90d7414d`
上游文件　`onnx/model_quantized.onnx`

<a id="w-3"></a>
**[W3]** obendidi (2026). [dfine-s-person-ONNX · D-FINE-S FP32](https://huggingface.co/obendidi/dfine-s-person-ONNX/tree/38fcc5826b3dc72e713dc8b0c1645b18589989ee). Apache-2.0 · `38fcc5826b3d`
上游文件　`onnx/model.onnx`

<a id="w-4"></a>
**[W4]** Yiming-M (2026). [ZIP-T · SHA / SHB / NWPU / QNRF](https://huggingface.co/Yiming-M/ZIP-T/tree/bf86c151d4da95cfa897f027f29d37c31555be98). MIT · `bf86c151d4da`
上游文件　`checkpoints/{sha,nwpu}/best_nae.pth · checkpoints/{shb,qnrf}/best_mae.pth`

<a id="w-5"></a>
**[W5]** Awiros (2026). [PET_Finetuned.safetensors](https://huggingface.co/Awiros/crowd-counting-and-localization/tree/b5e482a0108b1a9a1051078141fedc95446eb96b). MIT · `b5e482a0108b`
上游文件　`PET_Finetuned.safetensors`

<a id="w-6"></a>
**[W6]** facebook (2023). [dinov2-small · ViT-S/14](https://huggingface.co/facebook/dinov2-small/tree/ed25f3a31f01632728cabb09d1542f84ab7b0056). Apache-2.0 · `ed25f3a31f01`
上游文件　`model.safetensors`

<a id="w-7"></a>
**[W7]** wkcn (2024). [TinyCLIP-ViT-8M-16-Text-3M-YFCC15M](https://huggingface.co/wkcn/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M/tree/a2a8c6eaa2549ad66eb7c31b85022bf58273a26c). MIT · `a2a8c6eaa254`
上游文件　`model.safetensors`

## 参考文献

[1]–[6] 为视觉方法论文。[7]–[12] 为数据或基准出处。[13] 为跟踪方法参考。[14] 为项目代码。arXiv 年份按首发时间记录。

<a id="ref-1"></a>
**[1]** Ge, Z. et al. (2021). [YOLOX: Exceeding YOLO Series in 2021](https://arxiv.org/abs/2107.08430). arXiv:2107.08430.

<a id="ref-2"></a>
**[2]** Peng, Y. et al. (2024). [D-FINE: Redefine Regression Task in DETRs as Fine-grained Distribution Refinement](https://arxiv.org/abs/2410.13842). arXiv:2410.13842.

<a id="ref-3"></a>
**[3]** Ma, Y. et al. (2025). [ZIP: Scalable Crowd Counting via Zero-Inflated Poisson Modeling](https://arxiv.org/abs/2506.19955). arXiv:2506.19955.

<a id="ref-4"></a>
**[4]** Liu, C. et al. (2023). [Point-Query Quadtree for Crowd Counting, Localization, and More](https://openaccess.thecvf.com/content/ICCV2023/papers/Liu_Point-Query_Quadtree_for_Crowd_Counting_Localization_and_More_ICCV_2023_paper.pdf). ICCV.

<a id="ref-5"></a>
**[5]** Oquab, M. et al. (2023). [DINOv2: Learning Robust Visual Features without Supervision](https://arxiv.org/abs/2304.07193). arXiv:2304.07193.

<a id="ref-6"></a>
**[6]** Wu, K. et al. (2023). [TinyCLIP: CLIP Distillation via Affinity Mimicking and Weight Inheritance](https://arxiv.org/abs/2309.12314). arXiv:2309.12314.

<a id="ref-7"></a>
**[7]** Wen, L. et al. (2021). [Detection, Tracking, and Counting Meets Drones in Crowds: A Benchmark](https://openaccess.thecvf.com/content/CVPR2021/papers/Wen_Detection_Tracking_and_Counting_Meets_Drones_in_Crowds_A_Benchmark_CVPR_2021_paper.pdf). CVPR.

<a id="ref-8"></a>
**[8]** Kuznetsova, A. et al. (2018). [The Open Images Dataset V4: Unified image classification, object detection, and visual relationship detection at scale](https://arxiv.org/abs/1811.00982). arXiv:1811.00982.

<a id="ref-9"></a>
**[9]** Schumann, C. et al. (2021). [A Step Toward More Inclusive People Annotations for Fairness](https://arxiv.org/abs/2105.02317). arXiv:2105.02317.

<a id="ref-10"></a>
**[10]** Zhang, Y. et al. (2016). [Single-Image Crowd Counting via Multi-Column Convolutional Neural Network](https://www.cv-foundation.org/openaccess/content_cvpr_2016/html/Zhang_Single-Image_Crowd_Counting_CVPR_2016_paper.html). CVPR.

<a id="ref-11"></a>
**[11]** Idrees, H. et al. (2018). [Composition Loss for Counting, Density Map Estimation and Localization in Dense Crowds](https://arxiv.org/abs/1808.01050). arXiv:1808.01050.

<a id="ref-12"></a>
**[12]** Wang, Q. et al. (2020). [NWPU-Crowd: A Large-Scale Benchmark for Crowd Counting and Localization](https://arxiv.org/abs/2001.03360). arXiv:2001.03360.

<a id="ref-13"></a>
**[13]** Zhang, Y. et al. (2021). [ByteTrack: Multi-Object Tracking by Associating Every Detection Box](https://arxiv.org/abs/2110.06864). arXiv:2110.06864.

<a id="ref-14"></a>
**[14]** Chaochi contributors (2026). [Chaochi 5.2.0 — optional SAIG text adapter (deepseek-v4.1-flash-1214)](https://github.com/yizhongzhang1227-ops/chaochi/blob/be524bdec0d755a0476defbc0717ee7aa3023503/watch_assistant.py). GitHub · watch_assistant.py.

## 可复核范围

用于开发及验证的数据包括 [DroneCrowd](https://github.com/VisDrone/DroneCrowd) [[7]](#ref-7)、[Open Images V5](https://storage.googleapis.com/openimages/web/download_v5.html) [[8]](#ref-8) 和 [MIAP](https://storage.googleapis.com/openimages/web/extended.html) [[9]](#ref-9)。[8] 说明 Open Images 的数据集背景，V5 页面对应本项目的标签来源。上海 A/B、UCF-QNRF 与 NWPU-Crowd 的论文 [[10]](#ref-10) [[11]](#ref-11) [[12]](#ref-12) 说明评估数据，不能把论文成绩当作本项目实测。

5.2 的三轮重启测试核对存储与读取，参见 [版本记录](CHANGELOG.md)。陌生画面的计数误差仍可能超过 10%。所有告警均需人工复核。

在仓库根目录执行 `python setup_models.py --check` 校验基础文件。已经取得全部研究文件的使用者可执行 `python setup_models.py --check --full` 校验完整清单。
