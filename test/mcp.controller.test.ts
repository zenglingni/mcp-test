/**
 * @file mcp.controller.test.ts
 * @desc Flomo-MCP MCP服务端 Controller 单元测试
 * 测试方案：劫持 @modelcontextprotocol/sdk 的 Server，捕获注册的请求handler
 * ✅ 零侵入：不修改 src/index.ts、src/flomo.ts 业务源码
 * ✅ Mock Service层：隔离真实Flomo HTTP请求、内存模拟
 * ✅ 覆盖范围：工具列表查询 / 正向调用 / 参数缺失校验 / 环境变量缺失异常
 * 技术：Vitest + TypeScript + MCP SDK
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// MCP SDK 核心依赖，用于匹配handler注册的协议schema
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
// 业务Service层，准备mock
import { FlomoClient } from "../src/flomo.js";

// 全局变量：保存劫持捕获到的两个核心MCP回调函数
let listToolsHandler: ((req: unknown) => Promise<unknown>) | null = null;
let callToolHandler: ((req: unknown) => Promise<unknown>) | null = null;

/**
 * Mock MCP Server 类
 * 原理：重写 setRequestHandler 方法
 * 业务代码在 index.ts 里面会调用 server.setRequestHandler(xxxSchema, handler)
 * 我们拦截这个调用，把传入的handler存到上面变量，后续手动执行，不用启动stdio服务
 */
vi.mock("@modelcontextprotocol/sdk/server/index.js", async (importOriginal) => {
  // 导入原始模块
  const mod = await importOriginal<typeof import("@modelcontextprotocol/sdk/server/index.js")>();
  const OrigServer = mod.Server;
  return {
    ...mod,
    Server: class MockServer extends OrigServer {
      override setRequestHandler(schema: unknown, handler: (...args: any[]) => any) {
        // 捕获【获取工具列表】handler
        if (schema === ListToolsRequestSchema) {
          listToolsHandler = handler;
        }
        // 捕获【调用工具】handler
        if (schema === CallToolRequestSchema) {
          callToolHandler = handler;
        }
      }
    },
  };
});

/**
 * Mock FlomoClient（Service层）
 * 作用：替换真实的flomo http请求，变成可断言的spy函数
 * 优势：单元测试只测controller逻辑，不依赖网络、不污染真实flomo笔记
 */
vi.mock("../src/flomo.js");
const mockWriteNote = vi.fn();
const mockSearchNote = vi.fn();
const mockReadNote = vi.fn();
const mockDeleteNote = vi.fn();

