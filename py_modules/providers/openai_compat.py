# providers/openai_compat.py
# OpenAI 兼容接口提供程序：支持通用文本翻译（DeepSeek / 通义千问 / 硅基流动 / Ollama 等）
# 以及多模态视觉一步识图+翻译（Qwen-VL / GPT-4o / 硅基流动视觉模型等）

import asyncio
import base64
import ipaddress
import json
import logging
import re
import struct
from typing import List, Optional
from urllib.parse import urlparse

import requests

from .base import (
    OCRProvider,
    TranslationProvider,
    ProviderType,
    TextRegion,
    NetworkError,
    ApiKeyError,
    RateLimitError,
)
from .gemini_vision import (
    LANG_NAMES,
    _get_png_dimensions,
    _parse_json_response,
    _validate_region,
)

logger = logging.getLogger(__name__)

DEFAULT_OPENAI_BASE_URL = "https://api.deepseek.com/v1"
DEFAULT_OPENAI_MODEL = "deepseek-chat"
DEFAULT_OPENAI_VISION_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"
DEFAULT_OPENAI_VISION_MODEL = "qwen2.5-vl-7b-instruct"
REQUEST_TIMEOUT = 30
BATCH_CHUNK_SIZE = 25


def is_local_openai_url(base_url: str) -> bool:
    """判断 Base URL 是否指向本机或局域网服务（如 Ollama / vLLM），此类接口允许不填 API Key。"""
    if not base_url:
        return False
    raw = base_url.strip()
    if "://" not in raw:
        raw = f"http://{raw}"
    try:
        host = (urlparse(raw).hostname or "").strip().lower()
    except Exception:
        return False
    if not host:
        return False
    if host in {"localhost", "127.0.0.1", "::1"} or host.endswith(".local"):
        return True
    try:
        ip_obj = ipaddress.ip_address(host)
        return ip_obj.is_private or ip_obj.is_loopback
    except ValueError:
        return False


def build_chat_completions_url(base_url: str, default_url: str = DEFAULT_OPENAI_BASE_URL) -> str:
    """规范化 OpenAI 兼容 Chat Completions 请求地址。

    兼容用户填写的多种格式：
    - 仅域名：https://api.example.com -> https://api.example.com/v1/chat/completions
    - 含版本前缀：https://dashscope.aliyuncs.com/compatible-mode/v1 -> .../chat/completions
    - 完整路径：https://api.example.com/v1/chat/completions -> 原样返回
    """
    cleaned = (base_url or "").strip().rstrip("/")
    if not cleaned:
        cleaned = default_url.rstrip("/")
    if "://" not in cleaned:
        cleaned = f"https://{cleaned}"

    if cleaned.endswith("/chat/completions"):
        return cleaned

    parsed = urlparse(cleaned)
    path = (parsed.path or "").rstrip("/")
    if not path:
        return f"{cleaned}/v1/chat/completions"
    return f"{cleaned}/chat/completions"


def build_models_url(base_url: str, default_url: str = DEFAULT_OPENAI_BASE_URL) -> str:
    """基于 Chat Completions 地址推导对应的 /models 连通性探测地址。"""
    chat_url = build_chat_completions_url(base_url, default_url=default_url)
    suffix = "/chat/completions"
    if chat_url.endswith(suffix):
        return chat_url[:-len(suffix)] + "/models"
    return chat_url.rstrip("/") + "/models"


def _strip_thinking_tags(text: str) -> str:
    """移除部分推理模型输出中的 <think> / <reasoning> 标签块。"""
    cleaned = re.sub(r"<think>.*?</think>", "", text or "", flags=re.DOTALL)
    cleaned = re.sub(r"<reasoning>.*?</reasoning>", "", cleaned, flags=re.DOTALL)
    return cleaned.strip()


