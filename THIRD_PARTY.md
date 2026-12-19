# 第三方模型与技术来源

本仓库中的 MIT 许可证适用于潮尺自己的代码。模型权重和第三方运行时分别由各自的上游项目发布。模型不随仓库分发。使用前请阅读相应的模型卡和许可证。

## 引用与权重版本

[模型与引用](CITATIONS.md) 将三个基础文件和十九个扩展文件逐一对应到功能和来源。引用论文说明算法出处，实际文件以 [权重修订及许可](CITATIONS.md#权重出处与许可) 和 [模型清单](models.json) 为准。可导入 [BibTeX](references.bib)。

## 预训练模型

| 本机文件 | 来源 | 上游许可 | 用途 |
| --- | --- | --- | --- |
| `models/body.onnx` | [OpenCV Zoo · YOLOX-S](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/object_detection_yolox) | [Apache-2.0](https://github.com/opencv/opencv_zoo/blob/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/object_detection_yolox/LICENSE) | 全图与分区人体检测 |
| `models/head.onnx` | [tinylens/head-detector-small](https://huggingface.co/tinylens/head-detector-small) | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | D-FINE nano，头部位置检测 |
| `models/crowd.onnx` | [obendidi/dfine-s-person-ONNX](https://huggingface.co/obendidi/dfine-s-person-ONNX) | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | D-FINE-S，单类行人检测 |

[模型清单](models.json) 记录上游版本、下载地址、字节数和 SHA-256。下载程序优先使用固定版本。备用地址使用同样的完整性检查。权重文件不做二次训练或重新打包。

## 运行时

- [ONNX Runtime](https://github.com/microsoft/onnxruntime/blob/v1.22.1/LICENSE) 执行本机推理。
- [NumPy](https://github.com/numpy/numpy/blob/main/LICENSE.txt) 与 [Pillow](https://github.com/python-pillow/Pillow/blob/main/LICENSE) 处理图像和数值数据。
- Core ML 和可选的 avconvert 是 macOS 提供的系统组件。

## 方法参考

浏览器端的短时位置关联、方向判断和过线确认独立使用 JavaScript 实现。设计参考了下列公开工作。

- [Kestrel](https://github.com/shahriar-ahmed-seam/kestrel) 的速度预测、局部关联和区域统计。MIT，版权声明见 [Kestrel](notices/Kestrel-MIT.txt)。
- [ByteTrack](https://github.com/FoundationVision/ByteTrack) 的高低置信度分阶段匹配。
- [Supervision LineZone](https://supervision.roboflow.com/latest/detection/tools/line_zone/) 的锚点选择与连续过线观察。

These projects are referenced for their models, dependencies or design ideas. Their authors have not evaluated or endorsed Chaochi.

## 5.1.1 逐帧研究与可选增强模块

- [Mediabunny 1.66.8](https://www.npmjs.com/package/mediabunny/v/1.66.8) 用于媒体读取。[web/mediabunny.js](web/mediabunny.js) 保留上游声明，适用 [MPL-2.0](notices/Mediabunny-MPL-2.0.txt)。对应源码见 [1.66.8 上游包](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz) 的 src 目录。
- 研究模块参考 [ZIP-T](https://huggingface.co/Yiming-M/ZIP-T)、[PET](https://github.com/cxliu0/PET)、[Awiros](https://huggingface.co/Awiros/crowd-counting-and-localization)、[DINOv2](https://github.com/facebookresearch/dinov2)、[TinyCLIP](https://github.com/wkcn/TinyCLIP) 和 [MLX](https://github.com/ml-explore/mlx)。模型清单中没有下载链接的文件需另行取得授权。项目的 MIT 许可不涵盖任何模型、数据集或上游第三方文件。
- 可选的在线文字问答依赖 SAIG 授权及可用性，仓库中不包含接入凭据。
