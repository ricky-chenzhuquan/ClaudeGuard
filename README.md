# Claude 防封助手 · ClaudeGuard

> 一键清理 Claude 使用痕迹 · 环境检测 · 防封保护

[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-4a4a4a)](#平台支持)
[![Electron](https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3-42b883?logo=vuejs&logoColor=white)](https://vuejs.org/)
[![Element Plus](https://img.shields.io/badge/UI-Element%20Plus-409EFF)](https://element-plus.org/)
[![License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

很多封号根源来自本地残留痕迹、指纹、时区 DNS 泄露。**Claude 防封助手**是一款跨平台桌面工具（Electron + Vue 3 + Element Plus），帮助你在本机完成环境风险自查、Claude 痕迹精细化清理与防泄露浏览器保护。

> [!WARNING]
> **重要免责提示**：本工具仅做本地环境检测、痕迹清理，不保证 100% 避免账号封禁，账号封禁受平台策略、网络、使用行为多重因素影响，工具无法规避平台本身风控规则。仅供学习研究使用，请遵守平台用户协议。

## 界面预览

| 总览 · 一键体检 / 一键清理 | 环境检测 |
| --- | --- |
| ![总览](docs/screenshots/overview.png) | ![环境检测](docs/screenshots/detect.png) |
| **痕迹清理** | **防封保护** |
| ![痕迹清理](docs/screenshots/clean.png) | ![防封保护](docs/screenshots/protect.png) |
| **备份与日志** | |
| ![备份与日志](docs/screenshots/backup.png) | |

## 功能特性

### 🔍 环境检测

- **出口 IP 纯净度**：国家/地区、ISP、ASN、机房 / 代理 / 移动网络标记、是否属于 Claude 受限地区，给出 0–100 纯净度评分与改进建议
- **系统代理与 TUN**：系统代理 / PAC / 环境变量 / 虚拟网卡默认路由 / 常见代理客户端进程（Clash、FlClash、Mihomo、Surge、sing-box 等）
- **DNS 泄露检查**：列出全部 DNS 解析器并区分本机代理 DNS、国际公共 DNS、国内公共 DNS、路由器 / 运营商 DNS
- **时区与语言一致性**：系统时区、语言地区与出口 IP 所在地逐项比对，给出是否一致的结论与建议时区
- **WebRTC 泄露检测**：通过 STUN 实际收集 ICE 候选地址，与当前出口 IP 比对，识别绕过代理暴露的真实 IP
- **浏览器环境指纹**：UA、平台、语言、时区、屏幕、CPU / 内存、WebGL 渲染器、Canvas / Audio 哈希、已装字体
- **Claude Code 残留**：`~/.claude`、`~/.claude.json`、运行缓存、可执行文件、Claude 桌面端、IDE 扩展、npm 全局包、相关进程、Shell 历史与环境变量

### 🧹 精细化清理（清理前全部自动备份）

| 清理对象 | 说明 | 备份 |
| --- | --- | --- |
| 浏览器 Cookies | Chrome / Edge / Brave / Arc / Chromium，按 `claude.ai` `claude.com` `anthropic.com` `claudeusercontent.com` 等域名精确删除，保留其他站点 | ✅ |
| 浏览器 Local Storage | 纯 JS 解析 LevelDB，按来源（origin）精确移除，写入墓碑记录，其他站点数据不受影响 | ✅ |
| 浏览器 Session Storage | 含 Claude 会话数据时整库清除 | ✅ |
| 浏览器 IndexedDB | 按站点目录精确移除 | ✅ |
| 浏览器历史记录 | 仅删除 Claude 相关 URL 的访问记录 | ✅ |
| Service Worker 缓存 | 深度清理项，默认不勾选（清空该资料全部站点缓存） | ✅ |
| Safari（macOS） | `Cookies.binarycookies` 解析重写、站点数据目录、`History.db`（需要完全磁盘访问权限） | ✅ |
| 钥匙串 / 凭据管理器 | macOS 钥匙串（Claude Code 凭据、Claude Safe Storage 等）与 Windows 凭据管理器 | ❌ 凭据敏感，删除后需重新登录 |
| Claude Code / 桌面端 / IDE 扩展 | 数据目录、配置文件、运行缓存、可执行文件、桌面端数据与缓存、IDE 扩展 | ✅ 移动到备份目录 |
| 系统 DNS 缓存 | macOS 弹出管理员授权刷新系统缓存；Windows 执行 `ipconfig /flushdns` | — |

### 🛡 防封保护

- 用**独立资料目录**启动 Chrome / Edge / Brave（与日常浏览器完全隔离，不共享 Cookie 与指纹）
- `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`：屏蔽 WebRTC 非代理 UDP，STUN 无法绕过代理拿到真实 IP
- `--deny-permission-prompts`：自动拒绝定位、通知、摄像头等权限弹窗
- `--lang` / `--accept-lang`：固定英文语言
- `TZ` 时区自动适配出口 IP（macOS 生效；Windows 请保持系统时区与出口地区一致）
- 当前环境防护检查清单与使用习惯建议

### 💾 自动备份 · 一键恢复 · 日志导出

- 每次清理会生成带清单的备份会话，可在「备份与日志」中查看明细并**一键恢复**（恢复完成后自动销毁该备份以保护隐私）
- 运行日志本地 JSONL 记录，支持一键导出为文本；仅记录操作动作与结果，**不记录任何 Cookie、密钥、密码内容**

## 下载安装

从仓库 Releases 页面下载对应平台的安装包（或使用本地 `npm run dist:mac` / `npm run dist:win` 自行构建）：

| 文件 | 平台 | 说明 |
| --- | --- | --- |
| `ClaudeGuard-x.y.z-arm64.dmg` | macOS Apple Silicon（M 系列） | 拖入 Applications 即可 |
| `ClaudeGuard-x.y.z-x64.dmg` | macOS Intel | 拖入 Applications 即可 |
| `ClaudeGuard-x.y.z-x64.exe` | Windows x64 | NSIS 安装包 |
| `ClaudeGuard-x.y.z-arm64.exe` | Windows ARM64 | NSIS 安装包 |

> [!NOTE]
> macOS 构建为 ad-hoc 签名（未使用 Apple 开发者证书），首次打开若被 Gatekeeper 拦截，请右键点击应用图标 → 打开；或在终端执行 `xattr -dr com.apple.quarantine "/Applications/Claude 防封助手.app"`。
>
> Windows 交叉构建的安装包未写入 exe 图标 / 版本信息，在 Windows 上执行 `npm run dist:win` 重新打包即可写入应用图标。

## 平台支持

| 平台 | 架构 | 说明 |
| --- | --- | --- |
| macOS | Apple Silicon (arm64) / Intel (x64) | 全部功能可用（Safari 清理需授予完全磁盘访问权限；刷新 DNS 会弹出管理员授权） |
| Windows | x64 / arm64 | 全部功能可用（进程级时区覆盖仅 macOS 生效，Windows 请保持系统时区与出口地区一致） |

## 使用流程

1. **一键体检**：定位 IP、代理、DNS、时区、WebRTC、指纹与本地残留问题
2. **退出浏览器并清理**：在「痕迹清理」中一键清理或按需精细化勾选；清理前自动备份，误清理可在「备份与日志」中恢复
3. **防封保护登录**：在「防封保护」中启动受保护窗口（独立资料目录 + 屏蔽 WebRTC / 定位 + 时区语言自动适配），重新登录 Claude

## 技术架构

```
claude-guard/
├── electron/
│   ├── main.cjs                    # 主进程：窗口 + IPC 路由
│   ├── preload.cjs                 # contextBridge 暴露 window.api
│   └── core/
│       ├── util.cjs                # 跨平台命令 / 文件工具
│       ├── targets.cjs             # Claude / Anthropic 域名匹配规则
│       ├── backup.cjs              # 备份会话、清单、一键恢复
│       ├── logger.cjs              # JSONL 运行日志与导出
│       ├── protect.cjs             # 受保护浏览器启动、DNS 缓存刷新
│       ├── detect/
│       │   ├── ip.cjs              # 出口 IP 纯净度（ip-api / ipwho.is / ip.sb）
│       │   ├── system.cjs          # 系统代理 / TUN / DNS / 时区语言 / hosts
│       │   ├── browsers.cjs        # 浏览器与资料目录、痕迹命中检查
│       │   ├── claudecode.cjs      # Claude Code / 桌面端 / IDE 残留扫描与清理
│       │   └── index.cjs           # 汇总检测 + 时区语言一致性评估
│       └── clean/
│           ├── sqlite.cjs          # sql.js（wasm）读写 Cookies / History
│           ├── leveldb.cjs         # 纯 JS LevelDB 解析 + 墓碑写入
│           ├── storage.cjs         # Chromium 系 / Safari 清理编排
│           ├── safari.cjs          # binarycookies 解析与重写、站点数据定位
│           └── keychain.cjs        # macOS 钥匙串 / Windows 凭据管理器
├── src/
│   ├── App.vue                     # 侧边栏 + 页面切换
│   ├── store.js                    # 全局状态、风险评分、一键清理
│   ├── styles.css                  # 统一皮肤（Element Plus 主题变量覆盖）
│   ├── utils/fingerprint.js        # 浏览器指纹 & WebRTC 探测（渲染进程）
│   └── views/                      # 总览 / 环境检测 / 痕迹清理 / 防封保护 / 备份与日志
├── scripts/
│   ├── e2e-test.cjs                # 端到端自测脚本
│   └── afterPack.cjs               # electron-builder 打包钩子（macOS ad-hoc 签名）
├── build/icon.png                  # 应用图标
├── docs/screenshots/               # README 界面截图
└── package.json                    # 含 electron-builder 打包配置
```

### 实现要点

- **Local Storage 精确清理**：`electron/core/clean/leveldb.cjs` 用纯 JS 解析 Chrome 的 `.ldb`（SSTable + Snappy）与 `.log`（WAL），找到属于 Claude / Anthropic 来源的全部 key，再以更大序号写入一批 `kTypeDeletion` 墓碑记录；Chrome 下次启动回放日志后旧数据即失效并被压缩回收，其他站点数据完全不受影响（已用真实 Chrome 无头启动验证可正常打开且目标数据被清除）。
- **SQLite 无原生依赖**：使用 `sql.js`（WebAssembly）读写 Cookies / History，只删除匹配域名的记录，保留其他站点。
- **跨平台**：全部清理逻辑基于 Node 内置模块 + 纯 wasm，不依赖任何原生编译模块，Windows / macOS（Intel & Apple Silicon）开箱即用。
- **Electron 安全**：`contextIsolation` 开启、`nodeIntegration` 关闭、严格 CSP；渲染进程只通过 `preload` 暴露的白名单 IPC 调用主进程。

## 本地开发

```bash
# 安装依赖
npm install

# 端到端自测（在临时目录副本上验证清理 / 备份 / 恢复，不触碰真实数据）
npm run test:e2e

# 直接运行（会先构建前端）
npm start
```

> 开发模式：`npm run dev` 启动 Vite dev server 后，另开终端执行 `VITE_DEV_SERVER_URL=http://localhost:5179 npm run electron`。

## 打包发布

```bash
npm run dist:mac     # macOS dmg + zip（arm64 与 x64）
npm run dist:win     # Windows nsis 安装包（x64 与 arm64）
npm run dist:dir     # 仅输出未打包目录，便于快速验证
```

- 产物输出在 `release/` 目录（已加入 `.gitignore`，不提交到仓库）
- macOS 打包通过 `scripts/afterPack.cjs` 自动做 ad-hoc 签名（Electron Builder 的 Apple Silicon 产物必须带有效签名）；如配置了 `CSC_LINK` / `CSC_NAME` 正式证书则跳过 ad-hoc
- 建议在对应系统上打包：Windows 包在 macOS 上交叉构建需加 `--config.win.signAndEditExecutable=false` 跳过 exe 图标 / 版本信息写入

## 常见问题（FAQ）

**Q：清理浏览器时提示「运行中」？**
请完全退出对应浏览器（macOS 注意 Dock 中是否仍有窗口、菜单栏是否常驻后台），否则数据库被占用会跳过该部分。

**Q：Safari 显示「无完全磁盘访问权限」？**
到 系统设置 → 隐私与安全性 → 完全磁盘访问权限 中授权本应用（或启动本应用的终端），然后重新扫描。

**Q：刷新 DNS 缓存弹出密码框？**
macOS 刷新系统 DNS 缓存需要管理员权限（`dscacheutil -flushcache; killall -HUP mDNSResponder`），由系统授权框确认，工具不会保存密码。

**Q：钥匙串凭据为什么不能恢复？**
凭据属于敏感数据，不做明文备份；删除后重新登录 Claude / Claude Code 即可。

**Q：WebRTC 显示泄露怎么办？**
使用「防封保护」中的受保护窗口登录，或在代理客户端中关闭 UDP 直连 / 开启 TUN 模式并启用 Fake-IP。

**Q：Windows 上时区没有自动适配？**
Chromium 的进程级时区覆盖（`TZ` 环境变量）仅 macOS / Linux 生效；Windows 请将系统时区设置为与出口 IP 所在地区一致。

## 隐私与安全

- 所有检测与清理均在本机完成，不上传任何本地数据；唯一的网络请求是访问公共 IP 查询接口（`ip-api.com` / `ipwho.is` / `api.ip.sb`）获取出口 IP 归属信息
- 日志仅记录本机操作动作与结果（如清理项数量、备份 ID），不记录 Cookie、密钥、密码或浏览历史内容
- 备份保存在本机应用数据目录的 `backups/` 下，恢复成功后自动删除对应备份

## 免责声明

本工具仅做本地环境检测、痕迹清理，不保证 100% 避免账号封禁，账号封禁受平台策略、网络、使用行为多重因素影响，工具无法规避平台本身风控规则。仅供学习研究使用，请遵守平台用户协议。因使用本工具产生的任何后果由使用者自行承担。

## License

[MIT](LICENSE)