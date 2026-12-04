// src/SettingsContext.tsx
import React, { createContext, useContext, useEffect, useReducer, useState, useCallback } from 'react';
import { call } from '@decky/api';
import { GameTranslatorLogic } from './Translator';
import { InputMode } from './Input';
import { logger } from './Logger';

// Define the settings interface
export interface Settings {
    inputLanguage: string;
    targetLanguage: string;
    inputMode: InputMode;
    enabled: boolean;
    initialized: boolean;
    holdTimeTranslate: number;
    holdTimeDismiss: number;
    confidenceThreshold: number; // New setting for confidence threshold
    rapidocrConfidence: number; // RapidOCR-specific confidence threshold (0.0-1.0)
    rapidocrBoxThresh: number; // RapidOCR box detection threshold (0.0-1.0)
    rapidocrUnclipRatio: number; // RapidOCR box expansion ratio (1.0-3.0)
    rapidocrPersistentMode: boolean; // Keep RapidOCR worker alive between requests
    chromeScreenAiPersistentMode: boolean; // Keep Chrome Screen AI worker alive between requests
    ct2PersistentMode: boolean; // Keep CT2/NLLB worker alive between requests
    pauseGameOnOverlay: boolean; // Setting to control pausing game when overlay is shown
    quickToggleEnabled: boolean; // Quick toggle overlay with right button in combo modes
    useFreeProviders: boolean; // Use free providers (OCR.space + free Google Translate) - deprecated, use ocrProvider
    ocrProvider: 'rapidocr' | 'ocrspace' | 'googlecloud' | 'gemini_vision' | 'openai_vision' | 'chromescreenai'; // OCR provider
    translationProvider: 'freegoogle' | 'googlecloud' | 'ct2' | 'openai' | 'tencent' | 'baidu'; // Translation provider
    googleApiKey: string; // Google Cloud Vision API key for text recognition
    geminiApiKey: string; // Gemini API key for Gemini Vision (free tier available)
    geminiModel: string; // Gemini model to use
    openaiApiKey: string; // OpenAI 兼容文本翻译 API Key
    openaiBaseUrl: string; // OpenAI 兼容文本翻译 Base URL
    openaiModel: string; // OpenAI 兼容文本翻译模型名称
    openaiVisionApiKey: string; // OpenAI 兼容视觉识图 API Key
    openaiVisionBaseUrl: string; // OpenAI 兼容视觉识图 Base URL
    openaiVisionModel: string; // OpenAI 兼容视觉识图模型名称
    tencentSecretId: string; // 腾讯云 SecretId
    tencentSecretKey: string; // 腾讯云 SecretKey
    tencentRegion: string; // 腾讯云区域
    baiduAppId: string; // 百度翻译 APP ID
    baiduSecretKey: string; // 百度翻译密钥
    debugMode: boolean; // Debug mode for verbose console logging
    fontScale: number; // Overlay font scale multiplier for external monitors
    groupingPower: number; // Text grouping aggressiveness (0.25 normal - 1.0 huge)
    translatedTextAlignment: 'left' | 'right' | 'center' | 'justify';
    translatedTextFontFamily: string;
    translatedTextFontStyle: 'normal' | 'bold' | 'italic' | 'bolditalic';
    hideIdenticalTranslations: boolean;
    allowLabelGrowth: boolean;
    customRecognitionSettings: boolean;
    translationCacheEnabled: boolean;
}

// Define action types
type SettingsAction =
    | { type: 'INITIALIZE_SETTINGS', settings: Partial<Settings> }
    | { type: 'UPDATE_SETTING', key: keyof Settings, value: any }
    | { type: 'SET_INITIALIZED', initialized: boolean };

