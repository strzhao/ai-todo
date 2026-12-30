import { NextRequest, NextResponse } from "next/server";
import type { Feedback, SubmitFeedbackInput, ValidationResult } from "@/lib/types";

/**
 * 反馈系统 BFF 客户端。
 *
 * 架构：浏览器 → ai-todo /api/feedback/* → getUserFromRequest 校验 → 注入 serviceKey
 *      → 透传浏览器 cookie 到 user.stringzhao.life/api/feedback/*（cookie 跨 .stringzhao.life 生效）
 *
 * 契约上游（base-account auth-service）：
 * - POST /api/feedback            → 201 { feedback: { id, status } }
 * - GET  /api/feedback/mine       → 200 { feedbacks: FeedbackView[] }
 * - POST /api/feedback/attachments→ 201 { url, size }
 * - POST /api/feedback/:id/messages → 201 { message: { id, content, createdAt } }
 *
 * 上游错误响应格式：{ error: <code>, message: <text> }（base-account auth-service/errors.ts handleRouteError）。
 * 错误码：invalid_input / too_many_attachments / invalid_service_key / rate_limited
 *         / invalid_file_type / file_too_large / forbidden / feedback_not_found / unauthorized。
 */

const AUTH_ISSUER = process.env.AUTH_ISSUER!;
const FEEDBACK_SERVICE_KEY = process.env.FEEDBACK_SERVICE_KEY ?? "svc-ai-todo";

/** 上游请求超时（ms）。覆盖 create/query/append/attachment 上传全部路径。 */
const UPSTREAM_TIMEOUT_MS = 10_000;

/** 上游错误响应体形状（{ error: code, message: text }）。code 字段保留以兼容调用方传入。 */
interface UpstreamErrorBody {
  error?: string;
  message?: string;
  code?: string;
}

/** 5xx / 网络异常时 BFF 返回的兜底响应。 */
export const UPSTREAM_UNAVAILABLE = {
  error: "反馈服务暂时不可用",
} as const;

/**
 * 把上游响应（4xx/5xx）映射为 BFF 对外响应。
 *
 * - 4xx：透传上游 status + 重写为 `{ error: message, code: code }`（错误文本用上游 message，
 *        缺失则按 code 给中文 fallback）。
 * - 5xx：统一 502 "反馈服务暂时不可用"。
 * - 网络错误（fetch reject / body 解析失败）：统一 502。
 *
 * **纯函数**：供单元测试覆盖各错误码映射。
 */
export function mapUpstreamError(
  status: number,
  body: UpstreamErrorBody | null
): { status: number; body: { error: string; code?: string } } {
  // 5xx / 非 4xx → 502 兜底
  if (status < 400 || status >= 500) {
    return { status: 502, body: { error: UPSTREAM_UNAVAILABLE.error } };
  }

  const code = (body && typeof body.error === "string" && body.error) || undefined;
  const upstreamMessage = body && typeof body.message === "string" ? body.message : null;
  const error = upstreamMessage ?? fallbackMessage(code) ?? UPSTREAM_UNAVAILABLE.error;

  return { status, body: { error, code } };
}

/** 上游 code → 中文 fallback（上游 message 缺失时兜底）。 */
function fallbackMessage(code?: string): string | null {
  switch (code) {
    case "invalid_input":
      return "请求参数不合法。";
    case "too_many_attachments":
      return "附件数量不能超过 4 张。";
    case "invalid_service_key":
      return "服务未注册。";
    case "rate_limited":
      return "提交过于频繁，请稍后再试。";
    case "invalid_file_type":
      return "仅支持图片格式附件。";
    case "file_too_large":
      return "单张图片不能超过 2MB。";
    case "unauthorized":
      return "未登录或登录已过期。";
    case "forbidden":
      return "无权操作此反馈。";
    case "feedback_not_found":
      return "反馈不存在。";
    default:
      return null;
  }
}

/**
 * POST /api/feedback 前置校验（违例直接 400，不打上游）。
 * - type ∈ {BUG, SUGGESTION, INQUIRY}
 * - description trim 后 ≥ 1 字符
 * - attachments 若有：长度 ≤ 4，每项为 https URL
 *
 * **纯函数**：供单元测试覆盖合法/非法各分支。
 */
export function validateFeedbackInput(input: Partial<SubmitFeedbackInput>): ValidationResult {
  const validTypes = new Set(["BUG", "SUGGESTION", "INQUIRY"]);
  if (!validTypes.has(input.type ?? "")) {
    return { valid: false, code: "invalid_input", message: "反馈类型不合法。" };
  }

  const description = (input.description ?? "").trim();
  if (description.length < 1) {
    return { valid: false, code: "invalid_input", message: "反馈描述不能为空。" };
  }
  if (description.length > 2000) {
    return { valid: false, code: "invalid_input", message: "反馈描述不能超过 2000 字。" };
  }

  const attachments = input.attachments;
  if (attachments !== undefined) {
    if (!Array.isArray(attachments) || attachments.length > 4) {
      return { valid: false, code: "too_many_attachments", message: "附件数量不能超过 4 张。" };
    }
    for (const url of attachments) {
      if (typeof url !== "string" || !isHttpsUrl(url)) {
        return {
          valid: false,
          code: "invalid_input",
          message: "附件 url 不合法（需 https 协议）。",
        };
      }
    }
  }

  return { valid: true };
}

