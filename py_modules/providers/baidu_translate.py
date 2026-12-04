# providers/baidu_translate.py
# 百度翻译开放平台通用文本翻译 API 提供程序

import asyncio
import hashlib
import logging
import random
import time
from typing import Dict, List

import requests

from .base import (
    TranslationProvider,
    ProviderType,
    NetworkError,
    ApiKeyError,
    RateLimitError,
)

logger = logging.getLogger(__name__)

BAIDU_TRANSLATE_URL = "https://fanyi-api.baidu.com/api/trans/vip/translate"
REQUEST_TIMEOUT = 10.0

# 百度通用翻译单次建议不超过 6000 字节；留出安全余量以降低 54005 长文本限流风险
MAX_PACK_UTF8_BYTES = 4000
MAX_PACK_LINES = 20

# 插件语言代码 -> 百度翻译开放平台语种代码映射
BAIDU_LANG_MAP: Dict[str, str] = {
    "auto": "auto",
    "zh-CN": "zh",
    "zh-TW": "cht",
    "en": "en",
    "ja": "jp",
    "ko": "kor",
    "fr": "fra",
    "es": "spa",
    "th": "th",
    "ar": "ara",
    "ru": "ru",
    "pt": "pt",
    "de": "de",
    "it": "it",
    "el": "el",
    "nl": "nl",
    "pl": "pl",
    "bg": "bul",
    "cs": "cs",
    "ro": "rom",
    "sv": "swe",
    "hu": "hu",
    "vi": "vie",
    "da": "dan",
    "fi": "fin",
    "uk": "ukr",
    "tr": "tr",
    "hi": "hi",
    "id": "id",
    "no": "nor",
    "hr": "hrv",
}

_BAIDU_ERROR_MESSAGES = {
    "52001": "百度翻译请求超时",
    "52002": "百度翻译系统错误",
    "52003": "未授权用户，请检查 APP ID 是否正确或服务是否已开通",
    "54000": "百度翻译必填参数为空",
    "54001": "百度翻译签名错误，请检查 APP ID 与密钥",
    "54003": "百度翻译访问频率受限（免费版 QPS 为 1）",
    "54004": "百度翻译账户余额不足",
    "54005": "百度翻译长文本请求过于频繁",
    "58000": "客户端 IP 非法，建议在百度控制台将服务器 IP 留空",
    "58001": "译文语言方向不支持",
    "58002": "百度翻译服务当前已关闭，请在控制台手动开启",
    "58003": "当前 IP 已被百度翻译封禁",
    "90107": "百度账号实名认证未通过或未生效",
}


def compute_baidu_sign(app_id: str, query: str, salt: str, secret_key: str) -> str:
    """计算百度翻译 MD5 签名。

    注意：按官方规范，拼接 `appid + q + salt + 密钥` 时，待翻译文本 `q`
    绝对不能提前做 URL encode，否则会返回 54001 签名错误。
    """
    raw = f"{app_id}{query}{salt}{secret_key}"
    return hashlib.md5(raw.encode("utf-8")).hexdigest()


def _classify_baidu_error(error_code: str, error_msg: str) -> Exception:
    code_str = str(error_code)
    readable = _BAIDU_ERROR_MESSAGES.get(code_str) or error_msg or "未知错误"
    detail = f"百度翻译错误 ({code_str}): {readable}"

    if code_str in {"52003", "54001", "58000", "58002", "90107"}:
        return ApiKeyError(detail)
    if code_str in {"54003", "54004", "54005", "58003"}:
        return RateLimitError(detail)
    return NetworkError(detail)


