const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");

async function main() {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ locale: "zh-CN" });
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    const url = "http://127.0.0.1";
    await page.addInitScript(() => {
      window.EventSource = class extends EventSource {
        constructor(...args) {
          super(...args);
          this.addEventListener(
            "task.progress",
            (e) => (window.tasks = JSON.parse(e.data).Tasks),
          );
        }
      };
    });
    await page.goto(url);
    page.on("pageerror", (e) => console.error(e.message));
    await page.getByLabel("用户名").fill("test");
    const password = JSON.parse(readFileSync(0, "utf8"));
    await page.locator("input[type=password]").first().fill(password);
    await page.locator("input[type=password]").last().fill(password);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await click("创建并登录");
    await page.getByLabel("关闭引导").click();
    await click("存储管理");
    const observer = await page.context().newPage();
    await observer.goto(url + "#storage/disks");
    const post = (path, data) =>
      page.request.post(url + "/api/v1/storage" + path, {
        headers: { Origin: url },
        data,
      });
    const rows = async () =>
      await (await page.request.get(url + "/api/v1/storage")).json();
    const dialog = page.getByRole("dialog");
    const editor = dialog;
    async function submit(name) {
      const response = page.waitForResponse(
        (r) =>
          r.url().includes("/api/v1/storage") &&
          r.request().method() === "POST",
        { timeout: 235000 },
      );
      console.log("Submit", name);
      await click(name);
      const r = await response;
      if (!r.ok()) throw Error(await r.text());
      if (r.status() === 202) {
        const { ID } = await r.json();
        const done = await page.waitForFunction(
          (id) => window.tasks?.find((t) => t.ID === id && !t.Running),
          ID,
          { timeout: 235000 },
        );
        assert.equal((await done.jsonValue()).Error, "");
      }
    }
    const missing = async () => {
      const s = await (
        await page.request.get(url + "/api/v1/components")
      ).json();
      return Object.fromEntries(
        Object.entries(s.Features).map(([k, v]) => [
          k,
          v.filter((p) => !s.Installed[p]),
        ]),
      );
    };
    const before = await missing();
    assert(before.xfs.includes("xfsprogs") && before.pool.includes("mergerfs"));
    assert.equal(
      (
        await page.request.post(url + "/api/v1/components", {
          headers: { Origin: url },
          data: { Packages: ["--force"] },
        })
      ).status(),
      409,
    );
    assert.deepEqual(await missing(), before);
    async function install(feature) {
      const packages = (await missing())[feature];
      if (!packages.length) return;
      await click(
        feature === "health"
          ? "安装 smartmontools"
          : feature === "pool"
            ? "保存"
            : "预览",
      );
      const r = page.waitForResponse(
        (r) =>
          r.url().endsWith("/components") && r.request().method() === "POST",
        { timeout: 235000 },
      );
      await click("确认安装");
      const result = await r;
      assert(result.ok(), await result.text());
      if (feature === "health")
        await dialog.getByRole("button", { name: "刷新" }).waitFor();
      else
        await dialog
          .getByText(feature === "pool" ? "保存" : "预览", { exact: true })
          .waitFor();
      assert.deepEqual((await missing())[feature], []);
      console.log("PASS: installed", feature, packages);
    }
    const smart = page.getByRole("button", { name: "SMART", exact: true });
    await smart.first().click();
    await install("health");
    await dialog.getByRole("button", { name: "关闭窗口" }).click();
    await dialog.waitFor({ state: "hidden" });
    if (process.env.VM_NVME) {
      const nvme = (await rows()).filter(
        (d) => d.type === "disk" && d.tran === "nvme",
      );
      assert.equal(nvme.length, 2);
      for (const disk of nvme) {
        const h = await (
          await page.request.get(
            url +
              "/api/v1/health?" +
              new URLSearchParams({ name: disk.name, wwn: disk.wwn }),
          )
        ).json();
        console.log("NVMe", disk.wwn, h);
        const index = [0, 1].find(
          (i) =>
            disk.wwn.endsWith("10" + i) ||
            disk.wwn.includes(
              "-" + Buffer.from("fixture" + i).toString("hex") + "-",
            ),
        );
        assert.notEqual(index, undefined);
        const expected = index === 0 ? "正常" : "告警";
        assert.equal(h.state, expected);
        assert.equal(h.mediaErrors, 0);
        assert.notEqual(h.temp, null);
        await page
          .locator('[data-device="' + disk.name + '"]')
          .getByText("SMART")
          .click();
        await dialog
          .getByText(expected, { exact: true })
          .waitFor({ timeout: 30000 });
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      }
      console.log("PASS: NVMe normal and warning");
    }
    await page.getByRole("tab", { name: "物理磁盘" }).click();
    let second;
    for (const i of [1, 2]) {
      const disk = (await rows()).find(
        (d) => d.wwn === "0x500000000000000" + i && d.type === "disk",
      );
      assert(disk, "no disposable disk");
      assert.equal(disk.canFormat, true);
      const target = "/srv/data" + i;
      await page
        .locator('[data-device="' + disk.name + '"]')
        .getByText("格式化")
        .click();
      assert.equal(await page.getByLabel("挂载目录").count(), 0);
      await editor.getByRole("combobox").click();
      await page
        .getByRole("option", { name: i === 1 ? "xfs" : "ext4" })
        .click();
      await install(i === 1 ? "xfs" : "ext4");
      await submit("预览");
      assert.equal(await dialog.getByText(/fstab/).count(), 0);
      assert.equal(await dialog.getByRole("textbox").count(), 0);
      await dialog.getByText(disk.wwn, { exact: false }).waitFor();
      await page.waitForSelector("button[data-autofocus]:focus");
      await page.keyboard.press("Enter");
      await submit("预览");
      await submit("确认格式化");
      await dialog.waitFor({ state: "hidden" });
      const after = await rows();
      assert.equal(after.find((d) => d.name === disk.name).canFormat, true);
      let part = after.find((d) => d.pkname === disk.name);
      const original = part.uuid;

      await page
        .locator('[data-device="' + disk.name + '"]')
        .getByRole("button", { name: "格式化" })
        .click();

      await editor.getByRole("combobox").click();
      await page.getByRole("option", { name: part.fstype }).click();
      await submit("预览");
      await dialog.getByText("/dev/" + part.name, { exact: false }).waitFor();
      await dialog.getByText(/清除盘上数据/).waitFor();
      await submit("确认格式化");
      await dialog.waitFor({ state: "hidden" });
      const replacement = (await rows()).find((d) => d.pkname === disk.name);
      assert.notEqual(original, replacement.uuid);
      assert.notEqual(part.partuuid, replacement.partuuid);
      part = replacement;
      console.log(
        "PASS reformat rebuilds partition and renews UUID",
        part.fstype,
      );
      assert.deepEqual(part.mountpoints, []);

      await mount(part, target);
      assert.equal(part?.fstype, i === 1 ? "xfs" : "ext4");
      assert.equal(part.pkname, disk.name);
      await observer
        .locator('[data-device="' + disk.name + '"]')
        .getByText(new RegExp(target))
        .waitFor({ timeout: 15000 });
      console.log("PASS: format", part.fstype);
      assert.equal(
        (await rows()).find((d) => d.name === disk.name).canFormat,
        false,
      );
      assert.equal(
        (
          await post("/preview", {
            action: "format",
            name: disk.name,
            fs: part.fstype,
            id: disk.wwn,
            size: disk.size,
            target: "",
          })
        ).status(),
        409,
      );
      const panel = page.locator('[data-device="' + disk.name + '"]');
      await panel.getByText("卸载", { exact: true }).click();

      await submit("确认卸载");
      await dialog.waitFor({ state: "hidden" });
      if (i === 1) {
        const failed = await post("", {
          action: "mount",
          name: part.name,
          id: part.uuid,
          size: part.size,
          fs: part.fstype,
          target: "/srv/failure",
        });

        assert.equal(failed.status(), 409);
        assert.match((await failed.json()).error, /已回滚/);
        console.log("PASS: mount rollback");
      }
      if (i === 2) {
        second = part;
        break;
      }
      await mount(part, target);
      console.log("PASS: remount", part.fstype);
      await click("存储管理");
    }
    async function mount(part, target) {
      const mountButton = page
        .locator('[data-device="' + part.pkname + '"]')
        .getByRole("button", { name: "挂载", exact: true });
      assert.equal(await mountButton.getAttribute("data-variant"), "light");
      await mountButton.click();
      assert.equal(await editor.getByRole("combobox").count(), 0);
      await page.getByLabel("挂载目录").fill(target);
      await submit("保存");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(
        (await rows()).find((d) => d.mountpoints.includes(target)).uuid,
        part.uuid,
      );
    }
    const mergedTab = page.getByRole("tab", { name: "合并存储" });
    await mergedTab.click();
    const hint = page.getByText(/至少需要 2 个已挂载存储卷/);
    await hint.waitFor();
    assert(
      await page.getByRole("button", { name: "＋ 新建合并" }).isDisabled(),
    );
    await page.getByRole("tab", { name: "物理磁盘" }).click();
    await mount(second, "/srv/data2");
    await mergedTab.click();
    await page.getByText("暂无数据", { exact: true }).waitFor();
    async function createPool() {
      await click("＋ 新建合并");
      for (const path of ["/srv/data1", "/srv/data2"])
        await editor.getByText(path, { exact: true }).click();
      await editor
        .getByRole("combobox", { name: "最小剩余空间", exact: true })
        .click();
      await page.getByRole("option", { name: "自定义" }).click();
      await editor.getByLabel("自定义 最小剩余空间").fill("0");
      await install("pool");
      await submit("保存");
      await dialog.waitFor({ state: "hidden" });
    }
    await createPool();
    const [pool] = await (
      await page.request.get(url + "/api/v1/storage/pools")
    ).json();
    assert.equal(pool?.mounted, true, JSON.stringify(pool));
    await page.getByText(pool.target, { exact: true }).waitFor();
    assert.equal(await hint.count(), 0);
    await page
      .getByText(/已挂载/)
      .first()
      .waitFor({ timeout: 5000 });
    const member = (await rows()).find((d) =>
      d.mountpoints.includes("/srv/data1"),
    );
    const res = await page.request.post(url + "/api/v1/storage", {
      headers: { Origin: url },
      data: {
        action: "unmount",
        name: member.name,
        id: member.uuid,
        fs: member.fstype,
        target: "/srv/data1",
        size: member.size,
      },
    });
    assert.equal(res.status(), 409);
    await page.getByRole("tab", { name: "物理磁盘" }).click();
    const card = page.locator('[data-device="' + member.pkname + '"]');
    await card.getByRole("progressbar").waitFor();
    await card.getByRole("button", { name: "卸载" }).click();
    await click("确认卸载");
    await dialog.getByText("/srv/pool", { exact: true }).waitFor();
    await click("前往合并存储");
    await page.waitForURL("**/#storage/merged");
    console.log("PASS: member protected");
    console.log("PASS: pool created");
    await click("编辑");
    await editor.getByText("/srv/data2", { exact: true }).click();
    await submit("保存");
    await dialog.waitFor({ state: "hidden" });
    await page.locator(".pool-member").nth(1).waitFor({ state: "detached" });
    assert.equal(await page.locator(".pool-member").count(), 1);
    console.log("PASS: pool updated");
    await click("解除合并");

    await submit("确认解除合并");
    await dialog.waitFor({ state: "hidden" });
    await page.getByText("暂无数据", { exact: true }).waitFor();
    assert.deepEqual(
      await (await page.request.get(url + "/api/v1/storage/pools")).json(),
      [],
    );
    console.log("PASS: pool deleted");
    await createPool();
    console.log("PASS: pool recreated");
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
