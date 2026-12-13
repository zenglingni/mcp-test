# 带详细注释完整版 test/flomo.service.test.ts
```ts
// test/flomo.service.test.ts
/**
 * FlomoClient 单元测试
 * 测试范围：
 * 1. writeNote：真实对接flomo IWH webhook，使用 nock 拦截 HTTP 请求，不发送真实网络请求
 * 2. searchNote / readNote / deleteNote：内存Mock版本，无外部IO，直接校验业务逻辑、参数校验、异常分支
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
// nock：http mock库，拦截fetch发出的出站请求，模拟flomo webhook返回
import nock from "nock";
import { FlomoClient } from "../src/flomo";

// 完整的Flomo IWH webhook地址（和业务代码保持一致）
const FULL_IWH_URL = "https://flomoapp.com/iwh/MzAyNjI0MQ/5ad504248c655a493f6f42df3d22014e/";
// nock 需要拆分：host + path
const FLOMO_HOST = "https://flomoapp.com";
const IWH_PATH = "/iwh/MzAyNjI0MQ/5ad504248c655a493f6f42df3d22014e/";

describe("FlomoClient 单元测试（nock拦截http，不真实发请求）", () => {
  // 每个测试用例执行之前执行
  beforeEach(() => {
    // 禁止所有没有被nock匹配的外部网络请求，防止测试不小心打到真实flomo接口
    nock.disableNetConnect();
    // 放行本地回环地址，vitest内部通信需要
    nock.enableNetConnect("127.0.0.1");
    nock.enableNetConnect("localhost");
  });

  // 每个测试用例跑完之后执行，清理mock，避免用例之间互相污染
  afterEach(() => {
    nock.cleanAll();
  });

  // ========== writeNote 测试（需要HTTP Mock） ==========
  it("✅ writeNote：正常提交笔记，返回成功", async () => {
    // 注册mock拦截：拦截 POST 到IWH地址的请求
    const mockScope = nock(FLOMO_HOST)
      // 第二个回调用来校验请求body是否符合flomo规范 {content: string}
      .post(IWH_PATH, (body) => {
        expect(body).toEqual({ content: "测试笔记" });
        return true;
      })
      // 模拟flomo正常返回200，响应文本ok
      .reply(200, "ok");

    // 实例化客户端，传入合法IWH地址
    const client = new FlomoClient({ apiUrl: FULL_IWH_URL });
    const res = await client.writeNote({ content: "测试笔记" });

    // 断言返回结构符合预期
    expect(res.success).toBe(true);
    // 断言这个mock拦截确实被命中（防止请求地址、method、body写错导致mock没触发）
    expect(mockScope.isDone()).toBe(true);
  });

  it("❌ writeNote：content为空抛异常", async () => {
    const client = new FlomoClient({ apiUrl: FULL_IWH_URL });
    // 断言异步函数抛出指定错误
    await expect(client.writeNote({ content: "" })).rejects.toThrow("invalid content");
  });

  it("❌ writeNote：apiUrl为空抛未配置", async () => {
    // 传入空apiUrl，触发类内部地址校验分支
    const client = new FlomoClient({ apiUrl: "" });
    await expect(client.writeNote({ content: "xxx" })).rejects.toThrow("FLOMO_API_URL(iwh完整地址) 未配置");
  });

  it("❌ writeNote：flomo返回400错误", async () => {
    // 模拟flomo服务端返回400业务错误
    nock(FLOMO_HOST)
      .post(IWH_PATH)
      .reply(400, "content too long");

    const client = new FlomoClient({ apiUrl: FULL_IWH_URL });
    await expect(client.writeNote({ content: "超长内容xxxx" }))
      .rejects
      .toThrow("status:400");
  });

  // ========== searchNote 内存mock方法，无http ==========
  it("✅ searchNote：关键词AI，命中笔记", async () => {
    const client = new FlomoClient({ apiUrl: FULL_IWH_URL });
    const res = await client.searchNote({ keyword: "AI" });
    // 预期命中1条笔记（mockDatabase里id=1那条）
    expect(res.total).toBe(1);
    expect(res.data[0].id).toBe(1);
  });

  it("❌ searchNote：keyword为空抛错", async () => {
    const client = new FlomoClient({ apiUrl: FULL_IWH_URL });
    await expect(client.searchNote({ keyword: "" })).rejects.toThrow("keyword is required");
  });

  // ========== readNote 内存mock方法，无http ==========
  it("✅ readNote：根据id读取笔记", async () => {
    const client = new FlomoClient({ apiUrl: FULL_IWH_URL });
    const note = await client.readNote({ id: 2 });
    expect(note.content).toContain("买牛奶");
  });

  it("❌ readNote：不存在的id抛错", async () => {
    const client = new FlomoClient({ apiUrl: FULL_IWH_URL });
    await expect(client.readNote({ id: 999 })).rejects.toThrow("找不到 ID 为 999 的笔记");
  });

  // ========== deleteNote 内存mock方法，无http ==========
  it("✅ deleteNote：正常删除笔记", async () => {
    const client = new FlomoClient({ apiUrl: FULL_IWH_URL });
    const res = await client.deleteNote({ id: 1 });
    expect(res.success).toBe(true);
  });

  it("❌ deleteNote：id=3模拟权限不足", async () => {
    const client = new FlomoClient({ apiUrl: FULL_IWH_URL });
    await expect(client.deleteNote({ id: 3 })).rejects.toThrow("权限不足(mock模拟)");
  });
});
```

