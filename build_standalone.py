import argparse
import base64
import json
import re
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent

DEMO_WISH_ALLOWLIST = (
    "wish_loop_bridge",
    "wish_crossing_sakura",
    "wish_first_switch",
)

DEMO_LOCKED_MODELS = {
    "onsen",
    "shrine",
    "lighthouse",
    "train_steam_loco",
}

JS_ORDER_SS = [
    "js/constants.js",
    "js/saveMigration.js",
    "js/editionConfig.js",
    "js/platformAdapter.js",
    "js/desktopBridge.js",
    "js/worldState.js",
    "js/railGraph.js",
    "js/sceneRules.js",
    "js/motionAndQuality.js",
    "js/uxHelpers.js",
    "js/shareCodec.js",
    "js/townGrower.js",
    "js/audioEngine.js",
    "js/discoveryAndWishes.js",
    "js/postcard.js",
    "js/travelerArtData.js",
    "js/travelerArt.js",
    "js/sharedUi.js",
    "js/introArtData.js",
    "js/introScreen.js",
    "js/proceduralTextures.js",
    "js/waterMath.js",
    "js/waterSystem.js",
    "js/meshMaterials.js",
    "js/glbAssetLoader.js",
    "js/modelRegistry.js",
    "js/staticWorldBatch.js",
    "js/meshDioramaBase.js",
    "js/meshBuildings.js",
    "js/meshNature.js",
    "js/meshBuilder.js",
    "js/atmosphere.js",
    "js/trainCabinRig.js",
    "js/trainModels.js",
    "js/trainInstance.js",
    "js/possessionController.js",
    "js/trainSystem.js",
    "js/spriteStack/sliceAtlas.js",
    "js/spriteStack/renderer.js",
    "js/spriteStack/pixel3dCam.js",
    "js/spriteStack/main.js",
]

JS_ORDER_3D = [
    "js/constants.js",
    "js/saveMigration.js",
    "js/editionConfig.js",
    "js/platformAdapter.js",
    "js/desktopBridge.js",
    "js/worldState.js",
    "js/railGraph.js",
    "js/sceneRules.js",
    "js/motionAndQuality.js",
    "js/uxHelpers.js",
    "js/shareCodec.js",
    "js/townGrower.js",
    "js/audioEngine.js",
    "js/discoveryAndWishes.js",
    "js/guidance.js",
    "js/travelerLogic.js",
    "js/travelerSystem.js",
    "js/postcard.js",
    "js/travelerArtData.js",
    "js/travelerArt.js",
    "js/sharedUi.js",
    "js/introArtData.js",
    "js/introScreen.js",
    "js/proceduralTextures.js",
    "js/waterMath.js",
    "js/waterSystem.js",
    "js/meshMaterials.js",
    "js/glbAssetLoader.js",
    "js/modelRegistry.js",
    "js/staticWorldBatch.js",
    "js/meshDioramaBase.js",
    "js/meshBuildings.js",
    "js/meshNature.js",
    "js/meshBuilder.js",
    "js/atmosphere.js",
    "js/sceneEffects.js",
    "js/inkRenderer.js",
    "js/trainCabinRig.js",
    "js/trainModels.js",
    "js/trainInstance.js",
    "js/possessionController.js",
    "js/trainSystem.js",
    "js/appInput.js",
    "js/appBuildTools.js",
    "js/appCamera.js",
    "js/appTravelerUi.js",
    "js/appSaveSlots.js",
    "js/main.js",
]


def escape_script_close(code: str) -> str:
    return re.sub(r"</script", r"<\\/script", code, flags=re.IGNORECASE)


def strip_esm(code: str) -> str:
    # 剥离单行与跨行 import ... from '...';
    code = re.sub(r"^\s*import\s+[\s\S]*?from\s+['\"][^'\"]+['\"];?\s*$", "", code, flags=re.MULTILINE)
    # 剥离副作用 import '...';
    code = re.sub(r"^\s*import\s+['\"][^'\"]+['\"];?\s*$", "", code, flags=re.MULTILINE)
    # 剥离纯 barrel 重导出 export { ... } from '...'; 与 export * from '...';
    code = re.sub(r"^\s*export\s*\{[^}]*\}\s*from\s+['\"][^'\"]+['\"];?\s*$", "", code, flags=re.MULTILINE)
    code = re.sub(r"^\s*export\s*\*\s*(?:as\s+[A-Za-z0-9_$]+\s+)?from\s+['\"][^'\"]+['\"];?\s*$", "", code, flags=re.MULTILINE)
    # 剥离行首 export / export default
    code = re.sub(r"^\s*export\s+(?:default\s+)?", "", code, flags=re.MULTILINE)
    return escape_script_close(code).strip()