def _parse_json_string_array(text: str) -> Optional[List[str]]:
    """从大模型文本响应中提取字符串数组（支持直接 JSON、代码块包裹、括号匹配三层容错）。"""
    cleaned = _strip_thinking_tags(text)
    if not cleaned:
        return None

    def _extract_list(obj) -> Optional[List[str]]:
        if isinstance(obj, list):
            return [str(item) if item is not None else "" for item in obj]
        if isinstance(obj, dict):
            for key in ("translations", "items", "results", "data"):
                val = obj.get(key)
                if isinstance(val, list):
                    return [str(item) if item is not None else "" for item in val]
        return None

    # 第一层：直接解析整段 JSON
    try:
        parsed = _extract_list(json.loads(cleaned))
        if parsed is not None:
            return parsed
    except json.JSONDecodeError:
        pass

    # 第二层：剥离 Markdown 代码块围栏后再解析
    md_match = re.search(r"```(?:json)?\s*\n?(.*?)\n?\s*```", cleaned, re.DOTALL)
    if md_match:
        try:
            parsed = _extract_list(json.loads(md_match.group(1).strip()))
            if parsed is not None:
                return parsed
        except json.JSONDecodeError:
            pass

    # 第三层：按中括号深度匹配最外层 JSON 数组
    start = cleaned.find("[")
    if start != -1:
        depth = 0
        in_str = False
        escape = False
        for idx in range(start, len(cleaned)):
            ch = cleaned[idx]
            if escape:
                escape = False
                continue
            if ch == "\\" and in_str:
                escape = True
                continue
            if ch == '"':
                in_str = not in_str
                continue
            if in_str:
                continue
            if ch == "[":
                depth += 1
            elif ch == "]":
                depth -= 1
                if depth == 0:
                    try:
                        parsed = _extract_list(json.loads(cleaned[start:idx + 1]))
                        if parsed is not None:
                            return parsed
                    except json.JSONDecodeError:
                        break

    return None


def _extract_error_message(response: requests.Response) -> str:
    """提取 OpenAI 兼容错误响应中的可读错误信息。"""
    try:
        data = response.json()
        if isinstance(data, dict):
            err = data.get("error")
            if isinstance(err, dict) and err.get("message"):
                return str(err["message"])
            if data.get("message"):
                return str(data["message"])
    except Exception:
        pass
    return (response.text or "")[:200]


def _classify_openai_http_error(response: requests.Response, label: str) -> None:
    """按 HTTP 状态码映射为插件统一的认证/限流/网络异常。"""
    code = response.status_code
    msg = _extract_error_message(response)
    if code in (401, 403):
        raise ApiKeyError(f"{label} API Key 无效或无权限: {msg}")
    if code == 429:
        raise RateLimitError(f"{label} 请求过于频繁或额度不足: {msg}")
    raise NetworkError(f"{label} 接口错误 ({code}): {msg}")


def _extract_choice_text(result: dict) -> str:
    """兼容标准字符串 content 与部分多模态接口返回的 list content。"""
    choices = result.get("choices") or []
    if not choices:
        raise KeyError("Missing choices")
    message = choices[0].get("message") or {}
    content = message.get("content", "")
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, dict) and item.get("text"):
                parts.append(str(item["text"]))
            elif isinstance(item, str):
                parts.append(item)
        return "".join(parts)
    return str(content or "")


def _build_headers(api_key: str) -> dict:
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    return headers


def _probe_openai_endpoint(api_key: str, base_url: str, model: str, default_url: str) -> tuple:
    """探测 OpenAI 兼容接口连通性与认证有效性。

    优先请求 GET /models（零 token 消耗）；若服务端不支持 /models（404/405），
    则退化为发送一条极短的 chat/completions 探测请求。
    """
    if not (base_url or "").strip():
        return False, "未配置 Base URL"
    if not (model or "").strip():
        return False, "未配置模型名称"
    if not api_key and not is_local_openai_url(base_url):
        return False, "需要填写 API Key"

    headers = _build_headers(api_key)
    models_url = build_models_url(base_url, default_url=default_url)
    try:
        resp = requests.get(models_url, headers=headers, timeout=5)
    except (requests.ConnectionError, requests.Timeout):
        return False, "网络连接失败或超时"
    except Exception as e:
        return False, f"探测失败: {type(e).__name__}"

    if resp.status_code == 200:
        return True, ""
    if resp.status_code in (401, 403):
        return False, "API Key 无效或无权限"
    if resp.status_code == 429:
        return False, "请求频率超限"

    # 部分自建或兼容网关未实现 /models，降级探测 /chat/completions
    if resp.status_code in (404, 405, 501):
        chat_url = build_chat_completions_url(base_url, default_url=default_url)
        payload = {
            "model": model,
            "messages": [{"role": "user", "content": "ok"}],
            "max_tokens": 4,
            "temperature": 0,
        }
        try:
            chat_resp = requests.post(chat_url, json=payload, headers=headers, timeout=6)
        except (requests.ConnectionError, requests.Timeout):
            return False, "网络连接失败或超时"
        except Exception as e:
            return False, f"探测失败: {type(e).__name__}"

        if chat_resp.status_code == 200:
            return True, ""
        if chat_resp.status_code in (401, 403):
            return False, "API Key 无效或无权限"
        if chat_resp.status_code == 429:
            return False, "请求频率超限"
        return False, f"接口错误 ({chat_resp.status_code})"

    return False, f"接口错误 ({resp.status_code})"


