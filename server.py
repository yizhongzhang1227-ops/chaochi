"""Only serves the Chaochi UI and transient frame inference on this computer."""

import argparse
import json
import mimetypes
import subprocess
import sys
import tempfile
import threading
import webbrowser
from http.client import HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import ProxyHandler, build_opener

from vision import Engine

ROOT = (
    Path(sys.executable if getattr(sys, "frozen", False) else __file__).resolve().parent
)
VERSION = "3.1.0"
TAG = "chaochi-local"
ENGINE = Engine(ROOT / "models")
HOST = "127.0.0.1"
MAX_IMAGE = 28 * 1024 * 1024
MODES = {"fast", "far", "head", "head-far", "crowd"}
convert_lock = threading.Lock()


class Service(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 32

    def handle_error(self, *args):
        if not isinstance(
            sys.exc_info()[1], (BrokenPipeError, ConnectionResetError, TimeoutError)
        ):
            print("本机请求中断，请在页面中重试。", flush=True)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "Chaochi"
    sys_version = ""
    timeout = 120
    disable_nagle_algorithm = True

    def log_message(self, *args):
        pass

    def headers_base(self, kind, size, code=200):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Permissions-Policy", "camera=(self), microphone=(), geolocation=()"
        )
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
        )

    def send_json(self, data, code=200):
        body = json.dumps(
            data, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        ).encode()
        self.headers_base("application/json; charset=utf-8", len(body), code)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def local(self):
        host = self.headers.get("Host", "")
        if host not in (
            f"127.0.0.1:{self.server.server_port}",
            f"localhost:{self.server.server_port}",
        ):
            return False
        origin = self.headers.get("Origin")
        if origin and origin != "http://" + host:
            return False
        return (
            self.headers.get("Sec-Fetch-Site", "") not in ("cross-site", "same-site")
            or self.command == "GET"
            and self.headers.get("Sec-Fetch-Mode") == "navigate"
        )

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not self.local():
            return self.send_json({"error": "请从本机页面打开"}, 403)
        path = urlsplit(self.path).path
        if path == "/api/status":
            return self.send_json(
                {
                    "tag": TAG,
                    "version": VERSION,
                    "ready": ENGINE.ready,
                    "error": ENGINE.error,
                    "engine": ENGINE.provider,
                    "crowd": ENGINE.crowd is not None,
                    "crowdError": ENGINE.crowd_error,
                    "init": ENGINE.prepared_ms,
                    "convert": Path("/usr/bin/avconvert").exists(),
                }
            )
        if path in (
            "/",
            "/index.html",
            "/styles.css",
            "/app.js",
            "/analytics.js",
            "/icon.svg",
            "/report.css",
        ):
            f = ROOT / "web" / (path[1:] or "index.html")
        else:
            return self.send_json({"error": "未找到资源"}, 404)
        if not f.is_file():
            return self.send_json({"error": "资源未找到"}, 404)
        self.stream_file(f)

    def stream_file(self, f, kind=None):
        kind = kind or mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        self.headers_base(kind, f.stat().st_size)
        self.end_headers()
        if self.command != "HEAD":
            with f.open("rb") as stream:
                while chunk := stream.read(256 * 1024):
                    self.wfile.write(chunk)

    def fail(self, msg, code=400):
        self.close_connection = True
        return self.send_json({"error": msg}, code)

    def do_POST(self):
        if not self.local() or self.headers.get("X-Chaochi-Local") != "1":
            return self.fail("仅接受本机应用请求", 403)
        url = urlsplit(self.path)
        q = parse_qs(url.query)
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if url.path == "/api/compat":
            return self.convert(length, q.get("ext", ["mov"])[0])
        if url.path != "/api/detect":
            return self.fail("路径不存在", 404)
        mode = q.get("mode", ["fast"])[0]
        if mode not in MODES:
            return self.fail("不支持的模式")
        if mode == "crowd" and ENGINE.crowd is None:
            return self.fail("街景模型尚在准备中，请稍等几秒或改用远景增强。", 503)
        if not ENGINE.ready:
            return self.fail("模型尚未加载完成", 503)
        if length < 16 or length > MAX_IMAGE:
            return self.fail("请减小图片尺寸，单帧最大 28 MB", 413)
        raw = self.rfile.read(length)
        try:
            reply = ENGINE.detect(raw, mode)
        except Exception:  # noqa: BLE001 — keep platform-specific inference errors local
            return self.fail("该帧解码或检测失败，请检查素材格式与尺寸。", 422)
        self.send_json(reply)

    def convert(self, length, ext):
        if not Path("/usr/bin/avconvert").is_file():
            return self.fail("本机未安装 macOS 转码器。请使用 H.264 MP4。")
        if ext not in ("mp4", "mov", "m4v", "qt"):
            return self.fail("请尝试 H.264 MP4 或 Safari。")
        if not 1 <= length <= 2 * 1024**3:
            return self.fail("兼容转换限 2 GB 以内。")
        if not convert_lock.acquire(False):
            return self.fail("已有一次转换正在进行。", 409)
        try:
            with tempfile.TemporaryDirectory(prefix="chaochi-tmp-") as work:
                src = Path(work) / ("input." + ext)
                dst = Path(work) / "compatible.m4v"
                with src.open("wb") as f:
                    while length:
                        b = self.rfile.read(min(length, 1024 * 1024))
                        if not b:
                            return self.fail("未读完视频")
                        length -= len(b)
                        f.write(b)
                r = subprocess.run(
                    [
                        "/usr/bin/avconvert",
                        "--source",
                        str(src),
                        "--preset",
                        "PresetAppleM4V720pHD",
                        "--output",
                        str(dst),
                    ],
                    check=False,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    timeout=600,
                )
                if r.returncode or not dst.exists():
                    return self.fail(
                        "本机解码器也无法转换。请改用标准 H.264 MP4。", 422
                    )
                return self.stream_file(dst, "video/mp4")
        except subprocess.TimeoutExpired:
            return self.fail("兼容转换超时", 504)
        except OSError:
            return self.fail("转换中断，请检查磁盘空间与文件格式。", 500)
        finally:
            convert_lock.release()


def main():
    ap = argparse.ArgumentParser(description="Chaochi local people flow analytics")
    ap.add_argument("--port", type=int, default=18130)
    ap.add_argument(
        "--open",
        action="store_true",
        help="Open the local workspace in your default browser",
    )
    args = ap.parse_args()
    if not 1 <= args.port <= 65535:
        ap.error("port must be between 1 and 65535")
    for port in range(args.port, min(65536, args.port + 10)):
        url = f"http://{HOST}:{port}/"
        try:
            s = Service((HOST, port), Handler)
        except OSError:
            try:
                with build_opener(ProxyHandler({})).open(
                    url + "api/status", timeout=2
                ) as f:
                    d = json.loads(f.read(8192))
                    if not isinstance(d, dict):
                        continue
                    if (
                        d.get("tag") == TAG
                        and d.get("version") == VERSION
                        and not d.get("error")
                    ):
                        print("潮尺正在运行", url, flush=True)
                        if args.open:
                            webbrowser.open(url)
                        return
            except (OSError, HTTPException, ValueError):
                continue
            continue
        break
    else:
        raise SystemExit("端口不可用，请另选端口。")
    threading.Thread(target=ENGINE.start, daemon=True).start()
    print("潮尺 3.1 已在本机启动。打开", url, "   按 Control + C 结束。", flush=True)
    if args.open:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        s.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        s.server_close()


if __name__ == "__main__":
    main()