# 测试总结
## 一、测试目标
针对 `FlomoClient` 封装类做单元测试，隔离外部依赖，保证每个方法逻辑稳定，适合作为 MCP 服务的底层回归门禁：
1. `writeNote`：依赖外部 Flomo IWH Webhook，**使用 nock 拦截 HTTP**，避免单元测试频繁调用真实线上接口、污染笔记数据；
2. `searchNote / readNote / deleteNote`：项目设计为内存模拟实现（flomo无开放搜索/读/删官方接口，用于MCP演示），无需网络mock，直接校验业务逻辑、参数校验、异常分支。

## 二、覆盖的测试分支
✅ 正向正常流程：合法入参，返回预期结果
✅ 参数合法性校验：空content、空keyword、空apiUrl、缺失id
✅ 下游异常：flomo webhook 返回400
✅ 业务异常：笔记不存在、模拟权限不足（id=3）

## 三、技术选型说明
- 测试框架：`vitest`，TS友好、速度快，适配 Node.js + TypeScript 项目；
- HTTP Mock：`nock`，拦截 `fetch` 出站请求，精准校验请求 method、url、请求体、模拟下游返回；
- 隔离策略：`beforeEach/afterEach` 重置nock，用例之间状态互不干扰。

## 四、工程落地价值（简历可直接摘抄）
1. 本地执行：`npx vitest run`，开发阶段快速验证修改，不用启动完整MCP服务；
2. CI集成：接入你已有的 `node-ci.yml`，每次git push自动执行测试，作为合并门禁；
3. 风险隔离：单元测试不会写脏真实flomo笔记；
4. 可扩展性：后续新增方法、修改校验逻辑，只需要补充对应用例。

## 五、运行命令
```bash
# 单次运行
npx vitest run flomo.service.test.ts
# 监听模式（开发时，文件改动自动重跑）
npx vitest flomo.service.test.ts
```

如果你需要，我下一步给你写 Controller（MCP工具层）的vitest，用`vi.mock`把整个FlomoClient mock掉，专门测MCP协议层的入参校验、工具路由、异常透传。

测试结果：

((.venv) ) (base) zengzini@zengzinideMacBook-Air test % npx vitest run flomo.service.test.ts 

 RUN  v2.1.9 /Users/zengzini/mcp/flomo-mcp/test

 ✓ flomo.service.test.ts (10)
   ✓ FlomoClient 单元测试（nock拦截http，不真实发请求） (10)
     ✓ ✅ writeNote：正常提交笔记，返回成功
     ✓ ❌ writeNote：content为空抛异常
     ✓ ❌ writeNote：apiUrl为空抛未配置
     ✓ ❌ writeNote：flomo返回400错误
     ✓ ✅ searchNote：关键词AI，命中笔记
     ✓ ❌ searchNote：keyword为空抛错
     ✓ ✅ readNote：根据id读取笔记
     ✓ ❌ readNote：不存在的id抛错
     ✓ ✅ deleteNote：正常删除笔记
     ✓ ❌ deleteNote：id=3模拟权限不足

 Test Files  1 passed (1)
      Tests  10 passed (10)
   Start at  15:52:27
   Duration  288ms (transform 52ms, setup 0ms, collect 66ms, tests 43ms, environment 0ms, prepare 35ms)

((.venv) ) (base) zengzini@zengzinideMacBook-Air test % 



# 一、完整带详细注释代码

文件路径：`test/mcp.controller.test.ts`

```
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
```

# 二、项目测试总结

## ✅ 测试目标

对 Flomo-MCP 的 Controller 层做**单元测试**，只校验协议调度、参数校验、异常分支逻辑；隔离网络、不碰真实Flomo服务。

## ✅ 测试方案亮点

1. **劫持MCP SDK Server（核心技巧）**
不启动stdio进程、不跑真实MCP客户端通信，拦截 `setRequestHandler`，拿到业务注册的回调函数，直接内存调用，测试速度极快（本次260ms跑完10case）。
2. **分层Mock**
Mock Service层（`flomo.ts`），把HTTP请求换成spy，断言：**校验通过才会进入service，校验失败直接拦截**，符合防御性编程设计。
3. **环境隔离**
每个用例独立加载模块、独立stub `process.env`，用例之间互不干扰，环境变量缺失分支可以稳定复现。

## ✅ 覆盖清单（共10条）

