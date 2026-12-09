# Antigravity 哈基米主题与桌面宠物（macOS & Windows）

一套面向 **Google Antigravity** 的跨平台视觉主题与互动桌宠套件（零 `npm install` 依赖，支持 **macOS** 与 **Windows 10 / 11**）。

## 核心特性
- **4K 动态 / 2K 静态壁纸 + 三套磨砂玻璃质感**：支持 **晶曜（Crystal）/ 丝绒（Velvet）/ 极光（Aurora）** 质感切换、四档亮度与模糊调节、光标微光追踪、支持导入本地 MP4/MOV/WEBM/JPG/PNG/WEBP 壁纸。
- **侧边栏抽象几何视效**：内建 60fps 粒子与分形晶簇几何装饰，自适应主题色调并与光标交互。
- **哈基米互动桌宠（16 组 96 帧动画）**：
  - Web Worker 后台解码 `ImageBitmap` + 双缓冲无损溶解过渡（拖动、切动画零闪烁、零主线程掉帧）+ WebAudio 低延迟音效。
  - **拍一拍查 Token 套餐剩余额度**：轻点/拍一拍猫猫或点击底部闪电按钮，立即弹出磨砂进度胶囊显示当前模型、Antigravity 套餐剩余额度/刷新倒计时（访问 `Settings → Models` 自动采集）或自定义 Token 套餐 API 余额（Key 仅保存在本地 `prefs.json`，绝不上传）。
  - 6 分区触控反馈、头顶顺毛呼噜、星光逗猫棒、空闲自由漫步、36 个星海彩蛋、专注番茄钟、养成衣橱与 AI 任务状态实时联动。
- **跨平台无缝架构**：
  - **macOS**：原生 `AppKit / WKWebView` 透明悬浮桌宠窗口（125Hz 原生拖拽与透明点击穿透）。
  - **Windows / Linux**：零依赖内嵌 GPU 合成悬浮层，完整支持拖拽、漫步、撞墙/晃晕彩蛋、快捷面板与原生文件选择器。

## 环境要求
- **Node.js 22+**（需使用内置 `fetch` 与 `WebSocket`）
- **Google Antigravity** 桌面端

## 快速开始

### Windows 10 / 11
1. 克隆或下载仓库到任意目录（推荐 `C:\Users\<用户名>\.agent-theme`）：
   ```powershell
   git clone https://github.com/hillarybeasley8876-dot/antigravity-hakimi-theme.git "$HOME\.agent-theme"
   ```
2. 进入 `gemini-loop` 目录，双击 **`start-windows.bat`** 一键启动后台服务并以主题模式启动 Antigravity。
3. （可选）右键 **`install-windows-autostart.ps1`** →「使用 PowerShell 运行」，安装开机无黑框静默自启并生成桌面主题快捷方式。
   - 更多说明见 [`gemini-loop/README-WINDOWS.md`](gemini-loop/README-WINDOWS.md)。

### macOS
1. 克隆到 `~/.agent-theme`：
   ```bash
   git clone https://github.com/hillarybeasley8876-dot/antigravity-hakimi-theme.git ~/.agent-theme
   ```
2. 启动后台主题服务与原生桌宠：
   ```bash
   node ~/.agent-theme/gemini-loop/loop-companion.mjs &
   /usr/bin/osascript -l JavaScript ~/.agent-theme/gemini-loop/floating-pet.js &
   ```
3. 以主题模式重启 Antigravity：
   ```bash
   ~/.agent-theme/gemini-loop/relaunch-antigravity-themed.sh
   ```

## 目录结构
```text
.agent-theme/
├── gemini-loop/
│   ├── loop-companion.mjs              # 跨平台本地资产服务、CDP 注入引擎与 Token 额度接口
│   ├── pet-window.html                 # 哈基米渲染引擎（Web Worker ImageBitmap + WebAudio + 面板）
│   ├── floating-pet.js                 # macOS 原生 AppKit/WKWebView 透明悬浮窗宿主
│   ├── relaunch-antigravity-themed.mjs # 跨平台 Antigravity CDP 主题模式启动器
│   ├── start-windows.bat / .ps1 / .vbs # Windows 一键启动与无黑框自启脚本
│   ├── sheets/                         # 16 组 WebP 动画雪碧图与 manifest.json
│   ├── sounds/                         # 7 个互动音效 WAV
│   └── plates/                         # 磨砂玻璃纹理与材质贴图
└── themes/custom/
    ├── bg.mp4                          # 4K 动态壁纸
    └── bg.jpg                          # 2K 静态壁纸
```
