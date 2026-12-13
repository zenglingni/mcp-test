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
      // 模拟flomo正常返回200，响应文本Write success
      .reply(200, "Write success");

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
/*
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
   Start at  15:06:36
   Duration  299ms (transform 61ms, setup 0ms, collect 78ms, tests 41ms, environment 0ms, prepare 29ms)

((.venv) ) (base) zengzini@zengzinideMacBook-Air test % 
*/