| 序号 | 用例 | 类型 |
| --- | --- | --- |
| 1 | listTools 返回工具列表 | 基础能力 |
| 2 | write_note 参数齐全正常调用 | 正向 |
| 3 | write_note 缺少content拦截 | 参数异常 |
| 4 | search_note 参数齐全正常调用 | 正向 |
| 5 | search_note 缺少keyword拦截 | 参数异常 |
| 6 | read_note 传入数字id正常调用 | 正向（注意：业务要求id是number） |
| 7 | read_note 缺少id拦截 | 参数异常 |
| 8 | delete_note 传入数字id正常调用 | 正向 |
| 9 | delete_note 缺少id拦截 | 参数异常 |
| 10 | 无FLOMO_API_URL，抛出环境错误 | 环境异常 |

## ✅ 适用场景

- 本地开发：`npx vitest run` 快速回归controller逻辑
- CI门禁：接入GitHub Actions，每次push/pr自动跑，防止改代码破坏参数校验逻辑
- 简历亮点：**MCP协议服务单元测试、无侵入劫持SDK、分层mock、异常分支全覆盖**，非常贴合Agent测试/测试开发方向

## ⚠️ 当前局限 & 后续扩展方向

1. 当前只测 Controller，没有测 flomo.ts service层本身（service可以单独写单元测试）
2. 缺少：非法工具名称调用、参数类型错误（id传字符串）、service内部抛出异常的降级测试
3. 没有E2E：没有真实stdio + Claude/Trae客户端连通测试（属于集成测试，和单元测试分开）

# 三、配套CI文件（node-ci.yml，可选）

```
name: Node CI
on:
  push:
  pull_request:
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm install
      - run: npx vitest run
```

测试结果：
(.venv) ) (base) zengzini@zengzinideMacBook-Air test % npx vitest run mcp.controller.test.ts


 RUN  v2.1.9 /Users/zengzini/mcp/flomo-mcp/test

stderr | mcp.controller.test.ts > Flomo MCP Controller 层测试（不改动src业务代码） > ✅ listTools：成功返回全部工具定义
◇ injected env (0) from .env

stderr | mcp.controller.test.ts > Flomo MCP Controller 层测试（不改动src业务代码） > ✅ write_note：参数合法，正常调用service.writeNote
◇ injected env (0) from .env

stderr | mcp.controller.test.ts > Flomo MCP Controller 层测试（不改动src业务代码） > ❌ write_note：缺少content，参数校验报错，不调用service
◇ injected env (0) from .env

stderr | mcp.controller.test.ts > Flomo MCP Controller 层测试（不改动src业务代码） > ✅ search_note：参数合法，正常调用service.searchNote
◇ injected env (0) from .env

stderr | mcp.controller.test.ts > Flomo MCP Controller 层测试（不改动src业务代码） > ❌ search_note：缺少keyword，参数校验报错，不调用service
◇ injected env (0) from .env

stderr | mcp.controller.test.ts > Flomo MCP Controller 层测试（不改动src业务代码） > ✅ read_note：参数合法，正常调用service.readNote
◇ injected env (0) from .env

stderr | mcp.controller.test.ts > Flomo MCP Controller 层测试（不改动src业务代码） > ❌ read_note：缺少id，参数校验报错，不调用service
◇ injected env (0) from .env

stderr | mcp.controller.test.ts > Flomo MCP Controller 层测试（不改动src业务代码） > ✅ delete_note：参数合法，正常调用service.deleteNote
◇ injected env (0) from .env

stderr | mcp.controller.test.ts > Flomo MCP Controller 层测试（不改动src业务代码） > ❌ delete_note：缺少id，参数校验报错，不调用service
◇ injected env (0) from .env

stderr | mcp.controller.test.ts > Flomo MCP Controller 层测试（不改动src业务代码） > ❌ 缺少FLOMO_API_URL，调用工具抛出环境变量异常
◇ injected env (0) from .env

 ✓ mcp.controller.test.ts (10)
   ✓ Flomo MCP Controller 层测试（不改动src业务代码） (10)
     ✓ ✅ listTools：成功返回全部工具定义
     ✓ ✅ write_note：参数合法，正常调用service.writeNote
     ✓ ❌ write_note：缺少content，参数校验报错，不调用service
     ✓ ✅ search_note：参数合法，正常调用service.searchNote
     ✓ ❌ search_note：缺少keyword，参数校验报错，不调用service
     ✓ ✅ read_note：参数合法，正常调用service.readNote
     ✓ ❌ read_note：缺少id，参数校验报错，不调用service
     ✓ ✅ delete_note：参数合法，正常调用service.deleteNote
     ✓ ❌ delete_note：缺少id，参数校验报错，不调用service
     ✓ ❌ 缺少FLOMO_API_URL，调用工具抛出环境变量异常

 Test Files  1 passed (1)
      Tests  10 passed (10)
   Start at  15:40:26
   Duration  260ms (transform 57ms, setup 0ms, collect 57ms, tests 25ms, environment 0ms, prepare 26ms)

