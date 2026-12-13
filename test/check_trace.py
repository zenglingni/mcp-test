#!/usr/bin/env python3
"""
@file check_trace.py
@name mcp-trace-eval
@desc MCP trace.jsonl 协议校验器
输入：trace.jsonl（包含direction/ts/payload的双向报文记录）
校验能力：
  1. 文件、json基础合法性校验
  2. JSON-RPC 2.0 基础字段校验（jsonrpc="2.0"）
  3. MCP握手时序状态机：initialize请求 → 服务端响应 → initialized通知
  4. 请求响应配对：所有带id的客户端请求，必须收到同id服务端响应
  5. 非法顺序拦截：握手没完成，禁止调用tools/list / tools/call

退出码约定（和E2E脚本联动）
0: 全部校验通过
1: 文件不存在 / JSON解析异常
2: 时序错误 / 请求响应不匹配（协议门禁失败）
3: schema字段非法
输出：Markdown格式报告，可直接写入GitHub PR评论
"""
import sys
import json
from pathlib import Path
from typing import List, Dict, Any

EXIT_OK = 0
EXIT_FILE_ERR = 1
EXIT_SEQ_ERR = 2
EXIT_SCHEMA_ERR = 3


def load_trace(trace_path: str) -> List[Dict[str, Any]]:
    """加载trace.jsonl，逐行解析json，跳过空行"""
    p = Path(trace_path)
    if not p.exists():
        print(f"❌ Trace 文件不存在: {trace_path}")
        sys.exit(EXIT_FILE_ERR)
    records = []
    with p.open("r", encoding="utf-8") as f:
        for line_no, raw in enumerate(f, start=1):
            raw = raw.strip()
            if not raw:
                continue
            try:
                rec = json.loads(raw)
            except Exception as e:
                print(f"❌ 第{line_no}行JSON解析失败: {e}")
                sys.exit(EXIT_FILE_ERR)
            records.append(rec)
    return records


def validate_basic_schema(rec: Dict[str, Any]) -> List[str]:
    """单条trace记录基础schema校验"""
    err = []
    if "direction" not in rec or rec["direction"] not in ("client->server", "server->client"):
        err.append("direction 非法，仅支持 client->server / server->client")
    if "ts" not in rec or not isinstance(rec["ts"], (int, float)):
        err.append("ts时间戳缺失或类型错误")
    payload = rec.get("payload", {})
    if payload.get("jsonrpc") != "2.0":
        err.append('payload.jsonrpc 必须等于 "2.0"')
    return err


def main():
    if len(sys.argv) != 2:
        print("用法：python check_trace.py trace.jsonl")
        sys.exit(EXIT_FILE_ERR)
    trace_path = sys.argv[1]
    records = load_trace(trace_path)

    errors: List[str] = []
    pending_req: Dict[int, Dict[str, Any]] = {}  # id: 请求记录，等待响应
    phase = "before_init"  # 状态机阶段：before_init -> wait_init_resp -> wait_initialized_notify -> ready

    for idx, rec in enumerate(records):
        schema_errs = validate_basic_schema(rec)
        if schema_errs:
            for se in schema_errs:
                errors.append(f"[{idx}] schema错误: {se}")
            continue

        direction = rec["direction"]
        payload = rec["payload"]
        method = payload.get("method")
        msg_id = payload.get("id")

        # 【核心修复点】所有客户端带id请求统一入pending，不再在状态机里单独登记，解决id找不到的bug
        if direction == "client->server":
            if msg_id is not None and method is not None:
                pending_req[msg_id] = rec

        # MCP握手时序状态机
        if phase == "before_init":
            if direction == "client->server" and method == "initialize":
                phase = "wait_init_resp"
            else:
                errors.append(f"[{idx}] 时序错误：第一条消息必须是 client->server initialize")
        elif phase == "wait_init_resp":
            if direction == "server->client" and msg_id in pending_req:
                req_rec = pending_req[msg_id]
                req_method = req_rec["payload"].get("method")
                if req_method == "initialize":
                    phase = "wait_initialized_notify"
            elif direction == "client->server" and method == "initialized":
                errors.append(f"[{idx}] 时序错误：必须先收到initialize响应，才能发送initialized通知")
            elif direction == "client->server" and method is not None:
                errors.append(f"[{idx}] 时序错误：握手未完成，不允许发起 {method}")
        elif phase == "wait_initialized_notify":
            if direction == "client->server" and method == "initialized":
                if msg_id is not None:
                    errors.append(f"[{idx}] initialized通知不允许携带id（通知无id）")
                phase = "ready"
            elif direction == "client->server" and method is not None:
                errors.append(f"[{idx}] 时序错误：必须发送initialized通知后，才能调用tools")

        # 服务端响应：匹配id，清除pending
        if direction == "server->client":
            if msg_id is not None:
                if msg_id not in pending_req:
                    errors.append(f"[{idx}] 收到未知id={msg_id}的响应，无对应客户端请求")
                else:
                    pending_req.pop(msg_id)

    # 遍历结束，还有请求没有收到响应
    for rid, r in pending_req.items():
        m = r["payload"].get("method")
        errors.append(f"请求 id={rid}, method={m} 没有收到服务端响应")

    # 校验是否完整走完握手
    if phase != "ready":
        errors.append("MCP握手流程不完整，未走完 initialize → 响应 → initialized通知")

    # 输出Markdown报告
    print("# MCP Trace Eval Report")
    print(f"- Trace文件：`{trace_path}`")
    print(f"- 总报文条数：{len(records)}")
    print(f"- 错误数量：{len(errors)}")
    print()
    if not errors:
        print("✅ **PASS：协议校验全部通过**")
        sys.exit(EXIT_OK)
    else:
        print("❌ **FAIL：检测到协议/时序问题**")
        for e in errors:
            print(f"- {e}")
        sys.exit(EXIT_SEQ_ERR)


if __name__ == "__main__":
    main()
