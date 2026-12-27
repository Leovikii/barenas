const measure = require("./trace.cjs");
const { chromium } = require("playwright");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const { mkdtemp, rm, stat, readFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");

const assert = require("node:assert/strict");
const sleep = require("node:timers/promises").setTimeout;
const net = require("node:net");
async function main() {
  const dir = await mkdtemp(tmpdir() + "/barenas-");
  const env = { ...process.env, BARENAS_RUN: dir, BARENAS_STATE: dir };
  const service = () =>
    spawn("./build/barenas", ["serve"], { env, stdio: "inherit" });
  const cli = (cmd, input = "", lang = "zh_CN.UTF-8") =>
    spawnSync("./build/barenas", [cmd], {
      env: { ...env, LC_ALL: lang },
      input,
      encoding: "utf8",
      timeout: 6000,
    });
  async function ready() {
    for (let i = 0; i < 60; i++) {
      if (cli("status").status === 0) return;
      await sleep(100);
    }
    throw Error("service unavailable");
  }
  async function sample(clients) {
    const read = async () =>
      (await readFile("/proc/" + proc.pid + "/stat", "utf8"))
        .split(" ")
        .map(Number);
    const bytes = async () =>
      Number((await readFile("/proc/net/dev", "utf8")).match(/lo:\s*(\d+)/)[1]);
    const before = await read();
    const start = await bytes();
    await sleep(Number(process.env.SAMPLE_MS || 4200));
    const after = await read();
    console.log({
      clients,
      cpuTicks: after[13] + after[14] - before[13] - before[14],
      rssPages: after[23],
      loopbackBytes: (await bytes()) - start,
    });
  }
  const reserve = net.createServer();
  reserve.listen(80, "::");
  await once(reserve, "listening");
  const conflict = cli("serve");
  reserve.close();
  await once(reserve, "close");
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /\[::\]:80/);
  assert.equal(cli("status").status, 1);
  let proc = service(),
    browser;
  try {
    await ready();
    assert.equal((await stat(dir + "/api.sock")).mode & 0o777, 0o660);
    assert.equal((await stat(dir + "/account.json")).mode & 0o777, 0o600);
    assert.match(cli("status").stdout, /\[::\]:80.*未创建/);
    assert.match(cli("status", "", "C").stdout, /Admin not configured/);
    assert.match(
      cli("reset-admin", "no\n", "en_US.UTF-8").stderr,
      /RESET.*Canceled/,
    );
    const url = "http://192.0.2.10";
    for (const host of [url, "http://127.0.0.1", "http://[::1]"]) {
      assert.equal((await fetch(host + "/api/v1/setup")).status, 200);
      assert.equal((await fetch(host + "/api/v1/overview")).status, 401);
    }
    await sample(0);
    for (const path of [
      "storage",
      "components",
      "services",
      "maintenance",
      "logs?source=system",
      "logs?source=barenas&follow=1",
      "ups",
      "power",
      "docker",
      "shares",
    ])
      assert.equal((await fetch(url + "/api/v1/" + path)).status, 401);
    const password = crypto.randomUUID();
    browser = await chromium.launch();
    const blocked = await browser.newPage({ locale: "en-US" });
    blocked.setDefaultTimeout(6000);
    await blocked.addInitScript(() =>
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("blocked", "SecurityError");
        },
      }),
    );
    await blocked.goto(url);
    await blocked.getByLabel("Language").selectOption("zh-CN");
    await blocked.getByLabel("用户名").waitFor();
    await blocked.close();
    const page = await browser.newPage({ locale: "zh-CN" });
    const english = await browser.newContext({ locale: "en-GB" });
    const en = await english.newPage();
    en.setDefaultTimeout(6000);
    await en.goto(url);
    await en.getByRole("heading", { name: "Create admin" }).waitFor();
    const icon = await en.locator('link[rel="icon"]').getAttribute("href");
    assert.equal(icon, "/barenas.svg");
    const logo = en.locator(".brand img");
    assert.equal(await logo.getAttribute("src"), icon);
    await logo.evaluate((img) => img.decode());
    assert.match(
      (await en.request.get(url + icon)).headers()["content-type"],
      /^image\/svg\+xml/,
    );
    await en.getByLabel("Username").fill("test");
    const picker = en.locator("#language");
    const peer = await en.context().newPage();
    peer.setDefaultTimeout(6000);
    await peer.goto(url);
    await peer.getByLabel("Username").waitFor();
    await picker.selectOption("zh-CN");
    await peer.getByLabel("用户名").waitFor();
    await peer.close();
    assert.equal(await en.getByLabel("用户名").inputValue(), "test");
    await en.reload();
    await en.getByLabel("用户名").waitFor();
    await picker.selectOption("auto");
    await en.getByLabel("Username").waitFor();
    async function languages(values) {
      await en.evaluate((values) => {
        Object.defineProperty(navigator, "languages", {
          configurable: true,
          value: values,
        });
        window.dispatchEvent(new Event("languagechange"));
      }, values);
    }
    await languages(["ja", "zh-Hans", "en"]);
    await en.getByLabel("用户名").waitFor();
    await languages(["fr"]);
    await en.getByLabel("Username").waitFor();
    const errors = [];
    await page.addInitScript(() => {
      window.commits = 0;
      window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
        supportsFiber: true,
        inject() {
          return 1;
        },
        onCommitFiberRoot() {
          window.commits++;
        },
        onCommitFiberUnmount() {},
      };
    });
    page.on("request", (r) => {
      if (r.url().endsWith("/api/v1/settings"))
        errors.push("obsolete temperature request");
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.route(
      "**/api/v1/session",
      (r) => r.fulfill({ status: 401, body: "Unauthorized" }),
      { times: 1 },
    );
    await page.goto(url);
    await page.getByLabel("用户名").fill("test");
    const probes = [];
    page.on("request", (r) => {
      if (
        /\/api\/v1\/(shares|docker|power|ups|health|storage)(\?|$)/.test(
          r.url(),
        )
      )
        probes.push(r.url());
    });
    await page.locator("input[type=password]").first().fill(password);
    await page.locator("input[type=password]").last().fill("bad");
    assert(await page.getByText("创建并登录").isDisabled());
    await page.locator("input[type=password]").last().fill(password);
    await page.getByText("创建并登录").click();
    await page.getByText("初始化清单").waitFor();
    assert(page.url().endsWith("#overview"));
    await page.getByRole("checkbox", { name: "Docker" }).check();
    await page.reload();
    await page.getByText("初始化清单").waitFor();
    assert(await page.getByRole("checkbox", { name: "Docker" }).isChecked());
    await page.getByLabel("关闭引导").click();
    await page.getByText(/可在系统设置/).waitFor();
    await page.getByRole("button", { name: "系统设置", exact: true }).click();
    await page.getByText("重新显示引导", { exact: true }).click();
    await page.getByText("初始化清单").waitFor();
    assert(await page.getByRole("checkbox", { name: "Docker" }).isChecked());
    assert.deepEqual(probes, []);
    await page.getByLabel("关闭引导").click();
    await page.getByRole("button", { name: "系统设置", exact: true }).click();
    await page.getByRole("button", { name: "安装组件", exact: true }).click();
    const choices = page.getByRole("checkbox");
    await choices.first().waitFor();
    assert.equal(await choices.count(), 5);
    assert(await choices.first().isDisabled());
    for (let i = 0; i < 5; i++) assert(await choices.nth(i).isChecked());
    await page.screenshot({ path: "build/components22.png" });
    await page.getByRole("button", { name: "查看软件包" }).first().click();
    await page.getByText("init-system-helpers", { exact: true }).waitFor();
    await page.route(
      "**/api/v1/components",
      (route) =>
        route.fulfill({ status: 503, json: { error: "组件状态无效" } }),
      { times: 1 },
    );
    await page.getByRole("button", { name: "刷新", exact: true }).click();
    await page.getByText("组件状态无效").waitFor();
    for (const response of [
      { body: "<html>unavailable</html>" },
      { json: {} },
    ]) {
      await page.route(
        "**/api/v1/components",
        (r) => r.fulfill({ status: 503, ...response }),
        { times: 1 },
      );
      await Promise.all([
        page.waitForResponse(
          (r) => r.url().endsWith("/components") && r.status() === 503,
        ),
        page.getByRole("button", { name: "刷新", exact: true }).click(),
      ]);
      await page.getByText("请求失败", { exact: true }).waitFor();
    }
    assert(
      await page
        .getByRole("button", { name: "继续", exact: true })
        .isDisabled(),
    );
    await page.getByRole("button", { name: "刷新", exact: true }).click();
    await choices.first().waitFor();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await page.getByRole("button", { name: "安装组件", exact: true }).click();
    await page.getByRole("button", { name: "继续", exact: true }).click();
    await page.getByRole("dialog", { name: "安装组件" }).waitFor();
    await page.getByRole("button", { name: "返回", exact: true }).click();
    await page.getByRole("button", { name: "总览", exact: true }).click();
    console.log(
      "PASS first admin component selection, cancel, re-entry and package list",
    );
    await page.getByText("采样于", { exact: false }).waitFor();
    await page.waitForTimeout(250);
    await page.screenshot({ path: "build/overview.png" });
    assert.equal(cli("init").status, 1);
    assert.equal(cli("reset-admin", "no\n").status, 1);
    await sample(1);
    await en.reload();
    await en.getByLabel("Username").fill("test");
    await en.locator("input[type=password]").fill(crypto.randomUUID());
    await en.getByRole("button", { name: "Sign in", exact: true }).click();
    await en.getByText("Incorrect username or password.").waitFor();
    await picker.selectOption("zh-CN");
    await en.getByText("用户名或密码错误").waitFor();
    await picker.selectOption("auto");
    await en.locator("input[type=password]").fill(password);
    await en.getByRole("button", { name: "Sign in", exact: true }).click();
    await en.locator(".online").waitFor();
    await en.getByText("CPU temperature").waitFor();
    await en.screenshot({ path: "build/en-overview.png" });
    await en.getByRole("button", { name: "Settings", exact: true }).click();
    await picker.selectOption("zh-CN");
    await en.getByRole("tab", { name: "常规设置" }).waitFor();
    await picker.selectOption("auto");
    await en.getByRole("tab", { name: "General" }).waitFor();
    await page.getByText("CPU 温度").waitFor();
    await en.setViewportSize({ width: 375, height: 760 });
    await en.getByRole("button", { name: "Install components" }).click();
    await en.getByRole("checkbox", { name: "Core components" }).waitFor();
    await en.getByRole("button", { name: "Continue", exact: true }).click();
    await en.getByRole("dialog", { name: "Install components" }).waitFor();
    await en.waitForTimeout(250);
    await en.screenshot({ path: "build/components-mobile22.png" });
    assert.equal(await en.getByRole("dialog").count(), 1);
    assert(
      await en.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await en.keyboard.press("Escape");
    await en.getByRole("dialog").waitFor({ state: "hidden" });
    await en.getByRole("button", { name: "Cancel", exact: true }).click();
    for (const title of [
      "Disks",
      "Storage spaces",
      "File sharing",
      "Docker",
      "Power policy",
      "UPS",
      "System logs",
    ]) {
      await en.getByRole("button", { name: "Open navigation" }).click();
      await en
        .getByRole("dialog")
        .getByRole("button", { name: title, exact: true })
        .click();
      await en.getByRole("heading", { name: title, level: 1 }).waitFor();
      await en.getByRole("dialog").waitFor({ state: "hidden" });
      await en
        .locator(".mantine-Loader-root:visible")
        .first()
        .waitFor({ state: "hidden" });
      assert.equal(
        await en.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        title,
      );
      if (title === "Power policy")
        await en.screenshot({ path: "build/en-power.png" });
    }
    await english.close();
    console.log(
      "PASS language fallback, override, storage, tabs, draft, errors, English navigation",
    );
    const other = await browser.newPage({ locale: "zh-CN" });
    other.setDefaultTimeout(8000);
    const login = async (p, pass) => {
      await p.getByLabel("用户名").fill("test");
      await p.locator("input[type=password]").fill(pass);
      await p.getByRole("button", { name: "登录" }).click();
      await p.locator(".user").waitFor();
    };
    await other.goto(url);
    await login(other, password);
    const samples = [[], []];
    const networks = await Promise.all(
      [page, other].map(async (p, i) => {
        const cdp = await p.context().newCDPSession(p);
        await cdp.send("Network.enable");
        cdp.on("Network.eventSourceMessageReceived", ({ eventName, data }) => {
          if (eventName === "settings.updated")
            errors.push("obsolete temperature event");
          if (eventName === "overview.updated")
            samples[i].push(JSON.parse(data).sampledAt);
        });
        return cdp;
      }),
    );
    await networks[1].send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: 32768,
      uploadThroughput: 32768,
    });
    await sample(2);
    const common = samples[0].filter((at) => samples[1].includes(at));
    assert(common.length >= 1, JSON.stringify(samples));
    assert.equal(new Set(common).size, common.length);
    console.log("PASS shared samples at 256 Kibit/s", common.length);
    console.log(browser.version());
    const cdp = networks[0];
    for (const name of ["系统日志", "总览"]) {
      await page.getByRole("button", { name, exact: true }).click();
      await page
        .getByRole("heading", { name, exact: true, level: 1 })
        .waitFor();
    }
    for (const reducedMotion of ["no-preference", "reduce"]) {
      await page.emulateMedia({ reducedMotion });
      const result = await measure(cdp, reducedMotion, () =>
        page.evaluate(async () => {
          let count = 0;
          const observer = new PerformanceObserver(
            (list) => (count += list.getEntries().length),
          );
          observer.observe({ type: "longtask" });
          const buttons = document.querySelectorAll("nav button");
          const frame = () =>
            new Promise((resolve) => requestAnimationFrame(resolve));
          const times = [];
          const intervals = [];
          let previous = await frame();
          for (let i = 0; i < 20; i++) {
            const before = await frame();
            const start = performance.now();
            buttons[i % 2 === 0 ? buttons.length - 1 : 0].click();
            const after = await frame();
            times.push(performance.now() - start);
            intervals.push(before - previous, after - before);
            previous = after;
          }
          await frame();
          count += observer.takeRecords().length;
          observer.disconnect();
          return {
            longTasks: count,
            p95ms: times.sort((a, b) => a - b)[18],
            framesOver25ms: intervals.filter((x) => x > 25).length,
          };
        }),
      );
      assert(result.p95ms > 0);
    }
    for (const cdp of networks) await cdp.detach();
    const button = (name) => page.getByRole("button", { name, exact: true });
    const tab = (name) => page.getByRole("tab", { name, exact: true });
    const menu = button("打开导航");
    async function visit(name) {
      if (await menu.isVisible()) await menu.click();
      await button(name).click();
      await page
        .getByRole("heading", { name, exact: true, level: 1 })
        .waitFor();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    }
    await visit("系统设置");
    await tab("常规设置").waitFor();
    assert.equal(await page.getByText(/温度单位|华氏/).count(), 0);
    assert.equal(
      (await page.request.get(url + "/api/v1/settings")).status(),
      404,
    );
    await tab("系统维护").click();
    await page.reload();
    const selected = async (name) =>
      page.getByRole("tab", { name, selected: true }).waitFor();
    await selected("系统维护");
    await page.goBack();
    await selected("常规设置");
    await page.goForward();
    await selected("系统维护");
    await page.locator(".mantine-Tabs-panel:visible").waitFor();
    await page.screenshot({ path: "build/settings18.png" });
    proc.kill();
    await once(proc, "exit");
    await page.locator(".offline").waitFor();
    proc = service();
    await ready();
    await page.locator(".online").waitFor({ timeout: 12000 });
    await other.locator(".online").waitFor({ timeout: 12000 });
    await page.setViewportSize({ width: 375, height: 760 });
    await visit("总览");
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({ path: "build/mobile.png", fullPage: true });
    await page.route("**/api/v1/storage", (route) =>
      route.fulfill({
        json: [
          {
            type: "disk",
            name: "sda",
            tran: "sata",
            uuid: "",
            model: "Test",
            pkname: "",
            ro: false,
            wwn: "fixture",
            canFormat: false,
            mountpoints: [],
            fstype: "",
            size: 4096,
          },
        ],
      }),
    );
    let temp = 30;
    let selftests = 0,
      healthReads = 0;
    await page.route("**/api/v1/services", (route) =>
      route.fulfill({
        json: { Volumes: [], Failed: [], UPS: "", Charge: "", Standby: 1 },
      }),
    );
    await page.route("**/api/v1/health*", (route) => {
      if (route.request().method() === "POST") {
        selftests++;
        assert.equal(route.request().postDataJSON().action, "short");
        return route.fulfill({ json: { state: "自检已启动" } });
      }
      healthReads++;
      return route.fulfill({
        json: {
          state: "休眠",
          temp,
          starts: 20,
          reallocated: 0,
          pending: 2,
          loads: 40,
          hours: 90,
          mediaErrors: null,
          wear: null,
          at: new Date().toISOString(),
          tests: ["Passed"],
        },
      });
    });
    await visit("磁盘管理");
    await page.locator('[data-device="sda"]').waitFor();
    assert.equal(healthReads, 0);
    await tab("SMART").click();
    await page.getByText("上次采样", { exact: false }).waitFor();
    assert.equal(await page.locator("details").count(), 0);
    await page.getByText("待处理扇区").waitFor();
    assert.equal(await page.getByText("不可校正扇区").count(), 0);
    await page.getByText("30 °C").waitFor();
    await visit("总览");
    await page.getByRole("button", { name: "上次检测休眠 1 块" }).click();
    await page.getByText("30 °C").waitFor();
    assert.equal(healthReads, 1);
    for (const [value, display] of [
      [0, "0 °C"],
      [null, "—"],
    ]) {
      temp = value;
      await button("刷新").click();
      await page.waitForFunction(
        (text) =>
          Array.from(document.querySelectorAll(".kv-row")).some(
            (row) => row.textContent === "温度" + text,
          ),
        display,
      );
    }
    assert.equal(healthReads, 3);
    await page.unroute("**/api/v1/services");
    console.log(
      "PASS Celsius, zero, missing value, standby cache and explicit refresh",
    );
    await button("长测").click();
    await page.getByRole("button", { name: "取消" }).click();
    assert.equal(selftests, 0);
    await button("短测").click();
    await page.getByRole("button", { name: "开始自检" }).click();
    await page.getByText("自检已启动").waitFor();
    assert.equal(selftests, 1);
    await tab("物理磁盘").click();
    await page.locator('[data-device="sda"]').waitFor();
    assert(await button("格式化").first().isDisabled());
    await page.unroute("**/api/v1/storage");
    await tab("SMART").click();
    await page
      .locator("[role=tabpanel]:visible")
      .getByText(/\/dev\/|未发现/)
      .first()
      .waitFor();
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.getByRole("button", { name: "刷新" }).click();
    const buttons = page.getByRole("navigation").getByRole("button");
    const names = [
      "总览",
      "磁盘管理",
      "存储空间",
      "文件共享",
      "Docker",
      "电源策略",
      "UPS",
      "系统设置",
      "系统日志",
    ];
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 760 });
      if (width === 375) {
        await menu.click();
        await page.getByRole("dialog").waitFor();
        await page.waitForTimeout(300);
        await page.screenshot({ path: "build/drawer18.png" });
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        await page.waitForSelector(".menu-toggle:focus");
      } else {
        assert.deepEqual(await buttons.allInnerTexts(), names);
        assert.deepEqual(await page.locator(".group").allInnerTexts(), [
          "存储",
          "服务",
          "电源",
          "系统",
        ]);
        await buttons.first().focus();
      }
      for (const name of names) {
        if (width === 375) await visit(name);
        else {
          assert(
            await button(name).evaluate((b) => b === document.activeElement),
            name,
          );
          await page.keyboard.press("Enter");
          await page
            .getByRole("heading", { name, exact: true, level: 1 })
            .waitFor();
          assert.equal(await button(name).getAttribute("aria-current"), "true");
        }
        const sections = await page.getByRole("tab").all();
        for (const t of sections) {
          if (width === 375) await t.click();
          else await t.press("Enter");
          assert.equal(await t.getAttribute("aria-selected"), "true");
        }
        if (width === 1280) await button(name).press("Tab");
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          name,
        );
      }
      console.log("PASS nine pages and tabs", width);
    }
    const power = {
      Auto: true,
      Hold: false,
      Reason: "",
      AutoRevision: "a",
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
      Disks: ["sda", "sdb"].map((Name, i) => ({
        Name,
        Model: i ? "B" : "Long drive model",
        ID: Name,
        State: "休眠",
        Minutes: 30,
      })),
      Links: ["eth0", "eth1"].map((Name) => ({
        Name,
        Enabled: false,
        Supported: true,
      })),
      Ethtool: true,
      Wake: "0",
      NextWake: "08:00",
    };
    const writes = [];
    await page.route("**/api/v1/power", (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: power });
      const data = route.request().postDataJSON();
      writes.push(data);
      if (data.Action === "auto") {
        power.Schedule = data.Schedule;
        power.AutoRevision = "b";
      }
      if (data.Action === "hold") power.Hold = data.Enable;
      if (data.Action === "wol") {
        if (data.ID === "eth1")
          return route.fulfill({
            status: 409,
            json: { error: "配置已变化，请刷新" },
          });
        power.Links[0].Enabled = true;
      }
      return route.fulfill({ status: 204 });
    });
    await visit("电源策略");
    await visit("系统设置");
    await page.locator("#language").selectOption("en");
    await visit("Power policy");
    await page.setViewportSize({ width: 375, height: 760 });
    const firstDisk = page.getByRole("switch", {
      name: "sda Automatic standby",
    });
    await firstDisk.press("Space");
    await button("Reset").waitFor();
    assert(
      await button("Reset").evaluate(
        (b) =>
          b.getBoundingClientRect().bottom <= innerHeight &&
          b.getBoundingClientRect().bottom > innerHeight - 100,
      ),
    );
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await button("Reset").click();
    assert(await firstDisk.isChecked());
    await page.setViewportSize({ width: 1280, height: 760 });
    await visit("Settings");
    await page.locator("#language").selectOption("zh-CN");
    await visit("电源策略");
    const idle = page.getByRole("switch", { name: /自动休眠/ });
    await idle.nth(1).waitFor();
    const boxes = await idle.evaluateAll((items) =>
      items.map((i) => i.getBoundingClientRect().x),
    );
    assert.equal(boxes[0], boxes[1]);
    const minutes = page.getByLabel(/sda 空闲时间/);
    await minutes.fill("");
    assert(await minutes.evaluate((el) => el === document.activeElement));
    await minutes.fill("0");
    assert(await idle.first().isChecked());
    await minutes.fill("35");
    await minutes.blur();
    await button("复位").click();
    await idle.first().press("Space");
    await idle.nth(1).press("Space");
    assert.equal(
      await page
        .locator("#policy-actions")
        .getByRole("button", { name: "复位" })
        .count(),
      1,
    );
    await visit("总览");
    await visit("电源策略");
    await button("复位").click();
    assert(await idle.first().isChecked());
    assert(await idle.nth(1).isChecked());
    assert.equal(writes.length, 0);
    await tab("定时开关机").click();
    await page.getByLabel("连续空闲（分钟）").fill("45");
    await page.getByRole("switch", { name: "保持开机至重启" }).press("Space");
    await button("应用").click();
    await button("应用").waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.deepEqual(
      writes.map((w) => [w.Action, w.Revision]),
      [
        ["auto", "a"],
        ["hold", "b"],
      ],
    );
    await tab("网络唤醒").click();
    for (const l of power.Links)
      await page.getByRole("switch", { name: l.Name + " WOL" }).press("Space");
    await button("应用").click();
    await page.getByText(/配置已变化，请刷新/).waitFor();
    await page.getByText(/已应用 eth0/).waitFor();
    assert(await page.getByRole("switch", { name: "eth0 WOL" }).isChecked());
    assert(!(await page.getByRole("switch", { name: "eth1 WOL" }).isChecked()));
    await page.unroute("**/api/v1/power");
    console.log(
      "PASS shared page actions, column alignment, draft reset, revision chaining and partial failure",
    );
    let logReads = 0;
    await page.route("**/api/v1/logs?*", async (route) => {
      logReads++;
      await sleep(400);
      await route.fulfill({ json: { Lines: ["first", "second"], Error: "" } });
    });
    await visit("系统日志");
    await page.getByLabel("日志记录").waitFor();
    await button("刷新").click();
    await page.getByText("加载中", { exact: true }).waitFor();
    assert(await button("刷新").isDisabled());
    assert.equal(await page.getByText("暂无记录").count(), 0);
    await page.getByLabel("日志记录").waitFor();
    await page.getByLabel("筛选日志").fill("FIRST");
    assert.equal(await page.getByLabel("日志记录").innerText(), "first");
    await button("复制").click();
    await page.getByText("已复制", { exact: true }).waitFor();
    await button("清空视图").click();
    await page.getByText("暂无记录").waitFor();
    assert.equal(logReads, 2);
    await page.unroute("**/api/v1/logs?*");
    await visit("系统设置");
    await page.locator(".user").click();
    await page.getByRole("menuitem", { name: "修改密码" }).click();
    await page.getByLabel("当前密码").fill("draft");
    await page.goBack();
    await button("放弃修改并离开").waitFor();
    await page.waitForURL("**/#settings");
    await button("放弃修改并离开").click();
    await page.getByRole("heading", { name: "系统日志", level: 1 }).waitFor();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    console.log(
      "PASS log loading, refresh, filter, copy, clear and sensitive draft exit",
    );
    const merged = {
      target: "/srv/media",
      members: ["/srv/a", "/srv/b"],
      policy: "epmfs",
      minimum: 4,
      mounted: true,
      revision: "example",
    };
    const targets = [merged.target, ...merged.members].map((path, i) => ({
      path,
      source: i ? "UUID=" + i : "media",
    }));
    await page.route("**/api/v1/storage/pools", (route) =>
      route.fulfill({ json: [merged] }),
    );
    await page.route("**/api/v1/services", (route) =>
      route.fulfill({
        json: {
          Volumes: targets.slice(membersOnly ? 1 : 0).map(({ path }) => ({
            Path: path,
            usedBytes: 1024,
            availableBytes: 2048,
          })),
          Failed: [],
          UPS: "",
          Charge: "",
          Standby: 0,
        },
      }),
    );
    let membersOnly = true;
    await visit("总览");
    await button("刷新").click();
    await page.waitForSelector(".page-toolbar button:not(:disabled)");
    assert.equal(await page.getByText("挂载卷").count(), 0);
    assert.equal(
      await page.locator(".content .mantine-Paper-root:empty").count(),
      0,
    );
    membersOnly = false;
    await button("刷新").click();
    await button(merged.target).waitFor();
    assert.equal(await button("/srv/a").count(), 0);
    await button(merged.target).click();
    await page.getByText(merged.target, { exact: true }).waitFor();
    assert.equal(
      await page
        .locator(".pool-member")
        .first()
        .evaluate(
          (row) => getComputedStyle(row).gridTemplateColumns.split(" ").length,
        ),
      3,
    );
    await button("＋ 新建存储空间").click();
    const dialog21 = page.getByRole("dialog");
    await dialog21.getByText("合并", { exact: true }).click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: "build/create21.png" });
    await button("取消").click();
    await dialog21.waitFor({ state: "hidden" });
    await page.waitForSelector("#page-actions button:focus");
    const fixture = {
      Containers: [
        { Name: "demo", State: "running", Ports: "0.0.0.0:5001->5001/tcp" },
      ],
      Targets: targets,
      Space: Object.fromEntries(targets.map((x) => [x.path, 2048])),
      Presets: { dockge: "", qbittorrent: "", openlist: "", peerbanhelper: "" },
      Installed: true,
      Running: true,
      Failed: false,
      ListError: false,
    };
    await page.route("**/api/v1/components", (route) =>
      route.fulfill({
        json: {
          Groups: [],
          Installed: {},
          Features: { docker: [] },
          DockerSource: true,
        },
      }),
    );
    await page.route("**/api/v1/docker*", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 409,
            json: {
              error: "部署失败，可重试。备份位于 /opt/docker/.dockge-123",
            },
          })
        : route.fulfill({ json: fixture }),
    );
    const focused = async (locator) =>
      locator.evaluate((el) => el === document.activeElement);
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 760 });
      if (width === 375) await menu.click();
      await buttons.first().focus();
      await page.keyboard.press("ArrowUp");
      assert(await focused(buttons.last()));
      await page.keyboard.press("ArrowRight");
      assert(await focused(buttons.first()));
      await button("Docker").press("Enter");
      await page
        .getByRole("dialog", { name: "BareNAS" })
        .waitFor({ state: "hidden" });
      await page.getByText("demo", { exact: true }).waitFor();
      assert.equal(await page.locator("table button").count(), 0);
      await page.getByRole("switch", { name: "Docker 服务" }).press("Space");
      await page.waitForSelector("button[data-autofocus]:focus");
      assert(await focused(button("返回")));
      await page.keyboard.press("Enter");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await tab("预设").click();
      await button("部署").nth(1).click();
      await page.getByText("/srv/media/Downloads", { exact: true }).waitFor();
      await page
        .getByText("/opt/docker/qbittorrent/incomplete", { exact: true })
        .waitFor();
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.screenshot({ path: "build/presets24-" + width + ".png" });
      assert.equal(await page.getByRole("dialog").count(), 1);
      await button("取消").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await button("部署").first().press("Enter");
      await page.getByText(/Docker socket/).waitFor();
      await button("确认部署").click();
      await page
        .getByText("部署失败，可重试。备份位于 /opt/docker/.dockge-123")
        .waitFor();
      await Promise.all([
        page.waitForRequest(
          (r) => r.method() === "POST" && r.url().endsWith("/docker"),
        ),
        button("确认部署").click(),
      ]);
      await page.getByText(/部署失败，可重试/).waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await button("部署").nth(1).click();
      await page
        .getByLabel("下载目录")
        .filter({ visible: true })
        .first()
        .click();
      await page.getByRole("option", { name: new RegExp("^/srv/a ") }).click();
      await page.getByText("/srv/a/Downloads", { exact: true }).waitFor();
      await button("取消").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await visit("总览");
      console.log(
        "PASS Docker presets, keyboard and service confirmation",
        width,
      );
    }
    await visit("系统设置");
    await page.locator("#language").selectOption("en");
    await visit("Docker");
    await tab("Apps").waitFor();
    await tab("Presets").click();
    await page.getByRole("switch", { name: "Docker service" }).waitFor();
    await button("Deploy").last().click();
    await page
      .getByLabel("Local storage")
      .filter({ visible: true })
      .first()
      .click();
    await page.getByRole("option", { name: /^\/srv\/a / }).click();

    await page.getByText("/srv/a/openlist/storage", { exact: true }).waitFor();
    await button("Cancel").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await button("Deploy").nth(2).click();
    await button("Cancel").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await button("Deploy").first().click();
    await page.getByText(/root access/).waitFor();
    await button("Confirm deployment").click();
    await page
      .getByText(
        "Deployment failed. Retry when ready. Backup saved in /opt/docker/.dockge-123",
      )
      .waitFor();
    await button("Cancel").click();
    await page.route("**/api/v1/docker", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 409, json: { error: "Docker 已停止" } })
        : route.fallback(),
    );
    await button("Deploy").first().click();
    await button("Confirm deployment").click();
    await page.getByText("Docker is stopped").waitFor();
    await button("Cancel").click();
    proc.kill();
    await once(proc, "exit");
    await page.locator(".offline").waitFor();
    assert(await button("Deploy").first().isDisabled());
    proc = service();
    await ready();
    await page.locator(".online").waitFor({ timeout: 12000 });
    await visit("Settings");
    await button("Show setup checklist").click();
    await page.getByText("Setup checklist", { exact: true }).waitFor();
    assert(await page.getByRole("checkbox", { name: "Docker" }).isChecked());
    await button("Dismiss checklist").click();
    let saves = 0;
    await page.route("**/api/v1/shares", (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: {
            installed: true,
            running: true,
            failed: false,
            discovery: false,
            discoveryInstalled: true,
            targets: [targets[0]],
            users: [],
            shares: [],
            revision: "test",
          },
        });
      assert.equal(route.request().postDataJSON().revision, "test");
      return ++saves === 1
        ? route.fulfill({ status: 503, json: { error: "保存失败" } })
        : route.fulfill({ status: 204 });
    });
    await visit("File sharing");
    await page.setViewportSize({ width: 375, height: 760 });
    await button("＋ New share").click();
    const editor = page.getByRole("dialog");
    await editor.getByLabel("Share name").fill("media");
    await page.locator(".notice:empty").waitFor({ state: "attached" });
    await page.waitForTimeout(600);
    const events = await page.context().newCDPSession(page);
    await events.send("Network.enable");
    let ticks = 0;
    events.on("Network.eventSourceMessageReceived", ({ eventName }) => {
      if (eventName === "overview.updated") ticks++;
    });
    const commits = await page.evaluate(() => window.commits);
    assert(commits > 0);
    await page.waitForTimeout(4200);
    assert.equal(await page.evaluate(() => window.commits), commits);
    assert(ticks >= 2);
    await events.detach();
    console.log("PASS idle share editor skips overview renders", ticks);
    assert(await button("Save").isDisabled());
    await editor
      .getByRole("switch", { name: "Read-only guest access" })
      .press("Space");
    await button("Save").click();
    await editor.getByText("Save failed.").waitFor();
    assert.equal(await editor.getByLabel("Share name").inputValue(), "media");
    await button("Save").click();
    await editor.waitFor({ state: "hidden" });
    assert.equal(saves, 2);
    await page.unroute("**/api/v1/shares");
    await page.setViewportSize({ width: 1280, height: 760 });
    await visit("Settings");
    console.log("PASS English checklist, share validation, save and retry");
    await page.locator("#language").selectOption("zh-CN");
    await page.unroute("**/api/v1/docker*");
    await page.unroute("**/api/v1/components");
    await other.evaluate(() => window.dispatchEvent(new Event("offline")));
    assert.equal(
      (await other.request.get(url + "/api/v1/overview")).status(),
      200,
    );
    await page.locator(".user").click();
    await page.getByText("退出登录", { exact: true }).click();
    await page.getByLabel("用户名").waitFor();
    await other.locator(".user").click();
    await other.getByText("修改密码", { exact: true }).click();
    const next = crypto.randomUUID();
    await other.getByLabel("当前密码").fill(password);
    await other.getByLabel("新密码").fill(next);
    await other.getByRole("button", { name: "保存", exact: true }).click();
    await login(other, next);
    await login(page, next);
    await other.locator(".user").click();
    await other.getByText("退出所有设备", { exact: true }).click();
    await other.getByText("确认", { exact: true }).click();
    await page.getByLabel("用户名").waitFor();
    await login(page, next);
    assert.equal(cli("reset-admin", "RESET\n").status, 0);
    await page.getByText("创建并登录").waitFor();
    await page.getByLabel("用户名").fill("new");
    const resetPass = crypto.randomUUID();
    await page.locator("input[type=password]").first().fill(resetPass);
    await page.locator("input[type=password]").last().fill(resetPass);
    await page.getByText("创建并登录").click();
    await page.getByText("初始化清单").waitFor();
    assert(!(await page.getByRole("checkbox", { name: "Docker" }).isChecked()));
    assert.deepEqual(errors, []);
    console.log(
      "PASS: first setup, fixed port, CLI, two browsers, password, revocation, SSE, conflict, restart, mobile, logout",
    );
  } finally {
    if (browser) await browser.close();
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill();
      await once(proc, "exit");
    }
    await rm(dir, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
