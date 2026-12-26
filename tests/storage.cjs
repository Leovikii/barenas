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
    await page.goto(url);
    page.on("pageerror", (e) => console.error(e.message));
    await page.getByLabel("用户名").fill("test");
    const password = JSON.parse(readFileSync(0, "utf8"));
    await page.locator("input[type=password]").fill(password);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await click("创建并登录");
    await click("磁盘管理");
    const observer = await page.context().newPage();
    await observer.goto(url + "#spaces");
    const post = (path, data) =>
      page.request.post(url + "/api/v1/storage/" + path, {
        headers: { Origin: url },
        data,
      });
    const rows = async () =>
      await (await page.request.get(url + "/api/v1/storage")).json();
    const dialog = page.getByRole("dialog");
    async function submit(name) {
      const response = page.waitForResponse(
        (r) =>
          r.url().includes("/api/v1/storage/") &&
          r.request().method() === "POST",
        { timeout: 235000 },
      );
      await click(name);
      const r = await response;
      if (!r.ok()) throw Error(await r.text());
    }
    const missing = async () =>
      (await page.request.get(url + "/api/v1/storage/tools")).json();
    const before = await missing();
    assert(before.xfs.includes("xfsprogs") && before.pool.includes("mergerfs"));
    assert.equal(
      (
        await post("tools", { feature: "xfs", packages: ["docker-ce"] })
      ).status(),
      409,
    );
    assert.deepEqual(await missing(), before);
    async function install(feature) {
      const packages = (await missing())[feature];
      if (!packages.length) return;
      await submit("安装 " + packages.join("、"));
      assert.deepEqual((await missing())[feature], []);
      console.log("PASS: installed", feature, packages);
    }
    await page.getByRole("tab", { name: "SMART" }).click();
    await install("health");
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
          .locator(".mantine-Paper-root")
          .filter({ hasText: "/dev/" + disk.name })
          .locator(".speed")
          .filter({ hasText: expected })
          .waitFor({ timeout: 30000 });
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
        .getByText("初始化并挂载")
        .click();
      if (i === 2) {
        await dialog.locator("input").first().click();
        await page.getByRole("option", { name: "ext4" }).click();
      }
      await install(i === 1 ? "xfs" : "ext4");
      await page.getByLabel("挂载目录").fill(target);
      await submit("预览");
      await page.getByLabel("输入完整 WWN 确认").fill("wrong");
      assert(
        await dialog
          .getByRole("button", { name: "确认初始化并挂载" })
          .isDisabled(),
      );
      await page.getByLabel("输入完整 WWN 确认").fill(disk.wwn);
      await require("./draft.cjs")(page, page.getByLabel("输入完整 WWN 确认"));
      await submit("确认初始化并挂载");
      await dialog.waitFor({ state: "hidden" });
      const after = await rows();
      assert.equal(after.find((d) => d.name === disk.name).canFormat, false);
      const part = after.find((d) => d.mountpoints.includes(target));
      assert.equal(part?.fstype, i === 1 ? "xfs" : "ext4");
      assert.equal(part.pkname, disk.name);
      await observer
        .locator('[data-device="' + part.name + '"]')
        .getByText(new RegExp(target))
        .waitFor({ timeout: 15000 });
      console.log("PASS: format", part.fstype);
      await click("存储空间");
      const panel = page.locator('[data-device="' + part.name + '"]');
      await panel.getByText("卸载", { exact: true }).click();
      await submit("预览");
      await submit("确认卸载");
      await dialog.waitFor({ state: "hidden" });
      if (i === 1) {
        const response = await post("preview", {
          action: "mount",
          name: part.name,
          id: part.uuid,
          size: part.size,
          fs: part.fstype,
          target: "/srv/failure",
        });
        assert(response.ok());
        const { token } = await response.json();
        const body = { token, confirm: part.uuid };
        const failed = await post("apply", body);
        assert.equal(failed.status(), 409);
        assert.match((await failed.json()).error, /已回滚/);
        assert.equal((await post("apply", body)).status(), 409);
        console.log("PASS: rollback and replay rejection");
      }
      if (i === 2) {
        second = part;
        break;
      }
      await click("新建存储空间");
      await dialog
        .getByLabel("磁盘", { exact: true })
        .filter({ visible: true })
        .first()
        .click();
      await page
        .getByRole("option", { name: new RegExp("/dev/" + part.name) })
        .click();
      await page.getByLabel("挂载目录").fill(target);
      await submit("预览");
      await submit("确认新建存储空间");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(
        (await rows()).find((d) => d.mountpoints.includes(target)).uuid,
        part.uuid,
      );
      console.log("PASS: remount", part.fstype);
      await click("磁盘管理");
    }
    async function createPool(mixed = false) {
      await click("新建存储空间");
      await dialog.getByText("合并", { exact: true }).click();
      await install("pool");
      await dialog.getByText("/srv/data1", { exact: true }).click();
      if (mixed) {
        await dialog.getByText(new RegExp("/dev/" + second.name)).click();
        await dialog.getByLabel(/成员挂载点/).fill("/srv/data2");
        const target = "/srv/failure";
        const preview = await post("preview", {
          action: "create",
          fs: "mergerfs",
          id: target,
          target,
          pool: {
            target,
            policy: "epmfs",
            minimum: 0,
            members: ["/srv/data1", "/srv/data2"],
            mounts: [
              {
                name: second.name,
                id: second.uuid,
                fs: second.fstype,
                size: second.size,
                action: "mount",
                target: "/srv/data2",
              },
            ],
          },
        });
        assert(preview.ok(), await preview.text());
        const failed = await post("apply", {
          token: (await preview.json()).token,
          confirm: target,
        });
        assert.equal(failed.status(), 409);
        assert.match((await failed.json()).error, /已回滚/);
        const diskRows = await rows();
        assert(diskRows.some((d) => d.mountpoints.includes("/srv/data1")));
        assert(!diskRows.some((d) => d.mountpoints.includes("/srv/data2")));
        console.log("PASS: mixed merge rollback preserved existing mount");
      } else await dialog.getByText("/srv/data2", { exact: true }).click();
      await dialog.getByLabel("最小剩余空间").fill("0");
      await submit("预览");
      await submit("确认新建存储空间");
      await dialog.waitFor({ state: "hidden" });
    }
    await createPool(true);
    const [pool] = await (
      await page.request.get(url + "/api/v1/storage/pools")
    ).json();
    assert.equal(pool?.mounted, true, JSON.stringify(pool));
    await page
      .getByText(/已挂载/)
      .first()
      .waitFor({ timeout: 5000 });
    const member = (await rows()).find((d) =>
      d.mountpoints.includes("/srv/data1"),
    );
    const res = await page.request.post(url + "/api/v1/storage/preview", {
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
    console.log("PASS: member protected");
    console.log("PASS: pool created");
    await click("编辑");
    await dialog.getByText("/srv/data2", { exact: true }).click();
    await submit("预览");
    await submit("确认编辑合并空间");
    await dialog.waitFor({ state: "hidden" });
    await page.getByText("/srv/data2", { exact: true }).waitFor();
    console.log("PASS: pool updated");
    await click("删除");
    await submit("预览");
    await submit("确认删除合并空间");
    await dialog.waitFor({ state: "hidden" });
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