def _get_jpeg_dimensions(data: bytes) -> tuple:
    """纯标准库解析 JPEG SOF 标记段获取宽高，避免在 Decky Python 3.11 主进程导入 cp313 Pillow 崩溃。"""
    if len(data) < 4 or data[:2] != b"\xff\xd8":
        return 0, 0
    sof_markers = {
        0xC0, 0xC1, 0xC2, 0xC3,
        0xC5, 0xC6, 0xC7,
        0xC9, 0xCA, 0xCB,
        0xCD, 0xCE, 0xCF,
    }
    pos = 2
    size = len(data)
    while pos < size:
        if data[pos] != 0xFF:
            pos += 1
            continue
        while pos < size and data[pos] == 0xFF:
            pos += 1
        if pos >= size:
            break
        marker = data[pos]
        pos += 1
        if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
            if marker == 0xD9:
                break
            continue
        if pos + 2 > size:
            break
        seg_len = struct.unpack(">H", data[pos:pos + 2])[0]
        if seg_len < 2 or pos + seg_len > size:
            break
        if marker in sof_markers and seg_len >= 7:
            height, width = struct.unpack(">HH", data[pos + 3:pos + 7])
            return width, height
        pos += seg_len
    return 0, 0


def _get_image_dimensions(image_data: bytes) -> tuple:
    """纯标准库获取图片宽高（PNG / JPEG），确保兼容 Decky Loader 的 Python 3.11 主进程。"""
    w, h = _get_png_dimensions(image_data)
    if w > 0 and h > 0:
        return w, h
    return _get_jpeg_dimensions(image_data)


