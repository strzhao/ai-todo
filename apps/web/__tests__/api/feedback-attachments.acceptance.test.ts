/**
 * BFF 反馈接入验收测试（红队） — 附件上传透传
 *
 * 覆盖端点：
 *   - POST /api/feedback/attachments   （multipart 透传）
 *
 * 基于设计文档契约规约，黑盒视角。
 *
 * 契约要点：
 *   - 上游成功 → { url: string, size: number }（不包覆）
 *   - serviceKey 由 BFF 注入（multipart form 或 query）
 *   - cookie 透传
 *   - 上游 invalid_file_type → 400；file_too_large → 413
 *   - 上游 5xx / 网络 → 502 { error: "反馈服务暂时不可用" }
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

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
    new Response(JSON.stringify({ url: "https://cdn.example.com/x.png", size: 1234 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  );
});

(globalThis as { fetch: typeof fetch }).fetch = mockFetch as unknown as typeof fetch;

const USER = { id: "user-1", email: "test@example.com" };
const SERVICE_KEY = "svc-ai-todo";

// ── helpers ──────────────────────────────────────────────────────────────────

/** 构造带 file + cookie 的 multipart 请求 */
function makeMultipart(path: string, fields: Record<string, string>, cookie: string): NextRequest {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return new NextRequest(new URL(path, "http://localhost"), {
    method: "POST",
    headers: { cookie },
    body: form,
  });
}

describe("POST /api/feedback/attachments — 附件上传 BFF", () => {
  beforeEach(() => {
    mockGetUserFromRequest.mockResolvedValue(USER);
  });

  it("未登录 → 401 { error: 'Unauthorized' }", async () => {
    mockGetUserFromRequest.mockResolvedValue(null);
    const { POST } = await import("@/app/api/feedback/attachments/route");
    const res = await POST(makeMultipart("/api/feedback/attachments", { foo: "bar" }, "c=1"));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body).toEqual({ error: "Unauthorized" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("合法上传 → 上游 { url, size } 原样透传，且 cookie 透传 + serviceKey 注入", async () => {
    const upstreamPayload = { url: "https://cdn.example.com/x.png", size: 1234 };
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify(upstreamPayload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    const { POST } = await import("@/app/api/feedback/attachments/route");
    const res = await POST(
      makeMultipart("/api/feedback/attachments", { type: "image/png" }, "session=abc")
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual(upstreamPayload);
    expect(typeof body.url).toBe("string");
    expect(typeof body.size).toBe("number");

    // cookie 透传
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0];
    const headers = new Headers(init?.headers ?? undefined);
    expect(headers.get("cookie")).toBe("session=abc");
    // serviceKey 注入到上游（form 或 query 任一）—— 用文本搜索兜底两种实现
    const url = String(mockFetch.mock.calls[0][0]);
    const formText =
      init?.body instanceof FormData
        ? JSON.stringify(Array.from((init.body as FormData).entries()))
        : String(init?.body ?? "");
    const injected = url.includes(`serviceKey=${SERVICE_KEY}`) || formText.includes(SERVICE_KEY);
    expect(injected).toBe(true);
  });

  it("上游 invalid_file_type → 透传 400", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "invalid_file_type", code: "invalid_file_type" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      })
    );
    const { POST } = await import("@/app/api/feedback/attachments/route");
    const res = await POST(
      makeMultipart("/api/feedback/attachments", { type: "image/png" }, "c=1")
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toHaveProperty("error");
  });

  it("上游 file_too_large → 透传 413", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "file_too_large", code: "file_too_large" }), {
        status: 413,
        headers: { "Content-Type": "application/json" },
      })
    );
    const { POST } = await import("@/app/api/feedback/attachments/route");
    const res = await POST(
      makeMultipart("/api/feedback/attachments", { type: "image/png" }, "c=1")
    );
    expect(res.status).toBe(413);
  });

  it("上游 5xx → BFF 返回 502 { error: '反馈服务暂时不可用' }", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "internal" }), { status: 500 })
    );
    const { POST } = await import("@/app/api/feedback/attachments/route");
    const res = await POST(
      makeMultipart("/api/feedback/attachments", { type: "image/png" }, "c=1")
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({ error: "反馈服务暂时不可用" });
  });

  it("上游网络错误（fetch reject） → BFF 返回 502 { error: '反馈服务暂时不可用' }", async () => {
    mockFetch.mockRejectedValueOnce(new Error("econnreset"));
    const { POST } = await import("@/app/api/feedback/attachments/route");
    const res = await POST(
      makeMultipart("/api/feedback/attachments", { type: "image/png" }, "c=1")
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({ error: "反馈服务暂时不可用" });
  });

  it("导出 preferredRegion=hkg1", async () => {
    const mod = await import("@/app/api/feedback/attachments/route");
    expect(mod.preferredRegion).toBe("hkg1");
  });
});
