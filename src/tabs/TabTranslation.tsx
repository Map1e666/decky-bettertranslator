// src/tabs/TabTranslation.tsx - 语言、文字识别与翻译引擎配置页

import {
    PanelSection,
    PanelSectionRow,
    Dropdown,
    DropdownItem,
    DropdownOption,
    SliderField,
    ToggleField,
    ButtonItem,
    showModal,
    ModalRoot,
    DialogButton,
    TextField,
    Field,
    Focusable
} from "@decky/ui";

import { VFC, useState, useEffect, useRef, useCallback, RefObject } from "react";
import { call } from "@decky/api";
import { useSettings } from "../SettingsContext";
import { HiKey, HiLockClosed, HiInboxArrowDown, HiTrash, HiXMark, HiXCircle, HiExclamationTriangle, HiInformationCircle, HiCog6Tooth } from "react-icons/hi2";
import { BsArrowRepeat, BsStars } from "react-icons/bs";

// @ts-ignore
import ocrspaceLogo from "../../assets/ocrspace-logo.png";
// @ts-ignore
import googlecloudLogo from "../../assets/googlecloud-logo.png";
// @ts-ignore
import googletranslateLogo from "../../assets/googletranslate-logo.png";
// @ts-ignore
import geminiLogo from "../../assets/gemini-logo.png";
// @ts-ignore
import steamdeckLogo from "../../assets/steamdeck-logo.png";
// @ts-ignore
import chromeLogo from "../../assets/chrome-logo.png";

// 支持的语种列表（全中文化）
const languageOptions = [
    { label: "\ud83c\udf10 自动检测", data: "auto" },
    { label: "\ud83c\udde8\ud83c\uddf3 简体中文", data: "zh-CN" },
    { label: "\ud83c\uddf9\ud83c\uddfc 繁体中文", data: "zh-TW" },
    { label: "\ud83c\uddec\ud83c\udde7 英语 (English)", data: "en" },
    { label: "\ud83c\uddef\ud83c\uddf5 日语 (日本語)", data: "ja" },
    { label: "\ud83c\uddf0\ud83c\uddf7 韩语 (한국어)", data: "ko" },
    { label: "\ud83c\uddeb\ud83c\uddf7 法语 (Français)", data: "fr" },
    { label: "\ud83c\udde9\ud83c\uddea 德语 (Deutsch)", data: "de" },
    { label: "\ud83c\uddea\ud83c\uddf8 西班牙语 (Español)", data: "es" },
    { label: "\ud83c\uddf7\ud83c\uddfa 俄语 (Русский)", data: "ru" },
    { label: "\ud83c\uddee\ud83c\uddf9 意大利语 (Italiano)", data: "it" },
    { label: "\ud83c\uddf5\ud83c\uddf9 葡萄牙语 (Português)", data: "pt" },
    { label: "\ud83c\uddf9\ud83c\udded 泰语 (ไทย)", data: "th" },
    { label: "\ud83c\uddfb\ud83c\uddf3 越南语 (Tiếng Việt)", data: "vi" },
    { label: "\ud83c\uddee\ud83c\udde9 印尼语 (Bahasa Indonesia)", data: "id" },
    { label: "\ud83c\uddf8\ud83c\udde6 阿拉伯语 (العربية)", data: "ar" },
    { label: "\ud83c\udde7\ud83c\uddec 保加利亚语", data: "bg" },
    { label: "\ud83c\udded\ud83c\uddf7 克罗地亚语", data: "hr" },
    { label: "\ud83c\udde8\ud83c\uddff 捷克语", data: "cs" },
    { label: "\ud83c\udde9\ud83c\uddf0 丹麦语", data: "da" },
    { label: "\ud83c\uddf3\ud83c\uddf1 荷兰语", data: "nl" },
    { label: "\ud83c\uddeb\ud83c\uddee 芬兰语", data: "fi" },
    { label: "\ud83c\uddec\ud83c\uddf7 希腊语", data: "el" },
    { label: "\ud83c\uddee\ud83c\uddf3 印地语", data: "hi" },
    { label: "\ud83c\udded\ud83c\uddfa 匈牙利语", data: "hu" },
    { label: "\ud83c\uddf3\ud83c\uddf4 挪威语", data: "no" },
    { label: "\ud83c\uddf5\ud83c\uddf1 波兰语", data: "pl" },
    { label: "\ud83c\uddf7\ud83c\uddf4 罗马尼亚语", data: "ro" },
    { label: "\ud83c\uddf8\ud83c\uddea 瑞典语", data: "sv" },
    { label: "\ud83c\uddf9\ud83c\uddf7 土耳其语", data: "tr" },
    { label: "\ud83c\uddfa\ud83c\udde6 乌克兰语", data: "uk" }
];

const selectLanguageOption = { label: "请选择语言...", data: "" };
const outputLanguageOptions = languageOptions.filter(lang => lang.data !== "auto");

// RapidOCR 支持的语言列表
const rapidocrLanguages = new Set([
    'en', 'zh-CN', 'zh-TW', 'ja', 'ko',
    'de', 'fr', 'es', 'it', 'pt', 'nl', 'no', 'pl', 'tr', 'ro', 'vi', 'fi', 'hr',
    'cs', 'hu', 'sv', 'da',
    'ru', 'uk', 'el', 'th', 'bg'
]);

function formatBytes(bytes: number): string {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return Math.round(bytes / (1024 * 1024)) + ' MB';
}

function isLocalUrl(baseUrl: string): boolean {
    const raw = (baseUrl || '').trim();
    if (!raw) return false;
    try {
        const u = new URL(raw.includes('://') ? raw : `http://${raw}`);
        const host = u.hostname.toLowerCase();
        if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) {
            return true;
        }
        return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
    } catch {
        return false;
    }
}

// 通用单密钥输入弹窗（Google Cloud / Gemini）
const ApiKeyModal: VFC<{
    currentKey: string;
    onSave: (key: string) => void;
    closeModal?: () => void;
    title?: string;
    description?: string;
}> = ({ currentKey, onSave, closeModal, title, description }) => {
    const [apiKey, setApiKey] = useState(currentKey || "");

    return (
        <ModalRoot onCancel={closeModal} onEscKeypress={closeModal}>
            <div style={{ padding: "20px", minWidth: "400px" }}>
                <h2 style={{ marginBottom: "15px" }}>{title || "API 密钥"}</h2>
                <p style={{ marginBottom: "15px", color: "#aaa", fontSize: "13px" }}>
                    {description || "请输入 API Key。"}
                </p>
                <TextField
                    label="API Key"
                    value={apiKey}
                    bIsPassword={true}
                    bShowClearAction={true}
                    onChange={(e) => setApiKey(e.target.value)}
                />
                <Focusable
                    style={{ display: "flex", gap: "10px", marginTop: "20px", justifyContent: "flex-end" }}
                >
                    <DialogButton onClick={closeModal}>
                        取消
                    </DialogButton>
                    <DialogButton
                        onClick={() => {
                            onSave(apiKey.trim());
                            closeModal?.();
                        }}
                    >
                        保存
                    </DialogButton>
                </Focusable>
            </div>
        </ModalRoot>
    );
};

