/**
 * @file flomo.ts
 * @desc Flomo 服务封装类
 * 协议说明：Flomo IWH Webhook 仅支持单向写入笔记，没有官方开放读取/搜索/删除接口
 * 实现策略：
 *  - writeNote：请求真实 Flomo IWH webhook，写入笔记到你的账号
 *  - searchNote / readNote / deleteNote：内存Mock，用于MCP工具调试演示、简历项目展示
 */
interface FlomoClientOptions {
  apiUrl: string; // Flomo IWH 完整webhook地址
}

export class FlomoClient {
  // 保存传入的IWH地址
  private readonly apiUrl: string;

  /**
   * 内存模拟数据库（仅本地生效，服务重启数据重置）
   * 用于search / read / delete 三个模拟工具
   */
  private readonly mockDatabase = [
    { id: 1, content: "今天学习了 MCP 协议 #AI", tag: "AI", created_at: "2026-12-11 10:00:00" },
    { id: 2, content: "买牛奶、鸡蛋、面包 #生活", tag: "生活", created_at: "2026-12-11 11:30:00" },
    { id: 3, content: "TypeScript 接口与泛型练习 #技术", tag: "技术", created_at: "2026-12-11 14:00:00" },
  ];

  /**
   * 构造函数：接收IWH地址，初始化实例
   * @param opts 配置对象 {apiUrl: IWH完整链接}
   */
  constructor({ apiUrl }: FlomoClientOptions) {
    this.apiUrl = apiUrl;
  }

  /**
   * writeNote：调用真实Flomo IWH webhook写入笔记
   * @param content 笔记文本内容
   * @returns 写入成功的返回信息
   */
  async writeNote({ content }: { content: string }) {
    // 参数校验：内容不能为空
    if (!content) {
      throw new Error("invalid content");
    }
    // 校验IWH地址是否存在
    if (!this.apiUrl) {
      throw new Error("FLOMO_API_URL(iwh完整地址) 未配置");
    }
    // ===== MOCK分支：E2E测试专用，不走fetch =====
    if (this.apiUrl?.includes("mock.test")) {
    // 返回成功，controller拿到后组装 isError:false
    return { success: true, message: "mock写入成功" };
    }

    // ⚠️ 重点：IWH是完整链接，不能拼接任何额外path
    const resp = await fetch(this.apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }), // Flomo IWH固定请求体格式：{content: "xxx"}
    });

    // 读取接口原始响应文本，方便排错
    const text = await resp.text();
    // HTTP状态非2xx，抛出异常带上原始响应
    if (!resp.ok) {
      throw new Error(`flomo webhook request failed, status:${resp.status}, response:${text}`);
    }
    return { success: true, message: "笔记提交到flomo成功", rawResponse: text };
  }

  /**
   * searchNote：关键词搜索笔记（本地内存Mock）
   * @param keyword 搜索关键词，匹配content或者tag标签
   */
  async searchNote({ keyword }: { keyword: string }) {
    if (!keyword) {
      throw new Error("keyword is required");
    }
    // 过滤：内容包含关键词 或者 tag包含关键词
    const results = this.mockDatabase.filter(item =>
      item.content.includes(keyword) || item.tag.includes(keyword)
    );
    return {
      keyword,
      total: results.length, // 匹配总数
      data: results,        // 匹配笔记列表
    };
  }

  /**
   * readNote：根据ID读取单条笔记（本地内存Mock）
   * @param id 笔记ID数字
   */
  async readNote({ id }: { id: number }) {
    if (!id) {
      throw new Error("note id is required");
    }
    const note = this.mockDatabase.find(item => item.id === id);
    if (!note) {
      throw new Error(`找不到 ID 为 ${id} 的笔记`);
    }
    return note;
  }

  /**
   * deleteNote：删除笔记（本地内存Mock）
   * @param id 笔记ID数字
   */
  async deleteNote({ id }: { id: number }) {
    if (!id) {
      throw new Error("note id is required");
    }
    // Mock场景：固定ID=3模拟权限不足的异常分支，用来演示错误返回
    if (id === 3) {
      throw new Error(`无法删除 ID 为 ${id} 的笔记，权限不足(mock模拟)`);
    }
    const note = this.mockDatabase.find(item => item.id === id);
    if (!note) {
      throw new Error(`找不到 ID 为 ${id} 的笔记，无法删除`);
    }
    return {
      success: true,
      message: `笔记 (ID: ${id}) 已成功删除(mock模拟)`,
    };
  }
}