class OpenAITranslateProvider(TranslationProvider):
    """基于 OpenAI Chat Completions 兼容协议的文本翻译提供程序。"""

    SUPPORTED_LANGUAGES = list(LANG_NAMES.keys())

    def __init__(
        self,
        api_key: str = "",
        base_url: str = DEFAULT_OPENAI_BASE_URL,
        model: str = DEFAULT_OPENAI_MODEL,
    ):
        self._api_key = api_key or ""
        self._base_url = (base_url or DEFAULT_OPENAI_BASE_URL).strip()
        self._model = (model or DEFAULT_OPENAI_MODEL).strip()

    def set_api_key(self, api_key: str) -> None:
        self._api_key = api_key or ""

    def set_base_url(self, base_url: str) -> None:
        self._base_url = (base_url or DEFAULT_OPENAI_BASE_URL).strip()

    def set_model(self, model: str) -> None:
        self._model = (model or DEFAULT_OPENAI_MODEL).strip()

    @property
    def name(self) -> str:
        return "OpenAI 兼容接口"

    @property
    def provider_type(self) -> ProviderType:
        return ProviderType.OPENAI

    def is_available(self, source_lang: str, target_lang: str) -> bool:
        if not self._base_url or not self._model:
            return False
        if not self._api_key and not is_local_openai_url(self._base_url):
            return False
        return bool(target_lang)

    def get_supported_languages(self) -> List[str]:
        return self.SUPPORTED_LANGUAGES.copy()

    def _call_chat(self, messages: List[dict]) -> str:
        url = build_chat_completions_url(self._base_url, default_url=DEFAULT_OPENAI_BASE_URL)
        payload = {
            "model": self._model,
            "messages": messages,
            "temperature": 0.1,
        }
        try:
            resp = requests.post(
                url,
                json=payload,
                headers=_build_headers(self._api_key),
                timeout=REQUEST_TIMEOUT,
            )
        except requests.ConnectionError as e:
            raise NetworkError(f"无法连接到 OpenAI 兼容接口: {e}") from e
        except requests.Timeout as e:
            raise NetworkError("OpenAI 兼容接口请求超时") from e

        if resp.status_code != 200:
            _classify_openai_http_error(resp, "OpenAI 兼容接口")

        try:
            return _extract_choice_text(resp.json())
        except Exception as e:
            logger.error(f"Unexpected OpenAI response structure: {resp.text[:400]}")
            raise NetworkError("OpenAI 兼容接口返回格式异常") from e

    def _translate_single_sync(self, text: str, source_lang: str, target_lang: str) -> str:
        if not text or not text.strip():
            return text
        tgt_name = LANG_NAMES.get(target_lang, target_lang)
        src_hint = ""
        if source_lang and source_lang != "auto":
            src_name = LANG_NAMES.get(source_lang, source_lang)
            src_hint = f" from {src_name}"
        messages = [
            {
                "role": "system",
                "content": (
                    f"You are a professional game localization translator. "
                    f"Translate the user text{src_hint} into {tgt_name}. "
                    f"Preserve game terms, variables, placeholders, and line breaks. "
                    f"Output ONLY the translated text with no explanation or quotes."
                ),
            },
            {"role": "user", "content": text},
        ]
        translated = _strip_thinking_tags(self._call_chat(messages))
        return translated if translated else text

    def _translate_chunk_sync(self, chunk: List[str], source_lang: str, target_lang: str) -> List[str]:
        if len(chunk) == 1:
            return [self._translate_single_sync(chunk[0], source_lang, target_lang)]

        tgt_name = LANG_NAMES.get(target_lang, target_lang)
        src_hint = ""
        if source_lang and source_lang != "auto":
            src_name = LANG_NAMES.get(source_lang, source_lang)
            src_hint = f" from {src_name}"

        messages = [
            {
                "role": "system",
                "content": (
                    f"You are a professional game localization translator. "
                    f"Translate each string in the input JSON array{src_hint} into {tgt_name}. "
                    f"Keep the exact same array length and order, preserving placeholders and line breaks. "
                    f"Return ONLY a valid JSON array of translated strings."
                ),
            },
            {
                "role": "user",
                "content": json.dumps(chunk, ensure_ascii=False),
            },
        ]

        raw_output = self._call_chat(messages)
        parsed = _parse_json_string_array(raw_output)
        if parsed is not None and len(parsed) == len(chunk):
            return [item if item else orig for item, orig in zip(parsed, chunk)]

        # 批量 JSON 长度不匹配或格式被模型破坏时，降级逐条翻译保证结果对齐不丢行
        logger.warning(
            f"OpenAI batch JSON mismatch (expected {len(chunk)}, got {len(parsed) if parsed is not None else 'None'}), "
            f"falling back to per-item translation"
        )
        return [self._translate_single_sync(item, source_lang, target_lang) for item in chunk]

    async def translate(self, text: str, source_lang: str, target_lang: str) -> str:
        if not text or not text.strip():
            return text
        if not self.is_available(source_lang, target_lang):
            raise ApiKeyError("请先配置 OpenAI 兼容接口的 Base URL、模型名与 API Key")
        return await asyncio.to_thread(self._translate_single_sync, text, source_lang, target_lang)

    async def translate_batch(self, texts: List[str], source_lang: str, target_lang: str) -> List[str]:
        if not texts:
            return []
        if not self.is_available(source_lang, target_lang):
            raise ApiKeyError("请先配置 OpenAI 兼容接口的 Base URL、模型名与 API Key")

        def _run_all() -> List[str]:
            results: List[str] = []
            for start in range(0, len(texts), BATCH_CHUNK_SIZE):
                chunk = texts[start:start + BATCH_CHUNK_SIZE]
                results.extend(self._translate_chunk_sync(chunk, source_lang, target_lang))
            return results

        return await asyncio.to_thread(_run_all)

    async def test_network(self) -> tuple:
        return await asyncio.to_thread(
            _probe_openai_endpoint,
            self._api_key,
            self._base_url,
            self._model,
            DEFAULT_OPENAI_BASE_URL,
        )


