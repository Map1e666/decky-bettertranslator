# Decky BetterTranslator

面向 **SteamOS / Steam Deck（Gamescope 游戏模式）** 的实时游戏画面翻译插件，全面中文化并新增国内主流翻译与大模型引擎支持，无缝适用于 Steam 原生游戏与**非 Steam 导入（Proton 运行）的游戏**。

> **上游原库引用与开源协议声明**
> - 本项目基于开源项目 **[cat-in-a-box/Decky-Translator](https://github.com/cat-in-a-box/Decky-Translator)**（`v0.9.1`，[GNU GPLv3](LICENSE)）进行二次开发与中文化增强，底层 Gamescope 抓帧、手柄 `hidraw/evdev` 监听、Chrome Screen AI / RapidOCR / NLLB-200 离线框架与悬浮层核心架构均源自上游原库。
> - 本项目延续 **GNU GPLv3** 开源协议分发（详见 [LICENSE](LICENSE) 与 [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES)）。
> - 若使用本地离线翻译模型（NLLB-200 1.3B），其权重由 Meta 基于 **CC-BY-NC 4.0（仅限非商用）** 协议按需从 Hugging Face 下载。

---

## 一、相对原库的核心增强

1. **全界面简体中文化 + SteamOS 中文字体优化**
   - 主面板、语言与引擎设置、快捷键与悬浮层控制、缓存管理弹窗、报错提示全量简体中文适配。
   - 预设并自动探测 SteamOS 常见中文字体（`Noto Sans CJK SC`、`WenQuanYi Micro Hei` 等），默认目标翻译语言设为简体中文（`zh-CN`）。
2. **新增国内直连翻译开放平台与 OpenAI 兼容接口**
   - **OpenAI 兼容大模型翻译**：内置 DeepSeek、通义千问、硅基流动、局域网 Ollama 一键预设，支持批量 JSON 翻译与超长/错行自动降级逐条翻译，局域网内网端点支持免 API Key。
   - **OpenAI 兼容视觉（一步识图+翻译）**：支持通义千问 `Qwen2.5-VL`、硅基流动视觉模型、GPT-4o、本地 Ollama 视觉模型等，单次请求完成文字定位与语境翻译。
   - **腾讯云机器翻译（TMT API 3.0）**：纯标准库实现 `TC3-HMAC-SHA256` 签名，采用标准 `TextTranslate` 接口（规避计划退市的 `TextTranslateBatch`），支持换行合批与自动退避重试。
   - **百度翻译开放平台**：严格按 `appid + q + salt + secret` 计算 MD5 签名，内置换行合批（突破免费标准版 1 QPS 限制）与 `54003` 自动退避重试。
3. **跨平台本机打包脚本与 CI 测试**
   - 新增 [scripts/package_steamos_zip.py](scripts/package_steamos_zip.py)，支持在 Windows / macOS / Linux 本机直接打包可安装的 SteamOS ZIP 包（含轻量包与 SHA256 校验内嵌依赖的纯离线包）。
   - GitHub Actions 工作流自动执行后端单元测试并生成 `Decky BetterTranslator.zip` 构建产物。

---

## 二、混合可切换引擎组合推荐

| 使用场景 | 文字识别 (OCR) | 文本翻译 | 特点 |
| :--- | :--- | :--- | :--- |
| **国内日常游戏首选（低延迟）** | 本地 `RapidOCR` | `腾讯云翻译` / `百度翻译` | 识图零网络耗时，译文国内直连毫秒级返回 |
| **剧情 RPG / 复杂文本首选** | 本地 `RapidOCR` | `OpenAI 兼容大模型`（DeepSeek / 通义千问） | 结合语境批量翻译，人称与术语更自然 |
| **艺术字体 / 复杂 UI 一步到位** | `OpenAI 兼容视觉`（Qwen-VL） | 自动由视觉模型一步完成 | 无需拆步，直接定位并翻译特殊字体 |
| **纯离线无网外出游玩** | 本地 `RapidOCR` | 本地 `NLLB-200 1.3B` | 完全断网可用（注意需先在联网时下载模型） |

---

## 三、第三方 API 申请与配置说明

插件支持在 Steam Deck UI 中直接填写密钥（保存于 Decky 设置目录并自动做日志脱敏），也支持通过环境变量配置（仅当界面未保存对应密钥时生效）：

### 1. OpenAI 兼容接口（文本翻译 / 视觉识图）
在插件「文字识别 / 文本翻译」页点击对应引擎右侧的 **齿轮按钮**，可一键填充以下常见服务商模板：
- **DeepSeek**：Base URL `https://api.deepseek.com/v1`，模型 `deepseek-chat`
- **阿里云百炼（通义千问 / Qwen-VL）**：Base URL `https://dashscope.aliyuncs.com/compatible-mode/v1`，文本模型 `qwen-plus` / 视觉模型 `qwen2.5-vl-7b-instruct`
- **硅基流动（SiliconFlow）**：Base URL `https://api.siliconflow.cn/v1`，模型 `Qwen/Qwen2.5-7B-Instruct` 或 `Qwen/Qwen2.5-VL-7B-Instruct`
- **局域网 Ollama / vLLM**：填写 `http://192.168.x.x:11434/v1`（本机或局域网内网地址允许**不填 API Key**）

对应环境变量：`OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_MODEL`、`OPENAI_VISION_API_KEY`、`OPENAI_VISION_BASE_URL`、`OPENAI_VISION_MODEL`。

### 2. 腾讯云机器翻译 (TMT API 3.0)
1. 登录腾讯云控制台，开通 **机器翻译（TMT）** 服务（每月含免费字符额度）。
2. 前往「访问管理 → API 密钥管理」创建 `SecretId` 与 `SecretKey`。
3. 在插件中点击腾讯云右侧 **钥匙按钮**，填入 `SecretId`、`SecretKey` 并选择就近地域（如 `ap-guangzhou`）。

对应环境变量：`TENCENT_SECRET_ID`、`TENCENT_SECRET_KEY`、`TENCENT_REGION`。

### 3. 百度翻译开放平台
1. 登录 [百度翻译开放平台](https://fanyi-api.baidu.com/)，开通 **通用文本翻译** 服务。
2. 在管理控制台获取 `APP ID` 与 `密钥`。
3. **重要提示**：掌机 Wi-Fi IP 会动态变化，建议在百度控制台「开发者信息」中将**服务器 IP 地址留空**，避免触发 `58000` IP 校验错误。
4. 在插件中点击百度翻译右侧 **钥匙按钮** 填入 `APP ID` 与密钥即可。

对应环境变量：`BAIDU_APP_ID`、`BAIDU_SECRET_KEY`。

---

## 四、本地构建与 SteamOS 安装指南

### 方式一：本机打包 ZIP（无需 Docker / WSL）

前提环境：Node.js 20+、pnpm、Python 3.11+。

```bash
# 1. 安装前端依赖并构建 dist/index.js
pnpm install --frozen-lockfile
pnpm run build

# 2. 运行单元测试验证后端逻辑
python -m unittest discover -s tests -v

# 3. 打包 SteamOS 插件 ZIP
# 选项 A（轻量包，安装时由 Decky 根据 package.json 自动拉取 Linux 运行时）
python scripts/package_steamos_zip.py --lite

# 选项 B（纯离线完整包：自动下载并内嵌上游已校验的 Linux Python 运行时与依赖）
python scripts/package_steamos_zip.py --bundle-deps
```

产物位于 `out/` 目录：
- `out/Decky-BetterTranslator-lite.zip`
- `out/Decky-BetterTranslator-standalone.zip`

### 方式二：GitHub Actions 自动构建

本仓库 [`.github/workflows/build.yml`](.github/workflows/build.yml) 会在每次推送至 `main` 时自动在 Ubuntu runner 上运行前端构建、Python 单元测试、依赖精简打包并输出 `decky-bettertranslator-plugin` 与 `plugin-dependencies` 产物（通过 `workflow_dispatch` 填写 `release_version` 可发布 GitHub Release）。

### 安装到 Steam Deck（强烈推荐离线完整包）
1. 确保 Steam Deck 已安装 **[Decky Loader](https://github.com/SteamDeckHomebrew/decky-loader)**。
2. 前往本仓库 [Releases](https://github.com/Map1e666/decky-bettertranslator/releases) 页面下载安装包：
   - **国内网络强烈推荐：`Decky.BetterTranslator.Offline.zip`**（约 187MB，已内置 Linux 运行时且清空了 `remote_binary`，安装全程**零联网请求**，彻底避免卡 95% / 下载失败）。
   - 若设备有稳定外网/透明代理，也可选用 `Decky.BetterTranslator.zip`（约 2.6MB，安装时由 Decky 在线拉取 `plugin-dependencies.tar.gz`）。
3. 将下载好的 `.zip` 传输到 Steam Deck（如 `/home/deck/Downloads/`）。
4. 在游戏模式下按 `...` 键打开快捷菜单 → 进入 **Decky** 标签页 → 点击右上角 **齿轮图标** → 开启 **开发者模式（Developer Mode）**。
5. 进入 **开发者（Developer）** 标签页 → 选择 **从 ZIP 文件安装插件（Install Plugin from ZIP file）** → 选中 `Decky.BetterTranslator.Offline.zip` 确认安装。

#### 安装排错 / 桌面模式手动安装兜底
如果 Decky UI 安装仍无响应或提示报错，可切换至 **Desktop Mode（桌面模式）** 打开 Konsole 终端直接手动部署并查看日志：
```bash
# 1. 直接将离线包解压到 Decky 插件目录
unzip -o ~/Downloads/Decky.BetterTranslator.Offline.zip -d ~/homebrew/plugins/

# 2. 重启 Decky Loader 服务（输入你的 sudo 密码）
sudo systemctl restart plugin_loader

# 3. 如需排查报错，查看 Decky 加载日志
journalctl -u plugin_loader -n 100 --no-pager
```

---

## 五、游戏模式快速上手（含非 Steam 游戏）

1. 在「语言设置」中选择**游戏原文语言**（建议“自动检测”）和**翻译目标语言**（默认“简体中文”）。
2. 在「文字识别」与「文本翻译」中选好引擎并完成密钥配置或离线模型下载。
3. 启动任意 Steam 游戏或**通过「添加非 Steam 游戏」导入的 Proton 游戏**。
4. 长按设定的手柄快捷键（默认 `L5` 约 1 秒，可在「快捷键控制」页改为 `L4`、`R4`、`R5`、`L3`、`R3` 或组合键）触发识别与覆盖翻译；阅读完毕后再次长按即可关闭译文悬浮层。

---

## 六、上游原库引用与致谢

- 原项目：**[cat-in-a-box/Decky-Translator](https://github.com/cat-in-a-box/Decky-Translator)**（核心抓帧、覆盖层渲染、按键监听与离线模型管理框架）
- 插件框架：[SteamDeckHomebrew/decky-loader](https://github.com/SteamDeckHomebrew/decky-loader)
- 离线 OCR / 翻译组件：[RapidOCR](https://github.com/RapidAI/RapidOCR)、[Chromium Screen AI](https://source.chromium.org/chromium/chromium/src/+/main:services/screen_ai/)、[Meta NLLB-200](https://huggingface.co/facebook/nllb-200-distilled-1.3B)、[OpenNMT/CTranslate2](https://github.com/OpenNMT/CTranslate2)
