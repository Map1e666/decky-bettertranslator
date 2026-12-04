import ast
import asyncio
import hashlib
import json
import os
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

PROJECT_ROOT = Path(__file__).resolve().parent.parent
PY_MODULES_DIR = PROJECT_ROOT / "py_modules"
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
for p in (str(PY_MODULES_DIR), str(SCRIPTS_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from providers import (  # noqa: E402
    ApiKeyError,
    BaiduTranslateProvider,
    OpenAITranslateProvider,
    OpenAIVisionProvider,
    ProviderManager,
    ProviderType,
    RateLimitError,
    TencentTranslateProvider,
)
from providers.openai_compat import (  # noqa: E402
    _get_image_dimensions,
    _strip_thinking_tags,
    build_chat_completions_url,
    build_models_url,
    is_local_openai_url,
)
from providers.tencent_translate import build_tc3_headers  # noqa: E402
from providers.baidu_translate import compute_baidu_sign  # noqa: E402
from providers.translation_cache import PROVIDER_TIERS, TranslationCache  # noqa: E402
import package_steamos_zip  # noqa: E402


def _make_mock_response(status_code=200, json_data=None, text=""):
    resp = MagicMock()
    resp.status_code = status_code
    resp.text = text or (json.dumps(json_data) if json_data is not None else "")
    resp.json.return_value = json_data if json_data is not None else {}
    return resp


def _make_test_png_bytes(width=200, height=100) -> bytes:
    """纯标准库构造最小 PNG IHDR 字节头，不依赖 Pillow。"""
    ihdr_data = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + struct.pack(">I", len(ihdr_data)) + b"IHDR" + ihdr_data + b"\x00\x00\x00\x00"


def _make_test_jpeg_bytes(width=1280, height=800) -> bytes:
    """纯标准库构造含 SOF0 标记段的最小 JPEG 字节头。"""
    sof0_payload = struct.pack(">BHHB", 8, height, width, 3) + b"\x01\x11\x00" * 3
    sof0_seg = b"\xff\xc0" + struct.pack(">H", len(sof0_payload) + 2) + sof0_payload
    return b"\xff\xd8" + b"\xff\xe0\x00\x04\x00\x00" + sof0_seg + b"\xff\xd9"


class TestOpenAICompatProviders(unittest.TestCase):
    def test_url_normalization_and_local_detection(self):
        self.assertEqual(
            build_chat_completions_url("https://api.deepseek.com"),
            "https://api.deepseek.com/v1/chat/completions",
        )
        self.assertEqual(
            build_chat_completions_url("https://dashscope.aliyuncs.com/compatible-mode/v1/"),
            "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
        )
        self.assertEqual(
            build_chat_completions_url("https://api.openai.com/v1/chat/completions"),
            "https://api.openai.com/v1/chat/completions",
        )
        self.assertEqual(
            build_models_url("http://192.168.1.10:11434/v1"),
            "http://192.168.1.10:11434/v1/models",
        )
        self.assertTrue(is_local_openai_url("http://127.0.0.1:11434/v1"))
        self.assertTrue(is_local_openai_url("http://192.168.50.8:11434/v1"))
        self.assertFalse(is_local_openai_url("https://api.deepseek.com/v1"))

    def test_strip_thinking_tags(self):
        raw = "<think>internal reasoning</think>\n[\"开始游戏\", \"设置\"]"
        self.assertEqual(_strip_thinking_tags(raw), '["开始游戏", "设置"]')

    def test_image_dimension_parsing_png_and_jpeg(self):
        self.assertEqual(_get_image_dimensions(_make_test_png_bytes(1280, 800)), (1280, 800))
        self.assertEqual(_get_image_dimensions(_make_test_jpeg_bytes(1920, 1080)), (1920, 1080))
        self.assertEqual(_get_image_dimensions(b"not-an-image"), (0, 0))

    def test_no_cp313_c_extensions_at_top_level(self):
        """确保 Decky Python 3.11 主进程导入的模块不在顶层导入 cp313 C 扩展（如 PIL/numpy/onnxruntime）。"""
        forbidden = {"PIL", "numpy", "onnxruntime", "ctranslate2", "cv2", "sentencepiece", "rapidocr"}
        checked_files = [
            PROJECT_ROOT / "main.py",
            PY_MODULES_DIR / "providers" / "__init__.py",
            PY_MODULES_DIR / "providers" / "base.py",
            PY_MODULES_DIR / "providers" / "openai_compat.py",
            PY_MODULES_DIR / "providers" / "tencent_translate.py",
            PY_MODULES_DIR / "providers" / "baidu_translate.py",
            PY_MODULES_DIR / "providers" / "translation_cache.py",
            PY_MODULES_DIR / "providers" / "gemini_vision.py",
            PY_MODULES_DIR / "providers" / "google_ocr.py",
            PY_MODULES_DIR / "providers" / "google_translate.py",
            PY_MODULES_DIR / "providers" / "free_translate.py",
            PY_MODULES_DIR / "providers" / "ocrspace.py",
            PY_MODULES_DIR / "providers" / "rapidocr_provider.py",
            PY_MODULES_DIR / "providers" / "chromescreenai_provider.py",
            PY_MODULES_DIR / "providers" / "ct2_translate.py",
        ]
        for file_path in checked_files:
            tree = ast.parse(file_path.read_text(encoding="utf-8"))
            for node in tree.body:
                if isinstance(node, ast.Import):
                    for alias in node.names:
                        top = alias.name.split(".")[0]
                        self.assertNotIn(top, forbidden, f"{file_path.name} top-level imported {top}")
                elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                    top = node.module.split(".")[0]
                    self.assertNotIn(top, forbidden, f"{file_path.name} top-level imported {top}")

    def test_translate_batch_success_and_length_mismatch_fallback(self):
        provider = OpenAITranslateProvider(
            api_key="sk-test",
            base_url="https://api.deepseek.com/v1",
            model="deepseek-chat",
        )

        # 正常批量 JSON 返回（含 <think> 标签和 markdown 代码块）
        batch_resp = _make_mock_response(
            200,
            {
                "choices": [
                    {
                        "message": {
                            "content": '<think>ok</think>```json\n["开始游戏", "选项"]\n```'
                        }
                    }
                ]
            },
        )
        with patch("providers.openai_compat.requests.post", return_value=batch_resp) as mock_post:
            res = asyncio.run(provider.translate_batch(["Start Game", "Options"], "en", "zh-CN"))
            self.assertEqual(res, ["开始游戏", "选项"])
            self.assertEqual(mock_post.call_count, 1)

        # 返回数组长度不匹配时，应自动降级逐条翻译
        mismatch_resp = _make_mock_response(
            200, {"choices": [{"message": {"content": '["仅一条"]'}}]}
        )
        single_a = _make_mock_response(200, {"choices": [{"message": {"content": "确认"}}]})
        single_b = _make_mock_response(200, {"choices": [{"message": {"content": "取消"}}]})
        with patch(
            "providers.openai_compat.requests.post",
            side_effect=[mismatch_resp, single_a, single_b],
        ) as mock_post:
            res = asyncio.run(provider.translate_batch(["Confirm", "Cancel"], "en", "zh-CN"))
            self.assertEqual(res, ["确认", "取消"])
            self.assertEqual(mock_post.call_count, 3)

    def test_error_mapping_and_probe(self):
        local_provider = OpenAITranslateProvider(
            api_key="", base_url="http://127.0.0.1:11434/v1", model="qwen2.5:7b"
        )
        self.assertTrue(local_provider.is_available("en", "zh-CN"))

        provider = OpenAITranslateProvider(
            api_key="bad-key", base_url="https://api.deepseek.com/v1", model="deepseek-chat"
        )
        with patch(
            "providers.openai_compat.requests.post",
            return_value=_make_mock_response(401, {"error": {"message": "Unauthorized"}}),
        ):
            with self.assertRaises(ApiKeyError):
                asyncio.run(provider.translate_batch(["Hello"], "en", "zh-CN"))

        with patch(
            "providers.openai_compat.requests.post",
            return_value=_make_mock_response(429, {"error": {"message": "Too many requests"}}),
        ):
            with self.assertRaises(RateLimitError):
                asyncio.run(provider.translate_batch(["Hello"], "en", "zh-CN"))

        # /models 返回 404 时降级探测 /chat/completions
        with patch(
            "providers.openai_compat.requests.get", return_value=_make_mock_response(404)
        ), patch(
            "providers.openai_compat.requests.post",
            return_value=_make_mock_response(200, {"choices": [{"message": {"content": "ok"}}]}),
        ):
            ok, reason = asyncio.run(provider.test_network())
            self.assertTrue(ok)
            self.assertEqual(reason, "")

    def test_vision_provider_recognize_and_scale(self):
        provider = OpenAIVisionProvider(
            api_key="sk-vis",
            base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
            model="qwen2.5-vl-7b-instruct",
        )
        provider.set_target_language("zh-CN")
        img_bytes = _make_test_png_bytes(1000, 500)

        vision_json = json.dumps(
            [
                {
                    "text": "Press Start",
                    "translated_text": "按开始键",
                    "box_2d": [100, 200, 300, 600],
                }
            ]
        )
        resp = _make_mock_response(
            200, {"choices": [{"message": {"content": f"```json\n{vision_json}\n```"}}]}
        )

        with patch("providers.openai_compat.requests.post", return_value=resp) as mock_post:
            regions = asyncio.run(provider.recognize(img_bytes, "en"))
            self.assertEqual(len(regions), 1)
            self.assertEqual(regions[0].text, "Press Start")
            self.assertEqual(regions[0].translated_text, "按开始键")
            self.assertEqual(
                regions[0].rect,
                {"left": 200, "top": 50, "right": 600, "bottom": 150},
            )
            sent_payload = mock_post.call_args.kwargs["json"]
            content_parts = sent_payload["messages"][1]["content"]
            self.assertEqual(content_parts[1]["type"], "image_url")
            self.assertTrue(content_parts[1]["image_url"]["url"].startswith("data:image/png;base64,"))


class TestTencentTranslateProvider(unittest.TestCase):
    def test_tc3_signature_deterministic(self):
        payload = '{"SourceText":"hello","Source":"en","Target":"zh","ProjectId":0}'
        h1 = build_tc3_headers(
            secret_id="SID123",
            secret_key="SKEY456",
            action="TextTranslate",
            payload_str=payload,
            region="ap-guangzhou",
            timestamp=1700000000,
        )
        h2 = build_tc3_headers(
            secret_id="SID123",
            secret_key="SKEY456",
            action="TextTranslate",
            payload_str=payload,
            region="ap-guangzhou",
            timestamp=1700000000,
        )
        self.assertEqual(h1["Authorization"], h2["Authorization"])
        self.assertIn("TC3-HMAC-SHA256 Credential=SID123/2023-11-14/tmt/tc3_request", h1["Authorization"])
        self.assertEqual(h1["X-TC-Action"], "TextTranslate")
        self.assertEqual(h1["X-TC-Region"], "ap-guangzhou")

    def test_batch_pack_and_multiline_and_errors(self):
        provider = TencentTranslateProvider(secret_id="sid", secret_key="skey", region="ap-guangzhou")

        # 单行打包 + 多行单独请求
        single_multiline = _make_mock_response(200, {"Response": {"TargetText": "第一行\n第二行"}})
        packed_resp = _make_mock_response(200, {"Response": {"TargetText": "开始\n退出"}})
        with patch(
            "providers.tencent_translate.requests.post",
            side_effect=[single_multiline, packed_resp],
        ) as mock_post:
            res = asyncio.run(
                provider.translate_batch(["Line 1\nLine 2", "Start", "Exit"], "en", "zh-CN")
            )
            self.assertEqual(res, ["第一行\n第二行", "开始", "退出"])
            self.assertEqual(mock_post.call_count, 2)
            first_body = json.loads(mock_post.call_args_list[1].kwargs["data"].decode("utf-8"))
            self.assertEqual(first_body["Target"], "zh")

        # AuthFailure -> ApiKeyError
        auth_err = _make_mock_response(
            200, {"Response": {"Error": {"Code": "AuthFailure.SignatureFailure", "Message": "bad sig"}}}
        )
        with patch("providers.tencent_translate.requests.post", return_value=auth_err):
            with self.assertRaises(ApiKeyError):
                asyncio.run(provider.translate("Hello", "en", "zh-CN"))

        # RequestLimitExceeded 连续两次 -> RateLimitError
        rate_err = _make_mock_response(
            200, {"Response": {"Error": {"Code": "RequestLimitExceeded", "Message": "qps limit"}}}
        )
        with patch("providers.tencent_translate.requests.post", return_value=rate_err), patch(
            "providers.tencent_translate.time.sleep"
        ):
            with self.assertRaises(RateLimitError):
                asyncio.run(provider.translate("Hello", "en", "zh-CN"))


class TestBaiduTranslateProvider(unittest.TestCase):
    def test_md5_signature_formula(self):
        expected = hashlib.md5("20240001apple & pie123456secret".encode("utf-8")).hexdigest()
        self.assertEqual(compute_baidu_sign("20240001", "apple & pie", "123456", "secret"), expected)

    def test_batch_pack_lang_mapping_and_errors(self):
        provider = BaiduTranslateProvider(app_id="20240001", secret_key="mysecret")

        ok_resp = _make_mock_response(
            200,
            {
                "from": "jp",
                "to": "zh",
                "trans_result": [
                    {"src": "ニューゲーム", "dst": "新游戏"},
                    {"src": "コンティニュー", "dst": "继续游戏"},
                ],
            },
        )
        with patch("providers.baidu_translate.requests.post", return_value=ok_resp) as mock_post:
            res = asyncio.run(provider.translate_batch(["ニューゲーム", "コンティニュー"], "ja", "zh-CN"))
            self.assertEqual(res, ["新游戏", "继续游戏"])
            form_data = mock_post.call_args.kwargs["data"]
            self.assertEqual(form_data["from"], "jp")
            self.assertEqual(form_data["to"], "zh")

        # 54001 签名错误 -> ApiKeyError
        with patch(
            "providers.baidu_translate.requests.post",
            return_value=_make_mock_response(200, {"error_code": "54001", "error_msg": "Invalid Sign"}),
        ):
            with self.assertRaises(ApiKeyError):
                asyncio.run(provider.translate("Hello", "en", "zh-CN"))

        # 54003 QPS 限流重试两次后 -> RateLimitError
        with patch(
            "providers.baidu_translate.requests.post",
            return_value=_make_mock_response(200, {"error_code": "54003", "error_msg": "Access Limit"}),
        ), patch("providers.baidu_translate.time.sleep"):
            with self.assertRaises(RateLimitError):
                asyncio.run(provider.translate("Hello", "en", "zh-CN"))


class TestProviderManagerAndCache(unittest.TestCase):
    def test_provider_manager_and_reachability_mirroring(self):
        pm = ProviderManager()
        pm.configure(
            ocr_provider="openai_vision",
            translation_provider="tencent",
            openai_vision_api_key="sk-v",
            openai_vision_base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
            openai_vision_model="qwen2.5-vl-7b-instruct",
            openai_api_key="sk-t",
            openai_base_url="https://api.deepseek.com/v1",
            openai_model="deepseek-chat",
            tencent_secret_id="sid",
            tencent_secret_key="skey",
            tencent_region="ap-shanghai",
            baidu_app_id="app",
            baidu_secret_key="sec",
        )

        self.assertIsInstance(pm.get_ocr_provider(), OpenAIVisionProvider)
        self.assertIsInstance(pm.get_translation_provider(ProviderType.OPENAI), OpenAITranslateProvider)
        self.assertIsInstance(pm.get_translation_provider(ProviderType.TENCENT), TencentTranslateProvider)
        self.assertIsInstance(pm.get_translation_provider(ProviderType.BAIDU), BaiduTranslateProvider)

        with patch("providers.openai_compat.requests.get", return_value=_make_mock_response(200)):
            reach = asyncio.run(pm.check_web_reachability())
            self.assertEqual(reach["ocr"]["provider"], "openai_vision")
            self.assertTrue(reach["ocr"]["ok"])
            self.assertEqual(reach["ocr"], reach["translation"])

    def test_translation_cache_tiers(self):
        for name in ("baidu", "tencent", "openai", "openai_vision"):
            self.assertIn(name, PROVIDER_TIERS)

        with tempfile.TemporaryDirectory() as tmp:
            db_path = os.path.join(tmp, "cache.db")
            cache = TranslationCache(db_path)
            try:
                cache.put_many(
                    [("New Game", "新游戏")], "en", "zh-CN", PROVIDER_TIERS["tencent"], "tencent"
                )
                got = cache.get_many(["New Game"], "en", "zh-CN", PROVIDER_TIERS["baidu"])
                self.assertEqual(got, {"New Game": "新游戏"})
            finally:
                cache.close()


class TestSteamOSPackager(unittest.TestCase):
    def test_should_include_relpath_filters_junk(self):
        self.assertTrue(package_steamos_zip.should_include_relpath("py_modules/providers/openai_compat.py"))
        self.assertFalse(package_steamos_zip.should_include_relpath("py_modules/providers/__pycache__/x.pyc"))
        self.assertFalse(package_steamos_zip.should_include_relpath("assets/screenshot_1.jpg"))

    def test_build_and_validate_zip_with_temp_dist(self):
        import zipfile

        dist_dir = PROJECT_ROOT / "dist"
        index_js = dist_dir / "index.js"
        created_dummy = False
        if not index_js.is_file():
            dist_dir.mkdir(parents=True, exist_ok=True)
            index_js.write_text("// test", encoding="utf-8")
            created_dummy = True

        try:
            with tempfile.TemporaryDirectory() as tmp:
                out_zip = Path(tmp) / "test-plugin.zip"
                package_steamos_zip.build_zip(PROJECT_ROOT, out_zip, bundle_deps=False)
                package_steamos_zip.validate_zip(out_zip)
                self.assertTrue(out_zip.is_file())

                # 验证离线完整包会内嵌 bin/plugin-dependencies.tar.gz 并清空 remote_binary
                fake_deps = Path(tmp) / "plugin-dependencies.tar.gz"
                fake_deps.write_bytes(b"fake-tar-gz-bytes")
                offline_zip = Path(tmp) / "test-offline.zip"
                package_steamos_zip.build_zip(
                    PROJECT_ROOT,
                    offline_zip,
                    bundle_deps=True,
                    deps_archive_override=fake_deps,
                )
                package_steamos_zip.validate_zip(offline_zip)
                with zipfile.ZipFile(offline_zip, "r") as zf:
                    names = set(zf.namelist())
                    self.assertIn(
                        f"{package_steamos_zip.PLUGIN_INNER_DIR}/bin/plugin-dependencies.tar.gz",
                        names,
                    )
                    pkg = json.loads(
                        zf.read(f"{package_steamos_zip.PLUGIN_INNER_DIR}/package.json").decode("utf-8")
                    )
                    self.assertEqual(pkg.get("remote_binary"), [])
        finally:
            if created_dummy:
                index_js.unlink(missing_ok=True)


if __name__ == "__main__":
    unittest.main()
