/**
 * @file client.e2e.test.ts
 * @project flomo-mcp
 * @desc Flomo-MCP Stdio 端到端集成测试
 *
 * 核心能力：
 * 1. 子进程拉起编译后的MCP服务，使用 stdin/stdout 标准流通信，和 Claude Desktop / Trae 真实客户端接入方式完全一致
 * 2. 实现轻量RPC客户端，自动维护请求ID、异步等待响应、请求响应配对
 * 3. 双向捕获所有合法 JSON-RPC 报文，输出 trace.jsonl（jsonl格式，一行一条报文）
 * 4. 业务断言跑完之后自动调用自研 mcp-trace-eval(check_trace.py) 做MCP协议、时序、配对门禁校验
 *
 * 分层测试定位：
 * - 单元测试(mcp.controller.test.ts / flomo.service.test.ts)：内存Mock，速度快，用于业务逻辑、参数校验、异常分支主门禁，阻塞CI合并
 * - E2E Stdio测试：真实进程流IO，检测序列化、换行分包、协议握手顺序、流粘包等单元测试覆盖不到的底层问题，冒烟回归
 *
 * MCP规范区分两种错误：
 * - JSON-RPC顶层 error：协议错误（非法方法、解析失败，code -32xxx）
 * - result.isError = true：工具业务错误（参数不对、业务执行失败，MCP推荐写法，不破坏协议链路）
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, ChildProcess } from "node:child_process";
import { Readable, Writable } from "node:stream";
import path from "node:path";
import fs from "node:fs";

/**
 * JSON-RPC 2.0 报文接口，MCP底层通信标准
 * jsonrpc：固定字符串"2.0"标识版本
 * id：请求序列号，客户端自增，用来匹配请求和响应；通知(initialized)不带id
 * method：方法名（initialize / tools/list / tools/call）
 * params：入参
 * result：成功返回体
 * error：协议层错误信息
 */
interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

/**
 * Trace记录结构，和 check_trace.py 校验器强对齐
 * direction：报文流向，二选一
 * ts：毫秒时间戳，用于时序校验
 * payload：原始完整JSON-RPC报文
 */
interface TraceRecord {
  direction: "client->server" | "server->client";
  ts: number;
  payload: JsonRpcMessage;
}

// trace抓包输出文件，放在test目录下
const TRACE_PATH = path.join(__dirname, "trace.jsonl");
// 项目根目录
const ROOT_DIR = path.resolve(__dirname, "..");
// tsc编译之后的MCP服务入口文件
const SERVER_ENTRY = path.join(ROOT_DIR, "build", "index.js");
// 协议校验脚本路径（同目录下的mcp-trace-eval）
const TRACE_CHECK_SCRIPT = path.join(__dirname, "check_trace.py");

/**
 * 初始化trace文件
 * 每次测试套件执行前删除旧trace，防止上一轮残留报文干扰本次时序校验
 */
function initTraceFile() {
  if (fs.existsSync(TRACE_PATH)) {
    fs.unlinkSync(TRACE_PATH);
  }
}

/**
 * 写入一条trace记录，jsonl格式：单条json + 换行符
 * jsonl优势：流式追加、支持jq/eval工具逐行消费、可直接导入评测平台
 */
function appendTrace(rec: TraceRecord) {
  const line = JSON.stringify(rec) + "\n";
  fs.appendFileSync(TRACE_PATH, line, "utf8");
}

/**
 * 创建stdout报文异步解析生成器
 * MCP over stdio 约定：单条JSON报文独占一行，\n作为分隔符
 * 处理流分片、buffer粘包问题；过滤console.log调试日志，只输出合法JSON-RPC对象
 * @param stdout 服务进程stdout可读流
 */