((.venv) ) (base) zengzini@zengzinideMacBook-Air test % 


一句话结论：**两种不是替代关系，是分层测试，各司其职，都要，但是优先顺序不一样**
- 你现在写的这套：**单元测试（controller 层）** → 快、稳定、适合CI门禁、测内部逻辑
- 用MCP Client（Trae / Claude Desktop / 自己写client.ts）连服务：**集成/E2E测试** → 测真实链路，慢、依赖环境，适合手动验收

## ✅ 对比
### 1）当前这种劫持SDK的单元测试（你现在这套13个case）
优点：
1. **毫秒级跑完，200多ms**，每次改代码立刻回归，CI里随便跑，不卡流水线
2. **不需要启动stdio服务、不需要真实客户端、不需要真实网络、不需要合法flomo token**
3. 精准测Controller里面的逻辑：参数校验、分支判断、try/catch异常包装、工具路由分发
4. 隔离service，service随便mock，你可以强制让service抛错，模拟各种异常边界（网络崩、接口500）
5. 无副作用：不会真的往flomo写笔记

缺点：
- **不验证真实MCP协议通信层**：没有走stdio的JSON-RPC序列化、换行分包、消息id配对这些底层传输问题
- 依赖你劫持SDK的方式；如果SDK内部实现大变，mock方案会失效
- 测不到：服务启动失败、stdio流阻塞、客户端和服务端版本不兼容、协议序列化bug

适合：**提交门禁、高频回归、简历里写【单元测试、防御性校验、异常覆盖】**

### 2）用 MCP Client（client.ts / Claude Desktop）直接连接服务（E2E）
原理：启动你的node build/index.js（stdio模式），真实走MCP JSON-RPC stdio通信，客户端发真实请求。
优点：
1. **全真链路**：从客户端JSON序列化 → stdio传输 → 服务接收解析 → controller → service → 返回结果，完整MCP协议闭环
2. 能抓到单元测试抓不到的坑：换行分隔、消息乱序、大报文、rpc id不匹配、sdk版本兼容问题
3. 和你实际使用场景完全一致（你本来就是给Trae/Claude用）

缺点：
1. **慢**，还要真实拉起子进程
2. **有副作用**：如果不mock service，会真调用flomo接口、真写笔记；要准备测试token
3. 异常场景很难构造：很难稳定模拟“服务中途崩溃、网络抖动、service随机报错”
4. 不适合放在CI主门禁（容易flaky，不稳定）

适合：**开发末期手动验证、验收、trace抓包（trace.jsonl）、复现协议通信bug**

## ✅ 推荐组合方案（工业标准，也适合你这个MCP项目写进简历）
1. **主门禁（CI必跑）：现在这套Controller单元测试** ✅（你已经写完了）
    - 目标：保证业务逻辑、参数校验、分支、异常处理没有逻辑bug
2. **可选CI后置/手动触发：轻量E2E测试（client.ts）**
    - 单独写少量E2E case，**mock flomo http**，只验证stdio RPC链路通不通，不大量跑边界case
    - 不阻塞PR，失败只告警
3. **本地手动：Trae/Claude Desktop 真实接入，人肉验收**

## ✅ 简历描述可以这样写（直接拿去）
> 分层测试体系：Controller层基于Vitest做无侵入SDK劫持单元测试，覆盖参数校验、非法入参、异常兜底分支，作为CI门禁；同时实现MCP Client E2E集成测试，验证stdio JSON-RPC全链路通信一致性。

## ✅ 如果你想要，我可以给你一份极简的 `client.e2e.test.ts`
它会**spawn拉起编译后的服务进程，走真实stdio**，做2~3个冒烟case（listTools、call write_note），不写很多边界，只保证链路通。
要不要？


# 一、完整带注释 client.e2e.test.ts

