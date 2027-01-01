const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { randomUUID } = require("node:crypto");

async function run() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      locale: "zh-CN",
      viewport: { width: 1280, height: 760 },
    });
    page.setDefaultTimeout(45000);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.goto("http://127.0.0.1");
    await page.getByLabel("用户名").fill("test");
    const password = randomUUID();
    for (const input of await page.locator("input[type=password]").all())
      await input.fill(password);
    await click("创建并登录");
    await page.getByLabel("关闭引导").click();
    await click("系统设置");
    await page.getByText("当前已是最新版本").waitFor();
    await page.getByRole("switch", { name: "包含预览版" }).press("Space");
    await click("更新");
    const target = (
      await page.getByRole("dialog").locator("b").innerText()
    ).split(" → ")[1];
    assert.match(target, /^[0-9]+\.[0-9]+\.[0-9]+-(?:alpha|beta|rc)\.[0-9]+$/);
    const reload = page.waitForEvent("framenavigated", {
      predicate: (f) => f === page.mainFrame(),
      timeout: 150000,
    });
    await click("确认更新");
    await reload;
    await page
      .locator("nav small")
      .filter({ hasText: target })
      .first()
      .waitFor();
    await page.getByText("当前已是最新版本").waitFor();
    assert(await page.getByRole("switch", { name: "包含预览版" }).isChecked());
    assert.equal(
      (
        await (
          await page.request.get("http://127.0.0.1/api/v1/overview")
        ).json()
      ).version,
      target,
    );
    console.log(
      "PASS update, authenticated reload and channel persistence",
      target,
    );
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
