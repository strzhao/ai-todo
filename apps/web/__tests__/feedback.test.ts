import { describe, it, expect } from "vitest";
import { mapUpstreamError, validateFeedbackInput, validateMessageContent } from "@/lib/feedback";

describe("validateFeedbackInput", () => {
  it("accepts valid BUG with no attachments", () => {
    expect(validateFeedbackInput({ type: "BUG", description: "页面崩溃了" })).toEqual({
      valid: true,
    });
  });

  it("accepts SUGGESTION and INQUIRY types", () => {
    expect(validateFeedbackInput({ type: "SUGGESTION", description: "希望增加导出" })).toEqual({
      valid: true,
    });
    expect(validateFeedbackInput({ type: "INQUIRY", description: "怎么导出？" })).toEqual({
      valid: true,
    });
  });

  it("trims description before checking emptiness", () => {
    expect(validateFeedbackInput({ type: "BUG", description: "   " })).toMatchObject({
      valid: false,
      code: "invalid_input",
    });
  });

  it("rejects empty description", () => {
    expect(validateFeedbackInput({ type: "BUG", description: "" })).toMatchObject({
      valid: false,
      code: "invalid_input",
    });
  });

  it("rejects unknown type", () => {
    expect(validateFeedbackInput({ type: "FEATURE", description: "x" } as never)).toMatchObject({
      valid: false,
      code: "invalid_input",
    });
  });

  it("rejects more than 4 attachments", () => {
    const attachments = [
      "https://a.com/1.png",
      "https://a.com/2.png",
      "https://a.com/3.png",
      "https://a.com/4.png",
      "https://a.com/5.png",
    ];
    expect(validateFeedbackInput({ type: "BUG", description: "x", attachments })).toMatchObject({
      valid: false,
      code: "too_many_attachments",
    });
  });

  it("accepts exactly 4 attachments", () => {
    const attachments = [
      "https://a.com/1.png",
      "https://a.com/2.png",
      "https://a.com/3.png",
      "https://a.com/4.png",
    ];
    expect(validateFeedbackInput({ type: "BUG", description: "x", attachments })).toEqual({
      valid: true,
    });
  });

  it("rejects non-https attachment urls", () => {
    expect(
      validateFeedbackInput({
        type: "BUG",
        description: "x",
        attachments: ["http://a.com/1.png"],
      })
    ).toMatchObject({ valid: false, code: "invalid_input" });
  });

  it("rejects malformed attachment urls", () => {
    expect(
      validateFeedbackInput({
        type: "BUG",
        description: "x",
        attachments: ["not-a-url"],
      })
    ).toMatchObject({ valid: false, code: "invalid_input" });
  });
});

describe("validateMessageContent", () => {
  it("accepts non-empty string", () => {
    expect(validateMessageContent("hello")).toEqual({ valid: true });
  });

  it("trims before checking", () => {
    expect(validateMessageContent("   ")).toMatchObject({
      valid: false,
      code: "invalid_input",
    });
  });

  it("rejects empty string", () => {
    expect(validateMessageContent("")).toMatchObject({
      valid: false,
      code: "invalid_input",
    });
  });

  it("rejects non-string", () => {
    expect(validateMessageContent(null)).toMatchObject({
      valid: false,
      code: "invalid_input",
    });
    expect(validateMessageContent(undefined)).toMatchObject({
      valid: false,
      code: "invalid_input",
    });
    expect(validateMessageContent({ x: 1 })).toMatchObject({
      valid: false,
      code: "invalid_input",
    });
  });
});

describe("mapUpstreamError", () => {
  it("returns 502 for 5xx", () => {
    const r = mapUpstreamError(500, { error: "internal_error", message: "boom" });
    expect(r.status).toBe(502);
    expect(r.body.error).toBe("反馈服务暂时不可用");
    expect(r.body.code).toBeUndefined();
  });

  it("returns 502 for network-style status 0", () => {
    const r = mapUpstreamError(0, null);
    expect(r.status).toBe(502);
    expect(r.body.error).toBe("反馈服务暂时不可用");
  });

  it("returns 502 for < 400 (unexpected non-error)", () => {
    const r = mapUpstreamError(302, {});
    expect(r.status).toBe(502);
  });

  it("passes through 4xx status with upstream message", () => {
    const r = mapUpstreamError(429, {
      error: "rate_limited",
      message: "提交过于频繁，请稍后再试。",
    });
    expect(r.status).toBe(429);
    expect(r.body).toEqual({ error: "提交过于频繁，请稍后再试。", code: "rate_limited" });
  });

  it("uses Chinese fallback when upstream message missing", () => {
    const r = mapUpstreamError(400, { error: "too_many_attachments" });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({
      error: "附件数量不能超过 4 张。",
      code: "too_many_attachments",
    });
  });

  it("uses fallback for invalid_input", () => {
    const r = mapUpstreamError(400, { error: "invalid_input" });
    expect(r.body.error).toBe("请求参数不合法。");
    expect(r.body.code).toBe("invalid_input");
  });

  it("uses fallback for invalid_file_type", () => {
    const r = mapUpstreamError(400, { error: "invalid_file_type" });
    expect(r.body.error).toBe("仅支持图片格式附件。");
    expect(r.body.code).toBe("invalid_file_type");
  });

  it("uses fallback for file_too_large with 413", () => {
    const r = mapUpstreamError(413, { error: "file_too_large" });
    expect(r.status).toBe(413);
    expect(r.body.error).toBe("单张图片不能超过 2MB。");
  });

  it("uses fallback for forbidden", () => {
    const r = mapUpstreamError(403, { error: "forbidden" });
    expect(r.body.error).toBe("无权操作此反馈。");
    expect(r.body.code).toBe("forbidden");
  });

  it("uses fallback for feedback_not_found", () => {
    const r = mapUpstreamError(404, { error: "feedback_not_found" });
    expect(r.body.error).toBe("反馈不存在。");
    expect(r.body.code).toBe("feedback_not_found");
  });

  it("uses generic fallback for unknown code", () => {
    const r = mapUpstreamError(400, { error: "some_new_code" });
    expect(r.body.error).toBe("反馈服务暂时不可用");
    expect(r.body.code).toBe("some_new_code");
  });

  it("handles null body", () => {
    const r = mapUpstreamError(400, null);
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("反馈服务暂时不可用");
    expect(r.body.code).toBeUndefined();
  });
});
