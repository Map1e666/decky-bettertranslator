# providers/tencent_translate.py
# 腾讯云机器翻译 TMT API 3.0（纯标准库实现 TC3-HMAC-SHA256 签名，零额外第三方依赖）

import asyncio
import hashlib
import hmac
import json
import logging
import time
from datetime import datetime, timezone
from typing import Dict, List, Optional

import requests

from .base import (
    TranslationProvider,
    ProviderType,
    NetworkError,
    ApiKeyError,
    RateLimitError,
)

logger = logging.getLogger(__name__)

TENCENT_TMT_HOST = "tmt.tencentcloudapi.com"
TENCENT_TMT_ENDPOINT = f"https://{TENCENT_TMT_HOST}"
TENCENT_TMT_SERVICE = "tmt"
TENCENT_TMT_VERSION = "2018-03-21"
TENCENT_TMT_ACTION = "TextTranslate"  # 使用标准 TextTranslate，避免已计划退市的 TextTranslateBatch
DEFAULT_TENCENT_REGION = "ap-guangzhou"
REQUEST_TIMEOUT = 10.0

# 打包换行符请求上限（腾讯云单次 SourceText 建议不超过 2000 字符）
MAX_PACK_CHARS = 1800
MAX_PACK_LINES = 20

# 插件语言代码 -> 腾讯云 TMT 语言代码映射
TENCENT_LANG_MAP: Dict[str, str] = {
    "auto": "auto",
    "zh-CN": "zh",
    "zh-TW": "zh-TW",
    "en": "en",
    "ja": "ja",
    "ko": "ko",
    "fr": "fr",
    "es": "es",
    "it": "it",
    "de": "de",
    "tr": "tr",
    "ru": "ru",
    "pt": "pt",
    "vi": "vi",
    "id": "id",
    "th": "th",
    "ms": "ms",
    "ar": "ar",
    "hi": "hi",
}


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def build_tc3_headers(
    secret_id: str,
    secret_key: str,
    action: str,
    payload_str: str,
    region: str = DEFAULT_TENCENT_REGION,
    timestamp: Optional[int] = None,
) -> Dict[str, str]:
    """构建腾讯云 API 3.0 TC3-HMAC-SHA256 鉴权请求头。

    严格遵循腾讯云 v3 签名规范：
    1. 拼接规范请求串 CanonicalRequest；
    2. 按 UTC 日期生成 StringToSign；
    3. 依次派生 SecretDate -> SecretService -> SecretSigning 密钥并计算签名。
    """
    ts = int(timestamp if timestamp is not None else time.time())
    date = datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")

    content_type = "application/json; charset=utf-8"
    canonical_headers = (
        f"content-type:{content_type}\n"
        f"host:{TENCENT_TMT_HOST}\n"
        f"x-tc-action:{action.lower()}\n"
    )
    signed_headers = "content-type;host;x-tc-action"
    hashed_payload = hashlib.sha256(payload_str.encode("utf-8")).hexdigest()

    canonical_request = (
        f"POST\n"
        f"/\n"
        f"\n"
        f"{canonical_headers}\n"
        f"{signed_headers}\n"
        f"{hashed_payload}"
    )

    credential_scope = f"{date}/{TENCENT_TMT_SERVICE}/tc3_request"
    hashed_canonical_request = hashlib.sha256(canonical_request.encode("utf-8")).hexdigest()
    string_to_sign = (
        f"TC3-HMAC-SHA256\n"
        f"{ts}\n"
        f"{credential_scope}\n"
        f"{hashed_canonical_request}"
    )

    secret_date = _hmac_sha256(("TC3" + secret_key).encode("utf-8"), date)
    secret_service = _hmac_sha256(secret_date, TENCENT_TMT_SERVICE)
    secret_signing = _hmac_sha256(secret_service, "tc3_request")
    signature = hmac.new(
        secret_signing, string_to_sign.encode("utf-8"), hashlib.sha256
    ).hexdigest()

    authorization = (
        f"TC3-HMAC-SHA256 "
        f"Credential={secret_id}/{credential_scope}, "
        f"SignedHeaders={signed_headers}, "
        f"Signature={signature}"
    )

    return {
        "Authorization": authorization,
        "Content-Type": content_type,
        "Host": TENCENT_TMT_HOST,
        "X-TC-Action": action,
        "X-TC-Timestamp": str(ts),
        "X-TC-Version": TENCENT_TMT_VERSION,
        "X-TC-Region": region or DEFAULT_TENCENT_REGION,
    }