function createMessageReader(stdout: Readable): AsyncGenerator<JsonRpcMessage> {
  // 缓冲区：缓存已经解析完成、还没有被消费的响应报文
  const buffer: string[] = [];
  // 等待下一条消息的Promise resolve句柄
  let resolveNext: ((msg: JsonRpcMessage) => void) | null = null;

  // 监听流数据事件，分片切割、逐行解析
  stdout.on("data", (chunk: Buffer) => {
    const str = chunk.toString("utf8");
    const lines = str.split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      // 空行直接跳过
      if (!trimmed) continue;
      try {
        const msg = JSON.parse(trimmed) as JsonRpcMessage;
        // 抓包：服务端输出报文，流向 server -> client
        appendTrace({
          direction: "server->client",
          ts: Date.now(),
          payload: msg,
        });
        // 如果外面已经在等待下一条消息，直接唤醒promise
        if (resolveNext) {
          resolveNext(msg);
          resolveNext = null;
        } else {
          // 暂时没人消费，存入缓冲区排队
          buffer.push(trimmed);
        }
      } catch {
        // JSON解析失败 = 普通打印日志，不属于MCP协议报文，直接丢弃
      }
    }
  });

  /**
   * 获取下一条报文
   * 优先读缓冲区缓存；缓冲区为空时，等待流回调唤醒
   */
  async function next(): Promise<JsonRpcMessage> {
    if (buffer.length > 0) {
      const line = buffer.shift()!;
      return JSON.parse(line);
    }
    return new Promise((resolve) => {
      resolveNext = resolve;
    });
  }

  // 异步生成器，外部可以for await循环持续读取报文
  return (async function* () {
    while (true) {
      yield await next();
    }
  })();
}

/**
 * 简易MCP Stdio RPC客户端
 * 职责：封装stdin写入、stdout读取、请求id自增、响应回调映射，一问一答RPC模型
 */
class RpcClient {
  // 写入流：子进程stdin
  private readonly writer: Writable;
  // 报文读取生成器
  private readonly reader: AsyncGenerator<JsonRpcMessage>;
  // 请求自增ID，从1开始
  private seqId = 1;
  // pending映射：requestId => resolve回调
  // 收到对应id的响应，取出回调执行，唤醒await中的请求
  private readonly pending = new Map<number, (v: JsonRpcMessage) => void>();

  constructor(stdin: Writable, stdout: Readable) {
    this.writer = stdin;
    this.reader = createMessageReader(stdout);
    // 启动后台消费循环
    this.pollLoop();
  }

  /**
   * 后台循环：持续读取服务端响应报文，分派到对应的pending请求
   */
  private async pollLoop() {
    for await (const msg of this.reader) {
      // 只有带id的响应，才去匹配pending
      if (msg.id != null && this.pending.has(Number(msg.id))) {
        const cb = this.pending.get(Number(msg.id))!;
        this.pending.delete(Number(msg.id));
        cb(msg);
      }
    }
  }

  /**
   * 发送RPC请求，阻塞等待同id响应返回
   * @param method MCP标准方法
   * @param params 请求参数对象
   * @returns 服务端返回的完整JSON-RPC报文
   */
  async request(method: string, params?: unknown): Promise<JsonRpcMessage> {
    const id = this.seqId++;
    const req: JsonRpcMessage = {
      jsonrpc: "2.0",
      id,
      method,
      params,
    };
    const payloadStr = JSON.stringify(req) + "\n";
    // 抓包：客户端发送报文，流向 client -> server
    appendTrace({
      direction: "client->server",
      ts: Date.now(),
      payload: req,
    });
    // 写入子进程stdin
    this.writer.write(payloadStr);

    return new Promise((resolve) => {
      this.pending.set(id, resolve);
    });
  }
}