/**
 * POST /api/feedback/[id]/messages 前置校验。
 * - content trim 后 ≥ 1 字符
 *
 * **纯函数**。
 */
export function validateMessageContent(content: unknown): ValidationResult {
  if (typeof content !== "string" || content.trim().length < 1) {
    return { valid: false, code: "invalid_input", message: "消息内容不能为空。" };
  }
  return { valid: true };
}

/** 构造上游 URL。 */
function upstreamUrl(path: string): string {
  return `${AUTH_ISSUER}/api/feedback${path}`;
}

/** 校验字符串是否为 https URL。 */
function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** 从原始请求透传 cookie。 */
function cookieHeader(req: NextRequest): string {
  return req.headers.get("cookie") ?? "";
}

/** 构造 AbortController 超时信号 + 定时器（调用方负责 clearTimeout）。 */
function withTimeout(): { signal: AbortSignal; timer: ReturnType<typeof setTimeout> } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  return { signal: controller.signal, timer };
}

/** 统一读取上游 JSON 响应体；解析失败返回 null（→ 502 兜底）。 */
async function readErrorBody(res: Response): Promise<UpstreamErrorBody | null> {
  try {
    return (await res.json()) as UpstreamErrorBody;
  } catch {
    return null;
  }
}

/** 把上游 4xx/5xx 错误响应转成 BFF NextResponse（非 2xx 一律走这里）。 */
async function toBffError(res: Response): Promise<NextResponse> {
  const errBody = await readErrorBody(res);
  const { status, body } = mapUpstreamError(res.status, errBody);
  return NextResponse.json(body, { status });
}

/** 网络错误（fetch reject / abort）→ 502 兜底。 */
function toBffNetworkError(): NextResponse {
  return NextResponse.json(UPSTREAM_UNAVAILABLE, { status: 502 });
}

/**
 * 提交反馈。POST /api/feedback。
 * 成功返回 201 + `{ feedback: { id, status } }`（透传上游）。
 */
export async function submitFeedback(
  req: NextRequest,
  input: SubmitFeedbackInput
): Promise<NextResponse> {
  const { signal, timer } = withTimeout();
  try {
    const res = await fetch(upstreamUrl(""), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: cookieHeader(req),
      },
      body: JSON.stringify({
        serviceKey: FEEDBACK_SERVICE_KEY,
        type: input.type,
        description: input.description,
        attachments: input.attachments,
      }),
      signal,
      cache: "no-store",
    });

    if (res.status >= 200 && res.status < 300) {
      const body = (await res.json().catch(() => ({}))) as {
        feedback?: { id: string; status: string };
      };
      return NextResponse.json(body, { status: res.status });
    }

    return await toBffError(res);
  } catch {
    return toBffNetworkError();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 我的反馈列表。GET /api/feedback/mine。
 * 成功返回 200 + `{ feedbacks: Feedback[] }`（透传上游）。
 */
export async function listMyFeedback(req: NextRequest): Promise<NextResponse> {
  const { signal, timer } = withTimeout();
  try {
    const res = await fetch(upstreamUrl("/mine"), {
      method: "GET",
      headers: { cookie: cookieHeader(req) },
      signal,
      cache: "no-store",
    });

    if (res.status === 200) {
      const body = (await res.json().catch(() => ({ feedbacks: [] }))) as { feedbacks: Feedback[] };
      return NextResponse.json(body, { status: 200 });
    }

    return await toBffError(res);
  } catch {
    return toBffNetworkError();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 透传附件上传。POST /api/feedback/attachments。
 * **不解析 multipart**：保留原始 Content-Type（含 boundary）逐字节透传。
 * 成功返回 201 + `{ url, size }`（透传上游）。
 */
export async function forwardAttachment(req: NextRequest): Promise<NextResponse> {
  const { signal, timer } = withTimeout();
  try {
    const contentType = req.headers.get("content-type") ?? "multipart/form-data";
    const body = await req.arrayBuffer();

    const res = await fetch(
      `${upstreamUrl("/attachments")}?serviceKey=${encodeURIComponent(FEEDBACK_SERVICE_KEY)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": contentType,
          cookie: cookieHeader(req),
        },
        body,
        signal,
        // duplex: "half" — Node fetch undici 在 streaming body 上要求；arrayBuffer 已物化，无需
      }
    );

    if (res.status >= 200 && res.status < 300) {
      const data = (await res.json().catch(() => ({}))) as { url?: string; size?: number };
      return NextResponse.json(data, { status: res.status });
    }

    return await toBffError(res);
  } catch {
    return toBffNetworkError();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 追加用户消息。POST /api/feedback/[id]/messages。
 * 成功返回 201 + `{ message: { id, content, createdAt } }`（透传上游）。
 */
export async function appendMessage(
  req: NextRequest,
  id: string,
  content: string
): Promise<NextResponse> {
  const { signal, timer } = withTimeout();
  try {
    const res = await fetch(upstreamUrl(`/${encodeURIComponent(id)}/messages`), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: cookieHeader(req),
      },
      body: JSON.stringify({ content, serviceKey: FEEDBACK_SERVICE_KEY }),
      signal,
      cache: "no-store",
    });

    if (res.status >= 200 && res.status < 300) {
      const body = (await res.json().catch(() => ({}))) as {
        message?: { id: string; content: string; createdAt: string };
      };
      return NextResponse.json(body, { status: res.status });
    }

    return await toBffError(res);
  } catch {
    return toBffNetworkError();
  } finally {
    clearTimeout(timer);
  }
}
