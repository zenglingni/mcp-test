// 原始 JS 对象
const obj = {
  success: true,
  content: "hello mcp"
};

console.log(obj);

// 1. stringify：对象转字符串
const jsonStr = JSON.stringify(obj);
console.log(jsonStr);
// 输出字符串：{"success":true,"content":"hello mcp"}
// 类型：string

//格式化的 stringify（调试 MCP 必用）
const jsonStr1 = JSON.stringify(obj, null, 2);
console.log(jsonStr1);

// 2. parse：字符串转回对象
const backObj = JSON.parse(jsonStr);
console.log(backObj.success); 
console.log(backObj.content); 
// 输出 true
// 类型：Object

/*
((.venv) ) (base) zengzini@zengzinideMacBook-Air flomo-mcp % node test.js                                   
{ success: true, content: 'hello mcp' }
{"success":true,"content":"hello mcp"}
{
  "success": true,
  "content": "hello mcp"
}
true
hello mcp
*/
/*

# JSON.stringify 和 JSON.parse 对照
- `JSON.stringify(jsVal)`：JS对象 → **JSON字符串**（序列化）
- `JSON.parse(jsonStr)`：JSON字符串 → **JS对象**（反序列化）

```typescript
// 原始 JS 对象
const obj = {
  success: true,
  content: "hello mcp"
};

// 1. stringify：对象转字符串
const jsonStr = JSON.stringify(obj);
console.log(jsonStr);
// 输出字符串：{"success":true,"content":"hello mcp"}
// 类型：string

// 2. parse：字符串转回对象
const backObj = JSON.parse(jsonStr);
console.log(backObj.success); 
// 输出 true
// 类型：Object
```

## 带格式化的 stringify（调试MCP必用）
```typescript
// null 是过滤key，2 代表缩进空格
const jsonStr = JSON.stringify(obj, null, 2);
console.log(jsonStr);
```
输出：
```json
{
  "success": true,
  "content": "hello mcp"
}
```

## 关键区别表
| 函数 | 输入 | 输出 | 用途 |
|---|---|---|---|
| JSON.stringify | JS对象/数组 | JSON字符串 | 日志打印、stdio传输、存trace文件、http发报文 |
| JSON.parse | JSON格式字符串 | JS对象/数组 | 收到后端/stdio的报文，解析成js变量读取 |

## ⚠️ 重要限制（MCP通信踩坑点）
JSON **不支持**：`undefined`、函数、Symbol、循环引用
- `stringify` 遇到 `undefined` / 函数：直接丢弃这个key
```ts
const test = {a: undefined, fn: ()=>{}}
console.log(JSON.stringify(test)) // {} 空对象！
```
- `parse` 只能接受**合法JSON字符串**，格式错直接抛异常（属于Promise异常源头之一）
```ts
// ❌ 报错，不是合法json
JSON.parse("{name: 'test'}") 
```

## 在你的MCP场景完整例子
```typescript
async function demo() {
  const writeRes = await client.callTool({
    name: "write_note",
    arguments: { content: "测试parse和stringify" }
  });
  // 对象转字符串，写入trace日志
  const str = JSON.stringify(writeRes, null, 2);
  console.log("报文：", str);

  // 假设从stdio读到一段json字符串，转回对象
  const restore = JSON.parse(str);
  console.log(restore.content);
}
```

## 一句话口诀
**stringify 打包成字符串发出去；parse 拆开字符串变回对象用。**

要不要我写一段 try/catch 包裹的健壮版本，专门捕获 JSON.parse 解析失败？MCP 做trace日志很常用。
```js
const jsonStr = JSON.stringify(obj, null, 2);
```
`JSON.stringify(value, replacer, space)` 一共三个参数：

1. **第1个参数 `obj`**
要序列化的 JS 对象/数组，你想转成 JSON 的变量。

2. **第2个参数 `null` → replacer**
用来**过滤、转换字段**
- 传 `null`：**保留全部key，不过滤任何字段**
- 也可以传数组，比如 `['name','content']`，只导出指定key
- 也可以传回调函数，自定义每个字段怎么转换

3. **第3个参数 `2` → space，缩进**
用来美化输出、增加换行和空格：
- 数字 `2` = 每一层缩进 **2个空格**
- 如果不传这个参数：输出**紧凑单行JSON（传输用）**
- 如果传 `\t`，就是tab缩进

---
### 对比例子
```ts
const obj = {success:true, content:"hello mcp"};

// 紧凑版（发报文、传输用）
JSON.stringify(obj)
// {"success":true,"content":"hello mcp"}

// 美化版（日志查看、调试用，就是你这句）
JSON.stringify(obj, null, 2)
```
美化输出结果：
```json
{
  "success": true,
  "content": "hello mcp"
}
```

## 在你这个MCP项目里的分工
✅ 发给服务端的报文：直接 `JSON.stringify(obj)` 紧凑一行，MCP stdio协议要求一行一条json
✅ 日志打印看报文：`JSON.stringify(obj, null, 2)`，格式化方便阅读

一句话总结：
> `null` = 所有字段都保留；`2` = 缩进2空格，输出好看的带换行JSON。
*/