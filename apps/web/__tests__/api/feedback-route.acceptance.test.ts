/**
 * BFF 反馈接入验收测试（红队） — 主路由
 *
 * 覆盖端点：
 *   - POST /api/feedback          （提交）
 *   - GET  /api/feedback/mine     （我的列表）
 *
 * 基于设计文档契约规约，黑盒视角；不读取蓝队实现。
 *
 * 谓词覆盖：
 *   F-1: 未登录 GET /api/feedback/mine → 401 {error:"Unauthorized"}
 *   F-2: 合法 POST → BFF 注入 serviceKey=svc-ai-todo + 透传 cookie，上游 {feedback:{id,status:"PENDING"}} 透传前端
 *   F-3: type="HACK" → BFF 前置校验 400，fetch 未被调用
 *   F-4: attachments 5 张 https url → BFF 前置校验 400，fetch 未被调用
 *   输入边界：空 description / 非法 attachment url / 超量附件
 *   BFF 透传：上游 4xx（400/401/403/404/413/429）/ 5xx / 网络超时
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { makeGET, makePOST } from "../helpers/make-request";

// ── mock auth ─────────────────────────────────────────────────────────────────

const mockGetUserFromRequest = vi.fn();

vi.mock("@/lib/auth", () => ({
  getUserFromRequest: (...args: unknown[]) => mockGetUserFromRequest(...args),
}));

// ── mock route-timing（容忍路由是否使用） ─────────────────────────────────────

vi.mock("@/lib/route-timing", () => ({
  createRouteTimer: vi.fn().mockImplementation(() => ({
    track: vi.fn().mockImplementation((_name: string, fn: () => unknown) => fn()),
    json: vi
      .fn()
      .mockImplementation((data: unknown, init?: ResponseInit) => Response.json(data, init)),
    empty: vi.fn().mockImplementation((status: number) => new Response(null, { status })),
  })),
}));

// ── mock upstream fetch（user.stringzhao.life） ─────────────────────────────

const mockFetch = vi.fn();

beforeEach(() => {
  // 默认拦截所有 fetch（BFF 应当只通过 global fetch 调用上游）
  mockFetch.mockReset();
  // 提供一个兜底成功响应，单个用例可覆写
  mockFetch.mockResolvedValue(
    new Response(JSON.stringify({ feedback: { id: "fb-1", status: "PENDING" } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  );
});

// 让测试在 import 路由前就能注入 mock
(globalThis as { fetch: typeof fetch }).fetch = mockFetch as unknown as typeof fetch;

// ── 常量 ─────────────────────────────────────────────────────────────────────

const USER = { id: "user-1", email: "test@example.com" };
const SERVICE_KEY = "svc-ai-todo";

// ── helpers ──────────────────────────────────────────────────────────────────

function makeGETWithCookie(path: string, cookie: string): NextRequest {
  const url = new URL(path, "http://localhost");
  return new NextRequest(url, { headers: { cookie } });
}

function makePOSTWithCookie(path: string, body: unknown, cookie: string): NextRequest {
  return new NextRequest(new URL(path, "http://localhost"), {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify(body),
  });
}

/** 从被 spy 的 fetch 调用里解析 body（支持 string | undefined） */
function readBody(initBody: BodyInit | null | undefined): Record<string, unknown> {
  if (!initBody) return {};
  if (typeof initBody === "string") {
    try {
      return JSON.parse(initBody);
    } catch {
      return {};
    }
  }
  return {};
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/feedback/mine
// ─────────────────────────────────────────────────────────────────────────────

describe("GET /api/feedback/mine — BFF 我的反馈列表", () => {
  beforeEach(() => {
    mockGetUserFromRequest.mockResolvedValue(USER);
  });

  it("F-1: 未登录 → 401 { error: 'Unauthorized' }", async () => {
    mockGetUserFromRequest.mockResolvedValue(null);
    const { GET } = await import("@/app/api/feedback/mine/route");
    const res = await GET(makeGET("/api/feedback/mine"));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body).toEqual({ error: "Unauthorized" });
    // 未登录必须不打上游
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("F-2(列表): 已登录 → 透传 cookie 调上游，上游 {feedbacks:[...]} 原样返回", async () => {
    const upstreamPayload = {
      feedbacks: [
        {
          id: "fb-1",
          status: "PENDING",
          messages: [{ authorRole: "USER", content: "hi" }],
        },
      ],
    };
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify(upstreamPayload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    const { GET } = await import("@/app/api/feedback/mine/route");
    const res = await GET(makeGETWithCookie("/api/feedback/mine", "session=abc"));

    expect(res.status).toBe(200);
    const body = await res.json();
    // 透传不包覆：字段逐字一致
    expect(body).toEqual(upstreamPayload);
    expect(Array.isArray(body.feedbacks)).toBe(true);
    expect(body.feedbacks[0].messages[0]).toEqual({ authorRole: "USER", content: "hi" });

    // 断言 BFF 把 cookie 透传到上游 fetch
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0];
    const headers = new Headers(init?.headers ?? undefined);
    expect(headers.get("cookie")).toBe("session=abc");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/feedback
// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/feedback — BFF 提交反馈", () => {
  beforeEach(() => {
    mockGetUserFromRequest.mockResolvedValue(USER);
  });

  it("F-2: 合法 body(type=BUG) → BFF 注入 serviceKey=svc-ai-todo 并透传 cookie，上游结果透传", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ feedback: { id: "fb-42", status: "PENDING" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    const { POST } = await import("@/app/api/feedback/route");
    const res = await POST(
      makePOSTWithCookie(
        "/api/feedback",
        { type: "BUG", description: "登录按钮点不动" },
        "access_token=tok"
      )
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ feedback: { id: "fb-42", status: "PENDING" } });

    // 跨系统数据流：BFF 必须把 serviceKey 注入 body、cookie 注入 headers
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [upstreamUrl, init] = mockFetch.mock.calls[0];
    expect(String(upstreamUrl)).toContain("/api/feedback");
    const upstreamBody = readBody(init?.body);
    expect(upstreamBody.serviceKey).toBe(SERVICE_KEY);
    const headers = new Headers(init?.headers ?? undefined);
    expect(headers.get("cookie")).toBe("access_token=tok");
  });

  it("F-2: serviceKey 必须由 BFF 注入（前端 body 不应含 serviceKey 字段也能成功）", async () => {
    const { POST } = await import("@/app/api/feedback/route");
    await POST(
      makePOSTWithCookie("/api/feedback", { type: "SUGGESTION", description: "x" }, "c=1")
    );
    const [, init] = mockFetch.mock.calls[0];
    const upstreamBody = readBody(init?.body);
    expect(upstreamBody.serviceKey).toBe(SERVICE_KEY);
    // 前端不传 serviceKey（请求体里本就没有）
    expect(upstreamBody.type).toBe("SUGGESTION");
  });

  it("F-3: type='HACK' → BFF 前置校验 400，不打上游", async () => {
    const { POST } = await import("@/app/api/feedback/route");
    const res = await POST(
      makePOSTWithCookie("/api/feedback", { type: "HACK", description: "x" }, "c=1")
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toHaveProperty("error");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("边界: description trim 后为空 → BFF 前置校验 400（不打上游）", async () => {
    const { POST } = await import("@/app/api/feedback/route");
    const res = await POST(
      makePOSTWithCookie("/api/feedback", { type: "BUG", description: "   " }, "c=1")
    );
    expect(res.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("F-4: attachments 含 5 张 https url → BFF 前置校验 400（不打上游）", async () => {
    const { POST } = await import("@/app/api/feedback/route");
    const res = await POST(
      makePOSTWithCookie(
        "/api/feedback",
        {
          type: "BUG",
          description: "x",
          attachments: [
            "https://a.com/1.png",
            "https://a.com/2.png",
            "https://a.com/3.png",
            "https://a.com/4.png",
            "https://a.com/5.png",
          ],
        },
        "c=1"
      )
    );
    expect(res.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("边界: attachments 含 4 张 https url → 通过前置校验，打到上游", async () => {
    const { POST } = await import("@/app/api/feedback/route");
    await POST(
      makePOSTWithCookie(
        "/api/feedback",
        {
          type: "BUG",
          description: "x",
          attachments: [
            "https://a.com/1.png",
            "https://a.com/2.png",
            "https://a.com/3.png",
            "https://a.com/4.png",
          ],
        },
        "c=1"
      )
    );
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("边界: attachments 含非 https（http）url → BFF 前置校验 400（不打上游）", async () => {
    const { POST } = await import("@/app/api/feedback/route");
    const res = await POST(
      makePOSTWithCookie(
        "/api/feedback",
        { type: "BUG", description: "x", attachments: ["http://a.com/1.png"] },
        "c=1"
      )
    );
    expect(res.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 上游错误透传：BFF 不吞错误码
// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/feedback — 上游错误码透传", () => {
  beforeEach(() => {
    mockGetUserFromRequest.mockResolvedValue(USER);
  });

  it.each([
    ["invalid_input", 400, { error: "invalid_input", code: "invalid_input" }],
    ["rate_limited", 429, { error: "rate_limited", code: "rate_limited" }],
    ["forbidden", 403, { error: "forbidden", code: "forbidden" }],
  ] as const)("上游 %s → 透传 status=%i + body", async (_label, status, payload) => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
      })
    );
    const { POST } = await import("@/app/api/feedback/route");
    const res = await POST(
      makePOSTWithCookie("/api/feedback", { type: "BUG", description: "x" }, "c=1")
    );
    expect(res.status).toBe(status);
    const body = await res.json();
    expect(body).toHaveProperty("error");
  });

  it("上游 401 unauthorized → 透传 401", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "unauthorized", code: "unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })
    );
    const { POST } = await import("@/app/api/feedback/route");
    const res = await POST(
      makePOSTWithCookie("/api/feedback", { type: "BUG", description: "x" }, "c=1")
    );
    expect(res.status).toBe(401);
  });

  it("上游 5xx → BFF 返回 502 { error: '反馈服务暂时不可用' }", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "internal" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      })
    );
    const { POST } = await import("@/app/api/feedback/route");
    const res = await POST(
      makePOSTWithCookie("/api/feedback", { type: "BUG", description: "x" }, "c=1")
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({ error: "反馈服务暂时不可用" });
  });

  it("上游网络超时（fetch reject） → BFF 返回 502 { error: '反馈服务暂时不可用' }", async () => {
    mockFetch.mockRejectedValueOnce(new Error("network timeout"));
    const { POST } = await import("@/app/api/feedback/route");
    const res = await POST(
      makePOSTWithCookie("/api/feedback", { type: "BUG", description: "x" }, "c=1")
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({ error: "反馈服务暂时不可用" });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// preferredRegion 约定（hkg1）
// ─────────────────────────────────────────────────────────────────────────────

describe("BFF 路由区域约定", () => {
  it("POST /api/feedback 导出 preferredRegion=hkg1", async () => {
    const mod = await import("@/app/api/feedback/route");
    expect(mod.preferredRegion).toBe("hkg1");
  });

  it("GET /api/feedback/mine 导出 preferredRegion=hkg1", async () => {
    const mod = await import("@/app/api/feedback/mine/route");
    expect(mod.preferredRegion).toBe("hkg1");
  });
});
