#!/usr/bin/env python3
"""
HVAC OCR Studio — Unified Native Desktop App (Async Live-Progress Server)
=========================================================================
Starts a local HTTP server on 127.0.0.1 serving `site/index.html` inside a
borderless Edge/Chrome app window (`--app=...`), with async background OCR
jobs, live page-by-page progress polling, and real Cancel support.
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import webbrowser
from html import escape
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

import pytesseract
import hvac_pdf_ocr as core


def get_bundle_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    return Path(__file__).resolve().parent


def configure_tesseract() -> str | None:
    base = get_bundle_dir()
    candidates = [
        base / "tesseract" / "tesseract.exe",
        Path(sys.executable).parent / "_internal" / "tesseract" / "tesseract.exe",
        Path(r"C:\Program Files\Tesseract-OCR\tesseract.exe"),
        Path(r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe"),
    ]
    for cand in candidates:
        if cand.exists():
            pytesseract.pytesseract.tesseract_cmd = str(cand)
            td = cand.parent / "tessdata"
            if td.exists():
                os.environ["TESSDATA_PREFIX"] = str(td)
            return str(cand)
    found = shutil.which("tesseract")
    if found:
        pytesseract.pytesseract.tesseract_cmd = found
        return found
    return None


def find_chromium_browser() -> str | None:
    candidates = [
        Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
        Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
        Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
        Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
    ]
    for c in candidates:
        if c.exists():
            return str(c)
    for name in ("msedge", "chrome", "google-chrome", "chromium"):
        found = shutil.which(name)
        if found:
            return found
    return None


class JobStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jobs: dict[str, dict] = {}

    def start_job(self, filename: str, raw_pdf: bytes, *, existing_text_only: bool = False) -> str:
        job_id = uuid.uuid4().hex[:12]
        cancel_event = threading.Event()
        with self._lock:
            self._jobs[job_id] = {
                "status": "running",
                "pct": 2,
                "message": "Starting native OCR...",
                "started_at": time.monotonic(),
                "error": None,
                "result": None,
                "cancel_event": cancel_event,
            }

        def _worker() -> None:
            try:
                safe_name = filename.replace("\\", "/").rsplit("/", 1)[-1] or "document.pdf"
                with tempfile.TemporaryDirectory(prefix="hvac_ocr_") as td:
                    in_path = Path(td) / "input.pdf"
                    out_path = Path(td) / "output.pdf"
                    in_path.write_bytes(raw_pdf)

                    def _on_prog(pct: int, msg: str) -> None:
                        with self._lock:
                            if job_id in self._jobs:
                                self._jobs[job_id]["pct"] = pct
                                self._jobs[job_id]["message"] = msg

                    report = core.process_pdf_lossless(
                        input_pdf=in_path,
                        output_pdf=out_path,
                        progress_cb=_on_prog,
                        cancel_event=cancel_event,
                        existing_text_only=existing_text_only,
                        add_bookmarks=False,
                    )
                    if cancel_event.is_set():
                        return
                    report["file_name"] = safe_name
                    del report["source_file"], report["output_pdf"]
                    report["pdf_base64"] = base64.b64encode(out_path.read_bytes()).decode("ascii")

                with self._lock:
                    job = self._jobs.get(job_id)
                    if job is not None:
                        job.update(status="done", pct=100, message="Complete", result=report)
            except Exception as exc:
                with self._lock:
                    job = self._jobs.get(job_id)
                    if job is not None:
                        job.update(status="error", error=str(exc))

        threading.Thread(target=_worker, daemon=True).start()
        return job_id

    def get_status(self, job_id: str) -> dict | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            return {
                "status": job["status"],
                "pct": job["pct"],
                "message": job["message"],
                "elapsed_sec": round(time.monotonic() - job["started_at"], 1),
                "error": job["error"],
            }

    def pop_result(self, job_id: str) -> dict | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or job["status"] != "done":
                return None
            return self._jobs.pop(job_id)["result"]

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            job = self._jobs.pop(job_id, None)
            if not job:
                return False
            job["cancel_event"].set()
            return True


def make_handler(html_path: Path, jobs: JobStore):
    token = uuid.uuid4().hex
    html = html_path.read_text(encoding="utf-8")
    marker = f'<meta name="hvac-native" content="{escape(token)}">'
    navigation_js = html_path.with_name("sheet-navigation.js").read_bytes()
    body_html = html.replace("</head>", f"{marker}\n</head>", 1).encode("utf-8")

    class HvacRequestHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args) -> None:
            pass

        def _send_json(self, payload: dict, status: int = 200) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _authorize(self, require_token: bool = False) -> bool:
            host = f"127.0.0.1:{self.server.server_port}"
            if self.headers.get("Host") != host or (
                require_token and self.headers.get("X-HVAC-Session") != token
            ):
                self._send_json({"error": "Local desktop session required."}, status=403)
                return False
            return True

        def do_GET(self) -> None:
            if not self._authorize(require_token=self.path.startswith("/api/")):
                return
            if self.path in ("/", "/index.html"):
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body_html)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body_html)
                return
            if self.path == "/sheet-navigation.js":
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/javascript; charset=utf-8")
                self.send_header("Content-Length", str(len(navigation_js)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(navigation_js)
                return
            if self.path == "/api/health":
                self._send_json({"ok": True, "engine": "native"})
                return
            if self.path.startswith("/api/status/"):
                job_id = self.path.split("/api/status/", 1)[1]
                st = jobs.get_status(job_id)
                if not st:
                    self._send_json({"error": "Job not found"}, status=404)
                else:
                    self._send_json(st)
                return
            if self.path.startswith("/api/result/"):
                job_id = self.path.split("/api/result/", 1)[1]
                res = jobs.pop_result(job_id)
                if not res:
                    self._send_json({"error": "Result not ready"}, status=404)
                else:
                    self._send_json(res)
                return
            self.send_error(HTTPStatus.NOT_FOUND)

        def do_POST(self) -> None:
            if not self._authorize(require_token=True):
                return
            if self.path == "/api/start":
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                except ValueError:
                    length = 0
                if length <= 0:
                    self._send_json({"error": "Choose a nonempty PDF file."}, status=400)
                    return
                if self.headers.get_content_type() != "application/pdf":
                    self._send_json({"error": "Choose a PDF file."}, status=415)
                    return
                raw_pdf = self.rfile.read(length)
                if len(raw_pdf) != length or b"%PDF-" not in raw_pdf[:1024]:
                    self._send_json({"error": "The file could not be read as a PDF."}, status=400)
                    return
                raw_name = unquote(self.headers.get("X-Filename", "document.pdf"))
                existing_text_only = self.headers.get("X-Existing-Text-Only") == "1"
                job_id = jobs.start_job(raw_name, raw_pdf, existing_text_only=existing_text_only)
                self._send_json({"job_id": job_id}, status=202)
                return
            if self.path.startswith("/api/cancel/"):
                job_id = self.path.split("/api/cancel/", 1)[1]
                cancelled = jobs.cancel(job_id)
                self._send_json({"cancelled": cancelled}, status=200 if cancelled else 404)
                return
            self.send_error(HTTPStatus.NOT_FOUND)

    return HvacRequestHandler


def main() -> None:
    configure_tesseract()
    base = get_bundle_dir()
    html_file = base / "site" / "index.html"

    jobs = JobStore()
    server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(html_file, jobs))
    url = f"http://127.0.0.1:{server.server_port}/"

    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    browser = find_chromium_browser()
    if browser:
        profile_dir = tempfile.mkdtemp(prefix="hvac_ocr_win_")
        try:
            proc = subprocess.Popen([
                browser,
                f"--app={url}",
                "--window-size=1280,840",
                f"--user-data-dir={profile_dir}",
                "--no-first-run",
                "--no-default-browser-check",
            ])
            proc.wait()
        finally:
            server.shutdown()
            server.server_close()
            shutil.rmtree(profile_dir, ignore_errors=True)
    else:
        webbrowser.open(url)
        try:
            server_thread.join()
        except KeyboardInterrupt:
            server.shutdown()
        finally:
            server.server_close()


if __name__ == "__main__":
    main()
