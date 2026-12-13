// run.js
/**
 * 原生 MCP 调试客户端（不依赖 @modelcontextprotocol/sdk）
 * 原理：spawn 拉起 MCP Server 子进程，通过 stdin/stdout 按行传输 JSON-RPC2.0 报文
 * 用途：打印完整上下行报文，观察 MCP 协议交互，适合学习、trace 调试
 * 协议规则：单条JSON报文占一行，以 \n 换行符分割消息
 */
import { spawn } from "child_process";
import * as readline from "readline";

// -------------------------- 启动MCP服务端子进程 --------------------------
const serverProc = spawn("node", ["index.js"], {
  cwd: "./", // 子进程工作目录：当前目录
  /**
   * stdio 配置 [stdin, stdout, stderr]
   * pipe：在node程序内部创建流，主进程可以读写
   * inherit：继承主进程输出，服务端console.error日志直接打印到终端，不污染stdout协议报文
   */
  stdio: ["pipe", "pipe", "inherit"]
});

// 请求自增ID，JSON-RPC规范，用来匹配请求和响应
let requestId = 1;
/**
 * pending 等待映射表
 * key: JSON-RPC 的 id
 * value: {resolve,reject} Promise回调
 * 作用：异步请求发出去之后，保存回调，等对应id的响应回来再触发resolve/reject
 */
const pending = new Map();

// -------------------------- 读取服务端 stdout 返回报文 --------------------------
const rl = readline.createInterface({
  input: serverProc.stdout, // 数据源：服务进程的标准输出
  output: null,
  terminal: false // 不是交互式终端，关闭终端行编辑
});

// 监听服务端输出的每一行（一行 = 一条完整JSON-RPC消息）
rl.on("line", (line) => {
  console.log("\n【← 收到服务端原始报文】", line);
  try {
    // 字符串反序列化为JS对象
    const msg = JSON.parse(line);
    // 美化格式化打印，方便人工阅读
    console.log("\n【← 收到服务端格式化报文】", JSON.stringify(msg, null, 2));
    console.log("    message id：", msg.id);
    console.log("    result字段值：", msg.result);
    console.log("    error字段值：", msg.error);

    /**
     * JSON-RPC2.0规范：
     * 响应报文一定包含 id，并且 result / error 二选一，不会同时存在
     * notification通知没有id，不需要处理回调
     */
    if ("id" in msg && (msg.result || msg.error)) {
      // 取出之前存的Promise回调
      const cb = pending.get(msg.id);
      if (!cb) return;
      pending.delete(msg.id); // 清理，防止内存泄漏

      if (msg.error) {
        // 服务返回错误，把error包装进reject
        cb.reject(new Error(JSON.stringify(msg.error)));
      } else {
        // 正常成功响应，返回result给await
        cb.resolve(msg.result);
      }
    }
  } catch (err) {
    console.error("❌ JSON解析失败，报文非法：", err.message, "原始行：", line);
  }
});

// -------------------------- 封装发送JSON-RPC请求函数 --------------------------
/**
 * 发送MCP JSON-RPC请求，返回Promise等待对应响应
 * @param {string} method MCP方法名：initialize / tools/list / tools/call
 * @param {object} params 请求参数
 * @returns {Promise<unknown>} 返回服务端result内容
 */
function sendRequest(method, params) {
  return new Promise((resolve, reject) => {
    const id = requestId++;
    // 组装标准 JSON-RPC 2.0 请求报文
    const payload = {
      jsonrpc: "2.0",
      id,
      method,
      params
    };
    // 序列化，紧凑格式用于网络/管道传输
    const jsonStr = JSON.stringify(payload);
    console.log("\n【→ 发送报文】", jsonStr);
    // 写入子进程stdin，末尾必须加换行 \n，服务端readline按行分割消息
    serverProc.stdin.write(jsonStr + "\n");
    // 保存回调，等待后续响应回来
    pending.set(id, { resolve, reject });
  });
}

// -------------------------- MCP完整交互主流程 --------------------------
async function main() {
  try {
    console.log("===== 1. initialize 握手阶段 =====");
    // MCP第一步：初始化握手，协商协议版本、客户端信息、能力
    const initRes = await sendRequest("initialize", {
      protocolVersion: "0.1.0",
      capabilities: {},
      clientInfo: { name: "raw-client", version: "1.0.0" }
    });
    console.log("initialize 返回结果(紧凑)：", JSON.stringify(initRes));
    console.log("initialize 返回结果(格式化)：", JSON.stringify(initRes, null, 2));

    /**
     * notifications/initialized 通知
     * 【通知notification特点】不带id，服务端不需要回复
     * 作用：告诉服务端：客户端初始化完成，可以开始使用工具
     */
    const notify = {
      jsonrpc: "2.0",
      method: "notifications/initialized",
      params: {}
    };
    const notifyStr = JSON.stringify(notify);
    console.log("\n【→ 发送initialized通知】", notifyStr);
    serverProc.stdin.write(notifyStr + "\n");

    console.log("\n===== 2. tools/list 获取全部工具列表 =====");
    const toolsRes = await sendRequest("tools/list", {});
    console.log("tools/list 返回：", JSON.stringify(toolsRes, null, 2));

    console.log("\n===== 3. tools/call 调用 write_note 工具 =====");
    const callRes = await sendRequest("tools/call", {
      name: "write_note",
      arguments: { content: "raw client 单进程版本测试" }
    });
    console.log("call write_note 返回：", JSON.stringify(callRes, null, 2));

  } catch (e) {
    console.error("\n❌ 客户端捕获异常：", e);
  }
}

// 启动整个交互流程
main();

// -------------------------- 进程生命周期监听 --------------------------
serverProc.on("close", (code) => {
  console.log("\n🛑 MCP服务子进程退出，退出码 code =", code);
});
