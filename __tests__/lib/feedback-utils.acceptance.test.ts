/**
 * BFF 反馈接入验收测试（红队） — lib/feedback 纯函数
 *
 * 覆盖蓝队应导出的纯函数：
 *   - validateFeedbackInput(input): 前置校验（type/description/attachments）
 *   - validateMessageContent(content): 前置校验（content trim 非空）
 *   - mapUpstreamError(status, body): 上游错误码映射（4xx 透传 / 5xx → 502）
 *
 * 黑盒视角：直接 import 纯函数测，不依赖 BFF 路由实现。
 *
 * 边界覆盖（补强 F-3/F-4 之外的纯函数层断言）：
 *   - type 枚举三值合法、其他非法
 *   - description trim 后空 → invalid
 *   - attachments: 4 张合法 / 5 张非法 / http 非法
 *   - content: 空/纯空白 → invalid；有内容 → valid
 *   - mapUpstreamError: 400/401/403/404/413/429 透传；500/502/503 → 502
 */

import { describe, it, expect } from "vitest";

// 直接 import 蓝队将导出的纯函数。TDD 红灯阶段这些 import 会失败 →
// 让它们失败，直到蓝队实现。
import { validateFeedbackInput, validateMessageContent, mapUpstreamError } from "@/lib/feedback";

describe("validateFeedbackInput — 提交反馈前置校验", () => {
  it("type=BUG + 非空 description → valid", () => {
    expect(validateFeedbackInput({ type: "BUG", description: "x" }).valid).toBe(true);
  });

  it("type=SUGGESTION → valid", () => {
    expect(validateFeedbackInput({ type: "SUGGESTION", description: "建议" }).valid).toBe(true);
  });

  it("type=INQUIRY → valid", () => {
    expect(validateFeedbackInput({ type: "INQUIRY", description: "咨询" }).valid).toBe(true);
  });

  it("F-3 纯函数层: type='HACK' → invalid", () => {
     
    const r = validateFeedbackInput({ type: "HACK" as never, description: "x" });
    expect(r.valid).toBe(false);
  });

  it("边界: description trim 后为空 → invalid", () => {
    const r = validateFeedbackInput({ type: "BUG", description: "   " });
    expect(r.valid).toBe(false);
  });

  it("F-4 纯函数层: attachments 5 张 https → invalid", () => {
    const r = validateFeedbackInput({
      type: "BUG",
      description: "x",
      attachments: [
        "https://a/1.png",
        "https://a/2.png",
        "https://a/3.png",
        "https://a/4.png",
        "https://a/5.png",
      ],
    });
    expect(r.valid).toBe(false);
  });

  it("边界: attachments 4 张 https → valid", () => {
    const r = validateFeedbackInput({
      type: "BUG",
      description: "x",
      attachments: ["https://a/1.png", "https://a/2.png", "https://a/3.png", "https://a/4.png"],
    });
    expect(r.valid).toBe(true);
  });

  it("边界: attachments 含 http（非 https） → invalid", () => {
    const r = validateFeedbackInput({
      type: "BUG",
      description: "x",
      attachments: ["http://a/1.png"],
    });
    expect(r.valid).toBe(false);
  });
});

describe("validateMessageContent — 追加消息前置校验", () => {
  it("非空 content → valid", () => {
    expect(validateMessageContent("hi").valid).toBe(true);
  });

  it("纯空白 content → invalid", () => {
    expect(validateMessageContent("   ").valid).toBe(false);
  });

  it("空字符串 content → invalid", () => {
    expect(validateMessageContent("").valid).toBe(false);
  });
});

describe("mapUpstreamError — 上游错误码映射", () => {
  it.each([
    [400, 400],
    [401, 401],
    [403, 403],
    [404, 404],
    [413, 413],
    [429, 429],
  ] as const)("上游 %i → 透传 %i", (upstream, expected) => {
    const r = mapUpstreamError(upstream, { error: "x", code: "x" });
    expect(r.status).toBe(expected);
    // 4xx 必须能透传 body（保留 error 字段）
    expect(r.body).toHaveProperty("error");
  });

  it.each([500, 502, 503] as const)(
    "上游 %i → BFF 502 { error: '反馈服务暂时不可用' }",
    (upstream) => {
      const r = mapUpstreamError(upstream, { error: "internal" });
      expect(r.status).toBe(502);
      expect(r.body).toEqual({ error: "反馈服务暂时不可用" });
    }
  );
});
