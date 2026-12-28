const { chromium } = require("playwright");
const { readFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const phase = process.argv[2];
const password = JSON.parse(readFileSync(0, "utf8"));
const url = "http://127.0.0.1";

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ locale: "zh-CN" });
  page.setDefaultTimeout(30000);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const tab = (name) => page.getByRole("tab", { name }).click();
  const dialog = page.getByRole("dialog");
  async function apply(label) {
    const response = page.waitForResponse(
      (r) =>
        r.url() === url + "/api/v1/shares" && r.request().method() === "POST",
      { timeout: 235000 },
    );
    await dialog
      .getByRole("button", {
        name: label === "应用" ? "保存" : label,
        exact: true,
      })
      .click();
    const r = await response;
    if (!r.ok()) throw Error(await r.text());
    await dialog.waitFor({ state: "hidden" });
    console.log("PASS", phase, label);
  }
  try {
    await page.goto(url);
    await page.getByLabel("用户名").fill("test");
    await page.locator("input[type=password]").first().fill(password);
    if (phase === "create")
      await page.locator("input[type=password]").last().fill(password);
    await click(phase === "create" ? "创建并登录" : "登录");
    if (phase === "create") await page.getByLabel("关闭引导").click();
    await click("文件共享");
    if (phase === "create") {
      await page.getByRole("switch", { name: "Samba 服务" }).press("Space");
      await dialog.getByText(/wsdd2/).waitFor();
      await click("确认安装");
      await dialog.waitFor({ state: "hidden", timeout: 235000 });
      let requests = 0;
      page.on("request", (r) => {
        if (r.url().endsWith("/shares")) requests++;
      });
      await tab("用户");
      await tab("共享目录");
      await tab("用户");
      await page.waitForTimeout(200);
      assert.equal(requests, 0);
      console.log("PASS no requests on share tab changes");
      for (const username of ["writer", "reader", "outsider", "co-writer"]) {
        await click("＋ 新建用户");
        await page.getByLabel("用户名").fill(username);
        await page.locator("input[type=password]").fill(password);
        await apply("应用");
      }
      const outsider = page
        .locator(".mantine-Paper-root")
        .filter({ hasText: "outsider" });
      await outsider.getByRole("button", { name: "修改密码" }).click();
      await page.locator("input[type=password]").fill(password + "2");
      await apply("应用");
      await tab("共享目录");
      await click("＋ 新建共享");
      assert.equal(await page.getByLabel("共享名").inputValue(), "data1");
      const sub = page.getByLabel("子目录（选填）");
      for (const path of [
        "备份",
        "TV Show",
        "photos/",
        "homes",
        "photos/2026",
      ]) {
        await sub.fill(path);
        assert.equal(
          await page.getByLabel("共享名").inputValue(),
          path === "photos/2026" ? "2026" : "data1",
        );
      }
      await page.getByLabel("共享名").fill("media");
      await sub.fill("");
      assert.equal(await page.getByLabel("共享名").inputValue(), "media");
      await require("./draft.cjs")(page, page.getByLabel("共享名"));
      for (const [label, option] of [
        ["co-writer", "读写"],
        ["reader", "只读"],
        ["writer", "读写"],
      ]) {
        await page
          .getByLabel(label, { exact: true })
          .and(page.locator("input"))
          .click();
        await page.getByRole("option", { name: option, exact: true }).click();
      }
      await apply("应用");
      const volume = (
        await (await page.request.get(url + "/api/v1/storage")).json()
      ).find((d) => d.mountpoints.includes("/srv/data1"));
      const r = await page.request.post(url + "/api/v1/storage", {
        headers: { Origin: url },
        data: {
          action: "unmount",
          name: volume.name,
          fs: volume.fstype,
          target: "/srv/data1",
          id: volume.uuid,
          size: volume.size,
        },
      });
      assert.equal(r.status(), 409);
      assert.match((await r.json()).error, /共享/);
      assert.equal(
        await page.getByRole("tab", { name: "网络发现" }).count(),
        0,
      );
      assert.equal(
        await page.getByRole("switch", { name: "Windows 网络发现" }).count(),
        0,
      );
    } else if (phase === "guest") {
      await click("编辑");
      await page.getByRole("switch", { name: "访客只读" }).click();
      await apply("应用");
    } else if (phase === "delete") {
      await click("解除共享");
      await apply("解除共享");
      await tab("用户");
      await page
        .locator(".mantine-Paper-root")
        .filter({ hasText: "outsider" })
        .getByRole("button", { name: "移除" })
        .click();
      await apply("移除用户");
      await tab("共享目录");
      for (const checked of [true, false]) {
        const service = page.getByRole("switch", { name: "Samba 服务" });
        assert.equal(await service.isChecked(), checked);
        if (checked) {
          await service.click();
          await apply("停止服务");
        } else
          await Promise.all([
            page.waitForResponse(
              (r) =>
                r.url().endsWith("/shares") && r.request().method() === "GET",
            ),
            service.click(),
          ]);
      }
      const final = await (
        await page.request.get(url + "/api/v1/shares")
      ).json();
      assert(
        final.running &&
          !("discovery" in final) &&
          !final.users.includes("outsider"),
      );
    }
  } catch (e) {
    console.error((await page.locator("body").innerText()).slice(-500));
    throw e;
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
