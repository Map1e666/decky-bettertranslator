// src/tabs/TabControls.tsx - Input controls, behavior settings, and debug

import {
    PanelSection,
    PanelSectionRow,
    DropdownItem,
    ToggleField,
    SliderField,
    Field
} from "@decky/ui";

import { VFC, useState } from "react";
import { useSettings } from "../SettingsContext";
import { InputMode } from "../Input";
import { useFontOptions, isRemoteFont, loadRemoteFont } from "../fonts";

// Input mode options for dropdown
const inputModeOptions = [
    { label: "L3（按下左摇杆）", data: InputMode.L3_BUTTON },
    { label: "L4 背键", data: InputMode.L4_BUTTON },
    { label: "L5 背键", data: InputMode.L5_BUTTON },
    { label: "R3（按下右摇杆）", data: InputMode.R3_BUTTON },
    { label: "R4 背键", data: InputMode.R4_BUTTON },
    { label: "R5 背键", data: InputMode.R5_BUTTON },
    { label: "L3 + R3（同时按下双摇杆）", data: InputMode.L3_R3_COMBO },
    { label: "L4 + R4 组合背键", data: InputMode.L4_R4_COMBO },
    { label: "L5 + R5 组合背键", data: InputMode.L5_R5_COMBO },
    { label: "同时触摸左右触控板", data: InputMode.TOUCHPAD_COMBO }
];

const translatedTextAlignmentOptions = [
    { label: "左对齐", data: 'left' },
    { label: "右对齐", data: 'right' },
    { label: "居中对齐", data: 'center' },
    { label: "两端对齐", data: 'justify' }
];

const fontStyleLabels: Record<string, string> = {
    normal: '常规',
    bold: '粗体',
    italic: '斜体',
    bolditalic: '粗斜体'
};

// Helper to get button labels for current input mode
const getInputModeButtons = (mode: string): string => {
    switch (mode) {
        case 'L3_BUTTON': return 'L3';
        case 'L4_BUTTON': return 'L4';
        case 'L5_BUTTON': return 'L5';
        case 'R3_BUTTON': return 'R3';
        case 'R4_BUTTON': return 'R4';
        case 'R5_BUTTON': return 'R5';
        case 'L3_R3_COMBO': return 'L3 + R3';
        case 'L4_R4_COMBO': return 'L4 + R4';
        case 'L5_R5_COMBO': return 'L5 + R5';
        case 'TOUCHPAD_COMBO': return '左触控板 + 右触控板';
        default: return mode;
    }
};

interface TabControlsProps {
    inputDiagnostics: any;
}