// ===================== 测试套件主体 =====================
describe("Flomo-MCP Stdio E2E + Trace Eval", () => {
  let proc: ChildProcess;
  let rpc: RpcClient;

  /**
   * 套件前置初始化，整个套件只执行一次
   * 1. 清空旧trace
   * 2. spawn拉起node运行编译后的MCP服务
   * 3. 构造RpcClient
   * 4. 完成MCP标准握手流程：initialize请求 → initialized通知
   */
  beforeAll(async () => {
    initTraceFile();
    proc = spawn("node", [SERVER_ENTRY], {
      cwd: ROOT_DIR,
      // stdio配置：[stdin管道, stdout管道, stderr继承到终端，方便看服务日志]
      stdio: ["pipe", "pipe", "inherit"],
    });

    if (!proc.stdin || !proc.stdout) {
      throw new Error("进程stdin/stdout管道创建失败");
    }
    rpc = new RpcClient(proc.stdin, proc.stdout);

    // 步骤1：发送initialize握手请求（MCP强制第一步）
    const initResp = await rpc.request("initialize", {
      protocolVersion: "0.1.0",
      capabilities: {},
      clientInfo: {
        name: "e2e-test-client",
        version: "1.0.0",
      },
    });
    expect(initResp.error).toBeUndefined();

    // 步骤2：发送initialized通知（通知无id，单向通知，服务端收到后正式就绪，可以接收tools调用）
    const notify: JsonRpcMessage = {
      jsonrpc: "2.0",
      method: "initialized",
      params: {},
    };
    appendTrace({
      direction: "client->server",
      ts: Date.now(),
      payload: notify,
    });
    proc.stdin.write(JSON.stringify(notify) + "\n");
  }, 15000);

  /**
   * 套件后置钩子：所有用例跑完之后执行
   * 1. 关闭MCP服务子进程
   * 2. 调用python校验脚本，读取trace.jsonl做协议门禁校验
   * 3. 校验失败直接抛错，标记E2E套件失败
   */
  afterAll(async () => {
    proc.kill();
    console.log("\n✅ E2E业务用例执行完成，启动 mcp-trace-eval 校验");

    const checker = spawn("python", [TRACE_CHECK_SCRIPT, TRACE_PATH], {
      cwd: ROOT_DIR,
      stdio: "inherit",
    });

    await new Promise((resolve, reject) => {
      checker.on("close", (code) => {
        if (code === 0) {
          console.log("✅ trace协议校验 PASS");
          resolve(true);
        } else {
          console.error("❌ trace校验失败，trace文件保留用于排查：", TRACE_PATH);
          reject(new Error(`trace校验退出码：${code}`));
        }
      });
    });
  });

  /**
   * 用例1：tools/list 获取工具列表
   * 断言：返回无协议错误、tools数组存在、包含预期注册工具
   */
  it("✅ listTools：读取工具列表", async () => {
    const resp = await rpc.request("tools/list", {});
    expect(resp.error).toBeUndefined();
    const tools = (resp.result as any)?.tools;
    expect(Array.isArray(tools)).toBe(true);
    const names = tools.map((t: any) => t.name);
    expect(names).toContain("write_note");
    expect(names).toContain("search_note");
  });

  /**
   * 用例2：tools/call write_note 正常调用，合法参数
   * 断言：协议层无error、返回content数组（MCP工具返回标准格式）
   */
  it("✅ tools/call write_note 正常写入(mock)", async () => {
    const resp = await rpc.request("tools/call", {
      name: "write_note",
      arguments: {
        content: "E2E测试笔记",
      },
    });
    expect(resp.error).toBeUndefined();
    const content = (resp.result as any)?.content;
    expect(Array.isArray(content)).toBe(true);
  });

  /**
   * 用例3：tools/call write_note，缺失必填content参数
   * 断言：协议链路正常（顶层error不存在），业务标记 isError=true
   * 符合MCP规范：业务异常放在result内部，不中断JSON-RPC链路
   */
  it("❌ callTool write_note 缺少content，返回错误", async () => {
    const resp = await rpc.request("tools/call", {
      name: "write_note",
      arguments: {},
    });
    expect(resp.error).toBeUndefined();
    const res = resp.result as any;
    expect(res.isError).toBe(true);
  });
});
