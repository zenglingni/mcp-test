#!/usr/bin/env node
/**
 * MCP测试客户端
 * 自动拉起本地flomo-mcp服务子进程，完成握手、工具调用闭环测试
 * env使用 ...process.env 继承宿主环境变量，保证PATH等环境不丢失
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

async function main() {
  const flomoApiUrl = "https://api.flomoapp.com";

  // 构造stdio传输配置，拉起node子进程运行我们的MCP Server
  const transport = new StdioClientTransport({
    command: "node",
    args: ["./build/index.js"],
    env: {
      ...process.env, // 继承系统原有环境变量（PATH、HOME等，mac/linux必须，防止找不到命令）
      FLOMO_API_URL: flomoApiUrl, // 覆盖注入Flomo接口地址
    },
    stderr: "inherit", // 把子进程stderr输出到当前终端，方便看console.error调试日志
  });

  // 初始化MCP客户端实例
  const client = new Client(
    {
      name: "flomo-mcp-client",
      version: "0.1.0",
    },
    {
      capabilities: {},
    }
  );

  try {
    // 和MCP服务握手建立连接
    await client.connect(transport);
    console.log("✅ MCP Client connected");

    // 请求工具列表，校验服务是否正常注册工具
    const { tools } = await client.listTools();
    console.log("\n📋 Available tools:");
    for (const t of tools) {
      console.log(`- ${t.name}: ${t.description}`);
    }

    // 测试：调用write_note新建笔记
    console.log("\n🔧 call write_note");
    const writeRes = await client.callTool({
      name: "write_note",
      arguments: { content: "TS flomo-mcp test note（继承process.env版本，无Token）" },
    });
    console.log("write result:", writeRes);

    // 测试：调用search_note搜索笔记
    console.log("\n🔧 call search_note");
    const searchRes = await client.callTool({
      name: "search_note",
      arguments: { keyword: "MCP" },
    });
    console.log("search result:", searchRes);

    // 下面两个按需打开测试，需要替换成你真实的note id
    /*
    const readRes = await client.callTool({
      name: "read_note",
      arguments: { id: 12345 }
    })
    const delRes = await client.callTool({
      name: "delete_note",
      arguments: { id: 12345 }
    })
    */
  } catch (err) {
    console.error("❌ Client error:", err);
  } finally {
    // 关闭传输通道，杀掉子进程，防止残留后台进程
    await transport.close();
    console.log("\n🔌 transport closed");
  }
}

main();
