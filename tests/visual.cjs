const assert = require("node:assert/strict");
module.exports = async function visual(page, shot, en, width) {
  const visit = async (hash) => {
    await page.goto(new URL("/#" + hash, page.url()).href);
    await page.reload();
  };
  const apps = {
    dockge: 5001,
    qbittorrent: 8080,
    peerbanhelper: 9898,
    openlist: 5244,
  };
  const disks = ["sda", "sdb", "sdc"].map((name, i) => ({
    name,
    model: i ? "Example disk" : "Example HDD ST12000VN0008",
    type: "disk",
    wwn: name,
    pkname: "",
    tran: "sata",
    ro: false,
    canFormat: i === 2,
    blocked: i === 2 ? "" : "mounted",
    uuid: i === 2 ? "" : name,
    fstype: i === 2 ? "" : "ext4",
    size: 2 ** 40,
    mountpoints: i === 2 ? [] : [i ? "/srv/Archive" : "/srv/Download"],
  }));
  const power = {
    Auto: true,
    Hold: false,
    Reason: "",
    PolicyRevision: "policy",
    Revision: "d",
    Installed: true,
    Active: true,
    Schedule: {
      From: "23:00",
      Until: "05:00",
      Idle: 30,
      Interval: 5,
      Hosts: "",
      WakeTime: "08:00",
      Days: "12345",
    },
    Disks: disks.map(({ name, model }, i) => ({
      ID: name,
      Name: name,
      Model: model,
      State: "休眠",
      Minutes: i ? 0 : 30,
    })),
    Links: [],
    Ethtool: false,
    Wake: "0",
    NextWake: "08:00",
  };
  const ipv6 = "2001:db8:abcd:abcd:abcd:abcd:abcd:abcd/64";
  const routes = {
    services: {
      Samba: true,
      Docker: true,
      Power: true,
      UPS: "",
      Charge: "",
      Failed: [],
      Volumes: ["Archive", "Media"].map((n) => ({
        Path: "/srv/" + n,
        usedBytes: 2 ** 38,
        availableBytes: 2 ** 40,
      })),
    },
    interfaces: [
      ["bond0", ["192.0.2.1/24", ipv6, "2001:db8::2/64"]],
      ["eth0", ["2001:db8::3/64", "2001:db8::4/64"]],
      ["eth1", ["2001:db8::5/64"]],
      ["eth2", []],
    ].map(([Name, Addresses]) => ({
      Name,
      Addresses,
      Connected: !!Addresses.length,
      Speed: Addresses.length ? 2500 : 0,
    })),
    "docker*": {
      Installed: true,
      Running: true,
      Failed: false,
      ListError: false,
      Presets: Object.fromEntries(
        Object.keys(apps).map((a) => [a, "deployed"]),
      ),
      Targets: [],
      Space: {},
      Containers: Object.entries(apps).map(([App, p]) => ({
        App,
        State: "running",
        Name: App,
        Ports: [8080, 9898].includes(p)
          ? ""
          : "0.0.0.0:" + p + "->" + p + "/tcp",
        HostPort: [8080, 9898].includes(p) ? String(p) : undefined,
      })),
    },
    storage: disks,
    power,
    "health*": {
      state: "休眠",
      temp: 35,
      hours: null,
      starts: null,
      loads: null,
      wear: null,
      mediaErrors: null,
      at: new Date().toISOString(),
      tests: [],
    },
  };
  for (const [p, json] of Object.entries(routes))
    await page.route("**/api/v1/" + p, (r) => r.fulfill({ json }));
  await visit("overview");
  const close = page.getByLabel(en ? "Dismiss checklist" : "关闭引导");
  await page.locator(".app-grid").waitFor();
  if (await close.isVisible()) await close.click();
  const row = page.locator(".interface-row");
  const more = row.first().locator("button[aria-expanded]");
  await more.waitFor();
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  assert.equal(
    await row
      .nth(1)
      .locator("span, p")
      .filter({ hasText: "2001:db8::3/64" })
      .last()
      .isVisible(),
    true,
  );
  assert.equal(await row.nth(2).locator("[aria-expanded]").count(), 0);
  assert.equal(await page.locator(".volume-row").count(), 2);
  await shot("overview");
  await more.press("Enter");
  await page.waitForTimeout(300);
  assert.equal(await more.getAttribute("aria-expanded"), "true");
  assert(await page.getByText(ipv6, { exact: true }).isVisible());
  assert.equal(
    await row.first().locator(".mantine-ActionIcon-root").count(),
    3,
  );
  await page.evaluate(() => {
    window.copied = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (x) => window.copied.push(x) },
      configurable: true,
    });
  });
  for (const button of await row
    .first()
    .locator(".mantine-ActionIcon-root")
    .all())
    await button.click();
  assert.deepEqual(await page.evaluate(() => window.copied), [
    "192.0.2.1",
    ipv6.split("/")[0],
    "2001:db8::2",
  ]);
  await page.evaluate(() => scrollTo(0, 0));
  await shot("addresses");
  await more.click();
  await visit("docker");
  await page.locator(".preset a").first().waitFor();
  assert.equal(
    await page.locator('.preset a[data-variant="light"]').count(),
    4,
  );
  await shot("docker");
  await visit("storage/disks");
  const standby = page.getByText(en ? "Standby 30m" : "休眠 30 分钟", {
    exact: true,
  });
  await standby.waitFor();
  assert.equal(
    await standby.evaluate((e) => getComputedStyle(e).color),
    "rgb(245, 194, 231)",
  );
  await page.getByText("35 °C", { exact: true }).first().waitFor();
  await shot("disks");
  for (const disk of ["sda", "sdc"]) {
    const card = page.locator('[data-device="' + disk + '"]');
    assert(
      await card
        .getByRole("button", { name: "SMART" })
        .locator(".mantine-Button-label")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    const footer = card.locator(".disk-foot");
    const [format, ...actions] = await footer
      .locator("button")
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
    const edge = await footer.boundingBox();
    assert.equal(actions.length, disk === "sda" ? 3 : 1);
    assert.equal(format.x, edge.x);
    if (width === 375) {
      const model = await card.locator(".disk-name > b").boundingBox();
      const path = await card.getByText("/dev/" + disk).boundingBox();
      const temp = await card.getByText("35 °C").boundingBox();
      const size = await card
        .getByText("1.0 TiB", { exact: true })
        .boundingBox();
      assert(model.y + model.height <= path.y);
      assert(path.x + path.width < temp.x && temp.x + temp.width < size.x);
      assert(Math.abs(path.y - temp.y) < 3 && Math.abs(temp.y - size.y) < 5);
      assert([format, ...actions].every((r) => r.height >= 36));
      if (actions.length === 3) {
        for (const [i, r] of actions.entries()) {
          assert(r.y + r.height < format.y);
          if (!i || r.y !== actions[i - 1].y) assert.equal(r.x, edge.x);
        }
        continue;
      }
    }
    assert(
      actions.every((r) => r.y === format.y && r.x > format.x + format.width),
    );
    const last = actions.at(-1);
    assert(Math.abs(last.x + last.width - edge.x - edge.width) < 1);
  }
  await visit("storage/merged");
  await page.getByText("/srv/Media", { exact: true }).first().waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: en ? "Unmerge" : "解除合并", exact: true })
      .getAttribute("data-variant"),
    "subtle",
  );
  await shot("merged");
  await visit("power/wol");
  const check = page.getByRole("button", {
    name: en ? "Check Wake-on-LAN" : "检测网络唤醒",
  });
  await check.waitFor();
  assert.equal(await check.getAttribute("data-variant"), "light");
  assert.equal(await page.getByRole("tab").count(), 2);
  assert(
    await page
      .getByRole("tab", {
        name: en ? "Power Policy" : "电源策略",
        selected: true,
      })
      .isVisible(),
  );
  assert(
    await page
      .locator("#wake-on-lan")
      .evaluate((e) => document.activeElement === e),
  );
  await page.evaluate(() => scrollTo(0, 0));
  const [a, b, c] = await page
    .locator(".card-grid .mantine-Paper-root")
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
  assert(
    width === 375
      ? a.y < b.y && b.y < c.y
      : a.x < b.x && b.x === c.x && b.y < c.y,
  );
  assert.equal(
    await page
      .locator(".weekdays label")
      .evaluateAll((ls) => new Set(ls.map((l) => l.offsetTop)).size),
    1,
  );
  await shot("policy");
  power.Ethtool = true;
  power.Links = [{ Name: "eth0", Enabled: false, Supported: true }];
  await visit("power/auto");
  await page.getByRole("switch", { name: "eth0 WOL" }).press("Space");
  await page.locator("#auto-shutdown").press("Space");
  await shot("dirty");
  await page
    .getByRole("button", { name: en ? "Reset" : "复位", exact: true })
    .click();
  assert(!(await page.getByRole("switch", { name: "eth0 WOL" }).isChecked()));
  assert(await page.locator("#auto-shutdown").isChecked());

  for (const p of Object.keys(routes)) await page.unroute("**/api/v1/" + p);
  console.log("PASS overview, storage, Docker", en, width);
};