class OpenAIVisionProvider(OCRProvider):
    """基于 OpenAI 多模态 Chat Completions 兼容协议的识图+翻译一步到位提供程序。"""

    def __init__(
        self,
        api_key: str = "",
        base_url: str = DEFAULT_OPENAI_VISION_BASE_URL,
        model: str = DEFAULT_OPENAI_VISION_MODEL,
    ):
        self._api_key = api_key or ""
        self._base_url = (base_url or DEFAULT_OPENAI_VISION_BASE_URL).strip()
        self._model = (model or DEFAULT_OPENAI_VISION_MODEL).strip()
        self._target_language = "zh-CN"

    def set_api_key(self, api_key: str) -> None:
        self._api_key = api_key or ""

    def set_base_url(self, base_url: str) -> None:
        self._base_url = (base_url or DEFAULT_OPENAI_VISION_BASE_URL).strip()

    def set_model(self, model: str) -> None:
        self._model = (model or DEFAULT_OPENAI_VISION_MODEL).strip()

    def set_target_language(self, target_lang: str) -> None:
        self._target_language = target_lang

    @property
    def name(self) -> str:
        return "OpenAI 兼容视觉"

    @property
    def provider_type(self) -> ProviderType:
        return ProviderType.OPENAI_VISION

    def is_available(self, language: str = "auto") -> bool:
        if not self._base_url or not self._model:
            return False
        return bool(self._api_key) or is_local_openai_url(self._base_url)

    def get_supported_languages(self) -> List[str]:
        return list(LANG_NAMES.keys())

    def _build_prompt(self, source_lang: str, target_lang: str) -> str:
        tgt_name = LANG_NAMES.get(target_lang, target_lang)
        source_hint = ""
        if source_lang and source_lang != "auto":
            src_name = LANG_NAMES.get(source_lang, source_lang)
            source_hint = f" The source language is {src_name}."

        return (
            f"Detect all visible text regions in this game screenshot.{source_hint}\n"
            f"Return ONLY a JSON array where each element is an object with exact keys:\n"
            f'- "text": original text\n'
            f'- "translated_text": translation into {tgt_name} (keep original if already in {tgt_name})\n'
            f'- "box_2d": [ymin, xmin, ymax, xmax] in normalized 0-1000 coordinates.\n\n'
            f"Grouping rules:\n"
            f"- Merge text sharing the same font size, color, and dialog/paragraph block.\n"
            f"- Keep separate buttons, HUD stats, or different font sizes as separate regions."
        )

    def _call_vision_api(self, image_data: bytes, prompt: str) -> str:
        url = build_chat_completions_url(
            self._base_url, default_url=DEFAULT_OPENAI_VISION_BASE_URL
        )
        image_b64 = base64.b64encode(image_data).decode("utf-8")
        mime_type = "image/png" if image_data[:4] == b"\x89PNG" else "image/jpeg"

        payload = {
            "model": self._model,
            "temperature": 0.1,
            "messages": [
                {
                    "role": "system",
                    "content": (
                        "You detect and translate text in game screenshots. "
                        "Always output strictly valid JSON array with keys text, translated_text, box_2d."
                    ),
                },
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:{mime_type};base64,{image_b64}"},
                        },
                    ],
                },
            ],
        }

        try:
            resp = requests.post(
                url,
                json=payload,
                headers=_build_headers(self._api_key),
                timeout=REQUEST_TIMEOUT,
            )
        except requests.ConnectionError as e:
            raise NetworkError(f"无法连接到 OpenAI 兼容视觉接口: {e}") from e
        except requests.Timeout as e:
            raise NetworkError("OpenAI 兼容视觉接口请求超时") from e

        if resp.status_code != 200:
            _classify_openai_http_error(resp, "OpenAI 兼容视觉")

        try:
            return _extract_choice_text(resp.json())
        except Exception as e:
            logger.error(f"Unexpected OpenAI Vision response: {resp.text[:400]}")
            raise NetworkError("OpenAI 兼容视觉接口返回格式异常") from e

    async def recognize(self, image_data: bytes, language: str = "auto") -> List[TextRegion]:
        if not self.is_available(language):
            raise ApiKeyError("请先配置 OpenAI 兼容视觉接口的 Base URL、模型名与 API Key")

        img_width, img_height = _get_image_dimensions(image_data)
        if img_width == 0 or img_height == 0:
            logger.error("Could not read image dimensions")
            return []

        prompt = self._build_prompt(language, self._target_language)
        response_text = await asyncio.to_thread(self._call_vision_api, image_data, prompt)

        regions_data = _parse_json_response(response_text)
        if regions_data is None:
            return []

        text_regions: List[TextRegion] = []
        for region in regions_data:
            if not _validate_region(region):
                continue

            y_min, x_min, y_max, x_max = region["box_2d"]
            x_min = max(0, min(1000, x_min))
            y_min = max(0, min(1000, y_min))
            x_max = max(0, min(1000, x_max))
            y_max = max(0, min(1000, y_max))

            rect = {
                "left": int(x_min * img_width / 1000),
                "top": int(y_min * img_height / 1000),
                "right": int(x_max * img_width / 1000),
                "bottom": int(y_max * img_height / 1000),
            }

            text = str(region.get("text", "")).strip()
            translated = str(region.get("translated_text", "")).strip()
            if not text:
                continue

            text_regions.append(
                TextRegion(
                    text=text,
                    rect=rect,
                    confidence=0.9,
                    translated_text=translated if translated else text,
                )
            )

        logger.info(f"OpenAI Vision: {len(text_regions)}/{len(regions_data)} valid regions")
        return text_regions

    async def test_network(self) -> tuple:
        return await asyncio.to_thread(
            _probe_openai_endpoint,
            self._api_key,
            self._base_url,
            self._model,
            DEFAULT_OPENAI_VISION_BASE_URL,
        )
