# Chaochi · Local pedestrian flow analytics

[简体中文](README.md)

Chaochi separates current occupancy from directional crossings. A person who walks in and out adds one entry and one exit, even though the occupancy can return to its initial value. The dashboard supports local video, images, ordered photo sequences and an opt-in camera stream. Its interface is in Simplified Chinese.

## Models and citations

The default installation uses YOLOX-S and two D-FINE detectors for people and heads. The local research configuration also uses ZIP-T, PET, DINOv2, TinyCLIP and locally fitted components. The optional SAIG text integration does not count people. See the [model and checkpoint index](CITATIONS.md), [BibTeX references](references.bib) and [file hashes](models.json). Numbers identify papers or project documentation. W1–W7 identify upstream weight revisions.

## 5.2.0 · SQLite history

Open 本机历史 to browse local sessions, inspect counts and review outcomes, or save camera presets. Aggregates persist locally until removed. The file is unencrypted. No media, filenames, tracks, free-text notes or questions are stored. Use a separate database file via `CHAOCHI_DB` for testing. See [storage and test instructions](HISTORY.md) and [change history](CHANGELOG.md).

## Public source and optional models

Start with your own authorized media. Press Space to play or pause, and F for frame inspection. The public installer fetches the three basic detectors. The advanced counting code is included, but 19 additional research assets and all sample media are excluded. If you already have permission to use those assets, verify all 22 local files with `python setup_models.py --check --full`. Historical research measurements in the guide do not represent the basic configuration. Accuracy within 10% on new views is not guaranteed.

Local queries need no credentials. Authorized users can set `SAIG_API_KEY` in the server process environment to enable optional online questions. Sending a question in online mode submits processed text and the previous topic code to the SAIG service. Keep credentials and sensitive information out of the repository and messages.

## Run locally

Use Python 3.12 and a desktop browser. The tested platform is Apple silicon on macOS. Inference uses Core ML where supported and falls back to CPU. Other platforms have not been verified.

```bash
git clone https://github.com/yizhongzhang1227-ops/chaochi.git
cd chaochi
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python setup_models.py
python server.py --open
```

The installer downloads approximately 86 MB of ONNX weights from the upstream projects. It checks each file against the recorded size and SHA-256 in [models.json](models.json). Use `python setup_models.py --check` to verify them offline. Model files and media are excluded from Git. There is no frontend build step.

Open the URL printed by the server, normally [127.0.0.1:18130](http://127.0.0.1:18130/). Press Ctrl+C to stop. To force CPU inference, set `TIDE_CPU=1` before starting the service.

## Try a recording

1. Click **导入素材** to select a local clip you have permission to process. H.264 MP4 is a good starting point.
2. Choose **街景快检** for street footage or **远景增强** for small figures in the distance. Press Space to play or pause.
3. Draw a polygon in **区域** and a directional counting line in **出入口**. Verify the entry arrow.
4. Use **事件复核** to review crossings. **值班报告** exports a report, CSV or JSON. Export before changing settings or seeking to a new starting point.

The browser samples frames using media time. A local Python process decodes the submitted frames, runs inference and returns geometry. Short-lived track numbers exist within the current analysis session. Chaochi does not match faces or link people across cameras. The optional macOS conversion step processes a copy of the selected file in a temporary directory after confirmation.

Counts can be wrong in crowded, obstructed or moving views. Calibrate the area before interpreting density. The ten-minute trend is a heuristic. Review any alert manually.

## Tests

```bash
python -m unittest discover -s tests -v
node --test tests/*.test.js
```

The JS suite needs Node.js 20 or newer. The inference test uses synthetic imagery and skips when model files are absent.

[MIT license](LICENSE) · [Model sources and acknowledgements](THIRD_PARTY.md)
