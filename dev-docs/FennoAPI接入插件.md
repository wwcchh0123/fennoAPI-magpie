# FennoAPI 接入插件

服务商 ID 为 `fennoapi`。用户安装和登录步骤见[插件说明](../README.md)。源码目录可以直接加载，从仓库根目录执行以下命令。

```sh
magpie plugin add .
magpie plugin login fennoapi
magpie provider models fennoapi
```

独立 CLI 进程首次登录后可能仍然读取空的模型缓存，最后一条命令主动刷新并列出模型。

## 宿主入口

- Magpie 读取 `package.json` 的 `main`，加载 `index.mjs`。登录时以密码框接收密钥，访问 `GET /v1/models` 验证密钥并检查是否有对话模型。成功后由 Magpie 保存密钥和服务地址，刷新时按当前账号查询。临时错误交给 Magpie 保留该账号上次成功的列表，401 或 `API_KEY_EXPIRED` 标记为需要重新登录。
- OpenCode 1.x 加载 `index.mjs`。自定义服务商在模型发现钩子之后注册，因此在 `config` 阶段使用 `FENNO_API_KEY` 读取模型，并保留用户已有的同名服务商配置。
- OpenCode 2.x 从包目录读取 `exports["."]`，加载 `opencode2.mjs`。注册 API Key 和环境变量两种连接，初次发现完成后再返回。切换连接时刷新绑定当前连接的清单，推理使用宿主内置的协议实现。

## 网关接口

默认服务地址为 `https://api.fenno.ai`。联调可在启动宿主前设置 `FENNO_BASE_URL`，接受 HTTPS 根地址和本地回环 HTTP 地址，兼容末尾的 `/v1`。Magpie 登录信息绑定登录时的服务地址，换地址需重新登录。

模型发现使用普通 `GET /v1/models` 的 `data[].id` 和 `display_name`，保留厂商前缀和分组别名。列表过滤专用媒体、向量、重排及 System One 模型。网关返回的 `context_window` 和 `max_output_tokens` 优先，缺省时使用模型家族预设。协议依据模型 ID 推断，新增命名规则在 `src/models.mjs` 集中维护。

| 模型 | 请求路径 | 认证方式 |
| --- | --- | --- |
| GPT、o 系列、Codex、Grok | `/v1/responses` | Bearer |
| Claude | `/v1/messages` | `x-api-key` |
| Gemini | `/v1beta/models/…` | `x-goog-api-key` |
| DeepSeek、GPT-OSS、其他自定义别名 | `/v1/chat/completions` | Bearer |

Magpie 和 OpenCode 1.x 的请求通过 `src/api.mjs` 校验目标地址，按协议设置当前账号的认证头，保留请求体和响应流。插件直接使用现有推理入口。

Magpie 用量卡片通过 `GET /v1/usage` 读取数据。钱包采用 `balance`，密钥限额采用 `quota` 和 `rate_limits`，订阅采用 `subscription` 中已配置的日、周、月限额和到期时间。`remaining = -1` 表示订阅无限额，零余额仍显示。

## 验证与打包

在插件目录用 Node.js 22 执行以下命令。运行时依赖由宿主提供。

```sh
npm test
npm pack --dry-run
```

运行 `npm pack` 生成可分发包。将包中的 `package/` 解压并命名为 `fennoapi-magpie/` 即可按用户说明本地安装。使用测试服务验证时，通过 `magpie provider test fennoapi` 发起推理，再用 `magpie quota` 检查用量。真实服务会按所选模型计费。