def _extract_json_const(raw_js: str, const_name: str) -> dict:
    marker = f"export const {const_name} ="
    idx = raw_js.find(marker)
    if idx < 0:
        raise RuntimeError(f"未找到导出常量 {const_name}")
    start = raw_js.find("{", idx + len(marker))
    if start < 0:
        raise RuntimeError(f"未能定位 {const_name} JSON 起始括号")
    decoder = json.JSONDecoder()
    obj, _ = decoder.raw_decode(raw_js, start)
    if not isinstance(obj, dict):
        raise RuntimeError(f"{const_name} 不是 JSON 对象")
    return obj


def prune_traveler_art_for_demo(raw_js: str) -> str:
    traveler_art = _extract_json_const(raw_js, "TRAVELER_ART_DATA")
    pruned_travelers = {}
    for wish_id in DEMO_WISH_ALLOWLIST:
        entry = traveler_art.get(wish_id)
        if not isinstance(entry, dict) or "3d" not in entry:
            raise RuntimeError(f"Demo 白名单旅人资源缺失: {wish_id}")
        pruned_travelers[wish_id] = {"3d": entry["3d"]}
    return (
        "// Demo 版构建期裁剪：仅保留第 1 章 3 位旅人 3D 资源\n"
        f"export const TRAVELER_ART_DATA = {json.dumps(pruned_travelers, ensure_ascii=False, separators=(',', ':'))};\n"
        "export const SCENE_ART_DATA = {};\n"
    )


def prune_intro_art_for_demo(raw_js: str) -> str:
    intro_art = _extract_json_const(raw_js, "INTRO_ART_DATA")
    pruned = {"3d": intro_art.get("3d", "")}
    return (
        "// Demo 版构建期裁剪：仅保留 3D 封面主视觉\n"
        f"export const INTRO_ART_DATA = {json.dumps(pruned, ensure_ascii=False, separators=(',', ':'))};\n"
    )


def wrap_edition_config(edition: str, version: str = "", wishlist_url: str = "") -> str:
    if edition == "demo":
        payload = {
            "mode": "demo",
            "version": version or "demo-v0.1.0",
            "maxChapter": 1,
            "allowExport": False,
            "allowMultiSlots": False,
            "allowFreeBuildAllTools": False,
            "savePrefix": "shiooto_demo_",
            "wishlistUrl": wishlist_url or "",
        }
    else:
        payload = {
            "mode": "full",
            "version": version or "preview",
            "maxChapter": None,
            "allowExport": True,
            "allowMultiSlots": True,
            "allowFreeBuildAllTools": True,
            "savePrefix": "",
            "wishlistUrl": wishlist_url or "",
        }
    return f"window.__SHIOOTO_EDITION__ = {json.dumps(payload, ensure_ascii=False, separators=(',', ':'))};"


def bundle_modules(
    js_order: list[str],
    extra_prefix_chunks: list[str] | None = None,
    file_transforms: dict | None = None,
) -> str:
    seen_symbols = {}
    chunks = ["(function () {", "'use strict';"]
    if extra_prefix_chunks:
        chunks.extend(extra_prefix_chunks)

    transforms = file_transforms or {}
    module_chunks = []
    for rel in js_order:
        raw = (BASE_DIR / rel).read_text(encoding="utf-8")
        if rel in transforms:
            raw = transforms[rel](raw)
        cleaned = strip_esm(raw)
        for m in re.finditer(r"^(?:const|let|var|function|class)\s+([A-Za-z0-9_$]+)", cleaned, flags=re.MULTILINE):
            sym = m.group(1)
            if sym in seen_symbols:
                raise RuntimeError(f"顶层符号重复定义 '{sym}': {seen_symbols[sym]} 与 {rel}")
            seen_symbols[sym] = rel
        module_chunks.append(f"// === {rel} ===\n{cleaned}")

    joined_modules = "\n\n".join(module_chunks)
    for idx, line in enumerate(joined_modules.splitlines(), 1):
        if re.match(r"^\s*(?:import|export)\s+", line):
            raise RuntimeError(f"发现未剥离的 ESM 语句 (line {idx}): {line}")

    chunks.append(joined_modules)
    chunks.append("})();")
    return "\n\n".join(chunks)