export const TabControls: VFC<TabControlsProps> = ({ inputDiagnostics }) => {
    const { settings, updateSetting } = useSettings();
    const { fontOptions, fontDescription, preloadWebFonts, unavailableDyslexiaFonts } = useFontOptions(
        settings.translatedTextFontFamily,
        settings.targetLanguage,
        () => updateSetting('translatedTextFontFamily', '', '译文字体'),
    );
    const [fontDropdownKey, setFontDropdownKey] = useState(0);

    return (
        <div>
            <PanelSection title="快捷键控制">
                <PanelSectionRow>
                    <DropdownItem
                        layout="below"
                        label="快捷翻译按键"
                        description="选择长按触发画面翻译的手柄按键或组合键"
                        rgOptions={inputModeOptions}
                        selectedOption={settings.inputMode}
                        onChange={(option) => updateSetting('inputMode', option.data, '快捷按键')}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <SliderField
                        value={settings.holdTimeTranslate / 1000}
                        max={3}
                        min={0}
                        step={0.1}
                        label="触发长按时长"
                        description="长按快捷键触发翻译所需的秒数"
                        showValue={true}
                        valueSuffix="秒"
                        onChange={(value) => {
                            const milliseconds = Math.round(value * 1000);
                            updateSetting('holdTimeTranslate', milliseconds, '触发长按时长');
                        }}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <SliderField
                        value={settings.holdTimeDismiss / 1000}
                        max={3}
                        min={0}
                        step={0.1}
                        label="关闭长按时长"
                        description="长按快捷键关闭译文悬浮层所需的秒数"
                        showValue={true}
                        valueSuffix="秒"
                        onChange={(value) => {
                            const milliseconds = Math.round(value * 1000);
                            updateSetting('holdTimeDismiss', milliseconds, '关闭长按时长');
                        }}
                    />
                </PanelSectionRow>

                {/* Quick toggle option - only show for combo modes */}
                {(settings.inputMode === InputMode.L4_R4_COMBO ||
                    settings.inputMode === InputMode.L5_R5_COMBO ||
                    settings.inputMode === InputMode.L3_R3_COMBO ||
                    settings.inputMode === InputMode.TOUCHPAD_COMBO) && (
                    <PanelSectionRow>
                        <ToggleField
                            checked={settings.quickToggleEnabled}
                            label="右侧按键快速显隐译文"
                            description="使用双键组合模式时，轻按右侧按键可快速切换译文显隐（方便对比原文）"
                            onChange={(value) => {
                                updateSetting('quickToggleEnabled', value, '快速显隐译文');
                            }}
                        />
                    </PanelSectionRow>
                )}
            </PanelSection>

            <PanelSection title="悬浮层显示">
                <PanelSectionRow>
                    <SliderField
                        value={settings.fontScale}
                        max={3}
                        min={1}
                        step={0.1}
                        label="字体缩放倍率"
                        description="若译文字体过小可调大此倍率（外接大屏显示器时建议调高）"
                        showValue={true}
                        valueSuffix="x"
                        onChange={(value) => {
                            const rounded = Math.round(value * 10) / 10;
                            updateSetting('fontScale', rounded, '字体缩放');
                        }}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <SliderField
                        value={settings.groupingPower}
                        min={0.25}
                        max={1.0}
                        step={0.25}
                        notchCount={4}
                        notchTicksVisible={true}
                        label="文本块合并强度"
                        description={
                            settings.groupingPower <= 0.25 ? "正常 - 保持独立文本框不合并" :
                            settings.groupingPower <= 0.5 ? "较强 - 合并相邻文本行" :
                            settings.groupingPower <= 0.75 ? "强 - 合并较大间距的段落" :
                            "极强 - 合并距离很远的文本块"
                        }
                        onChange={(value) => {
                            updateSetting('groupingPower', value, '文本合并强度');
                        }}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <DropdownItem
                        layout="below"
                        label="译文对齐方式"
                        description="设置译文悬浮框内文字的对齐方式"
                        rgOptions={translatedTextAlignmentOptions}
                        selectedOption={settings.translatedTextAlignment}
                        onChange={(option) => updateSetting('translatedTextAlignment', option.data, '译文对齐')}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <DropdownItem
                        key={fontDropdownKey}
                        layout="below"
                        label="译文字体"
                        description={fontDescription}
                        rgOptions={fontOptions}
                        selectedOption={settings.translatedTextFontFamily}
                        onMenuWillOpen={(showMenu) => {
                            preloadWebFonts();
                            showMenu();
                        }}
                        onChange={(option) => {
                            const fontName = option.data;
                            if (fontName && unavailableDyslexiaFonts.has(fontName)) {
                                setFontDropdownKey(k => k + 1);
                                return;
                            }
                            if (fontName && isRemoteFont(fontName)) {
                                const previousFont = settings.translatedTextFontFamily;
                                updateSetting('translatedTextFontFamily', fontName, '译文字体');
                                loadRemoteFont(fontName).then((ok) => {
                                    if (!ok) {
                                        updateSetting('translatedTextFontFamily', previousFont, '译文字体');
                                    }
                                });
                            } else {
                                updateSetting('translatedTextFontFamily', fontName, '译文字体');
                            }
                        }}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <DropdownItem
                        layout="below"
                        label="译文字体样式"
                        description="设置译文字体的粗细与斜体风格"
                        rgOptions={[
                            { label: <span>常规</span>, data: "normal" },
                            { label: <span style={{ fontWeight: 'bold' }}>粗体</span>, data: "bold" },
                            { label: <span style={{ fontStyle: 'italic' }}>斜体</span>, data: "italic" },
                            { label: <span style={{ fontWeight: 'bold', fontStyle: 'italic' }}>粗斜体</span>, data: "bolditalic" }
                        ]}
                        selectedOption={settings.translatedTextFontStyle}
                        renderButtonValue={() => fontStyleLabels[settings.translatedTextFontStyle] || '常规'}
                        onChange={(option) => updateSetting('translatedTextFontStyle', option.data, '字体样式')}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <ToggleField
                        checked={settings.hideIdenticalTranslations}
                        label="隐藏未变化的译文"
                        description="当译文与原文内容完全一致时不显示覆盖框"
                        onChange={(value) => {
                            updateSetting('hideIdenticalTranslations', value, '隐藏一致译文');
                        }}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <ToggleField
                        checked={settings.allowLabelGrowth}
                        label="允许译文框横向扩展"
                        description="当译文长度超出原文字框时自动向空白区域扩展宽度"
                        onChange={(value) => {
                            updateSetting('allowLabelGrowth', value, '译文框扩展');
                        }}
                    />
                </PanelSectionRow>
            </PanelSection>

            <PanelSection title="游戏行为">
                <PanelSectionRow>
                    <ToggleField
                        checked={settings.pauseGameOnOverlay}
                        label="翻译时自动暂停游戏"
                        description={<>显示译文悬浮层时挂起当前游戏进程，关闭悬浮层后自动恢复。<br /><br />注意：串流游戏（Moonlight、远程畅玩等）场景不适用</>}
                        onChange={(value) => {
                            updateSetting('pauseGameOnOverlay', value, '翻译时暂停游戏');
                        }}
                    />
                </PanelSectionRow>
            </PanelSection>

            <PanelSection title="其他设置">
                <PanelSectionRow>
                    <ToggleField
                        label="调试模式"
                        description="开启详细日志输出并显示手柄按键诊断面板"
                        checked={settings.debugMode}
                        onChange={(value) => updateSetting('debugMode', value, '调试模式')}
                    />
                </PanelSectionRow>

                {/* Show diagnostics when debug mode is on */}
                {settings.debugMode && inputDiagnostics && (
                    <PanelSectionRow>
                        <Field
                            focusable={true}
                            childrenContainerWidth="max"
                        >
                            <div className="dt-debug-panel" style={{
                                backgroundColor: 'rgba(0,0,0,0.4)',
                                padding: '12px',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontFamily: 'monospace',
                                border: '1px solid rgba(255,255,255,0.1)'
                            }}>
                                <div style={{ display: 'grid', gap: '3px' }}>
                                    <div>
                                        <span style={{ color: '#888' }}>状态:</span>{' '}
                                        {inputDiagnostics.enabled ?
                                            (inputDiagnostics.healthy ? '正常' : '异常') :
                                            '已停用'
                                        }
                                    </div>

                                    <div>
                                        <span style={{ color: '#888' }}>快捷键模式:</span>{' '}
                                        {getInputModeButtons(inputDiagnostics.inputMode)}
                                    </div>

                                    <div>
                                        <span style={{ color: '#888' }}>左触控板触发:</span>{' '}
                                        {inputDiagnostics.leftTouchpadTouched ? '是' : '否'}
                                    </div>

                                    <div>
                                        <span style={{ color: '#888' }}>当前按下按键:</span>{' '}
                                        {inputDiagnostics.currentButtons && inputDiagnostics.currentButtons.length > 0
                                            ? inputDiagnostics.currentButtons.join(', ')
                                            : '无'}
                                    </div>

                                    <div>
                                        <span style={{ color: '#888' }}>插件状态:</span>{' '}
                                        {!inputDiagnostics.inCooldown && !inputDiagnostics.waitingForRelease && !inputDiagnostics.overlayVisible ? '待命' : ''}
                                        {inputDiagnostics.inCooldown ? '冷却中 ' : ''}
                                        {inputDiagnostics.waitingForRelease ? '等待松手 ' : ''}
                                        {inputDiagnostics.overlayVisible ? '悬浮层显示中 ' : ''}
                                    </div>

                                    <div>
                                        <span style={{ color: '#888' }}>长按阈值:</span>{' '}
                                        触发:{inputDiagnostics.translateHoldTime}ms{' '}
                                        关闭:{inputDiagnostics.dismissHoldTime}ms
                                    </div>
                                </div>

                                {!inputDiagnostics.healthy && inputDiagnostics.enabled && (
                                    <div style={{
                                        color: '#ff6b6b',
                                        fontWeight: 'bold',
                                        marginTop: '8px',
                                        padding: '6px',
                                        backgroundColor: 'rgba(255, 107, 107, 0.1)',
                                        borderRadius: '4px',
                                        fontSize: '11px'
                                    }}>
                                        手柄输入监听异常，请尝试关闭并重新开启插件开关
                                    </div>
                                )}
                            </div>
                        </Field>
                    </PanelSectionRow>
                )}
            </PanelSection>
        </div>
    );
};