// Define the initial state
const initialSettings: Settings = {
    inputLanguage: "",
    targetLanguage: "",
    inputMode: InputMode.L5_BUTTON,  // Default to L5 back button
    enabled: true,
    initialized: false,
    holdTimeTranslate: 1000, // Default to 1 second (1000ms)
    holdTimeDismiss: 500,    // Default to 0.5 seconds (500ms)
    confidenceThreshold: 0.6, // Default confidence threshold
    rapidocrConfidence: 0.5, // Default RapidOCR confidence threshold (0.0-1.0)
    rapidocrBoxThresh: 0.5, // Default RapidOCR box detection threshold (0.0-1.0)
    rapidocrUnclipRatio: 1.6, // Default RapidOCR box expansion ratio (1.0-3.0)
    rapidocrPersistentMode: false,
    chromeScreenAiPersistentMode: false,
    ct2PersistentMode: false,
    pauseGameOnOverlay: false, // Default to not pausing game
    quickToggleEnabled: false, // Default to disabled
    useFreeProviders: true, // Default to free providers (no API key needed) - deprecated
    ocrProvider: "chromescreenai", // Default to chromescreenai (Chrome Screen AI) provider
    translationProvider: "freegoogle", // Default to free Google Translate
    googleApiKey: "", // Empty by default, only needed for Google Cloud
    geminiApiKey: "", // Empty by default, needed for Gemini Vision
    geminiModel: "gemini-2.5-flash", // Default Gemini model
    openaiApiKey: "",
    openaiBaseUrl: "https://api.deepseek.com/v1",
    openaiModel: "deepseek-chat",
    openaiVisionApiKey: "",
    openaiVisionBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    openaiVisionModel: "qwen2.5-vl-7b-instruct",
    tencentSecretId: "",
    tencentSecretKey: "",
    tencentRegion: "ap-guangzhou",
    baiduAppId: "",
    baiduSecretKey: "",
    debugMode: false, // Debug mode off by default
    fontScale: 1.0,
    groupingPower: 0.25,
    translatedTextAlignment: 'center',
    translatedTextFontFamily: '',
    translatedTextFontStyle: 'normal',
    hideIdenticalTranslations: false,
    allowLabelGrowth: false,
    customRecognitionSettings: false,
    translationCacheEnabled: true,
};

// Create the reducer
function settingsReducer(state: Settings, action: SettingsAction): Settings {
    switch (action.type) {
        case 'INITIALIZE_SETTINGS':
            return { ...state, ...action.settings };
        case 'UPDATE_SETTING':
            return { ...state, [action.key]: action.value };
        case 'SET_INITIALIZED':
            return { ...state, initialized: action.initialized };
        default:
            return state;
    }
}

// Create the context
interface SettingsContextType {
    settings: Settings;
    updateSetting: (key: keyof Settings, value: any, label?: string) => Promise<boolean>;
    initialized: boolean;
    loadError: string | null;
    retryLoad: () => void;
}

const SettingsContext = createContext<SettingsContextType | undefined>(undefined);

// 为 Decky RPC 增加超时保护，避免后端首次解压依赖或异常时前端永久卡在“加载中”
function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`请求超时 (${timeoutMs}ms)`)), timeoutMs);
        promise.then(
            (val) => {
                clearTimeout(timer);
                resolve(val);
            },
            (err) => {
                clearTimeout(timer);
                reject(err);
            }
        );
    });
}

// Create the provider component
interface SettingsProviderProps {
    children: React.ReactNode;
    logic: GameTranslatorLogic;
}