def wrap_three_module() -> str:
    raw = (BASE_DIR / "vendor/three.module.min.js").read_text(encoding="utf-8").strip()
    m = re.search(r"export\s*\{([^}]*)\}\s*;?\s*$", raw)
    if not m:
        raise RuntimeError("未能解析 vendor/three.module.min.js 末尾 export 块")

    exports_pairs = []
    for item in m.group(1).split(","):
        item = item.strip()
        if not item:
            continue
        if " as " in item:
            orig, alias = item.split(" as ", 1)
            exports_pairs.append(f"{alias.strip()}:{orig.strip()}")
        else:
            exports_pairs.append(f"{item}:{item}")

    body = escape_script_close(raw[: m.start()])
    return f"const THREE = (function () {{\n{body}\nreturn {{{','.join(exports_pairs)}}};\n}})();"


def wrap_orbit_controls() -> str:
    raw = (BASE_DIR / "vendor/OrbitControls.js").read_text(encoding="utf-8")
    m_imp = re.search(r"^\s*import\s*\{([\s\S]*?)\}\s*from\s*['\"]three['\"];?", raw, flags=re.MULTILINE)
    if not m_imp:
        raise RuntimeError("未能解析 vendor/OrbitControls.js 顶部 three 导入")

    names = [n.strip() for n in m_imp.group(1).split(",") if n.strip()]
    body = raw[: m_imp.start()] + f"const {{ {', '.join(names)} }} = THREE;" + raw[m_imp.end() :]
    body = re.sub(r"^\s*export\s*\{\s*OrbitControls\s*\}\s*;?\s*$", "return OrbitControls;", body, flags=re.MULTILINE)
    return f"const OrbitControls = (function () {{\n{escape_script_close(body).strip()}\n}})();"


def verify_standalone_html(html: str, name: str) -> None:
    if 'type="module"' in html:
        raise RuntimeError(f"{name} 仍残留 type=\"module\"")
    if 'type="importmap"' in html:
        raise RuntimeError(f"{name} 仍残留 type=\"importmap\"")
    if '<link rel="stylesheet"' in html or '<script src=' in html:
        raise RuntimeError(f"{name} 仍残留外部资源引用")


def wrap_bgm_data() -> str:
    bgm_dir = BASE_DIR / "assets" / "bgm"
    payload = {}
    total_raw = 0
    for mode in ("day", "sunset", "night"):
        p = bgm_dir / f"{mode}.m4a"
        if p.exists():
            raw = p.read_bytes()
            total_raw += len(raw)
            payload[mode] = base64.b64encode(raw).decode("ascii")
    if payload:
        sizes = ", ".join(f"{k}={ (bgm_dir / f'{k}.m4a').stat().st_size }B" for k in payload)
        print(f"已内嵌 BGM 压缩音频 ({sizes}, 原始 M4A 合计 {total_raw} bytes)")
    return f"window.__SHIOOTO_BGM_DATA__ = {json.dumps(payload, separators=(',', ':'))};"


def wrap_glb_data(edition: str = "full") -> str:
    models_dir = BASE_DIR / "assets" / "models"
    payload = {}
    total_raw = 0
    if models_dir.exists():
        for glb_path in sorted(models_dir.glob("*.glb")):
            model_id = glb_path.stem
            if edition == "demo" and model_id in DEMO_LOCKED_MODELS:
                continue
            raw = glb_path.read_bytes()
            total_raw += len(raw)
            payload[model_id] = base64.b64encode(raw).decode("ascii")
    if payload:
        sizes = ", ".join(f"{k}={(models_dir / f'{k}.glb').stat().st_size}B" for k in payload)
        print(f"已内嵌 Blender GLB 模型 ({edition}: {sizes}, 原始合计 {total_raw} bytes)")
    return f"window.__SHIOOTO_GLB_DATA__ = {json.dumps(payload, separators=(',', ':'))};"


def inline_favicon_link() -> str:
    ico = BASE_DIR / "assets" / "shiooto.ico"
    if not ico.exists():
        return ""
    b64 = base64.b64encode(ico.read_bytes()).decode("ascii")
    return f'<link rel="icon" href="data:image/x-icon;base64,{b64}" type="image/x-icon" />'


