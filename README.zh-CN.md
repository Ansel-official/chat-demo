# chat-demo

[English](README.md) | 简体中文

基于 DeepSeek API 的静态聊天示例。无需应用后端，浏览器直接请求配置的 API 服务。

点击 [在线体验](https://deepseek-ai.github.io/chat-demo/) 即可使用，也可以前往 [Releases](https://github.com/deepseek-ai/deepseek-chat-demo/releases) 下载压缩包，解压后双击 `index.html` 在本地使用，无需安装或构建。首次使用时，请在设置中填写 API Key。

## 本地增强版（本仓库改动）

原版是纯静态页面：浏览器直连 `https://api.deepseek.com`，需要自己准备 API Key，且没有跨会话记忆。
本仓库在原版基础上加了两样东西，其余交互与视觉保持原样。

### 1. 本地兼容网关 `server/chat-gateway.mjs`

前端仍然只说 Anthropic Messages 协议（`/anthropic/v1/messages`、`/anthropic/v1/files`、`/v1/tools/*`），
请求先到 `http://127.0.0.1:8809`，由网关决定上游：

| 模式 | 触发条件 | 能力 |
| --- | --- | --- |
| `native` | 配置了 DeepSeek API Key | 全功能：联网搜索、读链接、图片/文档、语音 |
| `bridge` | 没有 Key | 转发到本机 OpenAI 兼容网关，聊天与图片可用；搜索/文档/语音不可用 |

Key 放在 `server/deepseek.key`（已在 `.gitignore` 中，不会进版本库），也可以设 `DEEPSEEK_API_KEY` 环境变量。
应用设置里填的 Key 如果形如 `sk-…`，网关会优先用它，方便换用自己账号的额度。

网关的其它作用：

- 绕开浏览器对 `file://` 页面的跨域与存储限制，`dist/index.html` 也能正常用；
- 会话里的附件由网关落盘保存，重启后历史附件仍可引用。

### 2. 记忆库

跨会话的长期记忆，存在独立的 IndexedDB（`chat-demo-memory`），与会话数据互不影响。

- **注入**：每次请求前，按当前提问与已有记忆做关键词相关度打分，挑出最相关的若干条拼进 `system`；
  记忆库关闭或没有记忆时，请求内容与原生 demo 完全一致。
- **自动提取**：每轮回复结束后后台再发一次小请求，判断这一轮是否出现了关于用户的稳定信息
  （身份、偏好、长期约定），只把这类内容入库，任务细节不记。
- **管理**：侧边栏「记忆库」可以开关、搜索、增删改、清空，手动添加支持 `Ctrl / ⌘ + Enter`。
- **去重**：按去掉空白与标点后的文本比对，重复内容不会入库。

## 运行

准备 Node.js 22.12+ 和 pnpm：

```sh
git clone https://github.com/deepseek-ai/chat-demo.git
cd chat-demo
pnpm install
pnpm start
```

`pnpm start` 会同时拉起网关（8809）与前端开发服务器（8090），就绪后自动打开浏览器。

也可以分开启动：

```sh
pnpm gateway   # 本地兼容网关
pnpm dev       # 前端开发服务器，打开 http://localhost:8090
```

生成静态产物：

```sh
pnpm build
```

产物位于 `dist/`，可部署到静态服务器，也可直接打开 `dist/index.html`。直接打开时，浏览器和 API 服务需允许 `file://` 页面的存储与跨域请求。

自检网关是否通畅：

```sh
node server/smoke-test.mjs            # 基本对话
node server/smoke-test.mjs --search   # 带联网搜索
```

## 功能

- **模型与推理强度**：输入框底部可切换 `V4.1 Flash` / `V4 Pro`，滑条调节推理强度（关闭 / 低 / 高 / 最高），每个回答按发送时的选择记录，重新生成与续写沿用原设置。
- 多会话、自动标题、重命名与删除；编辑提问、重新生成和切换消息分支。
- 流式回答、深度思考、智能搜索、链接阅读与来源引用；支持停止和符合条件的继续生成。
- 附件上传、粘贴与拖拽，语音输入和回复朗读；移动端录音时输入框首行显示实时频谱。
- Markdown、代码高亮、KaTeX 公式和 Mermaid 图表。
- 简体中文与英文、浅色与深色主题、移动端布局、位置设置、历史导入导出。
- **长期记忆库**：跨会话记住你的身份、偏好与约定，可手动维护或自动提取。

### 两个模型的差别

服务端对 `deepseek-v4-pro` 有限制，应用会按模型自动收口请求：

| 能力 | V4.1 Flash | V4 Pro |
| --- | --- | --- |
| 图片输入 | ✅ | ❌ |
| 联网搜索 / 读链接 | ✅ | ❌ |
| 自动标题 | ✅ | ❌（改用首条提问兜底） |
| `latest_reminder` | ✅ | ❌ |
| 推理档位 | 低 / 高 / 最高 | 低 / 高 / 最高 |

选中 V4 Pro 时，搜索开关会自动变成不可用状态，图片附件会被拦下并提示切换模型。

## 数据

API Key 和设置保存在浏览器 localStorage，会话及附件原件保存在 IndexedDB，本地数据按浏览器用户配置和站点源（origin）隔离。发送对话、上传附件和使用语音功能时，相应内容会提交给配置的 API 服务。

设置中的历史导入导出使用 ZIP 格式。导入会在确认并校验成功后替换全部本地会话和附件；导出包含会话与本地可用的图片原件，不包含 API Key、设置或非图片附件原件。格式与保留范围见[历史导入导出](src/services/chat/history/README.md)。

设置 → 数据管理 → 删除所有对话，会在确认后清空全部本地会话、附件原件和未发送的草稿，停止正在生成的回复并回到新对话。API Key 和其他设置保留，已上传到 API 服务的文件不受影响。

## 开发

| 命令          | 用途                |
| ------------- | ------------------- |
| `pnpm dev`    | 启动开发服务器      |
| `pnpm build`  | 构建到 `dist/`      |
| `pnpm type`   | TypeScript 类型检查 |
| `pnpm lint`   | oxlint 检查         |
| `pnpm format` | oxfmt 格式化        |

[rspack.config.ts](rspack.config.ts) 默认连接 `https://api.deepseek.com`。`createConfig({ apiOrigin, devServer })` 支持自定义 API 地址和开发服务器代理。

聊天默认使用 `deepseek-flash`，通过 Anthropic 兼容的 Messages / Files API 通信；语音使用 ASR / TTS 接口。请求使用搜索、链接阅读、标题和 `latest_reminder` 等扩展，接入服务需支持相应能力。附件实际支持的格式以服务端校验为准。

```text
server/                本地兼容网关（Anthropic ⇄ OpenAI 互转、附件、自检脚本）
scripts/               跨平台构建与一键启动
src/
  app/                 应用布局、主题与全局样式
  components/          聊天、设置、记忆库、Markdown 等界面组件
  i18n/                中英文文案
  services/
    api/               API 请求、SSE 与协议类型
    chat/              会话、消息分支、本地存储与历史导入导出
    memory/            记忆库：存储、检索注入、自动提取
    markdown/          Markdown 解析、代码高亮与图表
    speech/            录音与朗读
  utils/               通用工具
```

## 许可证

[MIT](LICENSE)。构建会将许可证复制到 `dist/LICENSE`，分发时请一并保留；第三方依赖遵循各自的许可证。