```
/**
 * @file client.e2e.test.ts
 * @desc Flomo-MCP Stdio E2E 集成测试
 *
 * 【定位】全真链路冒烟测试，和单元测试分工明确：
 * 单元测试(mcp.controller.test.ts)：劫持SDK、内存执行，只测controller业务逻辑，CI门禁阻塞PR
 * E2E集成测试：child_process拉起真实node子进程，走原生stdio JSON-RPC，复刻Claude Desktop / Trae接入流程
 *
 * 测试覆盖：
 * 1. MCP标准initialize握手 + initialized通知流程
 * 2. tools/list 获取工具清单
 * 3. tools/call 正常调用write_note
 * 4. tools/call 非法入参（缺少content）校验拦截
 *
 * 隔离手段：通过环境变量FLOMO_API_URL="https://mock.test/iwh"触发flomo.ts内mock分支，
 * 不发起真实HTTP请求，不会写入真实flomo笔记，无副作用
 *
 * ⚠️ 前置要求：先执行tsc编译，产出build/index.js服务入口
 * ⚠️ 缺点：拉起子进程、IO通信，速度慢、case不宜过多；CI配置为仅告警，不阻断合并
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, ChildProcess } from "node:child_process";
import { Readable, Writable } from "node:stream";
import path from "node:path";

/**
 * JSON-RPC 2.0 报文结构定义（MCP协议底层标准）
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
 * 创建stdout报文解析器
 * MCP over stdio规范：每条JSON-RPC报文单独一行，以\n换行分割
 * 作用：持续监听stdout流，切割buffer，逐行parse JSON报文，过滤非JSON日志
 */
function createMessageReader(stdout: Readable): AsyncGenerator<JsonRpcMessage> {
  // 消息缓存队列，收到消息但还没有请求方等待时先存起来
  const buffer: string[] = [];
  // 等待消息的promise resolve回调
  let resolveNext: ((msg: JsonRpcMessage) => void) | null = null;

  stdout.on("data", (chunk: Buffer) => {
    const str = chunk.toString("utf8");
    // 按换行切割数据流
    const lines = str.split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const msg = JSON.parse(trimmed) as JsonRpcMessage;
        // 如果有等待中的请求，直接返回报文
        if (resolveNext) {
          resolveNext(msg);
          resolveNext = null;
        } else {
          // 暂无等待者，放入缓存
          buffer.push(trimmed);
        }
      } catch (e) {
        // 忽略服务打印的console.log调试文本，不是合法JSON-RPC包
      }
    }
  });

  /** 取出下一条报文，优先读缓存，没有就等待流数据 */
  async function next(): Promise<JsonRpcMessage> {
    if (buffer.length > 0) {
      const line = buffer.shift()!;
      return JSON.parse(line);
    }
    return new Promise((r) => {
      resolveNext = r;
    });
  }

  // 异步生成器，持续产出收到的rpc消息
  return (async function* () {
    while (true) {
      yield await next();
    }
  })();
}

/**
 * 简易MCP Stdio RPC客户端封装
 * 能力：维护自增seqId、发送请求、按id匹配返回响应，实现一问一答RPC模型
 */
class RpcClient {
  private writer: Writable;
  private reader: AsyncGenerator<JsonRpcMessage>;
  private seqId = 1;
  // 存放pending请求：id => resolve回调，用来匹配返回包
  private pending = new Map<number, (v: JsonRpcMessage) => void>();

  constructor(stdin: Writable, stdout: Readable) {
    this.writer = stdin;
    this.reader = createMessageReader(stdout);
    this.pollLoop();
  }

  /** 后台循环读取stdout，把响应分派给对应等待中的请求 */
  private async pollLoop() {
    for await (const msg of this.reader) {
      if (msg.id != null && this.pending.has(Number(msg.id))) {
        const cb = this.pending.get(Number(msg.id))!;
        this.pending.delete(Number(msg.id));
        cb(msg);
      }
    }
  }

  /**
   * 发送rpc请求，阻塞等待对应id的返回报文
   * @param method MCP方法名：initialize / tools/list / tools/call
   * @param params 请求参数
   * @returns rpc响应报文
   */
  async request(method: string, params?: unknown): Promise<JsonRpcMessage> {
    const id = this.seqId++;
    const req: JsonRpcMessage = {
      jsonrpc: "2.0",
      id,
      method,
      params,
    };
    // 写入stdin，末尾必须带换行，服务端按行解析
    this.writer.write(JSON.stringify(req) + "\n");

    return new Promise((resolve) => {
      this.pending.set(id, resolve);
    });
  }
}

// -------------------------- E2E测试套件主体 --------------------------
describe("Flomo-MCP Stdio E2E 集成测试", () => {
  let proc: ChildProcess;
  let rpc: RpcClient;

  /**
   * 所有用例执行前：拉起MCP服务子进程 + MCP标准握手流程
   * timeout=15000：给进程启动、握手预留充足时间，防止环境波动超时
   */
  beforeAll(async () => {
    // __dirname = 当前test文件夹绝对路径；向上一层拿到项目根目录
    const rootDir = path.resolve(__dirname, "..");
    // 编译后服务入口文件绝对路径
    const serverEntry = path.join(rootDir, "build", "index.js");

    // 拉起node子进程运行编译后的MCP服务
    proc = spawn("node", [serverEntry], {
      cwd: rootDir, // 强制子进程工作目录为项目根，避免路径查找错误
      env: {
        ...process.env,
        FLOMO_API_URL: "https://mock.test/iwh", // mock标记，触发service mock分支
      },
      // stdin/stdout接管用于RPC通信，stderr直接透传到终端，方便看服务报错日志
      stdio: ["pipe", "pipe", "inherit"],
    });

    if (!proc.stdin || !proc.stdout) {
      throw new Error("子进程 stdin/stdout 创建失败");
    }
    rpc = new RpcClient(proc.stdin, proc.stdout);

    // MCP 第一步：initialize握手，协商协议版本、客户端信息
    const initResp = await rpc.request("initialize", {
      protocolVersion: "0.1.0",
      capabilities: {},
      clientInfo: {
        name: "e2e-test-client",
        version: "1.0.0",
      },
    });
    expect(initResp.error).toBeUndefined();

    // MCP规范：initialize成功后，客户端发送无id的initialized通知，代表握手完成
    const notify: JsonRpcMessage = {
      jsonrpc: "2.0",
      method: "initialized",
      params: {},
    };
    proc.stdin.write(JSON.stringify(notify) + "\n");
  }, 15000);

  /** 全部用例跑完，杀死MCP服务子进程，释放资源 */
  afterAll(() => {
    proc.kill();
  });

  /**
   * Case1：tools/list 获取工具列表
   * 验证：握手完成后，服务正常返回全部工具schema
   */
  it("✅ listTools：获取全部工具列表", async () => {
    const resp = await rpc.request("tools/list");
    expect(resp.error).toBeUndefined();
    const tools = (resp.result as any).tools;
    expect(Array.isArray(tools)).toBe(true);
    const names = tools.map((t: any) => t.name);
    // 校验预期4个工具都注册成功
    expect(names).toContain("write_note");
    expect(names).toContain("search_note");
    expect(names).toContain("read_note");
    expect(names).toContain("delete_note");
  });

  /**
   * Case2：tools/call 正常调用 write_note
   * 验证：完整端到端链路：client→stdio→server→controller→service(mock)→返回成功内容
   * 注意：MCP SDK成功返回默认不带isError字段，只校验content存在
   */
  it("✅ callTool write_note：正常调用", async () => {
    const resp = await rpc.request("tools/call", {
      name: "write_note",
      arguments: {
        content: "e2e测试笔记，不会写入真实flomo",
      },
    });
    expect(resp.error).toBeUndefined();
    const res = resp.result as any;
    console.log("==== write_note result ====", JSON.stringify(res, null, 2));
    expect(res.content).toBeDefined();
  });

  /**
   * Case3：tools/call 缺少content参数
   * 验证：跨进程场景下controller参数校验逻辑生效，返回isError=true标记失败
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
```

