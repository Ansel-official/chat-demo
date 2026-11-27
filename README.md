# chat-demo

English | [简体中文](README.zh-CN.md)

A static chat demo powered by the DeepSeek API. No application backend is required: the browser connects directly to the configured API service.

You can [try the app online](https://deepseek-ai.github.io/chat-demo/) or download the archive from [Releases](https://github.com/deepseek-ai/deepseek-chat-demo/releases), extract it, and double-click `index.html` to use it locally without installation or a build. Enter your API key in Settings before your first chat.

## Local enhancements in this fork

The upstream project is a purely static page: the browser talks straight to `https://api.deepseek.com`, you bring your own API key, and there is no memory across conversations. This fork keeps the UI and interactions identical and adds two things.

### 1. Local compatibility gateway (`server/chat-gateway.mjs`)

The frontend still speaks only the Anthropic Messages protocol (`/anthropic/v1/messages`, `/anthropic/v1/files`, `/v1/tools/*`). Requests go to `http://127.0.0.1:8809` first, and the gateway picks the upstream:

| Mode | When | Capabilities |
| --- | --- | --- |
| `native` | A DeepSeek API key is configured | Everything: web search, link reading, images/documents, speech |
| `bridge` | No key | Forwards to a local OpenAI-compatible gateway; chat and images work, search/documents/speech do not |

The key lives in `server/deepseek.key` (git-ignored) or in the `DEEPSEEK_API_KEY` environment variable. A key entered in the app's settings that looks like `sk-…` takes precedence, so you can bill against your own account.

### 2. Memory

Long-term memory shared across conversations, stored in a separate IndexedDB database (`chat-demo-memory`) so it never touches your chat data.

- **Injection**: before each request, memories are ranked against the current question and the most relevant ones are appended to `system`. With memory disabled or empty, requests are byte-identical to upstream.
- **Auto extraction**: after each reply, a small background request decides whether the turn revealed stable facts about the user (identity, preferences, standing rules) and stores only those — task details are skipped.
- **Management**: the "Memory" entry in the sidebar lets you toggle, search, add, edit, disable, and clear memories.

## Getting started

Install Node.js 22.12+ and pnpm, then run:

```sh
git clone https://github.com/deepseek-ai/chat-demo.git
cd chat-demo
pnpm install
pnpm start
```

`pnpm start` launches the gateway (8809) and the dev server (8090) together and opens the browser when ready.

You can also start them separately:

```sh
pnpm gateway   # local compatibility gateway
pnpm dev       # dev server, then open http://localhost:8090
```

To build the static site:

```sh
pnpm build
```

The output is written to `dist/`. Deploy it to a static web server or open `dist/index.html` directly. Opening the file directly requires browser support for storage on `file://` pages and an API service that permits their cross-origin requests.

To check the gateway end to end:

```sh
node server/smoke-test.mjs            # basic chat
node server/smoke-test.mjs --search   # with web search
```

## Features

- **Model and reasoning effort**: switch between `V4.1 Flash` and `V4 Pro` at the bottom of the composer and drag the slider to pick the effort (off / low / high / max). Each reply records the settings used, and regenerate or continue reuses them.
- Multiple conversations with automatic titles, renaming, and deletion; edit prompts, regenerate replies, and switch between message branches.
- Streaming replies, deep thinking, smart search, link reading, and source citations; stop generation or continue eligible replies.
- Upload, paste, or drag and drop attachments; use voice input and read replies aloud. A live audio spectrum appears in the first row of the input area while recording on mobile.
- Markdown, syntax highlighting, KaTeX math, and Mermaid diagrams.
- Simplified Chinese and English, light and dark themes, mobile layouts, location settings, and chat history import and export.
- **Long-term memory**: remembers your identity, preferences, and standing rules across conversations, maintained manually or extracted automatically.

### How the two models differ

The API restricts `deepseek-v4-pro`, so the app trims the request per model:

| Capability | V4.1 Flash | V4 Pro |
| --- | --- | --- |
| Image input | ✅ | ❌ |
| Web search / link reading | ✅ | ❌ |
| Auto title | ✅ | ❌ (falls back to the first question) |
| `latest_reminder` | ✅ | ❌ |
| Effort levels | low / high / max | low / high / max |

With V4 Pro selected, the search toggle becomes disabled and image attachments are rejected with a prompt to switch models.

## Data and storage

Your API key and settings are stored in the browser's localStorage. Conversations and original attachments are stored in IndexedDB. Local data is isolated by browser profile and site origin. Sending messages, uploading attachments, and using speech features sends the relevant content to the configured API service.

History import and export in Settings use ZIP archives. After confirmation and successful validation, importing replaces all local conversations and attachments. Exports include conversations and locally available original images, but exclude API keys, settings, and original non-image attachments. See the [history import/export documentation (Chinese)](src/services/chat/history/README.md) for the archive format and preservation details.

Settings → Data → Delete all chats clears all local conversations, original attachments, and unsent drafts after confirmation. It stops ongoing replies and returns to a new chat. Your API key and settings are preserved; files already uploaded to the API service are not deleted.

## Development

| Command        | Description                         |
| -------------- | ----------------------------------- |
| `pnpm start`   | Gateway + dev server, then open it  |
| `pnpm gateway` | Start only the local gateway (8809) |
| `pnpm dev`     | Start the development server        |
| `pnpm build`   | Build into `dist/`                  |
| `pnpm type`    | Run TypeScript type checks          |
| `pnpm lint`    | Lint with oxlint                    |
| `pnpm format`  | Format with oxfmt                   |

[rspack.config.ts](rspack.config.ts) points at the local gateway (`http://127.0.0.1:8809`) by default; set `CHAT_API_ORIGIN` to build against another origin, or use `createConfig({ apiOrigin, devServer })` to customize the API origin and development server proxy.

Chat uses `deepseek-flash` by default through Anthropic-compatible Messages / Files APIs. Speech features use ASR / TTS endpoints. Requests include extensions for search, link reading, titles, and `latest_reminder`, so the configured service must support the corresponding capabilities. Supported attachment formats are determined by server-side validation.

```text
server/                Local compatibility gateway (Anthropic ⇄ OpenAI, attachments, smoke test)
scripts/               Cross-platform build and one-command start
src/
  app/                 Application layout, themes, and global styles
  components/          Chat, settings, memory, Markdown, and other UI components
  i18n/                English and Chinese translations
  services/
    api/               API requests, SSE, and protocol types
    chat/              Conversations, message branches, storage, and history import/export
    memory/            Memory: storage, retrieval and injection, auto extraction
    markdown/          Markdown parsing, syntax highlighting, and diagrams
    speech/            Audio recording and read-aloud playback
  utils/               Shared utilities
```

## License

[MIT](LICENSE). The build copies the license to `dist/LICENSE`; include it when distributing the app. Third-party dependencies are subject to their own licenses.
