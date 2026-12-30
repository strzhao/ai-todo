/**
 * BFF 反馈接入验收测试（红队） — 反馈页渲染
 *
 * 覆盖：
 *   F-6: GET /feedback 页面 200 渲染（det-machine，契约级 import 断言）
 *   F-5: 侧边栏「反馈」入口 — VISUAL_RESIDUE 留 QA 真机判定
 *
 * 说明：
 *   - Next.js App Router Server Component 页面在 vitest 里无法整页渲染
 *     （会牵连 layout/SWR/客户端 hook），故 F-6 采用契约级断言：
 *     页面模块可被 import 且默认导出为可调用的 React 组件，不抛错。
 *   - F-5 是纯视觉/布局断言，机器测不稳，按规则以注释标记 VISUAL_RESIDUE
 *     交给 QA 真机判定，不写可执行测试（避免 skip/todo 类宽容跳过）。
 */

import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/server-auth", () => ({
  getServerUser: vi.fn().mockResolvedValue({ id: "user-1", email: "test@example.com" }),
}));
vi.mock("@/lib/db", () => ({
  initDb: vi.fn().mockResolvedValue(undefined),
  getSpacesForUser: vi.fn().mockResolvedValue([]),
  getOrganizationsForUser: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/use-tasks", () => ({}));
vi.mock("next/headers", () => ({
  cookies: vi.fn(() => ({ get: () => null })),
}));

describe("F-6: /feedback 页面渲染（det-machine）", () => {
  it("页面模块可被 import 且默认导出为可调用 function", async () => {
    const mod = await import("@/app/(app)/feedback/page");
    expect(mod.default).toBeDefined();
    expect(typeof mod.default).toBe("function");
  });

  it("页面默认导出调用（async）成功返回 React 节点不抛错", async () => {
    const mod = await import("@/app/(app)/feedback/page");
    const out = (mod as unknown as { default: (...a: unknown[]) => unknown }).default({
      searchParams: Promise.resolve({}),
    });
    const node = out instanceof Promise ? await out : out;
    // 不抛错即契约成立；node 必须是合法 React 节点（object/null/undefined）
    expect(node === null || node === undefined || typeof node === "object").toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// F-5: 侧边栏「反馈」入口
// VISUAL_RESIDUE: 留 QA 真机判定
// ─────────────────────────────────────────────────────────────────────────────
//
// 该谓词为纯视觉/布局断言，自动化无法稳定覆盖（SpaceNav 含组织/空间动态态、
// Sheet/抽屉交互需真实浏览器）。按红队规则以注释登记，交 QA 真机验收：
//
//   QA 验收点：
//     1. 侧边栏（桌面）/ 底部 Tab（移动端）存在文案为「反馈」或「意见反馈」的入口
//     2. 点击行为符合设计：打开 FeedbackSheet 抽屉 或 跳转 /feedback
//     3. 入口在登录态可见，未登录态隐藏或重定向到授权
//
// 详见设计文档「范围」与「验收场景 F-5」。