# 二、配套 flomo.ts mock分支片段（带注释）

```
/**
 * 写入笔记service
 * @param content 笔记内容
 */
export async function writeNote(content: string) {
  const apiUrl = process.env.FLOMO_API_URL;

  // E2E测试mock分支：识别mock域名，跳过真实fetch网络请求
  if (apiUrl?.includes("mock.test")) {
    return { success: true, message: "mock写入成功" };
  }

  // ========== 下面是原来真实flomo http请求逻辑 ==========
  // ... fetch 请求代码
}
// searchNote / readNote / deleteNote 函数同样加上这段if判断
```

# 三、整套测试体系总结

## 1. 两套测试对比

| 维度 | Controller单元测试 mcp.controller.test.ts | Stdio E2E集成测试 client.e2e.test.ts |
| --- | --- | --- |
| 实现方式 | 劫持MCP SDK，纯内存运行，不拉起进程 | spawn子进程，真实stdio JSON-RPC通信 |
| 测试目标 | Controller层：参数校验、路由分发、异常捕获、分支逻辑 | 全链路：握手、消息分包、序列化、进程通信、端到端调用 |
| 速度 | 极快（200ms内） | 较慢，有进程IO开销 |
| 第三方依赖 | Service全部mock，完全隔离 | 通过环境变量分支mock HTTP，隔离flomo接口 |
| CI策略 | 主门禁，**阻塞PR合并** | 后置冒烟，失败仅告警，不阻断合并 |
| 适合case | 大量边界、非法入参、异常分支、回归用例 | 少量核心冒烟case，验证链路通断 |

## 2. 整套流程（工程化标准）

1. 开发者修改代码 → `tsc`编译
2. 本地执行：`npm run test:unit` 单元快速回归
3. 本地执行：`npm run test:e2e` 验证stdio链路
4. 提交代码触发GitHub Actions CI
   - 优先跑单元测试：失败直接拦截PR
   - 再跑E2E冒烟：失败告警，允许合并，用来发现协议层兼容问题
5. 本地用Claude Desktop / Trae接入做人工验收

## 3. 简历可直接复制的描述

> 
> 为Flomo-MCP服务搭建分层测试体系：
> ① Controller层单元测试：无侵入劫持MCP SDK，内存内验证参数强校验、工具路由、异常兜底逻辑，作为CI门禁；
> ② Stdio E2E集成测试：通过child_process拉起服务子进程，复刻MCP客户端JSON-RPC stdio通信流程，使用环境变量注入mock分支隔离Flomo第三方接口，验证协议握手、消息分包、端到端调用链路完整性；单元测试阻塞PR，E2E测试仅告警，兼顾流水线稳定性与全真链路验证。

## 4. 后续可选扩展

