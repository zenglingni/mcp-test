#!/usr/bin/env node
/**
 * @file index.ts
 * @desc Flomo MCP Server 入口
 * 通信方式：Stdio（标准输入输出JSON-RPC，MCP标准传输协议）
 * 加载优先级：命令行参数 > .env环境变量 > process.env
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,   // MCP 调用工具请求校验schema
  ListToolsRequestSchema,  // MCP 查询工具列表请求校验schema
} from "@modelcontextprotocol/sdk/types.js";
import dotenv from "dotenv";
import { FlomoClient } from "./flomo.js";

// 加载项目根目录下的 .env 文件
dotenv.config();

/**
 * 解析node启动时传入的命令行参数 --flomo_api_url=xxx
 * @returns 解析后的键值对对象
 */
function parseArgs() {
  const args: Record<string, string> = {};
  process.argv.slice(2).forEach((arg: string) => {
    if (arg.startsWith("--")) {
      const [key, value] = arg.slice(2).split("=");
      args[key] = value;
    }
  });
  return args;
}
const args = parseArgs();
// 优先级：命令行参数 高于 .env 里的配置
const apiUrl = args.flomo_api_url || process.env.FLOMO_API_URL || "";

// 实例化MCP Server
const server = new Server(
  {
    name: "flomo-mcp",      // MCP服务名称
    version: "0.1.0",       // 版本号
  },
  {
    capabilities: {
      tools: {}, // 声明本服务提供tools能力
    },
  }
);

/**
 * 注册 ListTools 处理器：客户端查询当前服务有哪些可用工具时触发
 * 返回工具清单、描述、入参JSON Schema，给AI客户端识别
 */
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "write_note",
        description: "Write note to flomo（调用真实flomo iwh webhook）",
        inputSchema: {
          type: "object",
          properties: {
            content: { type: "string", description: "Text content of the note" },
          },
          required: ["content"],
        },
      },
      {
        name: "search_note",
        description: "Search notes in flomo by keyword（本地内存模拟）",
        inputSchema: {
          type: "object",
          properties: {
            keyword: { type: "string", description: "Keyword to search" },
          },
          required: ["keyword"],
        },
      },
      {
        name: "read_note",
        description: "Read a specific note from flomo by its ID（本地内存模拟）",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "number", description: "The unique ID of the note" },
          },
          required: ["id"],
        },
      },
      {
        name: "delete_note",
        description: "Delete a note in flomo by its ID（本地内存模拟）",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "number", description: "The unique ID of the note" },
          },
          required: ["id"],
        },
      },
    ],
  };
});

/**
 * 注册 CallTool 处理器：客户端调用某个工具时进入这个分支
 */
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: toolArgs } = request.params;

  // 全局校验：IWH地址不能为空
  if (!apiUrl) {
    throw new Error("未配置 FLOMO_API_URL，请在项目根目录 .env 中填写");
  }
  // 初始化flomo业务实例
  const flomo = new FlomoClient({ apiUrl });

  try {
    switch (name) {
      case "write_note": {
        const content = toolArgs?.content;
        if (typeof content !== "string" || !content) {
          throw new Error("Content is required");
        }
        const result = await flomo.writeNote({ content });
        // MCP标准返回格式：content数组，文本类型
        return {
          content: [{ type: "text", text: `Write success: ${JSON.stringify(result)}` }],
        };
      }
      case "search_note": {
        const keyword = toolArgs?.keyword;
        if (typeof keyword !== "string" || !keyword) {
          throw new Error("Keyword is required");
        }
        const result = await flomo.searchNote({ keyword });
        return {
          content: [
            {
              type: "text",
              text: `Found ${result.total} notes for "${result.keyword}":\n${JSON.stringify(result.data, null, 2)}`
            }
          ],
        };
      }
      case "read_note": {
        const id = Number(toolArgs?.id);
        if (isNaN(id)) throw new Error("ID must be a valid number");
        const note = await flomo.readNote({ id });
        return {
          content: [{ type: "text", text: `Note Details:\n${JSON.stringify(note, null, 2)}` }],
        };
      }
      case "delete_note": {
        const id = Number(toolArgs?.id);
        if (isNaN(id)) throw new Error("ID must be a valid number");
        const result = await flomo.deleteNote({ id });
        return {
          content: [{ type: "text", text: result.message }],
        };
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error: any) {
    /**
     * MCP规范：业务异常返回 isError:true
     * AI客户端识别这个标记，判定本次工具调用失败
     */
    return {
      content: [{ type: "text", text: `Execution failed: ${error.message}` }],
      isError: true,
    };
  }
});

/**
 * 服务启动入口：绑定Stdio传输通道，开始监听客户端消息
 */
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

// 全局捕获服务致命异常，打印后退出进程
main().catch((error) => {
  console.error("Server error:", error);
  process.exit(1);
});