export const SettingsProvider: React.FC<SettingsProviderProps> = ({
                                                                      children,
                                                                      logic
                                                                  }) => {
    const [settings, dispatch] = useReducer(settingsReducer, initialSettings);
    const [loadError, setLoadError] = useState<string | null>(null);

    // Load all settings at once (带自动重试，兼容首次安装解压 184MB 运行时的短暂耗时)
    const loadAllSettings = useCallback(async () => {
        dispatch({ type: 'SET_INITIALIZED', initialized: false });
        setLoadError(null);
        const maxAttempts = 3;
        let lastError: unknown = null;

        try {
            let serverSettings: any = null;
            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                try {
                    serverSettings = await withTimeout(call<[], any>('get_all_settings'), 6000);
                    if (serverSettings && typeof serverSettings === 'object' && Object.keys(serverSettings).length > 0) {
                        lastError = null;
                        break;
                    }
                    lastError = new Error('后端返回空配置');
                } catch (err) {
                    lastError = err;
                    logger.warn('SettingsContext', `Attempt ${attempt}/${maxAttempts} to load settings failed`, err);
                }
                if (attempt < maxAttempts) {
                    await new Promise((r) => setTimeout(r, 1500));
                }
            }

            if (serverSettings && !lastError) {

                // Map backend settings to frontend settings
                const mappedSettings: Partial<Settings> = {
                    inputLanguage: serverSettings.input_language,
                    targetLanguage: serverSettings.target_language,
                    inputMode: serverSettings.input_mode,
                    enabled: serverSettings.enabled,
                    holdTimeTranslate: serverSettings.hold_time_translate,
                    holdTimeDismiss: serverSettings.hold_time_dismiss,
                    confidenceThreshold: serverSettings.confidence_threshold || 0.6, // Add default if not present
                    rapidocrConfidence: serverSettings.rapidocr_confidence ?? 0.5, // RapidOCR confidence (0.0-1.0)
                    rapidocrBoxThresh: serverSettings.rapidocr_box_thresh ?? 0.5, // RapidOCR box threshold (0.0-1.0)
                    rapidocrUnclipRatio: serverSettings.rapidocr_unclip_ratio ?? 1.6, // RapidOCR unclip ratio (1.0-3.0)
                    rapidocrPersistentMode: serverSettings.rapidocr_persistent_mode ?? false,
                    chromeScreenAiPersistentMode: serverSettings.chromescreenai_persistent_mode ?? false,
                    ct2PersistentMode: serverSettings.ct2_persistent_mode ?? false,
                    pauseGameOnOverlay: serverSettings.pause_game_on_overlay || false, // Add default if not present
                    quickToggleEnabled: serverSettings.quick_toggle_enabled || false, // Add default if not present
                    useFreeProviders: serverSettings.use_free_providers !== false, // Default to true (deprecated)
                    ocrProvider: serverSettings.ocr_provider || "chromescreenai", // OCR provider setting
                    translationProvider: serverSettings.translation_provider || "freegoogle", // Translation provider setting
                    googleApiKey: serverSettings.google_api_key || "", // Google API key
                    geminiApiKey: serverSettings.gemini_api_key || "", // Gemini API key
                    geminiModel: serverSettings.gemini_model || "gemini-2.5-flash",
                    openaiApiKey: serverSettings.openai_api_key || "",
                    openaiBaseUrl: serverSettings.openai_base_url || "https://api.deepseek.com/v1",
                    openaiModel: serverSettings.openai_model || "deepseek-chat",
                    openaiVisionApiKey: serverSettings.openai_vision_api_key || "",
                    openaiVisionBaseUrl: serverSettings.openai_vision_base_url || "https://dashscope.aliyuncs.com/compatible-mode/v1",
                    openaiVisionModel: serverSettings.openai_vision_model || "qwen2.5-vl-7b-instruct",
                    tencentSecretId: serverSettings.tencent_secret_id || "",
                    tencentSecretKey: serverSettings.tencent_secret_key || "",
                    tencentRegion: serverSettings.tencent_region || "ap-guangzhou",
                    baiduAppId: serverSettings.baidu_app_id || "",
                    baiduSecretKey: serverSettings.baidu_secret_key || "",
                    debugMode: serverSettings.debug_mode || false,
                    fontScale: serverSettings.font_scale ?? 1.0,
                    groupingPower: serverSettings.grouping_power ?? 0.25,
                    translatedTextAlignment: serverSettings.translated_text_alignment ?? 'center',
                    translatedTextFontFamily: serverSettings.translated_text_font_family ?? '',
                    translatedTextFontStyle: serverSettings.translated_text_font_style ?? 'normal',
                    hideIdenticalTranslations: serverSettings.hide_identical_translations ?? false,
                    allowLabelGrowth: serverSettings.allow_label_growth ?? false,
                    customRecognitionSettings: serverSettings.custom_recognition_settings ?? false,
                    translationCacheEnabled: serverSettings.translation_cache_enabled ?? true,
                };

                // Update settings in context
                dispatch({ type: 'INITIALIZE_SETTINGS', settings: mappedSettings });

                // Update logic instance with settings
                logic.setInputLanguage(serverSettings.input_language);
                logic.setTargetLanguage(serverSettings.target_language);
                logic.setInputMode(serverSettings.input_mode);
                logic.setEnabled(serverSettings.enabled);
                logic.setHoldTimeTranslate(serverSettings.hold_time_translate);
                logic.setHoldTimeDismiss(serverSettings.hold_time_dismiss);
                logic.setConfidenceThreshold(serverSettings.confidence_threshold || 0.6); // Set in logic
                logic.setPauseGameOnOverlay(serverSettings.pause_game_on_overlay || false); // Set pause on overlay setting
                logic.setQuickToggleEnabled(serverSettings.quick_toggle_enabled || false); // Set quick toggle setting
                logger.setEnabled(serverSettings.debug_mode || false); // Set debug mode for logger

                // Set provider settings for upfront API key validation
                logic.setOcrProvider(serverSettings.ocr_provider || "chromescreenai");
                logic.setTranslationProvider(serverSettings.translation_provider || "freegoogle");
                logic.setHasGoogleApiKey(!!serverSettings.google_api_key);
                logic.setHasGeminiApiKey(!!serverSettings.gemini_api_key);
                logic.setOpenAIConfig(
                    serverSettings.openai_api_key || "",
                    serverSettings.openai_base_url || "https://api.deepseek.com/v1",
                    serverSettings.openai_model || "deepseek-chat"
                );
                logic.setOpenAIVisionConfig(
                    serverSettings.openai_vision_api_key || "",
                    serverSettings.openai_vision_base_url || "https://dashscope.aliyuncs.com/compatible-mode/v1",
                    serverSettings.openai_vision_model || "qwen2.5-vl-7b-instruct"
                );
                logic.setTencentConfigReady(!!(serverSettings.tencent_secret_id && serverSettings.tencent_secret_key));
                logic.setBaiduConfigReady(!!(serverSettings.baidu_app_id && serverSettings.baidu_secret_key));

                logic.setFontScale(serverSettings.font_scale ?? 1.0);
                logic.setGroupingPower(serverSettings.grouping_power ?? 0.25);
                logic.setTranslatedTextAlignment(serverSettings.translated_text_alignment ?? 'center');
                logic.setTranslatedTextFontFamily(serverSettings.translated_text_font_family ?? '');
                logic.setTranslatedTextFontStyle(serverSettings.translated_text_font_style ?? 'normal');
                logic.setHideIdenticalTranslations(serverSettings.hide_identical_translations ?? false);
                logic.setAllowLabelGrowth(serverSettings.allow_label_growth ?? false);

                logger.info('SettingsContext', 'All settings loaded successfully');
                logger.logObject('SettingsContext', 'Settings', mappedSettings);
            } else {
                const detail = lastError instanceof Error ? lastError.message : '后端未响应';
                logger.error('SettingsContext', 'Failed to load settings', lastError);
                setLoadError(detail);
            }
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            logger.error('SettingsContext', 'Error loading settings', error);
            setLoadError(detail);
        } finally {
            dispatch({ type: 'SET_INITIALIZED', initialized: true });
        }
    }, [logic]);

    // Update a single setting
    const updateSetting = async (key: keyof Settings, value: any, label?: string): Promise<boolean> => {
        try {
            // Update local state
            dispatch({ type: 'UPDATE_SETTING', key, value });

            // Map frontend setting key to backend setting key
            const backendKeyMap: Record<keyof Settings, string> = {
                inputLanguage: 'input_language',
                targetLanguage: 'target_language',
                inputMode: 'input_mode',
                enabled: 'enabled',
                initialized: 'initialized',
                holdTimeTranslate: 'hold_time_translate',
                holdTimeDismiss: 'hold_time_dismiss',
                confidenceThreshold: 'confidence_threshold',
                rapidocrConfidence: 'rapidocr_confidence',
                rapidocrBoxThresh: 'rapidocr_box_thresh',
                rapidocrUnclipRatio: 'rapidocr_unclip_ratio',
                rapidocrPersistentMode: 'rapidocr_persistent_mode',
                chromeScreenAiPersistentMode: 'chromescreenai_persistent_mode',
                ct2PersistentMode: 'ct2_persistent_mode',
                pauseGameOnOverlay: 'pause_game_on_overlay',
                quickToggleEnabled: 'quick_toggle_enabled',
                useFreeProviders: 'use_free_providers',
                ocrProvider: 'ocr_provider',
                translationProvider: 'translation_provider',
                googleApiKey: 'google_api_key',
                geminiApiKey: 'gemini_api_key',
                geminiModel: 'gemini_model',
                openaiApiKey: 'openai_api_key',
                openaiBaseUrl: 'openai_base_url',
                openaiModel: 'openai_model',
                openaiVisionApiKey: 'openai_vision_api_key',
                openaiVisionBaseUrl: 'openai_vision_base_url',
                openaiVisionModel: 'openai_vision_model',
                tencentSecretId: 'tencent_secret_id',
                tencentSecretKey: 'tencent_secret_key',
                tencentRegion: 'tencent_region',
                baiduAppId: 'baidu_app_id',
                baiduSecretKey: 'baidu_secret_key',
                debugMode: 'debug_mode',
                fontScale: 'font_scale',
                groupingPower: 'grouping_power',
                translatedTextAlignment: 'translated_text_alignment',
                translatedTextFontFamily: 'translated_text_font_family',
                translatedTextFontStyle: 'translated_text_font_style',
                hideIdenticalTranslations: 'hide_identical_translations',
                allowLabelGrowth: 'allow_label_growth',
                customRecognitionSettings: 'custom_recognition_settings',
                translationCacheEnabled: 'translation_cache_enabled'
            };

            // Skip settings that don't need to be saved to backend
            if (key === 'initialized') return true;

            const backendKey = backendKeyMap[key];

            // Update logic based on setting type
            switch (key) {
                case 'inputLanguage':
                    logic.setInputLanguage(value);
                    break;
                case 'targetLanguage':
                    logic.setTargetLanguage(value);
                    break;
                case 'inputMode':
                    logic.setInputMode(value);
                    break;
                case 'enabled':
                    logic.setEnabled(value);
                    break;
                case 'holdTimeTranslate':
                    logic.setHoldTimeTranslate(value);
                    break;
                case 'holdTimeDismiss':
                    logic.setHoldTimeDismiss(value);
                    break;
                case 'confidenceThreshold':
                    logic.setConfidenceThreshold(value);
                    break;
                case 'pauseGameOnOverlay':
                    logic.setPauseGameOnOverlay(value);
                    break;
                case 'quickToggleEnabled':
                    logic.setQuickToggleEnabled(value);
                    break;
                case 'debugMode':
                    logger.setEnabled(value);
                    break;
                case 'fontScale':
                    logic.setFontScale(value);
                    break;
                case 'groupingPower':
                    logic.setGroupingPower(value);
                    break;
                case 'translatedTextAlignment':
                    logic.setTranslatedTextAlignment(value);
                    break;
                case 'translatedTextFontFamily':
                    logic.setTranslatedTextFontFamily(value);
                    break;
                case 'translatedTextFontStyle':
                    logic.setTranslatedTextFontStyle(value);
                    break;
                case 'hideIdenticalTranslations':
                    logic.setHideIdenticalTranslations(value);
                    break;
                case 'allowLabelGrowth':
                    logic.setAllowLabelGrowth(value);
                    break;
                case 'ocrProvider':
                    logic.setOcrProvider(value);
                    break;
                case 'translationProvider':
                    logic.setTranslationProvider(value);
                    break;
                case 'googleApiKey':
                    logic.setHasGoogleApiKey(!!value);
                    break;
                case 'geminiApiKey':
                    logic.setHasGeminiApiKey(!!value);
                    break;
                case 'openaiApiKey':
                    logic.setOpenAIConfig(value, settings.openaiBaseUrl, settings.openaiModel);
                    break;
                case 'openaiBaseUrl':
                    logic.setOpenAIConfig(settings.openaiApiKey, value, settings.openaiModel);
                    break;
                case 'openaiModel':
                    logic.setOpenAIConfig(settings.openaiApiKey, settings.openaiBaseUrl, value);
                    break;
                case 'openaiVisionApiKey':
                    logic.setOpenAIVisionConfig(value, settings.openaiVisionBaseUrl, settings.openaiVisionModel);
                    break;
                case 'openaiVisionBaseUrl':
                    logic.setOpenAIVisionConfig(settings.openaiVisionApiKey, value, settings.openaiVisionModel);
                    break;
                case 'openaiVisionModel':
                    logic.setOpenAIVisionConfig(settings.openaiVisionApiKey, settings.openaiVisionBaseUrl, value);
                    break;
                case 'tencentSecretId':
                    logic.setTencentConfigReady(!!(value && settings.tencentSecretKey));
                    break;
                case 'tencentSecretKey':
                    logic.setTencentConfigReady(!!(settings.tencentSecretId && value));
                    break;
                case 'baiduAppId':
                    logic.setBaiduConfigReady(!!(value && settings.baiduSecretKey));
                    break;
                case 'baiduSecretKey':
                    logic.setBaiduConfigReady(!!(settings.baiduAppId && value));
                    break;
            }

            // Save to backend
            const result = await call<[string, any], boolean>('set_setting', backendKey, value);

            if (result) {
                // if (label) logic.notify(`${label} updated successfully`);
                return true;
            } else {
                logic.notify(`更新${label || key}失败`, 2000);
                return false;
            }
        } catch (error) {
            logger.error('SettingsContext', `Failed to update ${key}`, error);
            logic.notify(`更新${label || key}失败`, 2000);
            return false;
        }
    };

    // Initialize settings on mount
    useEffect(() => {
        loadAllSettings();
    }, [loadAllSettings]);

    return (
        <SettingsContext.Provider value={{
            settings,
            updateSetting,
            initialized: settings.initialized,
            loadError,
            retryLoad: () => { loadAllSettings(); }
        }}>
            {children}
        </SettingsContext.Provider>
    );
};

// Create a hook for using the settings
export const useSettings = () => {
    const context = useContext(SettingsContext);
    if (!context) {
        throw new Error('useSettings must be used within a SettingsProvider');
    }
    return context;
};