// OpenAI 兼容接口配置弹窗（支持文本翻译与视觉识图两种模式及一键预设）
const OpenAIConfigModal: VFC<{
    mode: 'text' | 'vision';
    currentBaseUrl: string;
    currentApiKey: string;
    currentModel: string;
    onSave: (baseUrl: string, apiKey: string, model: string) => void;
    closeModal?: () => void;
}> = ({ mode, currentBaseUrl, currentApiKey, currentModel, onSave, closeModal }) => {
    const [baseUrl, setBaseUrl] = useState(currentBaseUrl || "");
    const [apiKey, setApiKey] = useState(currentApiKey || "");
    const [model, setModel] = useState(currentModel || "");

    const presets = mode === 'text'
        ? [
            { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
            { label: "通义千问", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
            { label: "硅基流动", baseUrl: "https://api.siliconflow.cn/v1", model: "Qwen/Qwen2.5-7B-Instruct" },
            { label: "本地 Ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:7b" },
        ]
        : [
            { label: "通义千问 VL", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen2.5-vl-7b-instruct" },
            { label: "硅基流动 VL", baseUrl: "https://api.siliconflow.cn/v1", model: "Qwen/Qwen2.5-VL-7B-Instruct" },
            { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
            { label: "本地 Ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5vl:7b" },
        ];

    return (
        <ModalRoot onCancel={closeModal} onEscKeypress={closeModal}>
            <div style={{ padding: "20px", minWidth: "460px" }}>
                <h2 style={{ marginBottom: "8px" }}>
                    {mode === 'vision' ? "OpenAI 兼容视觉接口配置" : "OpenAI 兼容大模型配置"}
                </h2>
                <p style={{ marginBottom: "12px", color: "#aaa", fontSize: "12px" }}>
                    {mode === 'vision'
                        ? "支持通义千问 VL、硅基流动、GPT-4o、本地 Ollama 视觉模型等，单次请求完成识图与翻译。"
                        : "支持 DeepSeek、通义千问、硅基流动、智谱、局域网 Ollama 等任何 OpenAI 兼容接口。"}
                </p>
                <div style={{ fontSize: "11px", color: "#8b929a", marginBottom: "6px" }}>快速填充常用服务商：</div>
                <Focusable style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "14px" }}>
                    {presets.map((p) => (
                        <DialogButton
                            key={p.label}
                            onClick={() => {
                                setBaseUrl(p.baseUrl);
                                setModel(p.model);
                            }}
                            style={{ width: "auto", minWidth: "auto", padding: "4px 10px", fontSize: "11px" }}
                        >
                            {p.label}
                        </DialogButton>
                    ))}
                </Focusable>
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <TextField
                        label="Base URL（接口地址）"
                        value={baseUrl}
                        bShowClearAction={true}
                        onChange={(e) => setBaseUrl(e.target.value)}
                    />
                    <TextField
                        label="Model（模型名称）"
                        value={model}
                        bShowClearAction={true}
                        onChange={(e) => setModel(e.target.value)}
                    />
                    <TextField
                        label={isLocalUrl(baseUrl) ? "API Key（本地服务可留空）" : "API Key"}
                        value={apiKey}
                        bIsPassword={true}
                        bShowClearAction={true}
                        onChange={(e) => setApiKey(e.target.value)}
                    />
                </div>
                <Focusable style={{ display: "flex", gap: "10px", marginTop: "20px", justifyContent: "flex-end" }}>
                    <DialogButton onClick={closeModal}>取消</DialogButton>
                    <DialogButton
                        onClick={() => {
                            onSave(baseUrl.trim(), apiKey.trim(), model.trim());
                            closeModal?.();
                        }}
                    >
                        保存
                    </DialogButton>
                </Focusable>
            </div>
        </ModalRoot>
    );
};

// 腾讯云机器翻译配置弹窗
const tencentRegionOptions = [
    { label: "华南地区（广州 ap-guangzhou）", data: "ap-guangzhou" },
    { label: "华东地区（上海 ap-shanghai）", data: "ap-shanghai" },
    { label: "华北地区（北京 ap-beijing）", data: "ap-beijing" },
    { label: "港澳台地区（香港 ap-hongkong）", data: "ap-hongkong" },
    { label: "美国西部（硅谷 na-siliconvalley）", data: "na-siliconvalley" },
];

const TencentConfigModal: VFC<{
    currentSecretId: string;
    currentSecretKey: string;
    currentRegion: string;
    onSave: (secretId: string, secretKey: string, region: string) => void;
    closeModal?: () => void;
}> = ({ currentSecretId, currentSecretKey, currentRegion, onSave, closeModal }) => {
    const [secretId, setSecretId] = useState(currentSecretId || "");
    const [secretKey, setSecretKey] = useState(currentSecretKey || "");
    const [region, setRegion] = useState(currentRegion || "ap-guangzhou");

    return (
        <ModalRoot onCancel={closeModal} onEscKeypress={closeModal}>
            <div style={{ padding: "20px", minWidth: "450px" }}>
                <h2 style={{ marginBottom: "8px" }}>腾讯云机器翻译配置</h2>
                <p style={{ marginBottom: "14px", color: "#aaa", fontSize: "12px" }}>
                    请在腾讯云控制台「访问管理 → API 密钥管理」获取 SecretId 与 SecretKey，并确认已开通「机器翻译 TMT」。
                </p>
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <TextField
                        label="SecretId"
                        value={secretId}
                        bIsPassword={true}
                        bShowClearAction={true}
                        onChange={(e) => setSecretId(e.target.value)}
                    />
                    <TextField
                        label="SecretKey"
                        value={secretKey}
                        bIsPassword={true}
                        bShowClearAction={true}
                        onChange={(e) => setSecretKey(e.target.value)}
                    />
                    <Field label="服务地域 (Region)" childrenContainerWidth="max" childrenLayout="below" focusable={false}>
                        <Dropdown
                            rgOptions={tencentRegionOptions}
                            selectedOption={region}
                            onChange={(opt) => setRegion(opt.data)}
                        />
                    </Field>
                </div>
                <Focusable style={{ display: "flex", gap: "10px", marginTop: "20px", justifyContent: "flex-end" }}>
                    <DialogButton onClick={closeModal}>取消</DialogButton>
                    <DialogButton
                        onClick={() => {
                            onSave(secretId.trim(), secretKey.trim(), region);
                            closeModal?.();
                        }}
                    >
                        保存
                    </DialogButton>
                </Focusable>
            </div>
        </ModalRoot>
    );
};

// 百度翻译开放平台配置弹窗
const BaiduConfigModal: VFC<{
    currentAppId: string;
    currentSecretKey: string;
    onSave: (appId: string, secretKey: string) => void;
    closeModal?: () => void;
}> = ({ currentAppId, currentSecretKey, onSave, closeModal }) => {
    const [appId, setAppId] = useState(currentAppId || "");
    const [secretKey, setSecretKey] = useState(currentSecretKey || "");

    return (
        <ModalRoot onCancel={closeModal} onEscKeypress={closeModal}>
            <div style={{ padding: "20px", minWidth: "440px" }}>
                <h2 style={{ marginBottom: "8px" }}>百度翻译开放平台配置</h2>
                <p style={{ marginBottom: "14px", color: "#aaa", fontSize: "12px" }}>
                    请在百度翻译开放平台管理控制台获取 APP ID 与密钥；在掌机动态网络下建议将后台「服务器 IP」留空。
                </p>
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <TextField
                        label="APP ID"
                        value={appId}
                        bIsPassword={true}
                        bShowClearAction={true}
                        onChange={(e) => setAppId(e.target.value)}
                    />
                    <TextField
                        label="密钥 (Secret Key)"
                        value={secretKey}
                        bIsPassword={true}
                        bShowClearAction={true}
                        onChange={(e) => setSecretKey(e.target.value)}
                    />
                </div>
                <Focusable style={{ display: "flex", gap: "10px", marginTop: "20px", justifyContent: "flex-end" }}>
                    <DialogButton onClick={closeModal}>取消</DialogButton>
                    <DialogButton
                        onClick={() => {
                            onSave(appId.trim(), secretKey.trim());
                            closeModal?.();
                        }}
                    >
                        保存
                    </DialogButton>
                </Focusable>
            </div>
        </ModalRoot>
    );
};

const cacheProviderLabel = (p: string) => ({
    ct2: "本地离线 (NLLB)",
    freegoogle: "Google 翻译",
    googlecloud: "Google Cloud",
    gemini_vision: "Gemini Vision",
    openai_vision: "OpenAI 兼容视觉",
    openai: "OpenAI 兼容大模型",
    tencent: "腾讯云翻译",
    baidu: "百度翻译",
} as Record<string, string>)[p] || p || "?";

const cacheLangFlag = (code: string) => {
    const opt = languageOptions.find(o => o.data === code);
    return opt ? opt.label.split(" ")[0] : code;
};

const cacheWordContent = (s: string) => (s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const cacheSameText = (a: string, b: string) => cacheWordContent(a) === cacheWordContent(b);

const CACHE_ENTRY_LIMIT = 50000;
const CACHE_PAGE_SIZE = 100;

const CacheEntriesModal: VFC<{ closeModal?: () => void; onCleared?: () => void }> = ({ closeModal, onCleared }) => {
    const [entries, setEntries] = useState<any[] | null>(null);
    const [filter, setFilter] = useState<"all" | "unique" | "identical">("all");
    const [page, setPage] = useState(0);
    const [confirmClear, setConfirmClear] = useState(false);
    const wrapRef = useRef<HTMLDivElement>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    const thumbRef = useRef<HTMLDivElement>(null);

    const cycleFilter = () => {
        const order = ["unique", "identical", "all"] as const;
        setFilter(f => order[(order.indexOf(f) + 1) % order.length]);
        setPage(0);
        setConfirmClear(false);
    };

    useEffect(() => {
        call<[number], any[]>('get_translation_cache_entries', CACHE_ENTRY_LIMIT)
            .then((rows) => setEntries(rows || []))
            .catch(() => setEntries([]));
    }, []);

    const all = entries || [];
    const shown = filter === "all"
        ? all
        : all.filter(e => cacheSameText(e.source, e.translation) === (filter === "identical"));
    const totalPages = Math.max(1, Math.ceil(shown.length / CACHE_PAGE_SIZE));
    const pageItems = shown.slice(page * CACHE_PAGE_SIZE, (page + 1) * CACHE_PAGE_SIZE);

    useEffect(() => {
        if (page >= totalPages) setPage(totalPages - 1);
    }, [totalPages, page]);

    useEffect(() => {
        const sc = wrapRef.current?.querySelector(".dt-cache-scroll") as HTMLElement | null;
        const track = trackRef.current;
        const thumbEl = thumbRef.current;
        if (!sc || !track || !thumbEl) return;
        const update = () => {
            const h = sc.clientHeight;
            if (!sc.scrollHeight || sc.scrollHeight <= h) {
                track.style.display = "none";
                return;
            }
            track.style.display = "block";
            const height = Math.max(24, h * h / sc.scrollHeight);
            const range = sc.scrollHeight - h;
            const top = range > 0 ? (sc.scrollTop / range) * (h - height) : 0;
            thumbEl.style.height = `${height}px`;
            thumbEl.style.transform = `translateY(${top}px)`;
        };
        update();
        sc.addEventListener("scroll", update);
        return () => sc.removeEventListener("scroll", update);
    }, [entries, filter, page]);

    const removeEntry = async (e: any) => {
        await call<[string, string, string], any>('delete_translation_cache_entry', e.sourceLang, e.targetLang, e.source);
        setEntries(prev => prev ? prev.filter(x => !(x.sourceLang === e.sourceLang && x.targetLang === e.targetLang && x.source === e.source)) : prev);
    };

    const handleClear = async () => {
        if (!confirmClear) {
            setConfirmClear(true);
            return;
        }
        setConfirmClear(false);
        await call<[], any>('clear_translation_cache');
        setEntries([]);
        onCleared?.();
    };

    const onThumbDown = (e: any) => {
        e.preventDefault();
        const sc = wrapRef.current?.querySelector(".dt-cache-scroll") as HTMLElement | null;
        if (!sc) return;
        const startY = e.clientY;
        const startScroll = sc.scrollTop;
        const track = sc.clientHeight;
        const thumbH = Math.max(24, track * track / sc.scrollHeight);
        const travel = track - thumbH;
        const scrollRange = sc.scrollHeight - track;
        const onMove = (ev: MouseEvent) => {
            if (travel > 0) sc.scrollTop = startScroll + (ev.clientY - startY) * (scrollRange / travel);
        };
        const onUp = () => {
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
    };

    const pagerButton = (label: string, enabled: boolean, onClick: () => void) => {
        const base = { minWidth: "auto", width: "auto", padding: "4px 14px", fontSize: "12px" };
        return enabled
            ? <DialogButton onClick={onClick} style={base}>{label}</DialogButton>
            : <div style={{ ...base, opacity: 0.3, color: "#8b929a", display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(255,255,255,0.05)", borderRadius: "2px" }}>{label}</div>;
    };

    return (
        <ModalRoot onCancel={closeModal} onEscKeypress={closeModal}>
            <Focusable
                style={{ display: "flex", flexDirection: "column", maxHeight: "70vh", boxSizing: "border-box", minWidth: "540px" }}
            >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", marginBottom: "10px", flexShrink: 0 }}>
                    <div style={{ fontSize: "16px", fontWeight: "bold" }}>
                        {filter === "all" ? "全部" : filter === "unique" ? "已翻译" : "未变化"}缓存条目
                        {entries !== null && <span style={{ color: "rgba(255,255,255,0.45)" }}> ({shown.length})</span>}
                    </div>
                    {all.length > 0 && (
                        <Focusable style={{ display: "flex", gap: "8px", alignItems: "center", flex: "0 0 auto" }}>
                            <DialogButton
                                onClick={cycleFilter}
                                style={{ width: "auto", minWidth: "auto", height: "32px", padding: "0 12px", whiteSpace: "nowrap", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px" }}
                            >
                                筛选: {filter === "all" ? "全部" : filter === "unique" ? "仅不同译文" : "仅相同译文"}
                            </DialogButton>
                            <DialogButton
                                onClick={handleClear}
                                style={{ width: "auto", minWidth: "auto", height: "32px", padding: "0 12px", whiteSpace: "nowrap", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px", fontSize: "13px", color: confirmClear ? "#ff4d4d" : undefined }}
                            >
                                {confirmClear ? <HiExclamationTriangle style={{ fontSize: "16px" }} /> : <HiXCircle style={{ fontSize: "16px" }} />}
                                {confirmClear ? "确认清空？" : "清空全部"}
                            </DialogButton>
                        </Focusable>
                    )}
                </div>
                <style>{`.dt-rowfocus { background: rgba(103,160,255,0.22) !important; }`}</style>
                {entries === null && <p style={{ color: "#aaa" }}>加载中...</p>}
                {entries !== null && shown.length === 0 && (
                    <p style={{ color: "#aaa" }}>{all.length === 0 ? "暂无缓存记录。" : "当前筛选条件下无记录。"}</p>
                )}
                {shown.length > 0 && (
                    <div ref={wrapRef} style={{ position: "relative", flex: "1 1 auto", minHeight: 0, display: "flex" }}>
                        <Focusable key={`${filter}-${page}`} className="dt-cache-scroll" style={{ flex: 1, overflowY: "scroll", display: "flex", flexDirection: "column", gap: "6px", paddingRight: "12px", paddingTop: "8px", paddingBottom: "8px" }}>
                            {pageItems.map((e) => (
                                <Focusable
                                    key={`${e.sourceLang}|${e.targetLang}|${e.source}`}
                                    focusWithinClassName="dt-rowfocus"
                                    style={{ display: "flex", gap: "10px", alignItems: "center", paddingRight: "10px", background: "rgba(255,255,255,0.04)", borderRadius: "4px", scrollMargin: "8px" }}
                                >
                                    <Focusable
                                        onActivate={() => {}}
                                        noFocusRing
                                        style={{ flex: "1 1 auto", minWidth: 0, display: "flex", flexDirection: "column", gap: "2px", padding: "8px 0 8px 10px", scrollMargin: "8px" }}
                                    >
                                        <div style={{ display: "flex", justifyContent: "space-between", gap: "8px", color: "rgba(255,255,255,0.28)", fontSize: "9px" }}>
                                            <span><span style={{ fontWeight: "bold" }}>引擎:</span> {cacheProviderLabel(e.provider)}</span>
                                            <span><span style={{ fontWeight: "bold" }}>时间:</span> {e.createdAt ? new Date(e.createdAt * 1000).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : ""}</span>
                                            <span><span style={{ fontWeight: "bold" }}>复用:</span> {e.hits} 次</span>
                                        </div>
                                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                            <span style={{ fontSize: "14px", flexShrink: 0, width: "20px", textAlign: "center" }}>{cacheLangFlag(e.sourceLang)}</span>
                                            <span style={{ color: "#dcdedf", fontSize: "11px", flex: "1 1 auto", minWidth: 0 }}>{e.source}</span>
                                        </div>
                                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                            <span style={{ fontSize: "14px", flexShrink: 0, width: "20px", textAlign: "center" }}>{cacheLangFlag(e.targetLang)}</span>
                                            <span style={{ color: "#6fcf97", fontStyle: "italic", fontSize: "11px", flex: "1 1 auto", minWidth: 0 }}>{e.translation}</span>
                                        </div>
                                    </Focusable>
                                    <DialogButton
                                        onClick={() => removeEntry(e)}
                                        style={{ minWidth: "32px", width: "32px", height: "32px", padding: "0", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}
                                    >
                                        <HiTrash />
                                    </DialogButton>
                                </Focusable>
                            ))}
                        </Focusable>
                        <div ref={trackRef} style={{ position: "absolute", top: 0, right: "2px", width: "8px", height: "100%", borderRadius: "4px", background: "rgba(255,255,255,0.08)", display: "none" }}>
                            <div ref={thumbRef} onMouseDown={onThumbDown} style={{ position: "absolute", left: 0, width: "100%", height: 0, background: "rgba(255,255,255,0.4)", borderRadius: "4px", cursor: "pointer" }} />
                        </div>
                    </div>
                )}
                {totalPages > 1 && (
                    <Focusable style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "12px", marginTop: "8px", flexShrink: 0 }}>
                        {pagerButton("上一页", page > 0, () => setPage(p => Math.max(0, p - 1)))}
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", minWidth: "80px" }}>
                            <span style={{ fontSize: "12px", color: "#8b929a" }}>第 {page + 1} / {totalPages} 页</span>
                            <span style={{ fontSize: "9px", color: "rgba(255,255,255,0.28)" }}>{pageItems.length} / {shown.length}</span>
                        </div>
                        {pagerButton("下一页", page < totalPages - 1, () => setPage(p => Math.min(totalPages - 1, p + 1)))}
                    </Focusable>
                )}
            </Focusable>
        </ModalRoot>
    );
};

const knownGeminiModels: DropdownOption[] = [
    { label: <span>2.5 Flash</span>, data: "gemini-2.5-flash" },
    { label: <span>2.5 Flash Lite</span>, data: "gemini-2.5-flash-lite" },
    { label: <span>3 Flash (Preview)</span>, data: "gemini-3-flash-preview" },
    { label: <span>3 Flash</span>, data: "gemini-3-flash" },
    { label: <span>3.1 Flash Lite (Preview)</span>, data: "gemini-3.1-flash-lite-preview" },
    { label: <span>3.1 Flash Lite</span>, data: "gemini-3.1-flash-lite" },
];

const GeminiModelSelector: VFC<{
    selectedModel: string;
    hasApiKey: boolean;
    onChange: (model: string) => void;
}> = ({ selectedModel, hasApiKey, onChange }) => {
    const [models, setModels] = useState<DropdownOption[]>(knownGeminiModels);
    const [loading, setLoading] = useState(false);
    const [validated, setValidated] = useState(false);

    const validateModels = async () => {
        if (!hasApiKey) return;
        setLoading(true);
        try {
            const available = await call<[], string[]>('get_gemini_models');
            if (available && available.length > 0) {
                const availableSet = new Set(available);
                const filtered = knownGeminiModels.filter(m => availableSet.has(m.data));
                if (filtered.length > 0) {
                    setModels(filtered);
                    if (!availableSet.has(selectedModel) && filtered.length > 0) {
                        onChange(filtered[0].data);
                    }
                }
            }
            setValidated(true);
        } catch (e) {
            // 失败时保留默认列表
        }
        setLoading(false);
    };

    useEffect(() => {
        if (hasApiKey && !validated) {
            validateModels();
        }
    }, [hasApiKey]);

    return (
        <>
            <style>{`@keyframes gemini-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
            <PanelSectionRow>
                <Field
                    label="Gemini 模型"
                    childrenContainerWidth="max"
                    childrenLayout="below"
                    focusable={false}
                >
                    <Focusable style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                        <div style={{ flex: 1 }}>
                            <Dropdown
                                rgOptions={models}
                                selectedOption={selectedModel}
                                onChange={(option) => onChange(option.data)}
                            />
                        </div>
                        <DialogButton
                            onClick={validateModels}
                            disabled={loading || !hasApiKey}
                            style={{ minWidth: "40px", width: "40px", padding: "10px 0" }}
                        >
                            <BsArrowRepeat style={loading ? { animation: "gemini-spin 1s linear infinite" } : {}} />
                        </DialogButton>
                    </Focusable>
                </Field>
            </PanelSectionRow>
        </>
    );
};

type ModelDownloadState = {
    status: any;
    isDownloading: boolean;
    isDownloaded: boolean;
    progressPct: number;
    statusColor: string;
    statusText: string;
    ActionIcon: typeof HiInboxArrowDown;
    onActionClick: () => void;
};

function formatApproxSize(mb: number): string {
    if (mb >= 1000) {
        return `${(mb / 1024).toFixed(1)} GB`;
    }
    return `${Math.round(mb)} MB`;
}

function useModelDownload(opts: {
    getStatusCall: string;
    downloadCall: string;
    cancelCall: string;
    deleteCall: string;
    clearErrorCall: string;
    defaultApproxMb: number;
}): ModelDownloadState {
    const [status, setStatus] = useState<any>({
        downloaded: false, size: 0, approx_size_mb: opts.defaultApproxMb,
        downloading: false, progress: 0, error: null,
    });
    const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const refresh = useCallback(async () => {
        try {
            const s = await call<[], any>(opts.getStatusCall);
            if (s) setStatus(s);
        } catch (e) { /* ignore */ }
    }, [opts.getStatusCall]);

    useEffect(() => { refresh(); }, []);

    useEffect(() => {
        if (status.downloading) {
            pollRef.current = setInterval(refresh, 500);
        } else if (pollRef.current) {
            clearInterval(pollRef.current);
            pollRef.current = null;
        }
        return () => {
            if (pollRef.current) clearInterval(pollRef.current);
        };
    }, [status.downloading, refresh]);

    const handleDownload = async () => {
        await call(opts.clearErrorCall);
        const started = await call<[], boolean>(opts.downloadCall);
        if (started) {
            setStatus((prev: any) => ({ ...prev, downloading: true, progress: 0, error: null }));
        }
    };
    const handleCancel = async () => { await call(opts.cancelCall); };
    const handleDelete = async () => { await call(opts.deleteCall); refresh(); };

    const isDownloading = status.downloading;
    const isDownloaded = status.downloaded;
    const progressPct = Math.round((status.progress || 0) * 100);
    const statusColor = isDownloading ? "#ffa726" : isDownloaded ? "#4caf50" : "#ff6b6b";
    const installedSize = status.size ? ` (${formatBytes(status.size)})` : '';
    const approxSize = status.approx_size_mb ? ` (${formatApproxSize(status.approx_size_mb)})` : '';
    const statusText = isDownloading
        ? `正在下载 ${progressPct}%`
        : isDownloaded
            ? `已安装${installedSize}`
            : `未安装${approxSize}`;
    const ActionIcon = isDownloading ? HiXMark : isDownloaded ? HiTrash : HiInboxArrowDown;
    const onActionClick = isDownloading ? handleCancel : isDownloaded ? handleDelete : handleDownload;

    return { status, isDownloading, isDownloaded, progressPct, statusColor, statusText, ActionIcon, onActionClick };
}

function useChromeScreenAIStatus() {
    return useModelDownload({
        getStatusCall: 'get_chromescreenai_status',
        downloadCall: 'download_chromescreenai',
        cancelCall: 'cancel_chromescreenai_download',
        deleteCall: 'delete_chromescreenai',
        clearErrorCall: 'clear_chromescreenai_error',
        defaultApproxMb: 120,
    });
}

function useNllbModelStatus() {
    return useModelDownload({
        getStatusCall: 'get_nllb_model_status',
        downloadCall: 'download_nllb_model',
        cancelCall: 'cancel_nllb_download',
        deleteCall: 'delete_nllb_model',
        clearErrorCall: 'clear_nllb_model_error',
        defaultApproxMb: 1410,
    });
}

function useRapidOCRStatus() {
    return useModelDownload({
        getStatusCall: 'get_rapidocr_models_status',
        downloadCall: 'download_rapidocr_models',
        cancelCall: 'cancel_rapidocr_models_download',
        deleteCall: 'delete_rapidocr_models',
        clearErrorCall: 'clear_rapidocr_models_error',
        defaultApproxMb: 75,
    });
}

const ModelActionButton: VFC<{
    state: ModelDownloadState;
    actionRef?: RefObject<HTMLDivElement>;
}> = ({ state, actionRef }) => {
    const { ActionIcon, onActionClick, isDownloaded, isDownloading } = state;
    const needsDownload = !isDownloaded && !isDownloading;
    return (
        <>
            <style>{`@keyframes dt-download-pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(255, 255, 255, 0); } 50% { box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.45); } }`}</style>
            <DialogButton
                ref={actionRef}
                onClick={onActionClick}
                style={{
                    minWidth: "40px",
                    width: "40px",
                    padding: "10px 0",
                    animation: needsDownload ? "dt-download-pulse 1.6s ease-in-out infinite" : undefined,
                }}
            >
                <ActionIcon style={{ transform: "scale(1.25) translateY(1px)" }} />
            </DialogButton>
        </>
    );
};

const ModelStatusIndicator: VFC<{ state: ModelDownloadState }> = ({ state }) => (
    <div style={{
        display: "flex",
        alignItems: "center",
        gap: "6px",
        marginBottom: "6px",
        marginLeft: "26px",
        fontSize: "11px",
    }}>
        <div style={{
            width: "6px",
            height: "6px",
            borderRadius: "50%",
            backgroundColor: state.statusColor,
            flexShrink: 0,
        }} />
        <span style={{ color: state.statusColor }}>{state.statusText}</span>
    </div>
);

const ModelHeadingProgressBar: VFC<{ state: ModelDownloadState }> = ({ state }) => (
    state.isDownloading ? (
        <div style={{
            marginTop: "2px",
            marginBottom: "4px",
            marginLeft: "26px",
            height: "2px",
            backgroundColor: "rgba(255,255,255,0.1)",
            borderRadius: "2px",
            overflow: "hidden",
        }}>
            <div style={{
                width: `${state.progressPct}%`,
                height: "100%",
                backgroundColor: state.statusColor,
                borderRadius: "2px",
                transition: "width 0.3s ease",
            }} />
        </div>
    ) : null
);

const ModelDownloadError: VFC<{ state: ModelDownloadState }> = ({ state }) => (
    state.status.error && !state.isDownloading ? (
        <div style={{
            color: "#ff6b6b",
            fontSize: "11px",
            marginTop: "6px",
            marginBottom: "4px",
            whiteSpace: "normal",
            wordBreak: "break-word",
        }}>
            {state.status.error}
        </div>
    ) : null
);

const StarRating: VFC<{ label: string; filled: number; total?: number }> = ({ label, filled, total = 3 }) => (
    <span style={{ display: "flex", alignItems: "center", gap: "4px" }}>
        <span style={{ color: "#888", fontSize: "11px" }}>{label}</span>
        {Array.from({ length: total }, (_, i) => (
            <svg key={i} width="10" height="10" viewBox="0 0 24 24" fill={i < filled ? "#ffa726" : "#444"}>
                <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/>
            </svg>
        ))}
    </span>
);

const ProviderRating: VFC<{ quality: number; speed: number }> = ({ quality, speed }) => (
    <div style={{ display: "flex", gap: "16px", marginBottom: "6px" }}>
        <StarRating label="准确度" filled={quality} />
        <StarRating label="速度" filled={speed} />
    </div>
);

interface TabTranslationProps {
    scrollTarget?: string | null;
    onScrolled?: () => void;
}

export const TabTranslation: VFC<TabTranslationProps> = ({ scrollTarget, onScrolled }) => {
    const { settings, updateSetting } = useSettings();
    const chromescreenaiActionRef = useRef<HTMLDivElement>(null);
    const rapidocrActionRef = useRef<HTMLDivElement>(null);
    const ct2ActionRef = useRef<HTMLDivElement>(null);
    const csai = useChromeScreenAIStatus();
    const nllb = useNllbModelStatus();
    const rapidocr = useRapidOCRStatus();
    const [cacheEntries, setCacheEntries] = useState<number | null>(null);

    const isCombinedVision = settings.ocrProvider === 'gemini_vision' || settings.ocrProvider === 'openai_vision';
    const openaiTextReady = !!(settings.openaiBaseUrl && settings.openaiModel && (settings.openaiApiKey || isLocalUrl(settings.openaiBaseUrl)));
    const openaiVisionReady = !!(settings.openaiVisionBaseUrl && settings.openaiVisionModel && (settings.openaiVisionApiKey || isLocalUrl(settings.openaiVisionBaseUrl)));
    const tencentReady = !!(settings.tencentSecretId && settings.tencentSecretKey);
    const baiduReady = !!(settings.baiduAppId && settings.baiduSecretKey);

    const refreshCacheStats = useCallback(async () => {
        try {
            const stats = await call<[], { entries: number }>('get_translation_cache_stats');
            setCacheEntries(stats?.entries ?? 0);
        } catch {
            setCacheEntries(null);
        }
    }, []);

    useEffect(() => {
        if (settings.translationCacheEnabled) refreshCacheStats();
    }, [settings.translationCacheEnabled, refreshCacheStats]);

    useEffect(() => {
        if (!scrollTarget) return;
        const ref = scrollTarget === 'chromescreenai-action' ? chromescreenaiActionRef
                  : scrollTarget === 'rapidocr-action' ? rapidocrActionRef
                  : scrollTarget === 'ct2-action' ? ct2ActionRef
                  : null;

        const timeoutId = setTimeout(() => {
            const el = ref?.current as HTMLElement | null;
            if (el) {
                el.focus({ preventScroll: true });
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
            onScrolled?.();
        }, 400);

        return () => clearTimeout(timeoutId);
    }, [scrollTarget]);

    const isCT2 = settings.translationProvider === 'ct2';
    const filteredLanguageOptions = isCT2
        ? languageOptions.filter(lang => lang.data !== "auto")
        : languageOptions;

    const placeholderOption = settings.inputLanguage === '' ? [selectLanguageOption] : [];
    const inputLanguageOptions = settings.ocrProvider === 'rapidocr'
        ? [...placeholderOption, ...filteredLanguageOptions.filter(lang => rapidocrLanguages.has(lang.data))]
        : [...placeholderOption, ...filteredLanguageOptions];

    useEffect(() => {
        if (settings.initialized && settings.ocrProvider === 'rapidocr'
            && settings.inputLanguage !== '' && !rapidocrLanguages.has(settings.inputLanguage)) {
            updateSetting('inputLanguage', '', '源语言');
        }
    }, [settings.initialized, settings.ocrProvider]);

    useEffect(() => {
        if (settings.initialized && isCT2 && settings.inputLanguage === 'auto') {
            updateSetting('inputLanguage', '', '源语言');
        }
    }, [settings.initialized, settings.translationProvider]);

    const openOpenAITextModal = () => {
        showModal(
            <OpenAIConfigModal
                mode="text"
                currentBaseUrl={settings.openaiBaseUrl}
                currentApiKey={settings.openaiApiKey}
                currentModel={settings.openaiModel}
                onSave={(baseUrl, apiKey, model) => {
                    updateSetting('openaiBaseUrl', baseUrl, '接口地址');
                    updateSetting('openaiApiKey', apiKey, 'API Key');
                    updateSetting('openaiModel', model, '模型名称');
                }}
            />
        );
    };

    const openOpenAIVisionModal = () => {
        showModal(
            <OpenAIConfigModal
                mode="vision"
                currentBaseUrl={settings.openaiVisionBaseUrl}
                currentApiKey={settings.openaiVisionApiKey}
                currentModel={settings.openaiVisionModel}
                onSave={(baseUrl, apiKey, model) => {
                    updateSetting('openaiVisionBaseUrl', baseUrl, '视觉接口地址');
                    updateSetting('openaiVisionApiKey', apiKey, '视觉 API Key');
                    updateSetting('openaiVisionModel', model, '视觉模型名称');
                }}
            />
        );
    };

    const openTencentModal = () => {
        showModal(
            <TencentConfigModal
                currentSecretId={settings.tencentSecretId}
                currentSecretKey={settings.tencentSecretKey}
                currentRegion={settings.tencentRegion}
                onSave={(secretId, secretKey, region) => {
                    updateSetting('tencentSecretId', secretId, '腾讯云 SecretId');
                    updateSetting('tencentSecretKey', secretKey, '腾讯云 SecretKey');
                    updateSetting('tencentRegion', region, '腾讯云地域');
                }}
            />
        );
    };

    const openBaiduModal = () => {
        showModal(
            <BaiduConfigModal
                currentAppId={settings.baiduAppId}
                currentSecretKey={settings.baiduSecretKey}
                onSave={(appId, secretKey) => {
                    updateSetting('baiduAppId', appId, '百度 APP ID');
                    updateSetting('baiduSecretKey', secretKey, '百度密钥');
                }}
            />
        );
    };

    const renderConfigDot = (ready: boolean) => (
        <div style={{
            position: "absolute",
            bottom: "-8px",
            right: "-6px",
            width: "6px",
            height: "6px",
            borderRadius: "50%",
            backgroundColor: ready ? "#4caf50" : "#ff6b6b"
        }} />
    );

    return (
        <div style={{ paddingBottom: "40px" }}>
            <PanelSection title="语言设置">
                <PanelSectionRow>
                    <DropdownItem
                        layout="below"
                        label="游戏原文语言（源语言）"
                        description={isCT2
                            ? "游戏内文字语言（本地离线翻译不支持自动检测）"
                            : settings.ocrProvider === 'rapidocr'
                                ? "用于文字识别的游戏语言"
                                : "不确定时建议选择“自动检测”"}
                        rgOptions={inputLanguageOptions}
                        selectedOption={settings.inputLanguage}
                        onChange={(option: any) => updateSetting('inputLanguage', option.data, '源语言')}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <DropdownItem
                        layout="below"
                        label="翻译目标语言"
                        description="译文悬浮层显示的语言"
                        rgOptions={[...(settings.targetLanguage === '' ? [selectLanguageOption] : []), ...outputLanguageOptions]}
                        selectedOption={settings.targetLanguage}
                        onChange={(option: any) => updateSetting('targetLanguage', option.data, '目标语言')}
                    />
                </PanelSectionRow>
            </PanelSection>

            <PanelSection title="文字识别 (OCR)">
                <PanelSectionRow>
                    <Field
                        label="文字识别引擎"
                        childrenContainerWidth="max"
                        childrenLayout="below"
                        focusable={false}
                    >
                        <Focusable style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                            <div className="dt-ocr-dropdown-wrapper" style={{ flex: 1 }}>
                                <style>{`.dt-ocr-dropdown-wrapper .dt-recommended-tag { display: none !important; }`}</style>
                                <Dropdown
                                    rgOptions={[
                                        { label: <span style={{ display: "flex", alignItems: "center", height: "20px", lineHeight: "20px" }}><span>本地离线</span><span style={{ fontSize: "10px", opacity: 0.7, marginLeft: "4px", transform: "translateY(2px)" }}>(RapidOCR)</span></span>, data: "rapidocr" },
                                        { label: <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", width: "100%", height: "20px", lineHeight: "20px" }}><span style={{ display: "flex", alignItems: "center" }}><span>本地离线</span><span style={{ fontSize: "10px", opacity: 0.7, marginLeft: "4px", transform: "translateY(2px)" }}>(Chrome)</span></span><span className="dt-recommended-tag" style={{ fontSize: "10px", color: "#9aa0a6", fontStyle: "italic" }}>★ 推荐</span></span>, data: "chromescreenai" },
                                        { label: <span>OCR.space</span>, data: "ocrspace" },
                                        { label: <span>Google Cloud Vision</span>, data: "googlecloud" },
                                        { label: <span style={{ display: "flex", alignItems: "center", gap: "6px", height: "20px", lineHeight: "20px" }}>Gemini Vision <BsStars style={{ fontSize: "12px" }} /></span>, data: "gemini_vision" },
                                        { label: <span style={{ display: "flex", alignItems: "center", gap: "6px", height: "20px", lineHeight: "20px" }}>OpenAI 兼容视觉 <BsStars style={{ fontSize: "12px" }} /></span>, data: "openai_vision" }
                                    ]}
                                    selectedOption={settings.ocrProvider}
                                    onChange={(option) => {
                                        updateSetting('ocrProvider', option.data, '文字识别引擎');
                                        if (option.data === 'rapidocr' && settings.inputLanguage !== '' && !rapidocrLanguages.has(settings.inputLanguage)) {
                                            updateSetting('inputLanguage', '', '源语言');
                                        }
                                    }}
                                />
                            </div>
                            {settings.ocrProvider === 'googlecloud' && (
                                <DialogButton
                                    onClick={() => {
                                        showModal(
                                            <ApiKeyModal
                                                currentKey={settings.googleApiKey}
                                                onSave={(key) => updateSetting('googleApiKey', key, 'Google API Key')}
                                                title="Google Cloud API Key"
                                                description="请输入用于 Vision 与 Translation 服务的 Google Cloud API Key。"
                                            />
                                        );
                                    }}
                                    style={{ minWidth: "40px", width: "40px", padding: "10px 0" }}
                                >
                                    <div style={{ position: "relative", display: "inline-flex" }}>
                                        <HiKey />
                                        {renderConfigDot(!!settings.googleApiKey)}
                                    </div>
                                </DialogButton>
                            )}
                            {settings.ocrProvider === 'gemini_vision' && (
                                <DialogButton
                                    onClick={() => {
                                        showModal(
                                            <ApiKeyModal
                                                currentKey={settings.geminiApiKey}
                                                onSave={(key) => updateSetting('geminiApiKey', key, 'Gemini API Key')}
                                                title="Gemini API Key"
                                                description="请输入从 Google AI Studio (aistudio.google.com) 获取的免费 Gemini API Key。"
                                            />
                                        );
                                    }}
                                    style={{ minWidth: "40px", width: "40px", padding: "10px 0" }}
                                >
                                    <div style={{ position: "relative", display: "inline-flex" }}>
                                        <HiKey />
                                        {renderConfigDot(!!settings.geminiApiKey)}
                                    </div>
                                </DialogButton>
                            )}
                            {settings.ocrProvider === 'openai_vision' && (
                                <DialogButton
                                    onClick={openOpenAIVisionModal}
                                    style={{ minWidth: "40px", width: "40px", padding: "10px 0" }}
                                >
                                    <div style={{ position: "relative", display: "inline-flex" }}>
                                        <HiCog6Tooth />
                                        {renderConfigDot(openaiVisionReady)}
                                    </div>
                                </DialogButton>
                            )}
                            {settings.ocrProvider === 'chromescreenai' && (
                                <ModelActionButton state={csai} actionRef={chromescreenaiActionRef} />
                            )}
                            {settings.ocrProvider === 'rapidocr' && (
                                <ModelActionButton state={rapidocr} actionRef={rapidocrActionRef} />
                            )}
                        </Focusable>
                    </Field>
                </PanelSectionRow>
                {settings.ocrProvider === 'gemini_vision' && (
                    <GeminiModelSelector
                        selectedModel={settings.geminiModel}
                        hasApiKey={!!settings.geminiApiKey}
                        onChange={(model) => updateSetting('geminiModel', model, 'Gemini 模型')}
                    />
                )}
                <PanelSectionRow>
                    <Field
                        focusable={true}
                        childrenContainerWidth="max"
                        childrenLayout="below"
                    >
                        <div style={{ color: "#8b929a", fontSize: "12px", lineHeight: "1.6", paddingLeft: "4px", paddingTop: "4px" }}>
                            {settings.ocrProvider === 'rapidocr' && (
                                <>
                                    <div style={{ display: "inline-flex", flexDirection: "column" }}>
                                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                            <img src={steamdeckLogo} alt="" style={{ height: "18px" }} />
                                            <span style={{ fontWeight: "bold", color: "#dcdedf" }}>本地离线 (RapidOCR PP-OCRv5)</span>
                                        </div>
                                        <ModelHeadingProgressBar state={rapidocr} />
                                    </div>
                                    <ModelStatusIndicator state={rapidocr} />
                                    <ModelDownloadError state={rapidocr} />
                                    <ProviderRating quality={1} speed={1} />
                                    <div>- 纯本地离线识别，保护隐私且无网络延迟</div>
                                    <div>- 首次使用需下载约 75MB 模型文件</div>
                                    <div>- 支持对中日英等文字微调识别灵敏度</div>
                                </>
                            )}
                            {settings.ocrProvider === 'chromescreenai' && (
                                <>
                                    <div style={{ display: "inline-flex", flexDirection: "column" }}>
                                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                            <img src={chromeLogo} alt="" style={{ height: "18px" }} />
                                            <span style={{ fontWeight: "bold", color: "#dcdedf" }}>本地离线 (Chrome Screen AI)</span>
                                        </div>
                                        <ModelHeadingProgressBar state={csai} />
                                    </div>
                                    <ModelStatusIndicator state={csai} />
                                    <ModelDownloadError state={csai} />
                                    <ProviderRating quality={3} speed={2} />
                                    <div>- 纯本地离线识别，综合准确度高</div>
                                    <div>- 首次使用需下载约 120MB 运行引擎</div>
                                    <div>- 支持 70+ 语言自动识别</div>
                                    <div style={{ marginTop: "6px", fontStyle: "italic", color: "#5f6268", fontSize: "10px" }}>
                                        由 Google 公开 CIPD 服务器按需下载（国内网络建议使用 RapidOCR 或云端引擎）
                                    </div>
                                </>
                            )}
                            {settings.ocrProvider === 'ocrspace' && (
                                <>
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                                        <img src={ocrspaceLogo} alt="" style={{ height: "18px" }} />
                                        <span style={{ fontWeight: "bold", color: "#dcdedf" }}>OCR.space 云端识别</span>
                                    </div>
                                    <ProviderRating quality={2} speed={3} />
                                    <div>- 免费欧洲节点云端 OCR，无需填写密钥</div>
                                    <div>- 额度限制：每天 500 次，每 10 分钟 10 次</div>
                                </>
                            )}
                            {settings.ocrProvider === 'googlecloud' && (
                                <>
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                                        <img src={googlecloudLogo} alt="" style={{ height: "18px" }} />
                                        <span style={{ fontWeight: "bold", color: "#dcdedf" }}>Google Cloud Vision</span>
                                    </div>
                                    <ProviderRating quality={3} speed={3} />
                                    <div>- 识别速度与准确度极高，适合复杂艺术字体</div>
                                    <div>- 需要配置 Google Cloud API Key</div>
                                    {!settings.googleApiKey && (
                                        <div style={{ color: "#ff6b6b", marginTop: "4px" }}>请点击右侧钥匙按钮配置 API Key</div>
                                    )}
                                </>
                            )}
                            {settings.ocrProvider === 'gemini_vision' && (
                                <>
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                                        <img src={geminiLogo} alt="" style={{ height: "18px" }} />
                                        <span style={{ fontWeight: "bold", color: "#dcdedf" }}>Gemini Vision（识图+翻译一体）</span>
                                    </div>
                                    <ProviderRating quality={3} speed={1} />
                                    <div>- 多模态 AI 一次调用完成画面识图与上下文翻译</div>
                                    <div>- 需配置 Gemini API Key（可在 aistudio.google.com 免费申请）</div>
                                    {!settings.geminiApiKey && (
                                        <div style={{ color: "#ff6b6b", marginTop: "4px" }}>请点击右侧钥匙按钮配置 Gemini API Key</div>
                                    )}
                                </>
                            )}
                            {settings.ocrProvider === 'openai_vision' && (
                                <>
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                                        <BsStars style={{ fontSize: "16px", color: "#67a0ff" }} />
                                        <span style={{ fontWeight: "bold", color: "#dcdedf" }}>OpenAI 兼容视觉（识图+翻译一体）</span>
                                    </div>
                                    <ProviderRating quality={3} speed={2} />
                                    <div>- 支持通义千问 Qwen-VL、硅基流动、GPT-4o、Ollama 视觉模型等</div>
                                    <div>- 单次请求同时完成定位识图与语境翻译，无需额外翻译引擎</div>
                                    <div style={{ fontSize: "11px", color: "#9aa0a6", marginTop: "4px", wordBreak: "break-all" }}>
                                        当前模型: {settings.openaiVisionModel || "未配置"}
                                    </div>
                                    {!openaiVisionReady && (
                                        <div style={{ color: "#ff6b6b", marginTop: "4px" }}>请点击右侧齿轮按钮完善接口地址、模型与密钥</div>
                                    )}
                                </>
                            )}
                        </div>
                    </Field>
                </PanelSectionRow>

                {settings.ocrProvider === 'rapidocr' && (
                    <PanelSectionRow>
                        <ToggleField
                            label="常驻加速模式"
                            description="在多次翻译间保持 RapidOCR 引擎常驻内存，显著缩短下次识别耗时"
                            checked={settings.rapidocrPersistentMode}
                            onChange={(value) => {
                                updateSetting('rapidocrPersistentMode', value, 'RapidOCR 常驻加速');
                            }}
                        />
                    </PanelSectionRow>
                )}

                {settings.ocrProvider === 'chromescreenai' && (
                    <PanelSectionRow>
                        <ToggleField
                            label="常驻加速模式"
                            description="在多次翻译间保持 Chrome Screen AI 引擎常驻内存，加快识别响应"
                            checked={settings.chromeScreenAiPersistentMode}
                            onChange={(value) => {
                                updateSetting('chromeScreenAiPersistentMode', value, 'Chrome Screen AI 常驻加速');
                            }}
                        />
                    </PanelSectionRow>
                )}

                {settings.ocrProvider !== 'ocrspace' && !isCombinedVision && settings.ocrProvider !== 'chromescreenai' && (
                    <PanelSectionRow>
                        <ToggleField
                            label="高级识别微调"
                            description="自定义文字检测置信度与框选扩展参数（非必要请保持默认）"
                            checked={settings.customRecognitionSettings}
                            onChange={(value) => {
                                updateSetting('customRecognitionSettings', value, '高级识别微调');
                                if (!value) {
                                    updateSetting('rapidocrConfidence', 0.5, 'RapidOCR 置信度');
                                    updateSetting('rapidocrBoxThresh', 0.5, 'RapidOCR 检测阈值');
                                    updateSetting('rapidocrUnclipRatio', 1.6, 'RapidOCR 选框扩展');
                                    updateSetting('confidenceThreshold', 0.6, '识别置信度');
                                }
                            }}
                        />
                    </PanelSectionRow>
                )}

                {settings.customRecognitionSettings && settings.ocrProvider === 'rapidocr' && (
                    <>
                        <PanelSectionRow>
                            <SliderField
                                value={settings.rapidocrConfidence ?? 0.5}
                                max={1.0}
                                min={0.0}
                                step={0.05}
                                label="识别置信度阈值"
                                description="越高过滤杂讯越严格但可能漏字；越低识别更多但可能出现乱码"
                                showValue={true}
                                onChange={(value) => {
                                    updateSetting('rapidocrConfidence', value, 'RapidOCR 置信度');
                                }}
                            />
                        </PanelSectionRow>
                        <PanelSectionRow>
                            <SliderField
                                value={settings.rapidocrBoxThresh ?? 0.5}
                                max={1.0}
                                min={0.1}
                                step={0.05}
                                label="文字区域检测灵敏度"
                                description="调低更容易检出小号字体；调高仅保留高置信度区域"
                                showValue={true}
                                onChange={(value) => {
                                    updateSetting('rapidocrBoxThresh', value, 'RapidOCR 检测阈值');
                                }}
                            />
                        </PanelSectionRow>
                        <PanelSectionRow>
                            <SliderField
                                value={settings.rapidocrUnclipRatio ?? 1.6}
                                max={3.0}
                                min={1.0}
                                step={0.1}
                                label="文字框扩展比例"
                                description="调大可避免边界裁切导致缺字；调小框选更紧凑"
                                showValue={true}
                                onChange={(value) => {
                                    updateSetting('rapidocrUnclipRatio', value, 'RapidOCR 选框扩展');
                                }}
                            />
                        </PanelSectionRow>
                    </>
                )}

                {settings.customRecognitionSettings && settings.ocrProvider === 'googlecloud' && (
                    <PanelSectionRow>
                        <SliderField
                            value={settings.confidenceThreshold}
                            max={1.0}
                            min={0.0}
                            step={0.05}
                            label="文字识别置信度"
                            description="仅保留高于此置信度的识别文本（越高误识别越少）"
                            showValue={true}
                            valueSuffix=""
                            onChange={(value) => {
                                updateSetting('confidenceThreshold', value, '识别置信度');
                            }}
                        />
                    </PanelSectionRow>
                )}
            </PanelSection>

            <PanelSection title="文本翻译">
                <PanelSectionRow>
                    <Field
                        label="文本翻译引擎"
                        childrenContainerWidth="max"
                        childrenLayout="below"
                        focusable={false}
                    >
                        {isCombinedVision ? (
                            <Dropdown
                                rgOptions={[
                                    {
                                        label: (
                                            <span style={{ display: "flex", alignItems: "center", gap: "6px", height: "20px", lineHeight: "20px" }}>
                                                <HiLockClosed style={{ fontSize: "12px", color: "#888" }} />
                                                {settings.ocrProvider === 'gemini_vision' ? 'Gemini Vision 一体化翻译' : 'OpenAI 兼容视觉一体化翻译'}
                                                <BsStars style={{ fontSize: "12px" }} />
                                            </span>
                                        ),
                                        data: settings.ocrProvider
                                    }
                                ]}
                                selectedOption={settings.ocrProvider}
                                disabled={true}
                                onChange={() => {}}
                            />
                        ) : (
                        <Focusable style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                            <div style={{ flex: 1 }}>
                                <Dropdown
                                    rgOptions={[
                                        { label: <span>本地离线 (NLLB-200)</span>, data: "ct2" },
                                        { label: <span>Google 翻译（免费）</span>, data: "freegoogle" },
                                        { label: <span>Google Cloud 翻译</span>, data: "googlecloud" },
                                        { label: <span>OpenAI 兼容大模型</span>, data: "openai" },
                                        { label: <span>腾讯云翻译 (TMT)</span>, data: "tencent" },
                                        { label: <span>百度翻译开放平台</span>, data: "baidu" }
                                    ]}
                                    selectedOption={settings.translationProvider}
                                    onChange={(option) => updateSetting('translationProvider', option.data, '文本翻译引擎')}
                                />
                            </div>
                            {settings.translationProvider === 'googlecloud' && (
                                <DialogButton
                                    onClick={() => {
                                        showModal(
                                            <ApiKeyModal
                                                currentKey={settings.googleApiKey}
                                                onSave={(key) => updateSetting('googleApiKey', key, 'Google API Key')}
                                                title="Google Cloud API Key"
                                                description="请输入用于 Cloud Translation 服务的 Google Cloud API Key。"
                                            />
                                        );
                                    }}
                                    style={{ minWidth: "40px", width: "40px", padding: "10px 0" }}
                                >
                                    <div style={{ position: "relative", display: "inline-flex" }}>
                                        <HiKey />
                                        {renderConfigDot(!!settings.googleApiKey)}
                                    </div>
                                </DialogButton>
                            )}
                            {settings.translationProvider === 'openai' && (
                                <DialogButton
                                    onClick={openOpenAITextModal}
                                    style={{ minWidth: "40px", width: "40px", padding: "10px 0" }}
                                >
                                    <div style={{ position: "relative", display: "inline-flex" }}>
                                        <HiCog6Tooth />
                                        {renderConfigDot(openaiTextReady)}
                                    </div>
                                </DialogButton>
                            )}
                            {settings.translationProvider === 'tencent' && (
                                <DialogButton
                                    onClick={openTencentModal}
                                    style={{ minWidth: "40px", width: "40px", padding: "10px 0" }}
                                >
                                    <div style={{ position: "relative", display: "inline-flex" }}>
                                        <HiKey />
                                        {renderConfigDot(tencentReady)}
                                    </div>
                                </DialogButton>
                            )}
                            {settings.translationProvider === 'baidu' && (
                                <DialogButton
                                    onClick={openBaiduModal}
                                    style={{ minWidth: "40px", width: "40px", padding: "10px 0" }}
                                >
                                    <div style={{ position: "relative", display: "inline-flex" }}>
                                        <HiKey />
                                        {renderConfigDot(baiduReady)}
                                    </div>
                                </DialogButton>
                            )}
                            {settings.translationProvider === 'ct2' && (
                                <ModelActionButton state={nllb} actionRef={ct2ActionRef} />
                            )}
                        </Focusable>
                        )}
                    </Field>
                </PanelSectionRow>

                <PanelSectionRow>
                    <Field
                        focusable={true}
                        childrenContainerWidth="max"
                        childrenLayout="below"
                    >
                        <div style={{ color: "#8b929a", fontSize: "12px", lineHeight: "1.6", paddingLeft: "4px", paddingTop: "4px" }}>
                            {settings.ocrProvider === 'gemini_vision' && (
                                <>
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                                        <img src={geminiLogo} alt="" style={{ height: "18px" }} />
                                        <span style={{ fontWeight: "bold", color: "#dcdedf" }}>Gemini Vision</span>
                                    </div>
                                    <ProviderRating quality={3} speed={1} />
                                    <div>- 翻译已由 Gemini Vision 在识图阶段直接完成</div>
                                    <div>- 无需单独配置文本翻译引擎</div>
                                </>
                            )}
                            {settings.ocrProvider === 'openai_vision' && (
                                <>
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                                        <BsStars style={{ fontSize: "16px", color: "#67a0ff" }} />
                                        <span style={{ fontWeight: "bold", color: "#dcdedf" }}>OpenAI 兼容视觉</span>
                                    </div>
                                    <ProviderRating quality={3} speed={2} />
                                    <div>- 翻译已由视觉大模型在识图阶段一步完成</div>
                                    <div>- 如需拆分为“本地 OCR + 大模型翻译”，请先将上方 OCR 改为 RapidOCR</div>
                                </>
                            )}
                            {!isCombinedVision && settings.translationProvider === 'freegoogle' && (
                                <>
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                                        <img src={googletranslateLogo} alt="" style={{ height: "18px" }} />
                                        <span style={{ fontWeight: "bold", color: "#dcdedf" }}>Google 翻译（免费）</span>
                                    </div>
                                    <ProviderRating quality={2} speed={3} />
                                    <div>- 开箱即用，无需配置 API 密钥</div>
                                    <div>- 适合多数外语场景，需设备可访问 Google 服务</div>
                                </>
                            )}
                            {!isCombinedVision && settings.translationProvider === 'googlecloud' && (
                                <>
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                                        <img src={googlecloudLogo} alt="" style={{ height: "18px" }} />
                                        <span style={{ fontWeight: "bold", color: "#dcdedf" }}>Google Cloud 翻译</span>
                                    </div>
                                    <ProviderRating quality={3} speed={3} />
                                    <div>- 官方付费级接口，译文质量高</div>
                                    <div>- 需要配置 Google Cloud API Key</div>
                                    {!settings.googleApiKey && (
                                        <div style={{ color: "#ff6b6b", marginTop: "4px" }}>请点击右侧钥匙按钮配置 API Key</div>
                                    )}
                                </>
                            )}
                            {!isCombinedVision && settings.translationProvider === 'openai' && (
                                <>
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                                        <BsStars style={{ fontSize: "16px", color: "#67a0ff" }} />
                                        <span style={{ fontWeight: "bold", color: "#dcdedf" }}>OpenAI 兼容大模型翻译</span>
                                    </div>
                                    <ProviderRating quality={3} speed={2} />
                                    <div>- 支持 DeepSeek、通义千问、硅基流动及局域网 Ollama</div>
                                    <div>- 结合游戏上下文批量翻译，剧情对话自然度高</div>
                                    <div style={{ fontSize: "11px", color: "#9aa0a6", marginTop: "4px", wordBreak: "break-all" }}>
                                        当前模型: {settings.openaiModel || "未配置"}
                                    </div>
                                    {!openaiTextReady && (
                                        <div style={{ color: "#ff6b6b", marginTop: "4px" }}>请点击右侧齿轮按钮完善接口地址、模型与密钥</div>
                                    )}
                                </>
                            )}
                            {!isCombinedVision && settings.translationProvider === 'tencent' && (
                                <>
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                                        <span style={{ fontWeight: "bold", color: "#dcdedf" }}>腾讯云机器翻译 (TMT API 3.0)</span>
                                    </div>
                                    <ProviderRating quality={3} speed={3} />
                                    <div>- 国内网络直连极快，中英日韩游戏界面翻译稳定</div>
                                    <div>- 采用标准 TC3-HMAC-SHA256 签名（每月含免费字符额度）</div>
                                    {!tencentReady && (
                                        <div style={{ color: "#ff6b6b", marginTop: "4px" }}>请点击右侧钥匙按钮配置 SecretId 与 SecretKey</div>
                                    )}
                                </>
                            )}
                            {!isCombinedVision && settings.translationProvider === 'baidu' && (
                                <>
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
                                        <span style={{ fontWeight: "bold", color: "#dcdedf" }}>百度翻译开放平台</span>
                                    </div>
                                    <ProviderRating quality={2} speed={3} />
                                    <div>- 国内直连免代理，支持 200+ 语种与自动合并批量翻译</div>
                                    <div>- 免费标准版限 1 QPS（插件已内置防限流合批与重试）</div>
                                    {!baiduReady && (
                                        <div style={{ color: "#ff6b6b", marginTop: "4px" }}>请点击右侧钥匙按钮配置 APP ID 与密钥</div>
                                    )}
                                </>
                            )}
                            {!isCombinedVision && settings.translationProvider === 'ct2' && (
                                <>
                                    <div style={{ display: "inline-flex", flexDirection: "column" }}>
                                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                            <img src={steamdeckLogo} alt="" style={{ height: "18px" }} />
                                            <span style={{ fontWeight: "bold", color: "#dcdedf" }}>本地离线 (NLLB-200 1.3B)</span>
                                        </div>
                                        <ModelHeadingProgressBar state={nllb} />
                                    </div>
                                    <ModelStatusIndicator state={nllb} />
                                    <ModelDownloadError state={nllb} />
                                    <ProviderRating quality={1} speed={1} />
                                    <div>- 完全离线本地运行，无网环境也能翻译</div>
                                    <div>- 首次需下载约 1.4GB 模型文件（占用一定内存与 CPU）</div>
                                    <div>- 不支持源语言“自动检测”，请手动指定原文语言</div>
                                    {(settings.inputLanguage === 'auto' || settings.inputLanguage === '') && (
                                        <div style={{ color: "#ffa726", marginTop: "6px" }}>
                                            本地离线翻译需要在上方“语言设置”中指定具体的源语言。
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </Field>
                </PanelSectionRow>

                {!isCombinedVision && settings.translationProvider === 'ct2' && (
                    <PanelSectionRow>
                        <ToggleField
                            label="常驻加速模式"
                            description="保持 NLLB 离线翻译模型常驻内存，减少重复加载时间（注意内存占用）"
                            checked={settings.ct2PersistentMode}
                            onChange={(value) => {
                                updateSetting('ct2PersistentMode', value, '离线翻译常驻加速');
                            }}
                        />
                    </PanelSectionRow>
                )}

                <PanelSectionRow>
                    <ToggleField
                        label="启用译文缓存"
                        description={<>
                            自动缓存已翻译过的游戏文本，再次出现时秒出结果且节省 API 额度。
                            <div style={{ display: "flex", alignItems: "center", gap: "5px", marginTop: "5px", fontSize: "11px", opacity: 0.6 }}>
                                <HiInformationCircle style={{ fontSize: "13px", flexShrink: 0 }} />
                                <span>低等级引擎可复用高等级引擎（如大模型/云翻译）的历史结果，反之不会覆盖</span>
                            </div>
                        </>}
                        checked={settings.translationCacheEnabled}
                        onChange={(value) => {
                            updateSetting('translationCacheEnabled', value, '译文缓存');
                            if (value) refreshCacheStats();
                        }}
                    />
                </PanelSectionRow>

                {settings.translationCacheEnabled && (
                    <PanelSectionRow>
                        <ButtonItem
                            layout="below"
                            onClick={() => showModal(<CacheEntriesModal onCleared={refreshCacheStats} />)}
                        >
                            查看已缓存译文
                        </ButtonItem>
                    </PanelSectionRow>
                )}

                {settings.translationCacheEnabled && cacheEntries !== null && (
                    <PanelSectionRow>
                        <div style={{ width: "100%", textAlign: "center", fontSize: "12px", color: "#8b929a" }}>当前已缓存 {cacheEntries} 条译文</div>
                    </PanelSectionRow>
                )}
            </PanelSection>
        </div>
    );
};
