import { test, expect } from "@playwright/test";

/**
 * 反馈功能 UI 端到端测试（dev bypass 模式）。
 *
 * dev bypass 下浏览器无有效 user.stringzhao.life cookie，BFF 提交会透传到上游
 * 得到 401 missing_credentials —— 这恰好验证了「BFF→上游→前端」错误透传链路 + UI 错误展示。
 * 真实成功提交（201）由 curl 生产 base-account 用例单独覆盖（见 task #15）。
 */

test.describe("反馈功能 UI", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
  });

  test("侧边栏「反馈」入口打开 Sheet", async ({ page }) => {
    await page.getByRole("button", { name: "反馈", exact: true }).click();
    await expect(page.getByText("提交反馈")).toBeVisible({ timeout: 5000 });
  });

  test("选类型 + 填描述，字数计数更新", async ({ page }) => {
    await page.getByRole("button", { name: "反馈", exact: true }).click();
    await page.getByRole("button", { name: "功能建议" }).click();
    const textarea = page.getByPlaceholder(/请详细描述/);
    await textarea.fill("Playwright 测试反馈内容");
    // 字数计数渲染（X/2000）
    await expect(page.getByText(/^\d+\/2000$/)).toBeVisible();
  });

  test("空描述提交 → 前端前置校验提示（不打上游）", async ({ page }) => {
    await page.getByRole("button", { name: "反馈", exact: true }).click();
    await page.getByRole("button", { name: "提交", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("请填写反馈描述");
  });

  test("合法提交 → dev bypass 上游 401 错误经 BFF 透传展示", async ({ page }) => {
    await page.getByRole("button", { name: "反馈", exact: true }).click();
    await page.getByRole("button", { name: "Bug 反馈" }).click();
    await page.getByPlaceholder(/请详细描述/).fill("Playwright 端到端验证");
    await page.getByRole("button", { name: "提交", exact: true }).click();
    // BFF 透传 cookie 到 user.stringzhao.life，dev 无有效凭据 → 上游 401，BFF 透传回前端
    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible({ timeout: 15000 });
    // 确认是上游错误（非前端前置校验的「请填写反馈描述」）
    await expect(alert).not.toContainText("请填写反馈描述");
  });

  test("Sheet 含「查看我的反馈」链接 + 「添加截图」入口", async ({ page }) => {
    await page.getByRole("button", { name: "反馈", exact: true }).click();
    await expect(page.getByRole("link", { name: /查看我的反馈/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "添加截图" })).toBeVisible();
  });

  test("/feedback 页面渲染（我的反馈列表）", async ({ page }) => {
    await page.goto("/feedback");
    await expect(page).toHaveURL(/\/feedback/);
    // dev bypass 下 GET /api/feedback/mine 也会 401，页面应仍渲染（不 500）
    await expect(page.getByRole("heading", { name: "我的反馈" })).toBeVisible({ timeout: 8000 });
  });
});