class BaiduTranslateProvider(TranslationProvider):
    """百度翻译开放平台提供程序。"""

    SUPPORTED_LANGUAGES = list(BAIDU_LANG_MAP.keys())

    def __init__(self, app_id: str = "", secret_key: str = ""):
        self._app_id = app_id or ""
        self._secret_key = secret_key or ""

    def set_credentials(self, app_id: str, secret_key: str) -> None:
        self._app_id = app_id or ""
        self._secret_key = secret_key or ""

    @property
    def name(self) -> str:
        return "百度翻译"

    @property
    def provider_type(self) -> ProviderType:
        return ProviderType.BAIDU

    def is_available(self, source_lang: str, target_lang: str) -> bool:
        if not self._app_id or not self._secret_key:
            return False
        return (
            (source_lang in BAIDU_LANG_MAP or source_lang == "auto")
            and target_lang in BAIDU_LANG_MAP
            and target_lang != "auto"
        )

    def get_supported_languages(self) -> List[str]:
        return self.SUPPORTED_LANGUAGES.copy()

    def _call_api(
        self, query: str, source_lang: str, target_lang: str, timeout: float = REQUEST_TIMEOUT
    ) -> List[str]:
        """调用百度通用文本翻译接口，返回与输入按行对应的 trans_result['dst'] 列表。"""
        src = BAIDU_LANG_MAP.get(source_lang, "auto")
        tgt = BAIDU_LANG_MAP.get(target_lang, target_lang)

        # 标准版免费用户默认 QPS=1；遇 54003 限流时自动等待 1.05s 重试一次
        for attempt in range(2):
            salt = str(random.randint(100000, 999999999))
            sign = compute_baidu_sign(self._app_id, query, salt, self._secret_key)
            form_data = {
                "q": query,
                "from": src,
                "to": tgt,
                "appid": self._app_id,
                "salt": salt,
                "sign": sign,
            }

            try:
                resp = requests.post(
                    BAIDU_TRANSLATE_URL,
                    data=form_data,
                    timeout=timeout,
                    headers={"Content-Type": "application/x-www-form-urlencoded; charset=utf-8"},
                )
            except requests.ConnectionError as e:
                raise NetworkError(f"无法连接百度翻译接口: {e}") from e
            except requests.Timeout as e:
                raise NetworkError("百度翻译请求超时") from e

            if resp.status_code != 200:
                raise NetworkError(f"百度翻译 HTTP 错误 ({resp.status_code}): {resp.text[:200]}")

            data = resp.json()
            if "error_code" in data and str(data["error_code"]) != "52000":
                err_code = str(data["error_code"])
                if err_code == "54003" and attempt == 0:
                    time.sleep(1.05)
                    continue
                if err_code == "58001":
                    logger.warning(f"Baidu unsupported language pair: {src} -> {tgt}")
                    return query.split("\n")
                raise _classify_baidu_error(err_code, data.get("error_msg", ""))

            trans_result = data.get("trans_result") or []
            return [item.get("dst", "") for item in trans_result]

        return query.split("\n")

    def _translate_single_sync(self, text: str, source_lang: str, target_lang: str) -> str:
        if not text or not text.strip():
            return text
        lines = self._call_api(text, source_lang, target_lang)
        return "\n".join(lines) if lines else text

    def _translate_batch_sync(self, texts: List[str], source_lang: str, target_lang: str) -> List[str]:
        """利用百度按换行符拆分 trans_result 的特性，将单行片段合批请求以突破 1 QPS 限制。"""
        results = list(texts)
        single_line_indices: List[int] = []

        for i, item in enumerate(texts):
            if not item or not item.strip():
                continue
            if "\n" in item or "\r" in item or len(item.encode("utf-8")) > MAX_PACK_UTF8_BYTES:
                results[i] = self._translate_single_sync(item, source_lang, target_lang)
            else:
                single_line_indices.append(i)

        pos = 0
        while pos < len(single_line_indices):
            chunk_indices: List[int] = []
            chunk_bytes = 0
            while pos < len(single_line_indices) and len(chunk_indices) < MAX_PACK_LINES:
                idx = single_line_indices[pos]
                item_bytes = len(texts[idx].encode("utf-8")) + (1 if chunk_indices else 0)
                if chunk_indices and chunk_bytes + item_bytes > MAX_PACK_UTF8_BYTES:
                    break
                chunk_indices.append(idx)
                chunk_bytes += item_bytes
                pos += 1

            if len(chunk_indices) == 1:
                idx = chunk_indices[0]
                results[idx] = self._translate_single_sync(texts[idx], source_lang, target_lang)
                continue

            joined = "\n".join(texts[idx] for idx in chunk_indices)
            dst_lines = self._call_api(joined, source_lang, target_lang)
            if len(dst_lines) == len(chunk_indices):
                for idx, dst in zip(chunk_indices, dst_lines):
                    results[idx] = dst
            else:
                # 罕见拆行不一致时退化为逐条翻译（控制间隔避免 54003）
                logger.warning(
                    f"Baidu packed trans_result count mismatch "
                    f"({len(dst_lines)} != {len(chunk_indices)}), falling back to single requests"
                )
                for n, idx in enumerate(chunk_indices):
                    if n > 0:
                        time.sleep(1.05)
                    results[idx] = self._translate_single_sync(texts[idx], source_lang, target_lang)

        return results

    async def translate(self, text: str, source_lang: str, target_lang: str) -> str:
        if not text or not text.strip():
            return text
        if not self._app_id or not self._secret_key:
            raise ApiKeyError("请先配置百度翻译 APP ID 和密钥")
        return await asyncio.to_thread(self._translate_single_sync, text, source_lang, target_lang)

    async def translate_batch(self, texts: List[str], source_lang: str, target_lang: str) -> List[str]:
        if not texts:
            return []
        if not self._app_id or not self._secret_key:
            raise ApiKeyError("请先配置百度翻译 APP ID 和密钥")
        return await asyncio.to_thread(self._translate_batch_sync, texts, source_lang, target_lang)

    async def test_network(self) -> tuple:
        if not self._app_id or not self._secret_key:
            return False, "需要配置 APP ID 与密钥"

        def _probe() -> tuple:
            try:
                self._call_api("hello", "en", "zh-CN", timeout=5.0)
                return True, ""
            except ApiKeyError as e:
                return False, str(e)
            except RateLimitError as e:
                return False, str(e)
            except NetworkError as e:
                return False, str(e)
            except Exception as e:
                return False, f"探测失败: {type(e).__name__}"

        return await asyncio.to_thread(_probe)