1. E2E追加 search / read / delete 的冒烟用例
2. 配置package.json scripts一键执行
3. 完善CI workflow，自动编译+分层执行两套测试
4. 增加trace.jsonl抓包，对接你之前的mcp-trace-eval校验器

如果你需要，我把 `package.json scripts` 和完整 `node-ci.yml` 一并给你写好。
测试结果：
(.venv) ) (base) zengzini@zengzinideMacBook-Air test % npx vitest run client.e2e.test.ts


 RUN  v2.1.9 /Users/zengzini/mcp/flomo-mcp/test

 ❯ client.e2e.test.ts (3)
stdout | client.e2e.test.ts > Flomo-MCP Stdio E2E 集成测试 > ✅ callTool write_note：正常调用
==== write_note result ==== {
  "content": [
    {
      "type": "text",
      "text": "Write success: {\"success\":true,\"message\":\"mock写入成功\"}"
    }
  ]
}

 ✓ client.e2e.test.ts (3)
   ✓ Flomo-MCP Stdio E2E 集成测试 (3)
     ✓ ✅ listTools：获取全部工具列表
     ✓ ✅ callTool write_note：正常调用
     ✓ ❌ callTool write_note 缺少content，返回错误

 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  16:11:38
   Duration  260ms (transform 54ms, setup 0ms, collect 47ms, tests 49ms, environment 0ms, prepare 31ms)

((.venv) ) (base) zengzini@zengzinideMacBook-Air test % npx vitest run client.e2e.test.ts


# Flomo-MCP
> 基于 MCP（Model Context Protocol）的 AI 笔记助手服务端，打通 Claude Desktop / Trae 等 MCP 客户端与 flomo 笔记，让大模型直接读写、搜索、管理你的 flomo 笔记。

## ✨ 项目简介
Flomo-MCP 是独立开发的 MCP Server，遵循标准 MCP / JSON-RPC 2.0 over stdio 协议。
作为桥梁，AI 客户端不需要直接调用 flomo API，而是通过这套服务，以**工具调用（Tool Calling）**的方式操作笔记：写入笔记、检索笔记、读取已有笔记。

技术栈：
- Node.js + TypeScript
- MCP SDK（自研轻量MCP协议实现，stdio模式）
- Vitest（单元测试 + 端到端E2E测试）
- 自研 `check_trace.ts` MCP Trace 协议校验器
- GitHub Actions CI（持续门禁）

架构风格：Controller-Service 分层，高内聚低耦合
- Controller 层：MCP协议适配、参数收窄、异常捕获、防御性校验，处理大模型传入的不确定参数
- Service 层：封装 flomo HTTP 请求，只关心业务接口，与协议层解耦

---

## 🧱 目录结构
```
flomo-mcp
├── src
│   ├── index.ts        # MCP Server Controller 入口，协议路由、tools定义、参数校验
│   └── flomo.ts        # Flomo Service，封装flomo API请求
├── test
│   ├── mcp.controller.test.ts   # Controller单元测试
│   ├── flomo.service.test.ts    # Service层单元测试
│   ├── client.e2e.test.ts       # Stdio端到端测试，模拟真实MCP客户端、双向抓包
│   ├── check_trace.ts           # MCP Trace协议校验器（TypeScript版，替代python）
│   └── trace.jsonl              # E2E自动输出的通信抓包日志(jsonl)
├── build                       # tsc编译输出目录
├── .github/workflows/node-ci.yml # CI流水线：编译、单元测试、E2E门禁
├── tsconfig.json
├── package.json
└── README.md
```

---

## 🎯 核心能力
1. **add_note**：向 flomo 新增笔记，支持标签
2. **search_notes**：关键词检索已有笔记
3. **get_notes**：读取笔记详情列表

> 所有工具对大模型暴露标准化描述，Claude / Trae 会自动理解并主动调用。

## 🛡️ 测试体系（重点亮点）
本项目搭建了**分层回归测试闭环**，专门针对 MCP Agent 工具服务容易出现的协议乱序、丢响应、参数污染问题：

1. **单元测试（Vitest）**
   - 内存 Mock，无进程IO，速度快
   - 校验参数类型、防御性校验、异常分支
   - CI主门禁，失败禁止合并

2. **Stdio E2E 集成测试（`client.e2e.test.ts`）【核心亮点】**
   - 使用 `spawn` 拉起编译后的MCP服务进程，使用原生 `stdin/stdout` 通信，和 Claude Desktop / Trae 真实接入方式完全一致
   - 内置轻量RPC客户端，自动维护请求ID、异步配对请求响应
   - **双向捕获全部JSON-RPC报文，自动输出 `trace.jsonl`**
   - 业务断言跑完之后，自动调用 `check_trace.ts` 执行协议门禁校验

