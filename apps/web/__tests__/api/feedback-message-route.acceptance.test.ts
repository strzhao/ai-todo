/**
 * BFF 反馈接入验收测试（红队） — 追加消息
 *
 * 覆盖端点：
 *   - POST /api/feedback/[id]/messages
 *
 * 基于设计文档契约规约，黑盒视角。
 *
 * 契约要点：
 *   - 前置校验：content trim 后为空 → 400（不打上游）
 *   - 未登录 → 401 { error: "Unauthorized" }
 *   - serviceKey 由 BFF 注入，cookie 透传
 *   - 上游成功 → { message: { id, content, createdAt } }（不包覆）
 *   - 上游 feedback_not_found → 404；5xx/网络 → 502
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { makePOST, makeRouteContext } from "../helpers/make-request";

// ── mock auth ─────────────────────────────────────────────────────────────────

const mockGetUserFromRequest = vi.fn();

vi.mock("@/lib/auth", () => ({
  getUserFromRequest: (...args: unknown[]) => mockGetUserFromRequest(...args),
}));

vi.mock("@/lib/route-timing", () => ({
  createRouteTimer: vi.fn().mockImplementation(() => ({
    track: vi.fn().mockImplementation((_name: string, fn: () => unknown) => fn()),
    json: vi
      .fn()
      .mockImplementation((data: unknown, init?: ResponseInit) => Response.json(data, init)),
    empty: vi.fn().mockImplementation((status: number) => new Response(null, { status })),
  })),
}));

const mockFetch = vi.fn();

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockResolvedValue(
    new Response(
      JSON.stringify({
        message: { id: "msg-1", content: "ok", createdAt: "2026-07-04T00:00:00Z" },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  );
});

(globalThis as { fetch: typeof fetch }).fetch = mockFetch as unknown as typeof fetch;

const USER = { id: "user-1", email: "test@example.com" };
const SERVICE_KEY = "svc-ai-todo";

// ── helpers ──────────────────────────────────────────────────────────────────

function makePOSTWithCookie(path: string, body: unknown, cookie: string): NextRequest {
  return new NextRequest(new URL(path, "http://localhost"), {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify(body),
  });
}

function readBody(initBody: BodyInit | null | undefined): Record<string, unknown> {
  if (!initBody || typeof initBody !== "string") return {};
  try {
    return JSON.parse(initBody);
  } catch {
    return {};
  }
}

describe("POST /api/feedback/[id]/messages — BFF 追加消息", () => {
  beforeEach(() => {
    mockGetUserFromRequest.mockResolvedValue(USER);
  });

  it("未登录 → 401 { error: 'Unauthorized' }（不打上游）", async () => {
    mockGetUserFromRequest.mockResolvedValue(null);
    const { POST } = await import("@/app/api/feedback/[id]/messages/route");
    const res = await POST(
      makePOST("/api/feedback/fb-1/messages", { content: "hi" }),
      makeRouteContext({ id: "fb-1" })
    );
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body).toEqual({ error: "Unauthorized" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("前置校验: content trim 后为空 → 400（不打上游）", async () => {
    const { POST } = await import("@/app/api/feedback/[id]/messages/route");
    const res = await POST(
      makePOST("/api/feedback/fb-1/messages", { content: "   " }),
      makeRouteContext({ id: "fb-1" })
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toHaveProperty("error");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("合法 content → BFF 注入 serviceKey + 透传 cookie，上游 { message:{id,content,createdAt} } 透传", async () => {
    const upstreamPayload = {
      message: {
        id: "msg-99",
        content: "补充：截图见附件",
        createdAt: "2026-07-04T01:23:45Z",
      },
    };
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify(upstreamPayload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    const { POST } = await import("@/app/api/feedback/[id]/messages/route");
    const req = makePOSTWithCookie(
      "/api/feedback/fb-1/messages",
      { content: "补充：截图见附件" },
      "access_token=tok"
    );
    const res = await POST(req, makeRouteContext({ id: "fb-1" }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual(upstreamPayload);
    expect(body.message).toEqual({
      id: "msg-99",
      content: "补充：截图见附件",
      createdAt: "2026-07-04T01:23:45Z",
    });

    // serviceKey 注入 + cookie 透传
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [upstreamUrl, init] = mockFetch.mock.calls[0];
    expect(String(upstreamUrl)).toContain("/messages");
    const upstreamBody = readBody(init?.body);
    expect(upstreamBody.serviceKey).toBe(SERVICE_KEY);
    const headers = new Headers(init?.headers ?? undefined);
    expect(headers.get("cookie")).toBe("access_token=tok");
  });

  it("上游 feedback_not_found → 透传 404", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "feedback_not_found", code: "feedback_not_found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      })
    );
    const { POST } = await import("@/app/api/feedback/[id]/messages/route");
    const res = await POST(
      makePOSTWithCookie("/api/feedback/fb-missing/messages", { content: "hi" }, "c=1"),
      makeRouteContext({ id: "fb-missing" })
    );
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toHaveProperty("error");
  });

  it("上游 5xx → BFF 返回 502 { error: '反馈服务暂时不可用' }", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "internal" }), { status: 502 })
    );
    const { POST } = await import("@/app/api/feedback/[id]/messages/route");
    const res = await POST(
      makePOSTWithCookie("/api/feedback/fb-1/messages", { content: "hi" }, "c=1"),
      makeRouteContext({ id: "fb-1" })
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({ error: "反馈服务暂时不可用" });
  });

  it("上游网络错误（fetch reject） → BFF 返回 502 { error: '反馈服务暂时不可用' }", async () => {
    mockFetch.mockRejectedValueOnce(new Error("ETIMEDOUT"));
    const { POST } = await import("@/app/api/feedback/[id]/messages/route");
    const res = await POST(
      makePOSTWithCookie("/api/feedback/fb-1/messages", { content: "hi" }, "c=1"),
      makeRouteContext({ id: "fb-1" })
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({ error: "反馈服务暂时不可用" });
  });

  it("导出 preferredRegion=hkg1", async () => {
    const mod = await import("@/app/api/feedback/[id]/messages/route");
    expect(mod.preferredRegion).toBe("hkg1");
  });
});
