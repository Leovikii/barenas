const { chromium } = require("playwright");
const password = JSON.parse(require("fs").readFileSync(0, "utf8"));
const qbitOnly = process.env.VM_QBIT;
const username = qbitOnly ? "operator" : "admin";
const pool = process.env.VM_POOL;
const create = process.argv[2] === "create";
async function main() {
  const b = await chromium.launch();
  try {
    const page = await b.newPage({ locale: "zh-CN" });
    page.setDefaultTimeout(45000);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.goto("http://127.0.0.1");
    await page.getByLabel("用户名").fill("test");
    await page.locator("input[type=password]").first().fill(password);
    if (create)
      await page.locator("input[type=password]").last().fill(password);
    await click(create ? "创建并登录" : "登录");
    if (create) await page.getByLabel("关闭引导").click();
    if (create && !pool) {
      await click("系统设置");
      await page.getByRole("checkbox", { name: "Docker" }).check();
      await click("应用");
      const dialog = page.getByRole("dialog");
      await dialog.getByText(/docker-ce-cli/).waitFor();
      if ((await dialog.innerText()).includes("samba"))
        throw Error("unselected group");
      const installed = page.waitForResponse(
        (r) =>
          r.request().method() === "POST" && r.url().endsWith("/components"),
        { timeout: 235000 },
      );
      await click("确认安装");
      await installed;
      await dialog.waitFor({ state: "hidden", timeout: 235000 });

      if (!(await page.getByRole("checkbox", { name: "Docker" }).isDisabled()))
        throw Error("installed group unlocked");
    }
    await click("Docker");
    if (create) {
      if (pool) {
        await click("存储管理");
        await page.getByRole("tab", { name: "合并存储" }).click();
        await click("＋ 新建合并");

        const dialog = page.getByRole("dialog");
        for (const name of ["/srv/data1", "/srv/data2"])
          await dialog.getByText(name, { exact: true }).click();
        await dialog
          .getByRole("combobox", { name: "最小剩余空间", exact: true })
          .click();
        await page.getByRole("option", { name: "自定义" }).click();
        await dialog.getByLabel("自定义 最小剩余空间").fill("0");
        await click("保存");
        await click("确认安装");
        await page
          .getByRole("button", { name: "保存", exact: true })
          .click({ timeout: 235000 });

        await dialog.waitFor({ state: "hidden" });
        await click("Docker");
      }
      if (pool) {
        await page.getByRole("switch", { name: "Docker 服务" }).press("Space");
        await click("确认安装");
        await page
          .getByRole("dialog")
          .waitFor({ state: "hidden", timeout: 235000 });
      }
      for (const running of [true, false]) {
        const service = page.getByRole("switch", { name: "Docker 服务" });
        await service.waitFor();
        if ((await service.isChecked()) !== running)
          throw Error("unexpected engine state");
        if (running) {
          await service.press("Space");
          await click("停止服务");
        } else
          await Promise.all([
            page.waitForResponse(
              (r) =>
                r.url().includes("/docker?presets") &&
                r.request().method() === "GET",
            ),
            service.press("Space"),
          ]);
        await page.getByRole("dialog").waitFor({ state: "hidden" });
      }
      console.log("PASS Docker switch");
    } else if (process.argv[2] === "manage") {
      await page.getByText("native-run", { exact: true }).waitFor();
      await page.getByText("demo-worker-1", { exact: true }).waitFor();
      if (await page.locator("table button").count())
        throw Error("container actions");
      console.log("PASS native container discovery");
      return;
    }
    await page.getByText("内置应用").waitFor();
    const deploy = (name) =>
      page
        .locator(".preset")
        .filter({ hasText: name })
        .getByRole("button", { name: /部署|重试/ })
        .click();
    await deploy("Dockge");
    await page
      .getByText(/Docker socket/)
      .first()
      .waitFor();
    await click("取消");
    if (create) return;
    const fillLogin = () =>
      page.getByLabel("WebUI 密码", { exact: true }).fill("Qb!" + password);
    for (const name of ["qBittorrent", "OpenList", "PeerBanHelper", "Dockge"]) {
      await deploy(name);
      if (name === "qBittorrent" || name === "OpenList") {
        if (!pool) {
          if (
            name === "qBittorrent" &&
            !(await page.getByText("确认部署", { exact: true }).isDisabled())
          )
            throw Error("ambiguous default");
          for (const [label, disk] of name === "OpenList"
            ? [["本地存储", "data1"]]
            : [
                ["存储空间", "data1"],
                ["下载缓存", "data2"],
              ]) {
            await page
              .getByLabel(label)
              .filter({ visible: true })
              .first()
              .click();
            await page.getByRole("option", { name: new RegExp(disk) }).click();
          }
        }
      }
      if (name === "qBittorrent" && !pool) {
        const dialog = page.locator(".mantine-Modal-content");
        await fillLogin();
        await click("确认部署");
        await page.locator(".task-control").click();
        await click("返回部署表单");
        await dialog.getByText(/Anime.*2755/).waitFor();
        await dialog
          .getByRole("button", { name: "统一权限", exact: true })
          .click();
        await dialog.getByText(/Anime.*users/).waitFor();
        const done = page.waitForResponse((r) =>
          r.url().endsWith("/storage/permissions"),
        );
        await dialog
          .getByRole("button", { name: "统一权限", exact: true })
          .click();
        const result = await (await done).json();
        if (result.Error || result.Changed !== 1)
          throw Error(JSON.stringify(result));
        await deploy(name);
        for (const [label, disk] of [
          ["存储空间", "data1"],
          ["下载缓存", "data2"],
        ]) {
          await page
            .getByLabel(label)
            .filter({ visible: true })
            .first()
            .click();
          await page.getByRole("option", { name: new RegExp(disk) }).click();
        }
      }
      if (name === "qBittorrent") {
        await page.getByLabel("WebUI 用户名", { exact: true }).fill(username);
        await fillLogin();
      }
      const res = page.waitForResponse(
        (r) =>
          r.url().endsWith("/v1/docker") && r.request().method() === "POST",
        { timeout: 220000 },
      );
      await page
        .locator(".mantine-Modal-content")
        .getByRole("button", { name: /确认部署|重试/ })
        .click();
      const response = await res;
      if (!response.ok()) throw Error(await response.text());
      const link = page
        .locator(".preset")
        .filter({ hasText: name })
        .getByRole("link", { name: "打开" });
      for (let i = 0; i < 30 && !(await link.isVisible()); i++) {
        await page.waitForTimeout(2000);
        await click("刷新");
      }
      await link.waitFor();
      if (name === "qBittorrent") {
        const vue = await b.newPage();
        await vue.goto("http://127.0.0.1:8080/");
        await vue.locator("input[type=password]").waitFor();
        await vue.locator("input:visible").first().fill(username);
        await vue.locator("input[type=password]").fill("Qb!" + password);
        await vue.locator("input[type=password]").press("Enter");
        await vue.waitForFunction(
          async () => (await fetch("/api/v2/app/version")).ok,
        );
        await vue.close();
        console.log("PASS VueTorrent login");
        if (qbitOnly) return;
      }
      console.log("PASS deployed", name);
    }
  } finally {
    await b.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