def _classify_tencent_error(code: str, message: str) -> Optional[Exception]:
    """将腾讯云 Response.Error.Code 映射为插件标准异常；可忽略的方向错误返回 None。"""
    code = code or ""
    if code.startswith("AuthFailure") or code in ("UnauthorizedOperation", "InvalidCredential"):
        return ApiKeyError(f"腾讯云鉴权失败 ({code}): {message}")
    if (
        code == "RequestLimitExceeded"
        or code.startswith("LimitExceeded")
        or code == "FailedOperation.NoFreeAmount"
        or code == "FailedOperation.ServiceIsolate"
    ):
        return RateLimitError(f"腾讯云请求限流或额度不足 ({code}): {message}")
    if code.startswith("UnsupportedOperation"):
        logger.warning(f"Tencent TMT unsupported operation ({code}): {message}")
        return None
    return NetworkError(f"腾讯云翻译错误 ({code}): {message}")


class TencentTranslateProvider(TranslationProvider):
    """腾讯云机器翻译提供程序。"""

    SUPPORTED_LANGUAGES = list(TENCENT_LANG_MAP.keys())

    def __init__(
        self,
        secret_id: str = "",
        secret_key: str = "",
        region: str = DEFAULT_TENCENT_REGION,
    ):
        self._secret_id = secret_id or ""
        self._secret_key = secret_key or ""
        self._region = region or DEFAULT_TENCENT_REGION

    def set_credentials(
        self,
        secret_id: str,
        secret_key: str,
        region: str = DEFAULT_TENCENT_REGION,
    ) -> None:
        self._secret_id = secret_id or ""
        self._secret_key = secret_key or ""
        self._region = region or DEFAULT_TENCENT_REGION

    @property
    def name(self) -> str:
        return "腾讯云翻译"

    @property
    def provider_type(self) -> ProviderType:
        return ProviderType.TENCENT

    def is_available(self, source_lang: str, target_lang: str) -> bool:
        if not self._secret_id or not self._secret_key:
            return False
        return (
            (source_lang in TENCENT_LANG_MAP or source_lang == "auto")
            and target_lang in TENCENT_LANG_MAP
            and target_lang != "auto"
        )

    def get_supported_languages(self) -> List[str]:
        return self.SUPPORTED_LANGUAGES.copy()

    def _call_text_translate(
        self, text: str, source_lang: str, target_lang: str, timeout: float = REQUEST_TIMEOUT
    ) -> str:
        src = TENCENT_LANG_MAP.get(source_lang, "auto")
        tgt = TENCENT_LANG_MAP.get(target_lang, target_lang)
        payload = {
            "SourceText": text,
            "Source": src,
            "Target": tgt,
            "ProjectId": 0,
        }
        payload_str = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)

        # 若触发瞬时 QPS 限流（默认 5 QPS），短暂退避后自动重试一次
        for attempt in range(2):
            headers = build_tc3_headers(
                secret_id=self._secret_id,
                secret_key=self._secret_key,
                action=TENCENT_TMT_ACTION,
                payload_str=payload_str,
                region=self._region,
            )
            try:
                resp = requests.post(
                    TENCENT_TMT_ENDPOINT,
                    data=payload_str.encode("utf-8"),
                    headers=headers,
                    timeout=timeout,
                )
            except requests.ConnectionError as e:
                raise NetworkError(f"无法连接腾讯云翻译接口: {e}") from e
            except requests.Timeout as e:
                raise NetworkError("腾讯云翻译请求超时") from e

            if resp.status_code != 200:
                raise NetworkError(f"腾讯云 HTTP 错误 ({resp.status_code}): {resp.text[:200]}")

            data = resp.json().get("Response", {})
            err = data.get("Error")
            if err:
                err_code = err.get("Code", "")
                err_msg = err.get("Message", "")
                if err_code == "RequestLimitExceeded" and attempt == 0:
                    time.sleep(0.25)
                    continue
                mapped = _classify_tencent_error(err_code, err_msg)
                if mapped is None:
                    return text
                raise mapped

            return data.get("TargetText", text)

        return text

    def _translate_batch_sync(self, texts: List[str], source_lang: str, target_lang: str) -> List[str]:
        """利用换行符对单行文本做合批调用，减少 HTTP 往返次数并避免触发 QPS 限流。"""
        results = list(texts)
        single_line_indices: List[int] = []

        for i, item in enumerate(texts):
            if not item or not item.strip():
                continue
            if "\n" in item or "\r" in item or len(item) > MAX_PACK_CHARS:
                # 含内部换行的长段落单独请求，避免行号错位
                results[i] = self._call_text_translate(item, source_lang, target_lang)
            else:
                single_line_indices.append(i)

        # 将单行文本按字符数与行数上限分块打包
        pos = 0
        while pos < len(single_line_indices):
            chunk_indices: List[int] = []
            chunk_chars = 0
            while pos < len(single_line_indices) and len(chunk_indices) < MAX_PACK_LINES:
                idx = single_line_indices[pos]
                item_len = len(texts[idx]) + (1 if chunk_indices else 0)
                if chunk_indices and chunk_chars + item_len > MAX_PACK_CHARS:
                    break
                chunk_indices.append(idx)
                chunk_chars += item_len
                pos += 1

            if len(chunk_indices) == 1:
                idx = chunk_indices[0]
                results[idx] = self._call_text_translate(texts[idx], source_lang, target_lang)
                continue

            joined = "\n".join(texts[idx] for idx in chunk_indices)
            translated_joined = self._call_text_translate(joined, source_lang, target_lang)
            split_lines = translated_joined.split("\n")

            if len(split_lines) == len(chunk_indices):
                for idx, line in zip(chunk_indices, split_lines):
                    results[idx] = line
            else:
                # 若模型合并或拆行导致行数不一致，安全回退为逐条请求
                logger.warning(
                    f"Tencent packed translation line count mismatch "
                    f"({len(split_lines)} != {len(chunk_indices)}), falling back to single requests"
                )
                for idx in chunk_indices:
                    results[idx] = self._call_text_translate(texts[idx], source_lang, target_lang)

        return results

    async def translate(self, text: str, source_lang: str, target_lang: str) -> str:
        if not text or not text.strip():
            return text
        if not self._secret_id or not self._secret_key:
            raise ApiKeyError("请先配置腾讯云 SecretId 和 SecretKey")
        return await asyncio.to_thread(self._call_text_translate, text, source_lang, target_lang)

    async def translate_batch(self, texts: List[str], source_lang: str, target_lang: str) -> List[str]:
        if not texts:
            return []
        if not self._secret_id or not self._secret_key:
            raise ApiKeyError("请先配置腾讯云 SecretId 和 SecretKey")
        return await asyncio.to_thread(self._translate_batch_sync, texts, source_lang, target_lang)

    async def test_network(self) -> tuple:
        if not self._secret_id or not self._secret_key:
            return False, "需要配置 SecretId 与 SecretKey"

        def _probe() -> tuple:
            try:
                self._call_text_translate("hello", "en", "zh-CN", timeout=5.0)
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
