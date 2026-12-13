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

//格式化的 stringify（调试 MCP 必用）
const jsonStr1 = JSON.stringify(obj, null, 2);
console.log(jsonStr1);

// 2. parse：字符串转回对象
const backObj = JSON.parse(jsonStr);
console.log(backObj.success); 
console.log(backObj.content); 
// 输出 true
// 类型：Object

