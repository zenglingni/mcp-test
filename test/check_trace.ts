/**
 * @file check_trace.ts
 * @desc MCP Trace 协议校验器，替代原 check_trace.py
 * 职责：只做【协议规范校验】，不校验业务逻辑
 * 输入：trace.jsonl，每行一条 TraceRecord
 * TraceRecord 结构：{direction, ts, payload}
 * payload 是标准 JSON-RPC 2.0 / MCP 报文
 *
 * 校验规则列表：
 * 1. 报文时序状态机：必须严格按 MCP 握手顺序
 *    INIT -> sent initialize req -> recv initialize resp -> sent initialized notify -> READY（才能调用tools）
 * 2. 所有带 id 的请求，必须存在一条同 id 的响应（req/resp配对，不能丢包、不能重复）
 * 3. id 不能重复发起（同一个id不能出现多次请求）
 * 4. initialized 是通知报文，不能带 id，不需要响应
 * 5. 非法JSON、缺少必填字段直接报错
 *
 * 输出：Markdown 格式报告，控制台打印；校验失败进程退出码 !=0，用于CI门禁
 */

import * as fs from "node:fs";
import * as readline from "node:readline";

/**
 * JSON-RPC 基础报文结构
 */
interface JsonRpcMsg {
  jsonrpc: "2.0";
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

/**
 * Trace 单行记录，和 e2e 测试里的 TraceRecord 保持一致
 */
interface TraceRecord {
  direction: "client->server" | "server->client";
  ts: number;
  payload: JsonRpcMsg;
}

/**
 * MCP握手状态枚举（状态机）
 */
enum McpState {
  INIT = "INIT",
  WAIT_INIT_RESP = "WAIT_INIT_RESP",
  WAIT_READY_NOTIFY = "WAIT_READY_NOTIFY",
  READY = "READY",
}

/**
 * 校验错误对象
 */
interface CheckError {
  lineNo: number;
  msg: string;
}

async function main() {
  // 读取命令行参数：node check_trace.ts trace.jsonl
  const filePath = process.argv[2];
  if (!filePath) {
    console.error("用法：ts-node check_trace.ts <trace.jsonl路径>");
    process.exit(1);
  }
  if (!fs.existsSync(filePath)) {
    console.error(`文件不存在: ${filePath}`);
    process.exit(1);
  }

  // 收集所有trace记录、错误列表
  const records: TraceRecord[] = [];
  const errors: CheckError[] = [];

  // 状态机初始状态
  let state: McpState = McpState.INIT;
  // 已经发起、等待响应的请求id集合
  const pendingIds = new Set<string | number>();
  // 已经发起过的请求id（防止重复id请求）
  const seenReqIds = new Set<string | number>();

  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, "utf8"),
    crlfDelay: Infinity,
  });

  let lineNo = 0;
  for await (const line of rl) {
    lineNo += 1;
    const raw = line.trim();
    if (!raw) continue;

    let rec: TraceRecord;
    try {
      rec = JSON.parse(raw) as TraceRecord;
    } catch (e) {
      errors.push({ lineNo, msg: `JSON解析失败: ${(e as Error).message}` });
      continue;
    }

    // 基础字段校验
    if (!rec.direction || !rec.payload) {
      errors.push({ lineNo, msg: "trace记录缺少 direction / payload" });
      continue;
    }
    if (rec.payload.jsonrpc !== "2.0") {
      errors.push({ lineNo, msg: `非法jsonrpc版本：${rec.payload.jsonrpc}` });
    }

    records.push(rec);
    const p = rec.payload;

    // ========== 状态机 + 报文逻辑校验 ==========
    // 1. 客户端发出 initialize 请求
    if (rec.direction === "client->server" && p.method === "initialize") {
      if (state !== McpState.INIT) {
        errors.push({ lineNo, msg: `时序错误：state=${state}，不允许再次发送initialize` });
      }
      if (p.id === undefined) {
        errors.push({ lineNo, msg: "initialize 请求必须携带 id" });
      } else {
        if (seenReqIds.has(p.id)) {
          errors.push({ lineNo, msg: `重复请求id: ${p.id}` });
        }
        seenReqIds.add(p.id);
        pendingIds.add(p.id);
      }
      // 切换状态：等待服务端返回 initialize 响应
      state = McpState.WAIT_INIT_RESP;
      continue;
    }

    // 2. 服务端返回 initialize 响应（带id）
    if (rec.direction === "server->client" && p.id !== undefined && state === McpState.WAIT_INIT_RESP) {
      if (pendingIds.has(p.id)) {
        pendingIds.delete(p.id);
      } else {
        errors.push({ lineNo, msg: `收到未发起请求的响应 id=${p.id}` });
      }
      // 收到初始化响应后，进入等待客户端发送 initialized 通知阶段
      state = McpState.WAIT_READY_NOTIFY;
      continue;
    }

    // 3. 客户端发送 initialized 通知（通知，无id！MCP规范）
    if (rec.direction === "client->server" && p.method === "initialized") {
      if (state !== McpState.WAIT_READY_NOTIFY) {
        errors.push({ lineNo, msg: `时序错误，当前state=${state}，不能发送initialized通知` });
      }
      if (p.id !== undefined) {
        errors.push({ lineNo, msg: "initialized 是通知报文，禁止携带 id" });
      }
      // 握手全部完成，进入就绪状态，允许tools/list / tools/call
      state = McpState.READY;
      continue;
    }

    // 4. READY状态之后，普通客户端请求：tools/list / tools/call
    if (rec.direction === "client->server" && p.method && state === McpState.READY) {
      // 带id的正常RPC请求
      if (p.id !== undefined) {
        if (seenReqIds.has(p.id)) {
          errors.push({ lineNo, msg: `重复请求id: ${p.id}` });
        }
        seenReqIds.add(p.id);
        pendingIds.add(p.id);
      }
      continue;
    }

    // 5. 服务端返回任意响应报文（带id）
    if (rec.direction === "server->client" && p.id !== undefined) {
      if (pendingIds.has(p.id)) {
        pendingIds.delete(p.id);
      } else {
        errors.push({ lineNo, msg: `收到未发起/已经处理完的响应 id=${p.id}` });
      }
      continue;
    }
  }

  // 全部行读完之后收尾校验
  // 还有没收到响应的请求id = 请求丢失响应
  for (const remainId of pendingIds) {
    errors.push({ lineNo: -1, msg: `请求 id=${remainId} 没有收到响应，请求响应不配对` });
  }
  // 握手有没有走完
  if (state !== McpState.READY) {
    errors.push({ lineNo: -1, msg: `握手流程未完成，最终状态: ${state}` });
  }

  // ========== 输出 Markdown 报告 ==========
  const total = records.length;
  const errCount = errors.length;

  console.log("# MCP Trace Eval Report");
  console.log(`- Trace文件：\`${filePath}\``);
  console.log(`- 总报文条数：${total}`);
  console.log(`- 错误数量：${errCount}`);
  console.log("");

  if (errCount === 0) {
    console.log("✅ **PASS：协议校验全部通过**");
    process.exit(0);
  } else {
    console.log("❌ **FAIL：协议校验发现问题**");
    console.log("");
    for (const e of errors) {
      const lineInfo = e.lineNo === -1 ? "[全局]" : `[行${e.lineNo}]`;
      console.log(`- ${lineInfo} ${e.msg}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("校验器异常崩溃：", err);
  process.exit(2);
});

