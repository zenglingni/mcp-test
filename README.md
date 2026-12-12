# README.md
```markdown
# flomo-mcp
Flomo MCP Server，基于 MCP（Model Context Protocol）Stdio 传输实现，供 Claude Desktop / TRAE IDE 等支持MCP的AI客户端调用。

> ⚠️ 重要说明：Flomo 官方仅提供 IWH Webhook **单向写入能力**，没有开放读取、搜索、删除笔记的API。
> 本项目采用混合实现方案：
> - `write_note`：对接真实 Flomo IWH webhook，笔记直接写入你的 Flomo 账号
> - `search_note / read_note / delete_note`：本地内存 Mock 实现，用于协议调试、工具演示与回归测试，重启服务后Mock数据重置

## ✨ 功能清单
| 工具名 | 能力 | 实现方式 |
|--------|------|----------|
| write_note | 向Flomo新增笔记，支持标签 | 真实 IWH Webhook |
| search_note | 根据关键词检索笔记 | 内存Mock |
| read_note | 根据ID查看单条笔记详情 | 内存Mock |
| delete_note | 根据ID删除笔记 | 内存Mock |

## 📦 技术栈
- TypeScript + ESM
- @modelcontextprotocol/sdk（MCP官方SDK）
- dotenv：从 `.env` 读取密钥配置，避免硬编码
- Stdio JSON-RPC 传输协议（MCP标准）

## 🚀 快速开始
### 1. 前置准备
1. 获取 Flomo IWH webhook 地址（Flomo设置 → 接入 →  incoming webhook）
2. 安装依赖
```bash
npm install
```

### 2. 配置环境变量
项目根目录新建 `.env`
```env
FLOMO_API_URL=https://flomoapp.com/iwh/你的IWH地址/
```
> `.env` 已经加入 `.gitignore`，不会把webhook密钥提交到git

### 3. 编译
```bash
rm -rf build && npm run build
```

### 4. 本地自动回归测试（内置测试客户端）
```bash
node build/client.js
```
执行后会自动拉起MCP服务、握手、遍历调用工具，输出结果，用于验证链路是否正常。

## 🧩 AI IDE 接入配置
### TRAE / Claude Desktop mcp.json 配置
> 注意：IDE环境**不会读取项目内的.env**，需要在env字段手动填写FLOMO_API_URL
```json
{
  "mcpServers": {
    "flomo-mcp": {
      "command": "node",
      "args": ["/绝对路径/flomo-mcp/build/index.js"],
      "env": {
        "FLOMO_API_URL": "https://flomoapp.com/iwh/你的IWH地址/"
      }
    }
  }
}
```
把路径替换成你本机仓库的真实绝对路径。

## 🧪 单独验证IWH接口（脱离MCP）
```bash
curl -X POST https://flomoapp.com/iwh/你的IWH地址/ \
-H "Content-Type:application/json" \
-d '{"content":"curl直接测试写入 #test"}'
```
返回 `code:0` 代表webhook本身可用；curl不通则是地址/网络问题，和MCP代码无关。

## 📁 目录结构
```
flomo-mcp/
├── src/
│   ├── flomo.ts      # Flomo业务封装，真实写入+内存mock
│   ├── index.ts      # MCP Server主入口，注册工具、处理调用
│   └── client.ts     # MCP测试客户端，自动回归脚本
├── .env              # 环境密钥（git忽略）
├── .gitignore
├── package.json
└── tsconfig.json
```

## 📌 约束与限制
1. Flomo IWH 有每日写入额度限制（PRO会员100条/天）
2. Mock的数据只存在服务内存，进程退出就丢失，无法同步你历史Flomo笔记
3. 仅支持写入，无法拉取账号存量笔记，受限于Flomo官方接口能力

## 📝 项目亮点（简历可用）
- 基于MCP Stdio协议开发独立工具服务，实现AI Agent与外部应用的能力扩展
- 配置分离：使用dotenv管理密钥，支持命令行参数 > env > .env 优先级覆盖
- 构建配套MCP测试客户端，自动完成握手、工具调用回归验证，便于CI接入
- 混合模式设计：真实第三方webhook对接 + mock隔离，方便调试演示，不受上游接口限制
```
