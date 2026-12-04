# scripts/package_steamos_zip.py
# 本机（Windows / macOS / Linux）跨平台打包 SteamOS Decky Loader 插件 ZIP 工具
# 遵循 Decky CLI 目录规范：压缩包根目录必须为 kebab-case 文件夹 `decky-translator/`

import argparse
import hashlib
import json
import os
import sys
import urllib.request
import zipfile
from pathlib import Path
from typing import Iterable, List, Tuple

ROOT_DIR = Path(__file__).resolve().parent.parent
PLUGIN_INNER_DIR = "decky-bettertranslator"

REQUIRED_FILES = [
    "plugin.json",
    "package.json",
    "main.py",
    "dist/index.js",
    "LICENSE",
]

OPTIONAL_FILES = [
    "THIRD_PARTY_LICENSES",
    "README.md",
]

ASSET_EXCLUDES = {
    "google-cloud-key-1.jpg",
    "google-cloud-key-2.jpg",
    "google-cloud-key-3.jpg",
    "google-cloud-key-4.jpg",
    "google-cloud-key-5.jpg",
    "screenshot_1.jpg",
    "translation.gif",
    "readme-logo.png",
}


def should_include_relpath(rel_posix: str) -> bool:
    """过滤构建产物、缓存与测试文件，避免打入冗余文件。"""
    parts = rel_posix.split("/")
    if "__pycache__" in parts or ".git" in parts or "node_modules" in parts:
        return False
    if rel_posix.endswith(".pyc") or rel_posix.endswith(".pyo"):
        return False
    if parts[0] == "assets" and len(parts) >= 2 and parts[1] in ASSET_EXCLUDES:
        return False
    return True


def collect_plugin_entries(project_root: Path) -> List[Tuple[Path, str]]:
    """收集打包所需的插件文件与压缩包内 POSIX 相对路径列表。"""
    entries: List[Tuple[Path, str]] = []

    for rel in REQUIRED_FILES:
        src = project_root / rel
        if not src.is_file():
            raise FileNotFoundError(f"缺少必要文件，请先执行前端构建 (pnpm run build): {src}")
        entries.append((src, f"{PLUGIN_INNER_DIR}/{rel}"))

    for rel in OPTIONAL_FILES:
        src = project_root / rel
        if src.is_file():
            entries.append((src, f"{PLUGIN_INNER_DIR}/{rel}"))

    for folder in ("py_modules", "assets"):
        folder_path = project_root / folder
        if not folder_path.is_dir():
            continue
        for file_path in sorted(folder_path.rglob("*")):
            if not file_path.is_file():
                continue
            rel_posix = file_path.relative_to(project_root).as_posix()
            if should_include_relpath(rel_posix):
                entries.append((file_path, f"{PLUGIN_INNER_DIR}/{rel_posix}"))

    return entries


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def ensure_upstream_dependencies(project_root: Path) -> Path:
    """下载并校验上游 `package.json` 声明的 Linux x86_64 便携运行时包 (`plugin-dependencies.tar.gz`)。"""
    pkg_path = project_root / "package.json"
    pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
    binaries = pkg.get("remote_binary") or []
    if not binaries:
        raise RuntimeError("package.json 中未找到 remote_binary 定义，无法自动拉取便携运行时")

    info = binaries[0]
    url = info["url"]
    expected_sha = info["sha256hash"].lower()
    name = info.get("name", "plugin-dependencies.tar.gz")

    cache_dir = project_root / ".cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    target = cache_dir / name

    if target.is_file() and _sha256_file(target) == expected_sha:
        print(f"[打包] 复用已校验缓存: {target}")
        return target

    print(f"[打包] 正在下载上游 Linux 运行时: {url}")
    urllib.request.urlretrieve(url, target)
    actual_sha = _sha256_file(target)
    if actual_sha != expected_sha:
        target.unlink(missing_ok=True)
        raise RuntimeError(
            f"SHA256 校验失败: 期望 {expected_sha}，实际 {actual_sha}"
        )
    print(f"[打包] SHA256 校验通过: {actual_sha}")
    return target


def build_zip(
    project_root: Path,
    output_zip: Path,
    bundle_deps: bool = False,
    deps_archive_override: Path = None,
) -> Path:
    """生成可供 SteamOS Decky Loader 直接安装的 ZIP 安装包。"""
    entries = collect_plugin_entries(project_root)

    deps_archive = None
    if bundle_deps:
        deps_archive = deps_archive_override or ensure_upstream_dependencies(project_root)

    pkg_arcname = f"{PLUGIN_INNER_DIR}/package.json"
    output_zip.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for src, arcname in entries:
            # 强制使用 POSIX 斜杠，确保 Windows 打包产物可在 SteamOS 正常解压
            arcname = arcname.replace("\\", "/")
            if bundle_deps and arcname == pkg_arcname:
                # 离线包已内置运行时，清空 remote_binary 以免 Decky Loader 仍尝试联网下载 184MB 依赖包
                pkg_data = json.loads(src.read_text(encoding="utf-8"))
                pkg_data["remote_binary"] = []
                zf.writestr(
                    arcname,
                    json.dumps(pkg_data, ensure_ascii=False, indent=2) + "\n",
                )
            else:
                zf.write(src, arcname=arcname)

        if deps_archive is not None:
            # 对已压缩的 .tar.gz 使用 ZIP_STORED 存储，加快 Decky 解压并避免二次压缩开销
            zf.write(
                deps_archive,
                arcname=f"{PLUGIN_INNER_DIR}/bin/{deps_archive.name}",
                compress_type=zipfile.ZIP_STORED,
            )

    return output_zip


def validate_zip(zip_path: Path) -> None:
    """校验生成的插件包路径格式与核心入口文件是否完备。"""
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = zf.namelist()
    bad_paths = [n for n in names if "\\" in n]
    if bad_paths:
        raise AssertionError(f"发现非 POSIX 路径分隔符: {bad_paths[:5]}")

    expected = {f"{PLUGIN_INNER_DIR}/{rel}" for rel in REQUIRED_FILES}
    missing = expected - set(names)
    if missing:
        raise AssertionError(f"压缩包缺少必要文件: {sorted(missing)}")


def main(argv: Iterable[str] = None) -> int:
    parser = argparse.ArgumentParser(description="打包 SteamOS Decky Translator 插件 ZIP")
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        "--lite",
        action="store_true",
        help="生成轻量 ZIP（默认，安装时由 Decky 根据 package.json 自动拉取 Linux 运行时）",
    )
    group.add_argument(
        "--bundle-deps",
        action="store_true",
        help="下载并内嵌上游 Linux 运行时 (bin/plugin-dependencies.tar.gz)，生成纯离线安装包",
    )
    parser.add_argument(
        "-o",
        "--output",
        default="",
        help="自定义输出 ZIP 路径",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)

    bundle_deps = bool(args.bundle_deps)
    default_name = (
        "Decky-BetterTranslator-standalone.zip" if bundle_deps else "Decky-BetterTranslator-lite.zip"
    )
    out_path = Path(args.output) if args.output else (ROOT_DIR / "out" / default_name)

    zip_path = build_zip(ROOT_DIR, out_path, bundle_deps=bundle_deps)
    validate_zip(zip_path)
    size_kb = zip_path.stat().st_size / 1024
    print(f"[打包完成] {zip_path} ({size_kb:.1f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