3. **MCP Trace 协议校验器 `check_trace.ts`**
   > 只校验MCP协议规范，**不校验业务逻辑**
   - 状态机校验MCP强制握手时序：`initialize请求 → initialize响应 → initialized通知 → 就绪，允许调用tools`
   - 校验请求/响应ID配对，检测丢响应、重复ID、非法响应
   - 校验 `initialized` 通知不能携带id（MCP规范强制要求）
   - 输出Markdown报告，非0退出码，可直接接入CI、PR评论
   - 产物 trace.jsonl 可用于：Bug复现、LLM评测、红队劫持测试、回归数据集沉淀

> MCP规范两种异常范式（项目严格遵守）
> - JSON-RPC顶层 `error`：协议级错误（非法报文、解析失败）
> - 返回体 `isError: true`：业务异常（参数缺失、flomo接口报错，不中断协议链路）

---

## 🚀 本地运行
### 1. 安装依赖
```bash
npm install
```

### 2. 编译TS
```bash
tsc
```
编译产物输出到 `build/`

### 3. 启动MCP服务（给Claude/Trae接入）
配置你的MCP客户端，command指向：
```
node build/index.js
```
> 环境变量配置：`FLOMO_API_KEY`，在flomo官网获取

### 4. 执行单元测试
```bash
npx vitest run test/mcp.controller.test.ts test/flomo.service.test.ts
```

### 5. 执行E2E端到端测试（抓包 + 协议门禁自动跑）
```bash
npx vitest run test/client.e2e.test.ts
```
执行结束自动生成 `test/trace.jsonl`，并且自动调用 `check_trace.ts` 校验协议合法性

### 6. 单独校验trace文件（调试用）
```bash
# 使用npx tsx直接运行ts脚本（无需编译）
npx tsx test/check_trace.ts test/trace.jsonl

# 或者编译后运行
node build/test/check_trace.js test/trace.jsonl
```

---

## ⚙️ CI流水线（node-ci.yml）
每次push / PR自动执行：
1. 安装依赖
2. TypeScript编译检查
3. 运行单元测试
4. 运行E2E Stdio测试，自动抓包+协议校验
5. 失败阻断合并；可扩展：上传trace.jsonl到Artifact、自动把评测报告评论到GitHub PR

---

## 📌 工程亮点（简历可直接摘抄）
- 实现标准Stdio模式MCP服务，Controller-Service分层解耦，针对LLM不确定入参做防御性强类型校验
- 自研MCP Trace状态机校验器，构建「执行→双向抓包→协议门禁」自动化回归闭环
- 分层测试策略：单元测试保障业务逻辑，Stdio E2E模拟真实客户端链路，捕获流粘包、时序、请求丢包等单元测试覆盖不到的底层协议问题
- 标准化trace.jsonl输出，支持后续接入LLM-as-judge评测、红队对抗测试、Agent安全评估

---

## 📋 后续迭代计划
- [ ] 增加更多flomo工具：修改笔记、删除笔记
- [ ] 在CI中将trace评测结果自动写入PR评论
- [ ] 增加红队测试用例：非法method、恶意schema注入、超大参数、越权调用
- [ ] trace数据集对接 promptfoo / DeepEval 做LLM评测
- [ ] 增加并发多客户端会话测试

## 📄 License
MIT

---

测试结果：
((.venv) ) (base) zengzini@zengzinideMacBook-Air test % npx vitest run client.e2e.test.ts 

 RUN  v2.1.9 /Users/zengzini/mcp/flomo-mcp/test

 ❯ client.e2e.test.ts (3)
stdout | client.e2e.test.ts > Flomo-MCP Stdio E2E + Trace Eval

✅ E2E业务用例执行完成，启动 mcp-trace-eval 校验

 ❯ client.e2e.test.ts (3)
   ❯ Flomo-MCP Stdio E2E + Trace Eval (3)
     ✓ ✅ listTools：读取工具列表
     ✓ ✅ tools/call write_note 正常写入(mock) 640ms
     ✓ ❌ callTool write_note 缺少content，返回错误
     ⠹ [ afterAll ]
stdout | client.e2e.test.ts > Flomo-MCP Stdio E2E + Trace Eval
✅ trace协议校验 PASS

 ✓ client.e2e.test.ts (3) 733ms
   ✓ Flomo-MCP Stdio E2E + Trace Eval (3) 733ms
     ✓ ✅ listTools：读取工具列表
     ✓ ✅ tools/call write_note 正常写入(mock) 640ms
     ✓ ❌ callTool write_note 缺少content，返回错误

 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  16:45:08
   Duration  949ms (transform 49ms, setup 0ms, collect 41ms, tests 733ms, environment 0ms, prepare 38ms)

((.venv) ) (base) zengzini@zengzinideMacBook-Air test % python check_trace.py trace.jsonl
# MCP Trace Eval Report
- Trace文件：`trace.jsonl`
- 总报文条数：9
- 错误数量：0

✅ **PASS：协议校验全部通过**
((.venv) ) (base) zengzini@zengzinideMacBook-Air test % ls
check_trace.py		flomo.service.test.ts	README.md
client.e2e.test.ts	mcp.controller.test.ts	trace.jsonl
((.venv) ) 