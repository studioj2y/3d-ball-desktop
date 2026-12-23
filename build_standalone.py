import base64
import json
import re
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent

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


def bundle_modules(js_order: list[str], extra_prefix_chunks: list[str] | None = None) -> str:
    seen_symbols = {}
    chunks = ["(function () {", "'use strict';"]
    if extra_prefix_chunks:
        chunks.extend(extra_prefix_chunks)

    module_chunks = []
    for rel in js_order:
        raw = (BASE_DIR / rel).read_text(encoding="utf-8")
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


def build_3d() -> Path:
    html = (BASE_DIR / "index.html").read_text(encoding="utf-8")
    css = (BASE_DIR / "style.css").read_text(encoding="utf-8")
    bundle_js = bundle_modules(
        JS_ORDER_3D,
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
        "<title>潮音电车箱 · Shio-oto Diorama</title>",
        "<title>潮音电车箱 · 3D 免服务单文件版</title>",
    )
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

    verify_standalone_html(html, "diorama_3d_standalone.html")
    out_path = BASE_DIR / "diorama_3d_standalone.html"
    out_path.write_text(html, encoding="utf-8")
    print(f"已生成 3D 单文件版: {out_path} ({out_path.stat().st_size} bytes)")
    return out_path


def build():
    build_ss()
    build_3d()


if __name__ == "__main__":
    build()
