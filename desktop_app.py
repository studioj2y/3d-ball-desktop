"""潮音电车箱 · Shio-oto Diorama Windows 桌面整合壳程序

特性：
1. 基于 pywebview + 系统内置 Edge WebView2，免外部服务启动即玩；
2. 统一将游戏存档持久化在 %APPDATA%\\ShiootoDiorama\\save.json，替换新版 .exe 升级无缝继承存档；
3. 支持在 3D 绘本版与 Sprite Stack 像素切片版间无感切换并延续进度（全程派发到 WinForms 主 UI 线程避免跨线程卡死）；
4. 支持全分辨率视图 <-> 陪伴小窗模式切换，以及独立的窗口置顶开关。
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import sys
import tempfile
import threading
import time
from pathlib import Path


APP_TITLE = "潮音电车箱 · Shio-oto Diorama"
APP_VERSION = "3.0.1"
CURRENT_SCHEMA_VERSION = 4
VALID_SLOT_IDS = ("slot_1", "slot_2", "slot_3")

ENABLE_SPRITE_STACK = False

HTML_BY_STYLE = {
    "3d": "diorama_3d_standalone.html",
    "ss": "sprite_stack_standalone.html",
}

_LOG_FILE: Path | None = None


def _log(msg: str, err: bool = False) -> None:
    """Safely emit diagnostic lines under both console and PyInstaller --windowed builds."""
    stream = sys.stderr if err else sys.stdout
    if stream is not None:
        try:
            stream.write(msg + "\n")
            stream.flush()
        except OSError:
            pass
    if _LOG_FILE is not None:
        try:
            _LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
            with _LOG_FILE.open("a", encoding="utf-8") as fh:
                fh.write(msg + "\n")
        except OSError:
            pass


def get_bundle_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        meipass_bundle = Path(sys._MEIPASS) / "web_bundle"
        if meipass_bundle.exists():
            return meipass_bundle
        return Path(sys._MEIPASS)
    return Path(__file__).resolve().parent


def detect_bundle_edition(bundle_dir: Path | None = None) -> dict:
    base = bundle_dir if bundle_dir is not None else get_bundle_dir()
    meta_path = base / "edition.json"
    if meta_path.exists():
        try:
            data = json.loads(meta_path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("mode") == "demo":
                return {"mode": "demo", "version": str(data.get("version") or "demo-v0.1.0")}
        except (OSError, json.JSONDecodeError):
            pass
    return {"mode": "full", "version": ""}


def get_default_save_dir(edition: dict | None = None) -> Path:
    ed = edition if isinstance(edition, dict) else detect_bundle_edition()
    folder = "ShiootoDioramaDemo" if ed.get("mode") == "demo" else "ShiootoDiorama"
    appdata = os.environ.get("APPDATA")
    if appdata:
        return Path(appdata) / folder
    return Path.home() / "AppData" / "Roaming" / folder


def get_icon_path() -> Path | None:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        p = Path(sys._MEIPASS) / "assets" / "shiooto.ico"
        if p.exists():
            return p
    local_p = Path(__file__).resolve().parent / "assets" / "shiooto.ico"
    return local_p if local_p.exists() else None


def atomic_write_text(target: Path, text: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_name(f".{target.name}.tmp.{os.getpid()}")
    with open(tmp_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp_path, target)


class SaveStore:
    def __init__(self, save_dir: Path):
        self.save_dir = Path(save_dir)
        self.save_file = self.save_dir / "save.json"
        self.postcards_file = self.save_dir / "postcards.json"
        self.backups_dir = self.save_dir / "backups"
        self.slots_dir = self.save_dir / "slots"
        self.save_dir.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def _validate_slot_id(slot_id: str) -> str:
        if not isinstance(slot_id, str) or slot_id not in VALID_SLOT_IDS:
            raise ValueError(f"Invalid slot_id: {slot_id!r}")
        return slot_id

    @staticmethod
    def _sanitize_slot_name(name: str | None, slot_id: str) -> str:
        idx = VALID_SLOT_IDS.index(slot_id) + 1 if slot_id in VALID_SLOT_IDS else 1
        fallback = f"海岛槽位 {idx}"
        if not isinstance(name, str):
            return fallback
        cleaned = " ".join(name.replace("\r", " ").replace("\n", " ").replace("\t", " ").split())
        cleaned = cleaned[:24].strip()
        return cleaned or fallback

    @staticmethod
    def _summarize_payload(obj: dict) -> dict:
        if not isinstance(obj, dict):
            obj = {}
        tiles = obj.get("tiles")
        if not isinstance(tiles, list):
            tiles = []
        land_tiles = 0
        rail_tiles = 0
        building_count = 0
        for t in tiles:
            if not isinstance(t, dict):
                continue
            try:
                if int(t.get("level") or 0) > 0:
                    land_tiles += 1
            except (TypeError, ValueError):
                pass
            try:
                if (int(t.get("trackMask") or 0) & 15) > 0:
                    rail_tiles += 1
            except (TypeError, ValueError):
                pass
            if isinstance(t.get("building"), dict):
                building_count += 1
        preset_name = obj.get("presetName")
        if not isinstance(preset_name, str) or not preset_name:
            preset_name = "custom"
        wishes = obj.get("completedWishes")
        scenes = obj.get("discoveredScenes")
        try:
            trips = max(0, int(obj.get("totalTrips") or 0))
        except (TypeError, ValueError):
            trips = 0
        try:
            updated_at = int(obj.get("updatedAt") or 0)
            if updated_at < 0:
                updated_at = 0
        except (TypeError, ValueError):
            updated_at = 0
        return {
            "presetName": preset_name,
            "landTiles": land_tiles,
            "railTiles": rail_tiles,
            "buildingCount": building_count,
            "completedWishes": len(wishes) if isinstance(wishes, list) else 0,
            "discoveredScenes": len(scenes) if isinstance(scenes, list) else 0,
            "totalTrips": trips,
            "updatedAt": updated_at,
        }

    def _slot_paths(self, slot_id: str) -> tuple[Path, Path, Path]:
        sid = self._validate_slot_id(slot_id)
        save_path = self.slots_dir / f"{sid}.json"
        postcards_path = self.slots_dir / f"{sid}_postcards.json"
        meta_path = self.slots_dir / f"{sid}_meta.json"
        return save_path, postcards_path, meta_path

    def _read_slot_meta(self, slot_id: str) -> dict:
        save_path, _, meta_path = self._slot_paths(slot_id)
        if not save_path.exists():
            return {
                "slotId": slot_id,
                "occupied": False,
                "name": "",
                "updatedAt": 0,
                "summary": None,
            }
        meta_obj = None
        if meta_path.exists():
            try:
                parsed = json.loads(meta_path.read_text(encoding="utf-8"))
                if isinstance(parsed, dict):
                    meta_obj = parsed
            except Exception:
                meta_obj = None

        summary = meta_obj.get("summary") if isinstance(meta_obj, dict) and isinstance(meta_obj.get("summary"), dict) else None
        if summary is None:
            try:
                save_obj = json.loads(save_path.read_text(encoding="utf-8"))
                summary = self._summarize_payload(save_obj)
            except Exception:
                summary = None

        raw_name = meta_obj.get("name") if isinstance(meta_obj, dict) else None
        raw_ts = (meta_obj.get("updatedAt") if isinstance(meta_obj, dict) else None) or (summary.get("updatedAt") if summary else 0)
        try:
            updated_at = max(0, int(raw_ts or 0))
        except (TypeError, ValueError):
            updated_at = 0

        return {
            "slotId": slot_id,
            "occupied": True,
            "name": self._sanitize_slot_name(raw_name, slot_id),
            "updatedAt": updated_at,
            "summary": summary,
        }

    def list_slots(self) -> list[dict]:
        return [self._read_slot_meta(sid) for sid in VALID_SLOT_IDS]

    def save_slot(self, slot_id: str, name: str, save_json: str, postcards_json: str | None = None) -> dict:
        try:
            save_path, postcards_path, meta_path = self._slot_paths(slot_id)
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}
        try:
            save_obj = json.loads(save_json)
            if not isinstance(save_obj, dict):
                return {"ok": False, "error": "Invalid save JSON object"}
        except Exception as exc:
            return {"ok": False, "error": f"Invalid save JSON: {exc}"}

        clean_name = self._sanitize_slot_name(name, slot_id)
        summary = self._summarize_payload(save_obj)
        updated_at = summary["updatedAt"] or int(time.time() * 1000)
        meta = {
            "slotId": slot_id,
            "occupied": True,
            "name": clean_name,
            "updatedAt": updated_at,
            "summary": summary,
        }
        self.slots_dir.mkdir(parents=True, exist_ok=True)
        atomic_write_text(save_path, save_json)
        if postcards_json is not None:
            atomic_write_text(postcards_path, postcards_json)
        elif postcards_path.exists():
            try:
                postcards_path.unlink()
            except Exception:
                pass
        atomic_write_text(meta_path, json.dumps(meta, ensure_ascii=False))
        return {"ok": True, "meta": meta}

    def load_slot(self, slot_id: str) -> dict:
        try:
            save_path, postcards_path, _ = self._slot_paths(slot_id)
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}
        if not save_path.exists():
            return {"ok": False, "error": "该槽位暂无存档"}
        try:
            save_json = save_path.read_text(encoding="utf-8")
        except Exception as exc:
            return {"ok": False, "error": str(exc)}
        postcards_json = None
        if postcards_path.exists():
            try:
                postcards_json = postcards_path.read_text(encoding="utf-8")
            except Exception:
                postcards_json = None
        return {
            "ok": True,
            "saveJson": save_json,
            "postcardsJson": postcards_json,
            "meta": self._read_slot_meta(slot_id),
        }

    def rename_slot(self, slot_id: str, name: str) -> dict:
        try:
            save_path, _, meta_path = self._slot_paths(slot_id)
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}
        if not save_path.exists():
            return {"ok": False, "error": "空槽位无法改名"}
        meta = self._read_slot_meta(slot_id)
        meta["name"] = self._sanitize_slot_name(name, slot_id)
        atomic_write_text(meta_path, json.dumps(meta, ensure_ascii=False))
        return {"ok": True, "meta": meta}

    def delete_slot(self, slot_id: str) -> dict:
        try:
            save_path, postcards_path, meta_path = self._slot_paths(slot_id)
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}
        for p in (save_path, postcards_path, meta_path):
            try:
                if p.exists():
                    p.unlink()
            except Exception:
                pass
        return {"ok": True}

    def read_prefs(self) -> dict:
        if not self.save_file.exists():
            return {}
        try:
            data = json.loads(self.save_file.read_text(encoding="utf-8"))
            prefs = data.get("prefs")
            return prefs if isinstance(prefs, dict) else {}
        except Exception:
            return {}

    def load_bundle(self) -> dict:
        save_json = None
        postcards_json = None
        if self.save_file.exists():
            try:
                save_json = self.save_file.read_text(encoding="utf-8")
            except Exception:
                save_json = None
        if self.postcards_file.exists():
            try:
                postcards_json = self.postcards_file.read_text(encoding="utf-8")
            except Exception:
                postcards_json = None
        return {
            "saveJson": save_json,
            "postcardsJson": postcards_json,
            "saveDir": str(self.save_dir),
        }

    def save_bundle(self, save_json: str, postcards_json: str | None = None) -> dict:
        new_obj = json.loads(save_json)
        new_ver = int(new_obj.get("schemaVersion") or new_obj.get("version") or 1)

        if self.save_file.exists():
            try:
                old_obj = json.loads(self.save_file.read_text(encoding="utf-8"))
                old_ver = int(old_obj.get("schemaVersion") or old_obj.get("version") or 1)
                if old_ver < new_ver:
                    self.backups_dir.mkdir(parents=True, exist_ok=True)
                    stamp = time.strftime("%Y%m%d_%H%M%S")
                    bak_path = self.backups_dir / f"save_v{old_ver}_{stamp}.json"
                    shutil.copy2(self.save_file, bak_path)
            except Exception:
                pass

        atomic_write_text(self.save_file, save_json)
        if postcards_json is not None:
            atomic_write_text(self.postcards_file, postcards_json)
        return {"ok": True, "saveDir": str(self.save_dir)}

    def clear_bundle(self) -> dict:
        for p in (self.save_file, self.postcards_file):
            try:
                if p.exists():
                    p.unlink()
            except Exception:
                pass
        if self.backups_dir.exists():
            for bak in self.backups_dir.glob("*.json"):
                try:
                    bak.unlink()
                except Exception:
                    pass
        if self.slots_dir.exists():
            for sf in self.slots_dir.glob("*.json"):
                try:
                    sf.unlink()
                except Exception:
                    pass
        return {"ok": True, "saveDir": str(self.save_dir)}


class DesktopApi:
    def __init__(
        self,
        store: SaveStore,
        bundle_dir: Path,
        initial_full_logical: tuple[int, int, int, int],
        compact: bool,
        always_on_top: bool,
    ):
        self.store = store
        self.bundle_dir = bundle_dir
        self._window = None
        self._lock = threading.Lock()
        self._compact = compact
        self._always_on_top = always_on_top
        self._intro_dismissed = False
        self._full_logical = initial_full_logical  # (x, y, w, h)
        self._full_phys_bounds: tuple[int, int, int, int] | None = None

    def attach_window(self, window) -> None:
        self._window = window

    def _run_on_ui(self, fn) -> bool:
        win = self._window
        if not win:
            return False
        form = getattr(win, "native", None)
        if form is None:
            return False
        try:
            if getattr(form, "IsDisposed", False) or getattr(form, "Disposing", False):
                return False
            if form.InvokeRequired:
                from System import Action

                form.BeginInvoke(Action(fn))
            else:
                fn()
            return True
        except Exception:
            return False

    def focus_webview(self) -> None:
        def _ui():
            form = getattr(self._window, "native", None)
            if form is None:
                return
            try:
                browser = getattr(form, "browser", None)
                wv = getattr(browser, "webview", None) if browser is not None else None
                if wv is not None:
                    wv.Focus()
            except Exception:
                pass

        self._run_on_ui(_ui)

    def get_app_info(self) -> dict:
        return {
            "isDesktop": True,
            "appVersion": APP_VERSION,
            "schemaVersion": CURRENT_SCHEMA_VERSION,
            "saveDir": str(self.store.save_dir),
            "compact": self._compact,
            "alwaysOnTop": self._always_on_top,
            "introDismissed": self._intro_dismissed,
        }

    def mark_intro_dismissed(self) -> dict:
        self._intro_dismissed = True
        return {"ok": True}

    def load_save(self) -> dict:
        return self.store.load_bundle()

    def save_data(self, save_json: str, postcards_json: str | None = None) -> dict:
        with self._lock:
            return self.store.save_bundle(save_json, postcards_json)

    def clear_save(self) -> dict:
        with self._lock:
            self._intro_dismissed = False
            return self.store.clear_bundle()

    def list_slots(self) -> list[dict]:
        with self._lock:
            return self.store.list_slots()

    def save_slot(self, slot_id: str, name: str, save_json: str, postcards_json: str | None = None) -> dict:
        with self._lock:
            return self.store.save_slot(slot_id, name, save_json, postcards_json)

    def load_slot(self, slot_id: str) -> dict:
        with self._lock:
            return self.store.load_slot(slot_id)

    def rename_slot(self, slot_id: str, name: str) -> dict:
        with self._lock:
            return self.store.rename_slot(slot_id, name)

    def delete_slot(self, slot_id: str) -> dict:
        with self._lock:
            return self.store.delete_slot(slot_id)

    def save_png(self, filename: str, data_url: str) -> dict:
        if not self._window:
            return {"ok": False}
        import webview

        save_dialog_type = webview.FileDialog.SAVE if hasattr(webview, "FileDialog") else webview.SAVE_DIALOG
        chosen = self._window.create_file_dialog(
            save_dialog_type,
            save_filename=filename or f"shiooto-{int(time.time())}.png",
            file_types=("PNG 图片 (*.png)", "所有文件 (*.*)"),
        )
        if not chosen:
            return {"ok": False, "cancelled": True}
        out_path = Path(chosen[0] if isinstance(chosen, (list, tuple)) else chosen)
        b64 = data_url.split(",", 1)[1] if "," in data_url else data_url
        raw = base64.b64decode(b64)
        out_path.write_bytes(raw)
        return {"ok": True, "path": str(out_path)}

    def export_json(self, filename: str, json_text: str) -> dict:
        if not self._window:
            return {"ok": False}
        import webview

        save_dialog_type = webview.FileDialog.SAVE if hasattr(webview, "FileDialog") else webview.SAVE_DIALOG
        chosen = self._window.create_file_dialog(
            save_dialog_type,
            save_filename=filename or f"shiooto-world-{int(time.time())}.json",
            file_types=("JSON 存档 (*.json)", "所有文件 (*.*)"),
        )
        if not chosen:
            return {"ok": False, "cancelled": True}
        out_path = Path(chosen[0] if isinstance(chosen, (list, tuple)) else chosen)
        atomic_write_text(out_path, json_text)
        return {"ok": True, "path": str(out_path)}

    def set_view_mode(self, mode: str) -> dict:
        if not self._window:
            return {"ok": False}
        target_compact = mode == "compact"
        was_compact = self._compact
        self._compact = target_compact

        def _ui():
            import System.Windows.Forms as WinForms

            form = getattr(self._window, "native", None)
            if form is None or getattr(form, "IsDisposed", False):
                return
            if form.WindowState != WinForms.FormWindowState.Normal:
                form.WindowState = WinForms.FormWindowState.Normal

            scale = float(getattr(form, "_scale", 1.0) or 1.0)
            wa = WinForms.Screen.FromControl(form).WorkingArea

            if target_compact:
                if not was_compact and form.Width > int(round(620 * scale)):
                    self._full_phys_bounds = (int(form.Left), int(form.Top), int(form.Width), int(form.Height))
                cw = min(max(360, int(round(440 * scale))), max(360, wa.Width - 16))
                ch = min(max(320, int(round(400 * scale))), max(320, wa.Height - 16))
                cx = wa.X + max(8, wa.Width - cw - int(round(18 * scale)))
                cy = wa.Y + max(8, wa.Height - ch - int(round(18 * scale)))
                form.SetBounds(cx, cy, cw, ch)
            else:
                if self._full_phys_bounds is not None:
                    fx, fy, fw, fh = self._full_phys_bounds
                else:
                    lx, ly, lw, lh = self._full_logical
                    fw = int(round(lw * scale))
                    fh = int(round(lh * scale))
                    fx = wa.X + max(0, (wa.Width - fw) // 2)
                    fy = wa.Y + max(0, (wa.Height - fh) // 2)
                    del lx, ly
                fw = min(max(int(round(880 * scale)), fw), wa.Width)
                fh = min(max(int(round(640 * scale)), fh), wa.Height)
                fx = max(wa.X, min(fx, wa.Right - fw))
                fy = max(wa.Y, min(fy, wa.Bottom - fh))
                form.SetBounds(fx, fy, fw, fh)

            form.Activate()
            browser = getattr(form, "browser", None)
            wv = getattr(browser, "webview", None) if browser is not None else None
            if wv is not None:
                wv.Focus()

        ok = self._run_on_ui(_ui)
        return {"ok": ok, "compact": self._compact}

    def set_always_on_top(self, enabled: bool) -> dict:
        if not self._window:
            return {"ok": False}
        flag = bool(enabled)
        self._always_on_top = flag

        def _ui():
            form = getattr(self._window, "native", None)
            if form is not None and not getattr(form, "IsDisposed", False):
                form.TopMost = flag

        ok = self._run_on_ui(_ui)
        return {"ok": ok, "alwaysOnTop": flag}

    def switch_style(self, style: str) -> dict:
        if not self._window:
            return {"ok": False}
        self._intro_dismissed = True
        use_ss = ENABLE_SPRITE_STACK and style == "ss"
        target_name = HTML_BY_STYLE.get("ss" if use_ss else "3d", HTML_BY_STYLE["3d"])
        html_path = self.bundle_dir / target_name
        if not html_path.exists():
            return {"ok": False, "error": f"Missing {html_path}"}
        target_uri = f"{html_path.resolve().as_uri()}#skipIntro=1"

        def _do_nav():
            def _ui():
                form = getattr(self._window, "native", None)
                if form is None or getattr(form, "IsDisposed", False):
                    return
                browser = getattr(form, "browser", None)
                if browser is not None:
                    browser.load_url(target_uri)

            self._run_on_ui(_ui)

        threading.Timer(0.06, _do_nav).start()
        return {"ok": True, "url": target_uri}

    def open_save_folder(self) -> dict:
        try:
            self.store.save_dir.mkdir(parents=True, exist_ok=True)
            if hasattr(os, "startfile"):
                os.startfile(str(self.store.save_dir))
            return {"ok": True, "saveDir": str(self.store.save_dir)}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}


def run_self_test() -> int:
    bundle_dir = get_bundle_dir()
    required_styles = ("3d", "ss") if ENABLE_SPRITE_STACK else ("3d",)
    missing = [HTML_BY_STYLE[k] for k in required_styles if not (bundle_dir / HTML_BY_STYLE[k]).exists()]
    if missing:
        _log(f"[SELF-TEST FAIL] 缺少内嵌网页资源: {missing}", err=True)
        return 1

    with tempfile.TemporaryDirectory(prefix="shiooto_selftest_") as tmp:
        store = SaveStore(Path(tmp))
        v2_save = json.dumps({
            "version": 2,
            "presetName": "bottle",
            "tiles": [{"level": 1, "trackMask": 0, "switchIdx": 0, "road": False, "building": None, "nature": None}] * 196,
            "completedWishes": ["wish_loop_bridge"],
        })
        store.save_bundle(v2_save)

        v3_save = json.dumps({
            "schemaVersion": 3,
            "version": 3,
            "presetName": "bottle",
            "tiles": [{"level": 1, "trackMask": 0, "switchIdx": 0, "road": False, "building": None, "nature": None}] * 196,
            "completedWishes": ["wish_loop_bridge"],
            "unlockedTravelerCards": ["wish_loop_bridge"],
            "prefs": {"renderStyle": "ss", "compactMode": True, "alwaysOnTop": True, "autoCycle": True, "inkOutline": False},
        })
        store.save_bundle(v3_save, "[]")
        loaded = store.load_bundle()
        backups = list(store.backups_dir.glob("save_v2_*.json"))
        if not loaded["saveJson"] or not backups:
            _log("[SELF-TEST FAIL] 存档升级备份或回读校验失败", err=True)
            return 2

        parsed = json.loads(loaded["saveJson"])
        prefs = store.read_prefs()
        if (
            parsed.get("schemaVersion") != 3
            or prefs.get("renderStyle") != "ss"
            or not prefs.get("alwaysOnTop")
            or prefs.get("inkOutline") is not False
        ):
            _log("[SELF-TEST FAIL] 存档偏好往返内容不匹配", err=True)
            return 3

    _log(
        f"[SELF-TEST PASS] bundle_dir={bundle_dir}, html_ok={[HTML_BY_STYLE[k] for k in required_styles]}, "
        f"default_save_dir={get_default_save_dir()}"
    )
    return 0


def run_ui_smoke_test() -> int:
    """在真实 WinForms + Edge WebView2 窗体中实测：3D 陪伴小窗缩放、置顶、切 SS 后拖拽与无卡死校验"""
    import webview

    bundle_dir = get_bundle_dir()
    start_html = bundle_dir / HTML_BY_STYLE["3d"]
    if not start_html.exists():
        _log(f"[UI-SMOKE FAIL] 缺少 {start_html}", err=True)
        return 1

    result = {"code": 10, "msg": "not completed"}
    nav_event = threading.Event()

    with tempfile.TemporaryDirectory(prefix="shiooto_uismoke_", ignore_cleanup_errors=True) as tmp:
        store = SaveStore(Path(tmp))
        api = DesktopApi(store, bundle_dir, (80, 60, 1200, 760), False, False)
        win = webview.create_window(
            f"{APP_TITLE} [UI Smoke]",
            url=start_html.resolve().as_uri(),
            js_api=api,
            width=1200,
            height=760,
            x=80,
            y=60,
            min_size=(360, 320),
            resizable=True,
            on_top=False,
            background_color="#10182b",
        )
        api.attach_window(win)

        def _on_loaded():
            api.focus_webview()
            nav_event.set()

        win.events.loaded += _on_loaded

        def _worker():
            try:
                if not nav_event.wait(timeout=45.0):
                    result.update(code=11, msg="Initial 3D page did not emit loaded event")
                    return
                time.sleep(1.5)

                has_3d = win.evaluate_js("Boolean(window.__dioramaApp && window.pywebview && window.pywebview.api)")
                if not has_3d:
                    result.update(code=11, msg="3D page or pywebview.api missing")
                    return

                # 0. 验证首次开启展示开场画面并顺利点击启程进入 3D 主版
                intro_vis = win.evaluate_js("(() => { const o = document.getElementById('intro-overlay'); return Boolean(o && !o.classList.contains('hidden')); })()")
                if not intro_vis:
                    result.update(code=19, msg="Opening intro screen did not appear on fresh launch")
                    return
                if ENABLE_SPRITE_STACK:
                    win.evaluate_js("document.getElementById('intro-style-ss').click()")
                    time.sleep(0.35)
                    style_ok = win.evaluate_js("Boolean(document.getElementById('intro-panel')?.classList.contains('theme-ss'))")
                    win.evaluate_js("document.getElementById('intro-style-3d').click()")
                    time.sleep(0.35)
                else:
                    style_ok = win.evaluate_js("Boolean(document.querySelector('.intro-style-section')?.classList.contains('hidden'))")
                win.evaluate_js("document.getElementById('btn-intro-enter').click()")
                time.sleep(0.65)
                intro_closed = win.evaluate_js("Boolean(document.getElementById('intro-overlay')?.classList.contains('hidden'))")
                _log(f"[0/5] Intro check: vis={intro_vis}, styleCheck={style_ok}, closed={intro_closed}")
                if not (style_ok and intro_closed):
                    result.update(code=19, msg=f"Intro interaction failed: styleCheck={style_ok}, closed={intro_closed}")
                    return

                onboarding_skip = win.evaluate_js("""
                    (() => {
                      const skipBtn = document.getElementById('btn-onboarding-skip');
                      const toast = document.getElementById('onboarding-toast');
                      const isOnboarding = document.body.classList.contains('onboarding');
                      const rect = skipBtn ? skipBtn.getBoundingClientRect() : null;
                      const skipVisible = Boolean(
                        skipBtn && toast && !toast.classList.contains('hidden') && rect && rect.width > 0 && rect.height > 0
                      );
                      if (isOnboarding || skipVisible) {
                        if (!skipBtn) return { active: true, clicked: false, exited: false };
                        skipBtn.click();
                        return {
                          active: true,
                          clicked: true,
                          exited: !document.body.classList.contains('onboarding') && Boolean(toast?.classList.contains('hidden')),
                        };
                      }
                      return { active: false, clicked: false, exited: true };
                    })()
                """)
                time.sleep(0.35)
                _log(f"[0/5] Onboarding skip check: {onboarding_skip}")
                if not (onboarding_skip and onboarding_skip.get("clicked") is True and onboarding_skip.get("exited") is True):
                    result.update(code=19, msg=f"Onboarding did not trigger or exit cleanly: {onboarding_skip}")
                    return

                # 1. 验证 3D 下点击陪伴模式真缩放
                win.evaluate_js("document.getElementById('btn-compact-mode').click()")
                time.sleep(0.8)
                form = win.native
                scale = float(getattr(form, "_scale", 1.0) or 1.0)
                cw_ratio = form.Width / scale
                ch_ratio = form.Height / scale
                compact_cls = win.evaluate_js("document.body.classList.contains('compact-mode')")
                _log(f"[1/5] 3D compact: phys={form.Width}x{form.Height}, logical={cw_ratio:.0f}x{ch_ratio:.0f}, scale={scale}, cls={compact_cls}")
                if not compact_cls or cw_ratio > 520 or ch_ratio > 480:
                    result.update(code=12, msg=f"3D compact resize failed: {form.Width}x{form.Height} (scale={scale}, cls={compact_cls})")
                    return

                # 2. 验证恢复全分辨率 & 置顶开关
                win.evaluate_js("document.getElementById('btn-compact-expand').click()")
                time.sleep(0.8)
                fw_ratio = form.Width / scale
                _log(f"[2/5] 3D expand: phys={form.Width}x{form.Height}, logicalW={fw_ratio:.0f}")
                if fw_ratio < 840:
                    result.update(code=13, msg=f"3D expand failed: {form.Width}x{form.Height} (scale={scale})")
                    return

                win.evaluate_js("document.getElementById('btn-always-on-top').click()")
                time.sleep(0.4)
                top_on = bool(form.TopMost)
                win.evaluate_js("document.getElementById('btn-always-on-top').click()")
                time.sleep(0.4)
                top_off = not bool(form.TopMost)
                _log(f"[2/5] TopMost check: on={top_on}, off={top_off}")
                if not (top_on and top_off):
                    result.update(code=14, msg=f"TopMost toggle failed: on={top_on}, off={top_off}")
                    return

                if not ENABLE_SPRITE_STACK:
                    switch_hidden = win.evaluate_js("Boolean(document.getElementById('btn-switch-style')?.classList.contains('hidden'))")
                    no_interact_tool = win.evaluate_js(
                        "Boolean(document.getElementById('tool-list') && !document.querySelector('#tool-list [data-tool=\"interact\"]'))"
                    )
                    hud_exists = win.evaluate_js(
                        "Boolean(document.getElementById('btn-atmo') && document.getElementById('btn-settings') && document.getElementById('traveler-pill'))"
                    )
                    win.evaluate_js("document.getElementById('btn-train-chip').click()")
                    time.sleep(0.25)
                    train_opened = win.evaluate_js(
                        "Boolean(document.getElementById('train-panel') && !document.getElementById('train-panel').classList.contains('hidden'))"
                    )
                    win.evaluate_js("document.getElementById('btn-train-chip').click()")
                    time.sleep(0.25)
                    train_closed = win.evaluate_js(
                        "Boolean(document.getElementById('train-panel')?.classList.contains('hidden'))"
                    )
                    win.evaluate_js("document.getElementById('btn-horn').click()")
                    win.evaluate_js("document.getElementById('btn-follow').click()")
                    time.sleep(0.45)
                    follow_on = win.evaluate_js("Boolean(window.__dioramaApp?.followCam)")
                    win.evaluate_js("document.getElementById('btn-exit-follow').click()")
                    time.sleep(0.45)
                    follow_off = win.evaluate_js("Boolean(window.__dioramaApp && !window.__dioramaApp.followCam)")
                    _log(
                        f"[3/3] 3D-primary check: switchHidden={switch_hidden}, noInteract={no_interact_tool}, "
                        f"hudExists={hud_exists}, trainOpened={train_opened}, trainClosed={train_closed}, "
                        f"followOn={follow_on}, followOff={follow_off}"
                    )
                    if not (switch_hidden and no_interact_tool and hud_exists and train_opened and train_closed and follow_on and follow_off):
                        result.update(
                            code=16,
                            msg=(
                                f"3D-primary check failed: switchHidden={switch_hidden}, noInteract={no_interact_tool}, "
                                f"hudExists={hud_exists}, trainOpened={train_opened}, trainClosed={train_closed}, "
                                f"followOn={follow_on}, followOff={follow_off}"
                            ),
                        )
                        return
                    result.update(
                        code=0,
                        msg=(
                            f"[UI-SMOKE PASS] intro=ok onboarding_skip=ok 3D_compact={int(cw_ratio)}x{int(ch_ratio)} "
                            f"3D_full={int(fw_ratio)} topMost=ok ss_hidden=ok hud=ok train_chip=ok follow=ok"
                        ),
                    )
                    return

                # 3. 切换至 SS 版，等待 loaded 信号后再验证拖拽、二次点击及开场不重复弹出
                nav_event.clear()
                win.evaluate_js("document.getElementById('btn-switch-style').click()")
                if not nav_event.wait(timeout=30.0):
                    result.update(code=15, msg="SS navigation timeout")
                    return
                time.sleep(1.2)
                ss_ready = win.evaluate_js("Boolean(window.__stackApp && window.pywebview && window.pywebview.api)")
                ss_intro_hidden = win.evaluate_js("Boolean(document.getElementById('intro-overlay')?.classList.contains('hidden'))")
                if not ss_ready or not ss_intro_hidden:
                    result.update(code=15, msg=f"SS ready={ss_ready}, introHidden={ss_intro_hidden} after switch")
                    return

                drag_res = win.evaluate_js("""
                    (() => {
                      const c = document.getElementById('stack-canvas');
                      const beforeYaw = window.__stackApp.viewOptions.cameraYaw;
                      c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: 500, clientY: 360 }));
                      c.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: 620, clientY: 360 }));
                      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: 620, clientY: 360 }));
                      const afterYaw = window.__stackApp.viewOptions.cameraYaw;
                      document.getElementById('btn-horn').click();
                      return { moved: Math.abs(afterYaw - beforeYaw) > 0.2, beforeYaw, afterYaw, dragModeLeft: window.__stackApp.dragMode };
                    })()
                """)
                _log(f"[3/5] SS drag check: {drag_res}")
                if not drag_res or not drag_res.get("moved") or drag_res.get("dragModeLeft") is not None:
                    result.update(code=16, msg=f"SS drag failed or stuck: {drag_res}")
                    return

                # 4. 确认切换回 3D 后依然响应、未卡死且开场不重复弹出
                nav_event.clear()
                win.evaluate_js("document.getElementById('btn-switch-style').click()")
                if not nav_event.wait(timeout=30.0):
                    result.update(code=17, msg="Switch back SS -> 3D timeout")
                    return
                time.sleep(1.2)
                back_3d = win.evaluate_js("Boolean(window.__dioramaApp && window.pywebview && window.pywebview.api)")
                back_intro_hidden = win.evaluate_js("Boolean(document.getElementById('intro-overlay')?.classList.contains('hidden'))")
                _log(f"[4/5] Switch back to 3D: ready={back_3d}, introHidden={back_intro_hidden}")
                if not back_3d or not back_intro_hidden:
                    result.update(code=17, msg=f"Switch back SS -> 3D failed: ready={back_3d}, introHidden={back_intro_hidden}")
                    return

                result.update(
                    code=0,
                    msg=(
                        f"[UI-SMOKE PASS] intro=ok onboarding_skip=ok 3D_compact={int(cw_ratio)}x{int(ch_ratio)} "
                        f"3D_full={int(fw_ratio)} topMost=ok ss_drag_yaw=({drag_res['beforeYaw']:.3f}->{drag_res['afterYaw']:.3f}) roundtrip_3d=ok"
                    ),
                )
            except Exception as exc:
                result.update(code=18, msg=f"Exception in smoke test: {exc}")
            finally:
                try:
                    win.destroy()
                except Exception:
                    pass

        storage_dir = store.save_dir / "webview_profile"
        storage_dir.mkdir(parents=True, exist_ok=True)
        webview.start(
            _worker,
            gui="edgechromium",
            private_mode=False,
            storage_path=str(storage_dir),
            debug=False,
        )

    if result["code"] == 0:
        _log(result["msg"])
    else:
        _log(f"[UI-SMOKE FAIL] {result['msg']}", err=True)
    return int(result["code"])


def launch_desktop() -> None:
    import webview

    bundle_dir = get_bundle_dir()
    edition = detect_bundle_edition(bundle_dir)
    store = SaveStore(get_default_save_dir(edition))
    prefs = store.read_prefs()
    win_title = f"{APP_TITLE} · 试玩版 Demo" if edition.get("mode") == "demo" else APP_TITLE

    style = "ss" if (ENABLE_SPRITE_STACK and prefs.get("renderStyle") == "ss") else "3d"
    compact = bool(prefs.get("compactMode", False))
    on_top = bool(prefs.get("alwaysOnTop", False))

    start_html = bundle_dir / HTML_BY_STYLE[style]
    if not start_html.exists():
        raise FileNotFoundError(f"未找到内嵌网页文件: {start_html}")

    screens = webview.screens
    scr = screens[0] if screens else None
    sw = scr.width if scr else 1440
    sh = scr.height if scr else 900
    sx0 = scr.x if scr else 0
    sy0 = scr.y if scr else 0

    full_w = min(1280, max(980, sw - 80))
    full_h = min(800, max(680, sh - 80))
    full_x = sx0 + max(0, (sw - full_w) // 2)
    full_y = sy0 + max(0, (sh - full_h) // 2)

    if compact:
        win_w, win_h = 440, 400
        win_x = sx0 + max(16, sw - win_w - 28)
        win_y = sy0 + max(16, sh - win_h - 68)
    else:
        win_w, win_h = full_w, full_h
        win_x, win_y = full_x, full_y

    api = DesktopApi(store, bundle_dir, (full_x, full_y, full_w, full_h), compact, on_top)
    window = webview.create_window(
        win_title,
        url=start_html.resolve().as_uri(),
        js_api=api,
        width=win_w,
        height=win_h,
        x=win_x,
        y=win_y,
        min_size=(360, 320),
        resizable=True,
        on_top=on_top,
        background_color="#10182b",
    )
    api.attach_window(window)
    window.events.loaded += lambda: api.focus_webview()

    icon_path = get_icon_path()
    storage_dir = store.save_dir / "webview_profile"
    storage_dir.mkdir(parents=True, exist_ok=True)
    webview.start(
        gui="edgechromium",
        private_mode=False,
        storage_path=str(storage_dir),
        icon=str(icon_path) if icon_path else None,
        debug=False,
    )


def _configure_log_file() -> None:
    global _LOG_FILE
    for idx, arg in enumerate(sys.argv[1:], start=1):
        if arg.startswith("--log-file="):
            raw = arg.split("=", 1)[1].strip('"')
        elif arg == "--log-file" and idx + 1 < len(sys.argv):
            raw = sys.argv[idx + 1].strip('"')
        else:
            continue
        if raw:
            _LOG_FILE = Path(raw)
            try:
                _LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
                _LOG_FILE.write_text("", encoding="utf-8")
            except OSError:
                pass
            break


if __name__ == "__main__":
    _configure_log_file()
    if "--self-test" in sys.argv:
        sys.exit(run_self_test())
    if "--ui-smoke-test" in sys.argv:
        sys.exit(run_ui_smoke_test())
    launch_desktop()