describe("Flomo MCP Controller 层测试（不改动src业务代码）", () => {
  /**
   * 每个it用例执行前执行
   * 1. 清空mock调用记录，防止上一个用例污染断言
   * 2. 重置handler变量，避免跨用例残留
   * 3. 给FlomoClient实例绑定mock方法
   */
  beforeEach(async () => {
    vi.clearAllMocks();
    listToolsHandler = null;
    callToolHandler = null;
    (FlomoClient as any).mockImplementation(() => ({
      writeNote: mockWriteNote,
      searchNote: mockSearchNote,
      readNote: mockReadNote,
      deleteNote: mockDeleteNote,
    }));
  });

  /**
   * 每个it用例跑完后执行清理
   * 1. 恢复process全局环境变量
   * 2. resetModules：清空TS模块缓存
   *    关键：index.ts启动就读取process.env，每次必须重新import才能加载新的env stub
   */
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  /**
   * 用例1：listTools 获取工具列表
   * 预期：handler正常注册，返回工具数组
   */
  it("✅ listTools：成功返回全部工具定义", async () => {
    vi.stubGlobal("process", {
      ...process,
      env: {
        FLOMO_API_URL: "https://flomoapp.com/iwh/xxx/",
      },
    });
    // 导入index.ts，触发业务代码注册MCP handler
    await import("../src/index.js");

    expect(listToolsHandler).toBeTypeOf("function");
    const res = await listToolsHandler!({});
    expect(Array.isArray(res.tools)).toBe(true);
  });

  /**
   * 用例2：write_note 正向调用
   * 参数齐全，校验通过，正常调用service.writeNote
   */
  it("✅ write_note：参数合法，正常调用service.writeNote", async () => {
    vi.stubGlobal("process", {
      ...process,
      env: {
        FLOMO_API_URL: "https://flomoapp.com/iwh/xxx/",
      },
    });
    await import("../src/index.js");
    mockWriteNote.mockResolvedValue({ ok: true });

    const result = await callToolHandler!({
      params: {
        name: "write_note",
        arguments: { content: "test note content" },
      },
    });
    expect(mockWriteNote).toHaveBeenCalledWith({ content: "test note content" });
  });

  /**
   * 用例3：write_note 缺失必填content
   * 预期：controller参数校验拦截，返回isError，不进入service层
   */
  it("❌ write_note：缺少content，参数校验报错，不调用service", async () => {
    vi.stubGlobal("process", {
      ...process,
      env: {
        FLOMO_API_URL: "https://flomoapp.com/iwh/xxx/",
      },
    });
    await import("../src/index.js");

    const result = await callToolHandler!({
      params: {
        name: "write_note",
        arguments: {},
      },
    });
    expect(result.isError).toBe(true);
    expect(mockWriteNote).not.toHaveBeenCalled();
  });

  /**
   * 用例4：search_note 正向调用，keyword参数齐全
   */
  it("✅ search_note：参数合法，正常调用service.searchNote", async () => {
    vi.stubGlobal("process", {
      ...process,
      env: {
        FLOMO_API_URL: "https://flomoapp.com/iwh/xxx/",
      },
    });
    await import("../src/index.js");
    mockSearchNote.mockResolvedValue([]);

    const result = await callToolHandler!({
      params: {
        name: "search_note",
        arguments: { keyword: "vitest" },
      },
    });
    expect(mockSearchNote).toHaveBeenCalledWith({ keyword: "vitest" });
  });

  /**
   * 用例5：search_note 缺失keyword
   */
  it("❌ search_note：缺少keyword，参数校验报错，不调用service", async () => {
    vi.stubGlobal("process", {
      ...process,
      env: {
        FLOMO_API_URL: "https://flomoapp.com/iwh/xxx/",
      },
    });
    await import("../src/index.js");

    const result = await callToolHandler!({
      params: {
        name: "search_note",
        arguments: {},
      },
    });
    expect(result.isError).toBe(true);
    expect(mockSearchNote).not.toHaveBeenCalled();
  });

  /**
   * 用例6：read_note 正向调用
   * 业务约束：id必须是数字类型，不能传字符串
   */
  it("✅ read_note：参数合法，正常调用service.readNote", async () => {
    vi.stubGlobal("process", {
      ...process,
      env: {
        FLOMO_API_URL: "https://flomoapp.com/iwh/xxx/",
      },
    });
    await import("../src/index.js");
    mockReadNote.mockResolvedValue({ id: 123, content: "flomo note" });

    const result = await callToolHandler!({
      params: {
        name: "read_note",
        arguments: { id: 123 },
      },
    });
    expect(mockReadNote).toHaveBeenCalledWith({ id: 123 });
  });

  /**
   * 用例7：read_note 缺失id
   */
  it("❌ read_note：缺少id，参数校验报错，不调用service", async () => {
    vi.stubGlobal("process", {
      ...process,
      env: {
        FLOMO_API_URL: "https://flomoapp.com/iwh/xxx/",
      },
    });
    await import("../src/index.js");

    const result = await callToolHandler!({
      params: {
        name: "read_note",
        arguments: {},
      },
    });
    expect(result.isError).toBe(true);
    expect(mockReadNote).not.toHaveBeenCalled();
  });

  /**
   * 用例8：delete_note 正向调用，id为数字
   */
  it("✅ delete_note：参数合法，正常调用service.deleteNote", async () => {
    vi.stubGlobal("process", {
      ...process,
      env: {
        FLOMO_API_URL: "https://flomoapp.com/iwh/xxx/",
      },
    });
    await import("../src/index.js");
    mockDeleteNote.mockResolvedValue({ ok: true });

    const result = await callToolHandler!({
      params: {
        name: "delete_note",
        arguments: { id: 123 },
      },
    });
    expect(mockDeleteNote).toHaveBeenCalledWith({ id: 123 });
  });

  /**
   * 用例9：delete_note 缺失id
   */
  it("❌ delete_note：缺少id，参数校验报错，不调用service", async () => {
    vi.stubGlobal("process", {
      ...process,
      env: {
        FLOMO_API_URL: "https://flomoapp.com/iwh/xxx/",
      },
    });
    await import("../src/index.js");

    const result = await callToolHandler!({
      params: {
        name: "delete_note",
        arguments: {},
      },
    });
    expect(result.isError).toBe(true);
    expect(mockDeleteNote).not.toHaveBeenCalled();
  });

  /**
   * 用例10：缺失核心环境变量 FLOMO_API_URL
   * 预期：调用工具时抛出异常，捕获reject
   */
  it("❌ 缺少FLOMO_API_URL，调用工具抛出环境变量异常", async () => {
    vi.stubGlobal("process", {
      ...process,
      env: {},
    });
    await import("../src/index.js");

    await expect(
      callToolHandler!({
        params: {
          name: "write_note",
          arguments: { content: "test" },
        },
      })
    ).rejects.toThrow("未配置 FLOMO_API_URL，请在项目根目录 .env 中填写");
  });
});