def build_ss() -> Path:
    html = (BASE_DIR / "sprite_stack.html").read_text(encoding="utf-8")
    css = (BASE_DIR / "sprite_stack.css").read_text(encoding="utf-8")
    bundle_js = bundle_modules(
        JS_ORDER_SS,
        extra_prefix_chunks=[
            "// === assets/bgm/*.m4a ===",
            wrap_bgm_data(),
            "// === vendor/three.module.min.js ===",
            wrap_three_module(),
            "// === vendor/OrbitControls.js ===",
            wrap_orbit_controls(),
        ],
    )

    html = html.replace(
        "<title>潮音电车箱 · Sprite Stack 像素切片版</title>",
        "<title>潮音电车箱 · 像素切片免服务单文件版</title>",
    )
    html = html.replace(
        '<link rel="icon" href="./assets/shiooto.ico" type="image/x-icon" />',
        inline_favicon_link(),
    )
    html = html.replace(
        '<link rel="stylesheet" href="./sprite_stack.css" />',
        f"<style>\n{css}\n  </style>",
    )
    html = re.sub(
        r'\s*<script type="importmap">[\s\S]*?</script>',
        "",
        html,
        flags=re.IGNORECASE,
    )
    html = html.replace('href="./index.html"', 'href="./diorama_3d_standalone.html"')
    html = html.replace(
        '<script type="module" src="./js/spriteStack/main.js"></script>',
        f"<script>\n{bundle_js}\n  </script>",
    )

    verify_standalone_html(html, "sprite_stack_standalone.html")
    out_path = BASE_DIR / "sprite_stack_standalone.html"
    out_path.write_text(html, encoding="utf-8")
    print(f"已生成 SS 单文件版: {out_path} ({out_path.stat().st_size} bytes)")
    return out_path


def build_3d(
    edition: str = "full",
    version: str = "",
    out_path: Path | str | None = None,
    wishlist_url: str = "",
) -> Path:
    norm_edition = "demo" if edition == "demo" else "full"
    html = (BASE_DIR / "index.html").read_text(encoding="utf-8")
    css = (BASE_DIR / "style.css").read_text(encoding="utf-8")

    transforms = None
    if norm_edition == "demo":
        transforms = {
            "js/travelerArtData.js": prune_traveler_art_for_demo,
            "js/introArtData.js": prune_intro_art_for_demo,
        }

    bundle_js = bundle_modules(
        JS_ORDER_3D,
        extra_prefix_chunks=[
            f"// === edition config ({norm_edition}) ===",
            wrap_edition_config(norm_edition, version=version, wishlist_url=wishlist_url),
            "// === assets/bgm/*.m4a ===",
            wrap_bgm_data(),
            f"// === assets/models/*.glb ({norm_edition}) ===",
            wrap_glb_data(norm_edition),
            "// === vendor/three.module.min.js ===",
            wrap_three_module(),
            "// === vendor/OrbitControls.js ===",
            wrap_orbit_controls(),
        ],
        file_transforms=transforms,
    )

    title_replacement = (
        "<title>潮音电车箱 · 试玩版 Demo</title>"
        if norm_edition == "demo"
        else "<title>潮音电车箱 · 3D 免服务单文件版</title>"
    )
    html = html.replace("<title>潮音电车箱 · Shio-oto Diorama</title>", title_replacement)
    html = html.replace(
        '<link rel="icon" href="./assets/shiooto.ico" type="image/x-icon" />',
        inline_favicon_link(),
    )
    html = html.replace(
        '<link rel="stylesheet" href="./style.css" />',
        f"<style>\n{css}\n  </style>",
    )
    html = re.sub(
        r'\s*<script type="importmap">[\s\S]*?</script>',
        "",
        html,
        flags=re.IGNORECASE,
    )
    html = html.replace('href="./sprite_stack.html"', 'href="./sprite_stack_standalone.html"')
    html = html.replace(
        '<script type="module" src="./js/main.js"></script>',
        f"<script>\n{bundle_js}\n  </script>",
    )

    target_path = Path(out_path) if out_path else (BASE_DIR / "diorama_3d_standalone.html")
    target_path.parent.mkdir(parents=True, exist_ok=True)
    verify_standalone_html(html, target_path.name)
    target_path.write_text(html, encoding="utf-8")
    label = "Demo 单文件版" if norm_edition == "demo" else "3D 单文件版"
    print(f"已生成 {label}: {target_path} ({target_path.stat().st_size} bytes)")
    return target_path


def build():
    build_ss()
    build_3d()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="构建《潮音电车箱》免服务单文件 HTML（完整版 / 锁定 Demo 版）")
    parser.add_argument("--edition", choices=("full", "demo"), default=None, help="指定构建版本；不传则按旧行为构建双画风完整版")
    parser.add_argument("--version", default="", help="版本标识（例如 demo-v0.1.0 或 git short sha）")
    parser.add_argument("--out", default="", help="输出 HTML 路径（默认 diorama_3d_standalone.html）")
    parser.add_argument("--wishlist-url", default="", help="可选：完整版心愿单链接")
    args = parser.parse_args(argv)

    if args.edition is None and not args.out:
        build()
        return 0

    build_3d(
        edition=args.edition or "full",
        version=args.version,
        out_path=args.out or None,
        wishlist_url=args.wishlist_url,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
