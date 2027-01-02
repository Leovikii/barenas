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
    if (phase === "files") {
      await click("文件管理");
      await page.locator(".volume-button").filter({ hasText: "data1" }).click();
      await page.getByRole("checkbox", { name: "Movie", exact: true }).check();
      await click("复制 (1)");
      await click("存储空间");
      await page.locator(".volume-button").filter({ hasText: "data2" }).click();
      await click("复制到此处");
      await dialog.getByText("rsync", { exact: true }).waitFor();
      assert(!/wsdd2|samba/i.test(await dialog.innerText()));
      const done = page.waitForResponse(
        (r) =>
          r.url().endsWith("/components") && r.request().method() === "POST",
      );
      await click("确认安装");
      assert((await done).ok());
      await dialog.getByRole("switch", { name: "覆盖同名文件" }).waitFor();
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      console.log("PASS rsync only install and return to unsubmitted transfer");
      return;
    }
    if (phase === "align") {
      await click("存储管理");
      await tab("物理磁盘");
      const align = page
        .getByRole("button", { name: "统一权限", exact: true })
        .first();
      await align.click();
      assert.equal(await dialog.getByLabel("子目录（选填）").count(), 0);
      const done = page.waitForResponse(
        (r) => r.url().endsWith("/storage/permissions"),
        { timeout: 180000 },
      );
      await Promise.all([
        page.locator("header button").filter({ hasText: "已检查" }).waitFor(),
        dialog.getByRole("button", { name: "统一权限" }).click(),
      ]);
      await page.locator(".mantine-Modal-content").waitFor({ state: "hidden" });
      const result = await (await done).json();
      assert(result.Processed >= 40002 && result.Changed >= 40001);
      assert(result.Skipped >= 2);
      assert(!("Reasons" in result));
      await page
        .locator(".notice")
        .getByText(
          "已修改 " +
            result.Changed.toLocaleString("zh-CN") +
            " 项权限，跳过 " +
            result.Skipped +
            " 项",
        )
        .waitFor();
      assert.equal(result.Error, "");
      await dialog.waitFor({ state: "hidden" });
      await align.click();
      assert.equal(await dialog.getByText(/已处理|已修改|已跳过/).count(), 0);
      console.log("PASS background permissions and progress recovery");
      return;
    }
    await click("文件管理");
    await tab("文件共享");
    if (phase === "create") {
      await page.getByRole("switch", { name: "Samba 服务" }).press("Space");
      await dialog.getByText(/wsdd2/).waitFor();
      const installed = page.waitForResponse(
        (r) =>
          r.url().endsWith("/components") && r.request().method() === "POST",
        { timeout: 235000 },
      );
      const refreshed = page.waitForResponse(
        (r) => r.url().endsWith("/shares") && r.request().method() === "GET",
        { timeout: 235000 },
      );
      await click("确认安装");
      const installation = await installed;
      assert(installation.ok(), await installation.text());
      await refreshed;
      await dialog.waitFor({ state: "hidden", timeout: 235000 });
      await page.waitForLoadState("networkidle");
      let requests = 0;
      page.on("request", (r) => {
        if (r.url().endsWith("/shares")) requests++;
      });
      await page.getByText("共享用户", { exact: true }).waitFor();
      await page.getByText("共享目录", { exact: true }).waitFor();
      await page.waitForTimeout(200);
      assert.equal(requests, 0);
      console.log("PASS directory and user sections share one snapshot");
      const peer = await browser.newPage({ locale: "zh-CN" });
      await peer.goto(url);
      await peer.getByLabel("用户名").fill("test");
      await peer.locator("input[type=password]").fill(password);
      await peer.getByRole("button", { name: "登录", exact: true }).click();
      await peer.getByRole("button", { name: "文件管理", exact: true }).click();
      await peer.getByRole("tab", { name: "文件共享" }).click();
      const create = peer.getByRole("button", { name: "＋ 新建用户" });
      await create.waitFor();
      // Hold a real snapshot while the first session commits a newer revision.
      const held = Promise.withResolvers();
      await peer.route(
        "**/api/v1/shares",
        async (route) => {
          const response = await route.fetch();
          held.resolve(() => route.fulfill({ response }));
        },
        { times: 1 },
      );
      await peer.getByRole("button", { name: "刷新", exact: true }).click();
      const release = await held.promise;
      await create.click();
      const draft = peer.getByRole("dialog").getByLabel("用户名");
      await draft.fill("draft");
      for (const username of ["writer", "reader", "outsider", "co-writer"]) {
        await click("＋ 新建用户");
        await page.getByLabel("用户名").fill(username);
        await page.locator("input[type=password]").fill(password);
        await apply("应用");
        if (username === "writer") {
          const conflict = peer.getByText("配置已变化，请重新打开");
          try {
            await conflict.waitFor({ timeout: 15000 });
          } finally {
            await release();
          }
          await peer.waitForLoadState("networkidle");
          assert(await conflict.isVisible());
          assert.equal(await draft.inputValue(), "draft");
          await peer.getByRole("button", { name: "取消", exact: true }).click();
          await peer.getByText("writer", { exact: true }).waitFor();
        }
        if (username === "reader") {
          await peer.getByText("reader", { exact: true }).waitFor();
          await peer.close();
          console.log("PASS two-session updates and stale share response");
        }
      }
      const outsider = page
        .locator(".mantine-Paper-root")
        .filter({ hasText: "outsider" });
      await outsider.getByRole("button", { name: "修改密码" }).click();
      await page.locator("input[type=password]").fill(password + "2");
      await apply("应用");
      await tab("文件共享");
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
      await tab("文件共享");
      await page
        .locator(".mantine-Paper-root")
        .filter({ hasText: "outsider" })
        .getByRole("button", { name: "移除" })
        .click();
      await apply("移除用户");
      await tab("文件共享");
      for (const checked of [true, false]) {
        const service = page.getByRole("switch", { name: "Samba 服务" });
        await page
          .getByRole("switch", { name: "Samba 服务", checked })
          .waitFor();
        if (checked) {
          await service.locator("..").click();
          await apply("停止服务");
        } else
          await Promise.all([
            page.waitForResponse(
              (r) =>
                r.url().endsWith("/shares") && r.request().method() === "GET",
            ),
            service.locator("..").click(),
          ]);
      }
      await page
        .getByRole("switch", { name: "Samba 服务", checked: true })
        .waitFor();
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
