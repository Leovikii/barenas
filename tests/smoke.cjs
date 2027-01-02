const measure = require("./trace.cjs");
const { chromium } = require("playwright");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const { mkdtemp, rm, stat, readFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");

const assert = require("node:assert/strict");
const sleep = require("node:timers/promises").setTimeout;
const net = require("node:net");
async function checkModal(page, width, anchored = false) {
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  await page.waitForTimeout(260);
  const layout = await dialog.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const body = el.querySelector(".mantine-Modal-body");
    const header = el.querySelector(".mantine-Modal-header");
    return {
      width: rect.width,
      top: rect.top,
      height: rect.height,
      gap:
        body.getBoundingClientRect().top -
        header.getBoundingClientRect().bottom,
      padding: getComputedStyle(body).paddingTop,
      duration: el.style.transitionDuration,
    };
  });
  const screen = page.viewportSize();
  assert.equal(layout.width, Math.min(screen.width * 0.9, width));
  const top = anchored
    ? screen.height * (screen.width <= 600 ? 0.04 : 0.1)
    : (screen.height - layout.height) / 2;
  assert(Math.abs(layout.top - top) < 1, JSON.stringify(layout));
  assert(Math.abs(layout.gap) < 1);
  assert.equal(layout.padding, "16px");
  assert.equal(layout.duration, "180ms");
  await dialog.evaluate((el) => {
    const text = el.innerText,
      top = el.offsetTop;
    window.modalExit = new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (el.style.opacity !== "0") return;
        observer.disconnect();
        resolve([
          el.innerText === text,
          el.offsetTop === top,
          el.inert &&
            !!document
              .elementFromPoint(innerWidth / 2, innerHeight / 2)
              ?.closest(".mantine-Modal-root"),
          el.style.transitionDuration,
        ]);
      });
      observer.observe(el, { attributes: true, attributeFilter: ["style"] });
      setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, 2000);
    });
  });
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.evaluate(() => window.modalExit), [
    true,
    true,
    true,
    "130ms",
  ]);
  await page.locator('[role="dialog"]').waitFor({ state: "detached" });
  console.log("PASS modal", screen.width, width, anchored);
}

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
    assert.match(
      cli("status").stdout,
      /服务运行中\nWebUI \[::\]:80\n管理员未创建\n请在可信局域网/,
    );
    assert.match(
      cli("status", "", "C").stdout,
      /Admin not configured\nOpen the WebUI/,
    );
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
      "update?auto=1",
      "services",
      "maintenance",
      "logs?source=system",
      "logs?source=barenas&follow=1",
      "ups",
      "power",
      "docker",
      "docker?presets",
      "interfaces",
      "shares",
    ])
      assert.equal((await fetch(url + "/api/v1/" + path)).status, 401);
    for (const path of [
      "update/apply",
      "update/check",
      "files",
      "files/cancel",
    ]) {
      const res = await fetch(url + "/api/v1/" + path, {
        method: "POST",
        headers: { Origin: url },
      });
      assert.equal(res.status, 401);
    }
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
    for (const client of [page, en])
      await client.addInitScript(() => {
        window.EventSource = class extends EventSource {
          constructor(...args) {
            super(...args);
            window.events = this;
          }
        };
      });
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
      if (/\/api\/v1\/(shares|power|ups|health|storage)(\?|$)/.test(r.url()))
        probes.push(r.url());
    });
    for (const invalid of ["1234567", "bad pass", "一二三四五六七八"]) {
      await page.locator("input[type=password]").first().fill(invalid);
      await page.locator("input[type=password]").last().fill(invalid);
      assert(await page.getByText("创建并登录").isDisabled());
    }
    await page.locator("input[type=password]").first().fill(password);
    await page.locator("input[type=password]").last().fill("bad");
    assert(await page.getByText("创建并登录").isDisabled());
    await page.locator("input[type=password]").last().fill(password);
    await page.getByText("创建并登录").click();
    await page.getByText("初始化清单").waitFor();
    assert(page.url().endsWith("#overview"));
    if (process.env.FILES_ONLY) {
      await require("./files.cjs")(page);
      assert.deepEqual(errors, []);
      return;
    }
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
    assert.equal(
      await page
        .locator(".content button[data-variant=light]")
        .filter({ hasText: /系统组件|存储管理|文件共享|Docker|电源管理/ })
        .count(),
      1,
    );
    for (const [name, hash] of [
      ["系统组件", "settings/general"],
      ["存储管理", "storage/disks"],
      ["文件共享", "shares/dirs"],
      ["Docker", "docker"],
      ["电源管理", "power/ups"],
    ]) {
      await page
        .locator(".content")
        .getByRole("button", { name, exact: true })
        .click();
      await page.waitForURL("**/#" + hash);
      await page.goBack();
      await page.getByText("初始化清单").waitFor();
    }
    await page.getByLabel("关闭引导").click();
    await page.getByRole("button", { name: "系统设置", exact: true }).click();
    await page.getByText("关于", { exact: true }).waitFor();
    assert.equal(
      await page.getByRole("link", { name: "GitHub" }).getAttribute("href"),
      "https://github.com/Leovikii/barenas",
    );
    const previewSwitch = page.getByRole("switch", { name: "包含预览版" });
    await previewSwitch.press("Space");
    await page.locator("#previews:checked").waitFor({ state: "attached" });
    await page.route("**/api/v1/update/check", (r) =>
      r.fulfill({
        json: {
          version: "0.2.0-beta.1",
          summary: "Test release",
          includePrerelease: true,
          checked: true,
          result: { Version: "", Error: "" },
        },
      }),
    );
    await page.getByRole("button", { name: "检查更新" }).click();
    const layoutCheck = async (client, checkLabel, updateLabel) => {
      const original = client.viewportSize();
      const check = client.getByRole("button", {
        name: checkLabel,
        exact: true,
      });
      const update = client.getByRole("button", {
        name: updateLabel,
        exact: true,
      });
      await update.waitFor();
      for (const width of [375, 1280]) {
        await client.setViewportSize({ width, height: 760 });
        assert(
          await check.evaluate((el) => {
            const group = el.parentElement,
              line = group.closest(".setting-line");
            return (
              group.querySelectorAll("button").length === 2 &&
              Math.abs(
                group.getBoundingClientRect().right -
                  line.getBoundingClientRect().right,
              ) < 2 &&
              group.scrollWidth <= group.clientWidth
            );
          }),
        );
      }
      await client.setViewportSize(original);
    };
    async function checkUpdateError(client, label) {
      const original = client.viewportSize();
      await client.route(
        "**/api/v1/update/check",
        (r) => r.fulfill({ status: 409, json: { error: "请求失败" } }),
        { times: 1 },
      );
      const check = client.getByRole("button", { name: label, exact: true });
      await check.click();
      const error = client
        .locator(".setting-line + [role=alert]")
        .filter({ hasText: /请求失败|Request failed/ });
      await error.waitFor();
      for (const width of [375, 1280]) {
        await client.setViewportSize({ width, height: 760 });
        const b = await check.boundingBox(),
          e = await error.boundingBox();
        assert(e.y >= b.y + b.height && e.x + e.width <= width + 1);
        assert.notEqual(
          await error.evaluate((el) => getComputedStyle(el).userSelect),
          "none",
        );
        assert.equal(
          await check.evaluate((el) => getComputedStyle(el).userSelect),
          "none",
        );
      }
      await client.setViewportSize(original);
    }
    await checkUpdateError(page, "检查更新");
    await page.getByRole("button", { name: "检查更新" }).click();
    await layoutCheck(page, "检查更新", "更新");
    await page.getByRole("button", { name: "更新", exact: true }).click();
    await page.getByRole("dialog", { name: "确认更新" }).waitFor();
    await page.route("**/api/v1/update/apply", (r) => {
      assert.deepEqual(r.request().postDataJSON(), { version: "0.2.0-beta.1" });
      return r.fulfill({
        status: 409,
        json: { error: "更新包 SHA-256 校验失败" },
      });
    });
    await page.getByRole("button", { name: "确认更新" }).click();
    await page.getByText("更新包 SHA-256 校验失败").waitFor();
    await page.locator(".task-control").waitFor({ state: "hidden" });
    const triggerUpdate = async (code) => {
      await page.route(
        "**/api/v1/update/apply",
        (r) =>
          r.fulfill({
            status: code,
            json: {
              error:
                code === 503 ? "操作结果未知，请刷新后检查" : "硬件助手不可用",
            },
          }),
        { times: 1 },
      );
      await page.getByRole("button", { name: "更新", exact: true }).click();
      await page.getByRole("button", { name: "确认更新" }).click();
      await page
        .getByRole("dialog", { name: "确认更新" })
        .waitFor({ state: "hidden" });
    };
    await triggerUpdate(502);
    await page.getByText("硬件助手不可用").waitFor();
    await page.locator(".task-control").waitFor({ state: "hidden" });
    const snap = await (
      await page.request.get(url + "/api/v1/overview")
    ).json();
    const reloadVersion = async () => {
      await Promise.all([
        page.waitForEvent("framenavigated", {
          predicate: (f) => f === page.mainFrame(),
        }),
        page.evaluate(
          (v) =>
            window.events.dispatchEvent(
              new MessageEvent("overview.updated", {
                data: JSON.stringify({ ...v, version: "0.2.0-beta.1" }),
              }),
            ),
          snap,
        ),
      ]);
      await page.getByText("关于", { exact: true }).waitFor();
    };
    await triggerUpdate(503);
    assert(await page.getByRole("button", { name: "检查更新" }).isDisabled());
    assert.equal(await page.getByText("操作结果未知，请刷新后检查").count(), 0);
    await reloadVersion();
    await page.getByRole("button", { name: "检查更新" }).click();
    await page.getByText(/发现新版本 0.2.0-beta.1/).waitFor();
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("update?auto=1")),
      page.evaluate(() => window.events.dispatchEvent(new Event("open"))),
    ]);
    await page
      .getByText(/发现新版本 0.2.0-beta.1/)
      .waitFor({ state: "hidden" });
    await reloadVersion();
    console.log(
      "PASS helper unavailable, uncertain update, cache refresh and external version reload",
    );
    await page.getByRole("button", { name: "检查更新" }).click();
    await page.getByRole("button", { name: "更新", exact: true }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const choices = page.getByRole("checkbox");
    await choices.first().waitFor();
    assert.equal(await choices.count(), 5);
    assert(await choices.first().isDisabled());
    for (let i = 0; i < 5; i++)
      assert.equal(
        await choices.nth(i).isChecked(),
        await choices.nth(i).isDisabled(),
      );
    const detail = page
      .locator("button[aria-expanded][aria-controls]")
      .filter({ hasText: /查看软件包|收起/ })
      .nth(1);
    await detail.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const left = page.locator(".general .card-grid > :first-child");
    const leftHeight = (await left.boundingBox()).height;
    const boxBefore = await choices.nth(1).boundingBox();
    await detail.locator("svg").click();
    await page.waitForTimeout(250);
    assert(Math.abs((await choices.nth(1).boundingBox()).y - boxBefore.y) <= 1);
    assert.equal((await left.boundingBox()).height, leftHeight);
    assert.equal(await detail.getAttribute("aria-expanded"), "true");
    assert(!(await choices.nth(1).isChecked()));
    await detail.press("Space");
    await choices.nth(1).check();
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
        .getByRole("button", { name: "应用", exact: true })
        .isDisabled(),
    );
    await page.getByRole("button", { name: "刷新", exact: true }).click();
    await choices.first().waitFor();
    await page.getByRole("button", { name: "复位", exact: true }).click();
    await choices.nth(1).check();
    await page.getByRole("button", { name: "应用", exact: true }).click();
    await page.getByRole("dialog", { name: "安装组件" }).waitFor();
    await checkModal(page, 440);
    await page.getByRole("button", { name: "复位", exact: true }).click();
    await page.getByRole("button", { name: "总览", exact: true }).click();
    console.log(
      "PASS first admin component selection, cancel, re-entry and package list",
    );
    await page.getByText("采样于", { exact: false }).waitFor();
    await page.waitForTimeout(250);
    await page.screenshot({ path: "build/overview.png" });
    assert.equal(cli("init").status, 1);
    assert.match(cli("status", "", "C").stdout, /Admin configured\n$/);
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
    await en.locator(".system-power:enabled").waitFor();
    await en.getByRole("button", { name: "System power" }).click();
    await en.getByRole("menuitem", { name: "Restart" }).click();
    await en
      .getByRole("dialog")
      .getByRole("button", { name: "Cancel" })
      .waitFor();
    await en.waitForFunction(
      () => document.activeElement?.textContent === "Cancel",
    );
    await en.keyboard.press("Escape");
    await en.getByRole("dialog").waitFor({ state: "hidden" });
    await en.locator(".system-power").click();
    await en.getByRole("menuitem", { name: "Shut down" }).click();
    const powerDialog = en.getByRole("dialog");
    await en.waitForFunction(
      () => document.activeElement?.textContent === "Cancel",
    );
    assert.match(
      await powerDialog
        .getByRole("button", { name: "Shut down" })
        .getAttribute("style"),
      /red/,
    );
    await en.keyboard.press("Escape");
    await powerDialog.waitFor({ state: "hidden" });
    await en.getByText(/^Temperature /).waitFor();
    await en.screenshot({ path: "build/en-overview.png" });
    await en.getByRole("button", { name: "Settings", exact: true }).click();
    await picker.selectOption("zh-CN");
    await en.getByRole("tab", { name: "常规设置" }).waitFor();
    await picker.selectOption("auto");
    await en.getByRole("tab", { name: "General" }).waitFor();
    await page.getByText(/^温度 /).waitFor();
    await en.setViewportSize({ width: 375, height: 760 });
    await checkUpdateError(en, "Check for updates");
    await en.route("**/api/v1/update/check", (r) =>
      r.fulfill({
        json: {
          version: "0.2.0-beta.1",
          summary: "Test release",
          includePrerelease: true,
          checked: true,
          result: { Version: "", Error: "" },
        },
      }),
    );
    await en.getByRole("button", { name: "Check for updates" }).click();
    await layoutCheck(en, "Check for updates", "Update");
    await en
      .getByRole("switch", { name: "Include prereleases" })
      .waitFor({ state: "attached" });
    await en.getByRole("checkbox", { name: "Docker" }).check();
    await en.getByRole("checkbox", { name: "Core components" }).waitFor();
    await en.getByRole("button", { name: "Apply", exact: true }).click();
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
    await en.getByRole("button", { name: "Reset", exact: true }).click();
    await page.getByRole("button", { name: "系统设置", exact: true }).click();
    await choices.first().waitFor();
    const clients = [
      [page, "刷新", "安装组件 2/3"],
      [en, "Refresh", "Install components 2/3"],
    ];
    const progress = (client, Running) =>
      client.evaluate(
        (Running) =>
          window.events.dispatchEvent(
            new MessageEvent("task.progress", {
              data: JSON.stringify({
                Version: (window.ver = (window.ver ?? 3000000000000000) + 1),
                Tasks: [
                  {
                    Started: Date.now(),
                    ID: 12,
                    Kind: "components",
                    Stage: "docker",
                    Target: "",
                    Index: 2,
                    Total: 3,
                    Running,
                    Error: "",
                    Skipped: 0,
                    Changed: 0,
                    Partial: 0,
                  },
                ],
              }),
            }),
          ),
        Running,
      );
    let posts = 0;
    for (const [client, refresh, label] of clients) {
      await client.route("**/api/v1/components", async (route) => {
        if (route.request().method() !== "GET") {
          posts++;
          return route.abort();
        }
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: {
            ...(await response.json()),
            Installation: {
              Running: true,
              Group: "docker",
              Index: 2,
              Total: 3,
              Error: "",
            },
          },
        });
      });
      await client.getByRole("button", { name: refresh, exact: true }).click();
      await progress(client, true);
      await client.getByText(label, { exact: true }).waitFor();
      assert.equal(
        await client.locator(".mantine-Popover-dropdown:visible").count(),
        0,
      );
      await client
        .getByRole("checkbox", { name: "Docker", exact: true, disabled: true })
        .waitFor();
    }
    for (const [client, refresh, label] of clients) {
      await progress(client, false);
      await client.unroute("**/api/v1/components");
      await client.getByRole("button", { name: refresh, exact: true }).click();
      await client
        .getByText(label, { exact: true })
        .waitFor({ state: "hidden" });
    }
    for (const [client, , label] of clients) {
      const zh = label.startsWith("安装");
      const size = client.viewportSize();
      await client.evaluate(() => {
        window.notices = [];
        window.addEventListener("barenas:notice", (e) =>
          window.notices.push(e.detail),
        );
      });
      const emit = (
        id,
        running,
        changed = 0,
        skipped = 0,
        partial = 0,
        error = "",
      ) =>
        client.evaluate(
          (data) =>
            window.events.dispatchEvent(
              new MessageEvent("task.progress", {
                data: JSON.stringify({
                  Version: (window.ver = (window.ver ?? 3000000000000000) + 1),
                  Tasks: [{ Started: Date.now(), ...data }],
                }),
              }),
            ),
          {
            ID: id,
            Kind: "permissions",
            Target: "/srv/test",
            Stage: "",
            Index: 4280,
            Total: 0,
            Running: running,
            Changed: changed,
            Skipped: skipped,
            Partial: partial,
            Error: error,
          },
        );
      for (const width of [375, 1280]) {
        await client.setViewportSize({ width, height: 760 });
        for (const [selector, expected] of [
          [".system-power", 168],
          ["button.user", 180],
        ]) {
          const control = client.locator("header " + selector);
          if (selector === ".system-power")
            assert.equal(
              await control.locator(".mantine-Button-label span").isVisible(),
              width === 1280,
            );
          await control.press("Enter");
          const menu = client.getByRole("menu");
          await menu.waitFor();
          await client.waitForTimeout(220);
          const box = await menu.boundingBox();
          assert(
            Math.abs(box.width - expected) < 1 &&
              box.x >= 0 &&
              box.x + box.width <= width + 1,
            JSON.stringify(box),
          );
          assert.equal(await menu.locator("[role=menuitem] svg").count(), 3);
          await client.keyboard.press("Escape");
          await menu.waitFor({ state: "hidden" });
        }
        let id = 20 + width;
        for (const [changed, skipped, partial, cn, english] of [
          [
            0,
            0,
            0,
            "权限已符合要求",
            "Permissions already meet the requirements",
          ],
          [1, 0, 0, "已修改 1 项权限", "Updated permissions for 1 item"],
          [
            36,
            3,
            0,
            "已修改 36 项权限，跳过 3 项",
            "Updated permissions for 36 items, skipped 3 items",
          ],
          [
            0,
            1,
            0,
            "未修改权限，跳过 1 项",
            "No permissions changed, skipped 1 item",
          ],
          [
            0,
            1,
            1,
            "跳过 1 项，其中 1 项仅修改了属组",
            "Skipped 1 item, group changed but mode failed for 1 item",
          ],
        ]) {
          id++;
          await emit(id, true);
          const trigger = client.locator(".task-control");
          await trigger
            .getByText(zh ? "已检查 4,280" : "Checked 4,280")
            .waitFor();
          if (!changed && !skipped) {
            const dims = await client
              .locator("header .top-control")
              .evaluateAll((els) =>
                els.map((el) => [
                  el.offsetHeight,
                  el.getBoundingClientRect().right <= innerWidth,
                  el.querySelector(".mantine-Button-label")?.scrollWidth || 0,
                  el.clientWidth,
                ]),
              );
            assert(
              dims.length === 3 &&
                dims.every(
                  ([h, inside, w, max]) => h === 36 && inside && w <= max,
                ),
              JSON.stringify(dims),
            );
            await trigger.press("Enter");
            await client
              .getByText(zh ? "已检查 4,280 项" : "4,280 items checked", {
                exact: true,
              })
              .waitFor();
            await client.getByText("/srv/test", { exact: true }).waitFor();
            await trigger.click();
          }
          const n = await client.evaluate(() => window.notices.length);
          await emit(id, false, changed, skipped, partial);
          await emit(id, false, changed, skipped, partial);
          const notices = await client.evaluate(() => window.notices);
          assert.equal(notices.length, n + 1);
          assert.deepEqual(notices.at(-1), {
            message: zh ? cn : english,
            color: skipped ? "yellow" : "green",
          });
        }
        for (const error of [
          "统一权限已中断，部分项目可能已修改",
          "请求失败",
        ]) {
          const n = await client.evaluate(() => window.notices.length);
          await emit(++id, true);
          await emit(id, false, 0, 0, 0, error);
          await client.locator(".task-control").click();
          await client.locator(".mantine-Popover-dropdown:visible").waitFor();
          assert.equal(await client.evaluate(() => window.notices.length), n);
          await client
            .getByRole("button", { name: zh ? "关闭" : "Close", exact: true })
            .last()
            .click();
        }
      }
      await client.setViewportSize(size);
    }
    console.log(
      "PASS permission outcomes, replay, errors, keyboard and header in two locales",
    );
    assert.equal(posts, 0);
    await page.getByRole("button", { name: "总览", exact: true }).click();
    console.log(
      "PASS two clients recover install progress without resubmitting",
    );
    for (const title of ["Storage", "Files", "Docker", "Power", "Settings"]) {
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
      if (title === "Power")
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
    for (const name of ["系统设置", "总览"]) {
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
    async function checkLogin(login, pw, submit) {
      assert.equal(await login.inputValue(), "admin");
      assert.equal(await pw.inputValue(), "");
      assert(await submit.isDisabled());
      const errors = page.getByRole("dialog").locator('[aria-invalid="true"]');
      assert.equal(await errors.count(), 0);
      await login.fill("bad=name");
      await pw.fill("short");
      assert.equal(await errors.count(), 2);
      for (const field of [login, pw]) {
        const id = await field.getAttribute("aria-describedby");
        const rule = await page.locator("#" + id).innerText();
        assert(rule.length > 0);
        assert.equal(await page.getByText(rule, { exact: true }).count(), 1);
      }
      await pw.fill("fixture!42");
      assert.equal(await errors.count(), 1);
      assert(await submit.isDisabled());
      await login.fill("admin");
      assert.equal(await errors.count(), 0);
      assert(await submit.isEnabled());
      await pw.fill("");
    }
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
    async function bilingual(name, locator) {
      const original = await page.locator("html").getAttribute("lang");
      for (const lang of [original === "en" ? "zh-CN" : "en", original]) {
        await page.evaluate((lang) => {
          localStorage.setItem("barenas.language", lang);
          dispatchEvent(
            new StorageEvent("storage", {
              key: "barenas.language",
              newValue: lang,
            }),
          );
        }, lang);
        await page.waitForFunction(
          (lang) => document.documentElement.lang === lang,
          lang,
        );
        await visual(name + "-" + lang, locator);
      }
    }
    async function visual(name, locator) {
      const old = page.viewportSize();
      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 820 });
        await page.waitForTimeout(240);
        await locator.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          const row = el.querySelector(".user-row");
          const mid = (node) => {
            const r = node.getBoundingClientRect();
            return r.y + r.height / 2;
          };
          if (row && Math.abs(mid(row) - mid(el)) > 1)
            throw Error("user not centered");
          for (const arrow of el.querySelectorAll(
            ".mantine-NumberInput-section .tabler-icon-chevron-down",
          )) {
            const unit = arrow.closest("button").previousElementSibling;
            if (Math.abs(mid(unit) - mid(arrow)) > 1)
              throw Error("unit not centered");
          }
          if (rect.width > innerWidth) throw Error("overflow");
        });
        await locator.screenshot({
          path: "build/a5-" + name + "-" + width + ".png",
        });
        assert(
          await locator.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        );
      }
      await page.setViewportSize(old);
    }
    let zone = "Etc/UTC",
      zoneReads = 0,
      zoneWrites = 0;
    await page.route("**/api/v1/timezone", (route) => {
      if (route.request().method() === "POST") {
        const { From, To } = route.request().postDataJSON();
        assert.equal(From, zone);
        zone = To;
        zoneWrites++;
        return route.fulfill({ status: 204 });
      }
      zoneReads++;
      return route.fulfill({
        json: {
          Zone: zone,
          Zones: ["Etc/UTC", "Asia/Shanghai", "America/Argentina/Buenos_Aires"],
          Local:
            zone === "Asia/Shanghai"
              ? "2026-12-31 22:34 CST"
              : "2026-12-31 14:34 UTC",
        },
      });
    });
    await visit("系统设置");
    await tab("常规设置").waitFor();
    const tz = page.locator("#timezone");
    await page.locator("#timezone:enabled").waitFor();
    const zoneCard = page
      .locator(".general .mantine-Paper-root")
      .filter({ has: tz });
    const initialSize = page.viewportSize();
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 820 });
      for (const lang of ["zh-CN", "en"]) {
        await page.locator("#language").selectOption(lang);
        assert.equal(
          await zoneCard.locator(".zone > div:first-child > *").count(),
          2,
        );
        await page.screenshot({
          path: "build/a6-zone-" + lang + "-" + width + ".png",
        });
        if (width === 1280) await visual("general-" + lang, zoneCard);
        assert.deepEqual(
          await zoneCard
            .locator(".setting-line")
            .evaluateAll((rows) =>
              rows.map((r) => getComputedStyle(r).paddingTop),
            ),
          ["10px", "10px", "10px"],
        );
        await tz.fill(lang === "en" ? "utc" : "shang");
        if (lang === "en")
          await page.getByRole("option", { name: "Etc/UTC" }).click();
        else {
          await tz.press("ArrowDown");
          await tz.press("Enter");
        }
        await page
          .getByText(lang === "en" ? "Time zone updated" : "时区已更新", {
            exact: true,
          })
          .waitFor();
        await page.locator("#timezone:enabled").waitFor();
        await zoneCard
          .getByText(lang === "en" ? /14:34 UTC/ : /22:34 CST/)
          .waitFor();
      }
    }
    await page.setViewportSize(initialSize);
    assert.equal(zoneWrites, 4);
    assert.equal(zoneReads, 5);
    zone = "Asia/Shanghai";
    await button("Refresh").click();
    await zoneCard.getByText(/22:34 CST/).waitFor();
    assert.equal(zoneReads, 6);
    await page.locator("#language").selectOption("zh-CN");
    console.log("PASS timezone keyboard, mouse, refresh and row layout");
    assert.equal(await page.getByText(/温度单位|华氏/).count(), 0);
    assert.equal(
      (await page.request.get(url + "/api/v1/settings")).status(),
      404,
    );
    await page.route("**/api/v1/maintenance", (route) =>
      route.fulfill({
        json: [
          {
            Name: "fstrim",
            Enabled: "enabled",
            Last: "2026-12-28T11:57:03Z",
            Next: "2027-01-04T11:57:03Z",
            State: "inactive",
            Result: "success",
            Finished: "2026-12-28T11:58:00Z",
          },
          {
            Name: "xfs_scrub_all",
            Enabled: "enabled",
            Last: "",
            Next: "",
            State: "activating",
            Result: "",
            Finished: "",
          },
          {
            Name: "fixture",
            Enabled: "disabled",
            Last: "",
            Next: "",
            State: "failed",
            Result: "exit-code",
            Finished: "",
          },
        ],
      }),
    );
    await tab("系统维护").click();
    await page.reload();
    const selected = async (name) =>
      page.getByRole("tab", { name, selected: true }).waitFor();
    await selected("系统维护");
    await page.getByText("SSD TRIM").waitFor();
    await page.getByTitle("exit-code").filter({ hasText: "失败" }).waitFor();
    await page
      .locator("tbody .mantine-Badge-root")
      .filter({ hasText: "运行中" })
      .waitFor();
    await page
      .locator("tbody .mantine-Badge-root")
      .filter({ hasText: "成功" })
      .waitFor();
    assert(
      await page
        .locator("table")
        .evaluate(
          (el) =>
            el.getBoundingClientRect().right <= innerWidth &&
            !el.textContent.includes("T11:57"),
        ),
    );
    await page.goBack();
    await selected("常规设置");
    await page.goForward();
    await selected("系统维护");
    await page.locator(".mantine-Tabs-panel:visible").waitFor();
    await page.screenshot({ path: "build/settings18.png" });
    await tab("常规设置").click();
    await page.locator("#timezone:enabled").waitFor();
    proc.kill();
    await once(proc, "exit");
    await page.locator(".offline").waitFor();
    assert(await page.locator(".system-power").isDisabled());
    assert(await tz.isDisabled());
    proc = service();
    await ready();
    await page.locator(".system-power:enabled").waitFor({ timeout: 12000 });
    await other.locator(".system-power:enabled").waitFor({ timeout: 12000 });
    await page.setViewportSize({ width: 375, height: 760 });
    await visit("总览");
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({ path: "build/mobile.png", fullPage: true });
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.route("**/api/v1/storage", (r) => r.fulfill({ json: [] }));
    await visit("存储管理");
    const empty = page.getByText("未发现物理磁盘");
    await empty.waitFor();
    assert(!(await empty.evaluate((el) => !!el.closest(".card-grid"))));
    await page.unroute("**/api/v1/storage");
    await visit("总览");
    await page.setViewportSize({ width: 375, height: 760 });
    let indirect = false;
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
            blocked: indirect ? "mounted" : "system",
            canFormat: false,
            mountpoints: indirect ? [] : ["/"],
            fstype: "ext4",
            size: 4096,
          },
        ],
      }),
    );
    let temp = 30;
    let runningHealth = 0,
      peakHealth = 0;
    let selftests = 0,
      healthReads = 0;
    await page.route("**/api/v1/services", (route) =>
      route.fulfill({
        json: {
          Samba: false,
          Docker: false,
          Power: false,
          Volumes: [],
          Failed: [],
          UPS: "",
          Charge: "",
        },
      }),
    );
    await page.route("**/api/v1/health*", async (route) => {
      if (route.request().method() === "POST") {
        selftests++;
        assert.equal(route.request().postDataJSON().action, "short");
        return route.fulfill({ json: { state: "自检已启动" } });
      }
      healthReads++;
      peakHealth = Math.max(peakHealth, ++runningHealth);
      await sleep(100);
      runningHealth--;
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
    await visit("存储管理");
    await page.locator('[data-device="sda"]').waitFor();
    assert.equal(await page.locator(".device-head, .device-row").count(), 0);
    assert.equal(
      await page.locator('[data-device="sda"]').getByText("存储空间").count(),
      0,
    );
    await page.locator('[data-device="sda"]').getByText("30 °C").waitFor();
    assert.equal(healthReads, 1);
    await button("SMART").click();
    await page.getByRole("dialog").waitFor();
    await page.getByText("上次采样", { exact: false }).waitFor();
    assert.equal(await page.locator("details").count(), 0);
    await page.getByText("待处理扇区").waitFor();
    assert.equal(await page.getByText("不可校正扇区").count(), 0);
    await page.getByRole("dialog").getByText("30 °C").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await visit("总览");
    assert.equal(await page.getByText(/上次检测休眠|挂载卷/).count(), 0);
    indirect = true;
    await visit("存储管理");
    await page.getByText("已挂载", { exact: true }).waitFor();
    assert(
      await page
        .getByText("已挂载", { exact: true })
        .first()
        .evaluate(
          (el) =>
            getComputedStyle(el.closest(".mantine-Badge-root")).color ===
            "rgb(166, 227, 161)",
        ),
    );
    await button("SMART").click();
    await page.getByRole("dialog").waitFor();
    await page.getByRole("dialog").getByText("30 °C").waitFor();
    await page.waitForTimeout(200);
    assert.equal(healthReads, 2);
    for (const [value, display] of [
      [55, "55 °C"],
      [0, "0 °C"],
      [null, "—"],
    ]) {
      temp = value;
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "刷新" })
        .click();
      await page.waitForFunction(
        (text) =>
          Array.from(document.querySelectorAll(".kv-row")).some(
            (row) => row.textContent === "温度" + text,
          ),
        display,
      );
    }
    assert.equal(healthReads, 5);
    await page.unroute("**/api/v1/services");
    console.log(
      "PASS Celsius, zero, missing value, standby cache and explicit refresh",
    );
    assert.equal(
      await page.getByRole("button", { name: /短测|长测|开始自检/ }).count(),
      0,
    );
    assert.equal(selftests, 0);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.locator('[data-device="sda"]').waitFor();
    assert(await button("格式化").first().isDisabled());
    await tab("合并存储").click();
    await button("前往物理磁盘").click();
    await page.waitForURL("**/#storage/disks");
    await page.unroute("**/api/v1/storage");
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
      "存储管理",
      "文件管理",
      "Docker",
      "电源管理",
      "系统设置",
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
        assert.equal(await page.locator("nav .group").count(), 0);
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
          assert.equal(await button(name).getAttribute("aria-current"), "page");
        }
        await page.waitForTimeout(300);
        await page.screenshot({
          path: "build/b1-page" + names.indexOf(name) + "-" + width + ".png",
          fullPage: true,
        });
        const sections = await page.getByRole("tab").all();
        if (sections.length > 1) {
          await sections[1].hover();
          if (name === "系统设置") {
            await page
              .locator(".content")
              .evaluate((el) => (el.style.paddingBottom = "1200px"));
            const transparent = () =>
              page.waitForFunction(
                () =>
                  getComputedStyle(document.querySelector(".page-heading"))
                    .backgroundColor === "rgba(0, 0, 0, 0)",
              );
            await page.evaluate(() => scrollTo(0, 0));
            await transparent();
            await page.evaluate(() => window.scrollTo(0, 180));
            await page.waitForFunction(
              () =>
                getComputedStyle(document.querySelector(".page-heading"))
                  .backdropFilter === "blur(12px)",
            );
            assert(
              await page.locator(".page-heading").evaluate((el) => {
                const rect = el.getBoundingClientRect();
                return (
                  rect.left ===
                    document.querySelector("main").getBoundingClientRect()
                      .left &&
                  rect.right === document.documentElement.clientWidth &&
                  rect.top ===
                    document.querySelector("header").getBoundingClientRect()
                      .bottom &&
                  el.querySelector(".sections").getBoundingClientRect()
                    .bottom <= rect.bottom &&
                  getComputedStyle(el).backdropFilter === "blur(12px)"
                );
              }),
            );
            await page.evaluate(() => window.scrollTo(0, 0));
            await transparent();
            await page
              .locator(".content")
              .evaluate((el) => (el.style.paddingBottom = ""));
          }
          assert.deepEqual(
            await page
              .locator(".sections")
              .evaluate((el) =>
                ["::before", "::after"].map(
                  (p) => getComputedStyle(el, p).zIndex,
                ),
              ),
            ["2", "3"],
          );
        }
        for (const t of sections) {
          if (width === 375) await t.click();
          else await t.press("Enter");
          assert.equal(await t.getAttribute("aria-selected"), "true");
        }
        if (sections.length && name === "文件管理") {
          const active = sections.at(-1);
          await active.hover();
          await page.waitForTimeout(260);
          const list = page.locator(".sections");
          const png = await list.screenshot({
            path: "build/hover30-" + width + ".png",
          });
          assert(
            await list.evaluate(async (el, data) => {
              const im = new Image();
              im.src = "data:image/png;base64," + data;
              await im.decode();
              const canvas = document.createElement("canvas");
              canvas.width = im.width;
              canvas.height = im.height;
              const ctx = canvas.getContext("2d");
              ctx.drawImage(im, 0, 0);
              const row = ctx.getImageData(0, im.height - 2, im.width, 1).data;
              ctx.fillStyle = getComputedStyle(el, "::after").backgroundColor;
              ctx.fillRect(0, 0, 1, 1);
              const color = ctx.getImageData(0, 0, 1, 1).data;
              const width =
                im.width / el.querySelectorAll('[role="tab"]').length;
              for (
                let x = Math.ceil(im.width - width) + 1;
                x < im.width - 1;
                x++
              )
                if (!color.every((v, i) => row[x * 4 + i] === v)) return false;
              return true;
            }, png.toString("base64")),
          );
        }
        if (width === 1280) await button(name).press("Tab");
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          name,
        );
      }
      console.log("PASS six pages and tabs", width);
    }
    const power = {
      Auto: true,
      Hold: false,
      Reason: "",
      PolicyRevision: "a",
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
        Minutes: i ? 0 : 30,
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
      if (data.Action === "policy") {
        assert.equal(data.Revision, power.PolicyRevision);
        for (const [i, c] of data.Changes.entries()) {
          if (c.Action === "auto") power.Schedule = c.Schedule;
          if (c.Action === "hold") power.Hold = c.Enable;
          if (c.Action === "wol") {
            if (c.ID === "eth1")
              return route.fulfill({
                status: 409,
                json: { error: "配置已变化，请刷新", applied: i },
              });
            power.Links[0].Enabled = c.Enable;
          }
        }
        power.PolicyRevision = "b";
      }
      return route.fulfill({ status: 204 });
    });
    await visit("电源管理");
    await visit("系统设置");
    await page.locator("#language").selectOption("en");
    const testVolumes = power.Disks.map((d) => ({
      type: "disk",
      name: d.Name,
      wwn: d.ID,
      model: d.Model,
      tran: "sata",
      pkname: "",
      ro: false,
      uuid: d.Name,
      mountpoints: ["/srv/" + d.Name],
      fstype: "ext4",
      size: 4096,
      canFormat: false,
      blocked: "mounted",
    }));
    testVolumes.push({
      ...testVolumes[0],
      name: "nvme0n1",
      tran: "nvme",
      wwn: "nvme-test",
      mountpoints: [],
      fstype: "",
      uuid: "",
      blocked: "",
      canFormat: true,
    });
    temp = 56;
    await page.route("**/api/v1/storage", (r) =>
      r.fulfill({ json: testVolumes }),
    );
    await visit("Storage");
    await page.setViewportSize({ width: 375, height: 760 });
    await page.waitForURL("**/#storage/disks");
    const nvme = page.locator('[data-device="nvme0n1"]');
    await nvme.getByText("56 °C").waitFor();
    assert.equal(peakHealth, 2);
    assert.equal(
      await nvme
        .getByRole("button", { name: "Format", exact: true })
        .getAttribute("data-variant"),
      "subtle",
    );
    const sleeping = page.locator('[data-device="sda"]');
    const blockedFormat = sleeping.locator(".disk-foot span[tabindex]");
    await sleeping.getByRole("button", { name: "Align permissions" }).focus();
    await page.keyboard.press("Shift+Tab");
    assert(await blockedFormat.evaluate((el) => el === document.activeElement));
    const tooltip = page
      .getByRole("tooltip")
      .filter({ hasText: "Unmount before formatting" });
    await tooltip.waitFor();
    await page.keyboard.press("Tab");
    await tooltip.waitFor({ state: "hidden" });
    await blockedFormat.hover();
    await tooltip.waitFor();
    await page.mouse.move(1, 1);
    await page.getByRole("tooltip").waitFor({ state: "hidden" });
    const alignButton = sleeping.getByRole("button", {
      name: "Align permissions",
    });
    await alignButton.focus();
    await page.keyboard.press("Enter");
    const alignDialog = page.getByRole("dialog");
    assert.equal(
      await alignDialog.getByLabel("Subfolder (optional)").count(),
      0,
    );
    await alignDialog.getByText(/under \/srv\/sda to users/).waitFor();
    assert.equal(await alignButton.locator("svg").count(), 1);
    await alignDialog.getByRole("button", { name: "Cancel" }).click();
    await alignDialog.waitFor({ state: "hidden" });
    console.log("PASS narrow permission dialog, keyboard and cancel");
    await sleeping.getByText("In standby", { exact: true }).waitFor();
    await sleeping.getByText("Standby 30m").waitFor();
    await button("Standby").waitFor();
    await page.screenshot({ path: "build/disks34-en.png", fullPage: true });
    const multi = {
      ...testVolumes[0],
      name: "sdc",
      wwn: "multi",
      uuid: "",
      fstype: "",
      mountpoints: [],
      tran: "usb",
    };
    testVolumes.push(
      {
        ...multi,
        name: "sdd",
        wwn: "0x5000000000000004",
        blocked: "system",
        canFormat: false,
        mountpoints: ["/"],
      },
      {
        ...multi,
        name: "mmcblk0",
        uuid: "mmc",
        fstype: "ext4",
        blocked: "unsupported",
        canFormat: false,
      },
      {
        ...multi,
        name: "sde",
        blocked: "fstab",
        wwn: "very-long-id".repeat(8),
      },
      { ...multi, name: "sdf", blocked: "busy" },
      multi,
      ...[1, 2].map((i) => ({
        ...multi,
        type: "part",
        name: "sdc" + i,
        pkname: "sdc",
        uuid: "part" + i,
        fstype: "ext4",
      })),
    );
    await button("Refresh").click();
    const multiCard = page.locator('[data-device="sdc"]');
    async function checkDiskLayout() {
      for (const [drive, tone] of [
        ["sda", "rose"],
        ["sdb", "gray"],
      ]) {
        const moon = page.locator(
          '[data-device="' +
            drive +
            '"] .disk-foot button:has(.tabler-icon-moon)',
        );
        const [color, expected, bg] = await moon.evaluate((el, tone) => {
          const probe = document.createElement("span");
          probe.style.color =
            tone === "rose"
              ? "var(--mantine-color-rose-5)"
              : "var(--mantine-color-dark-1)";
          el.append(probe);
          const expected = getComputedStyle(probe).color;
          probe.remove();
          let panel = el;
          while (getComputedStyle(panel).backgroundColor === "rgba(0, 0, 0, 0)")
            panel = panel.parentElement;
          return [
            getComputedStyle(el).color,
            expected,
            getComputedStyle(panel).backgroundColor,
          ];
        }, tone);
        assert.equal(color, expected);
        const luminance = (rgb) =>
          rgb.match(/\d+/g).reduce((sum, n, i) => {
            const c = Number(n) / 255;
            return (
              sum +
              [0.2126, 0.7152, 0.0722][i] *
                (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
            );
          }, 0);
        const ratio = (luminance(color) + 0.05) / (luminance(bg) + 0.05);
        console.log("Sleep", tone, color, bg, ratio.toFixed(2));
        assert(ratio >= 4.5);
      }
      await multiCard.waitFor();
      assert.equal(await page.locator("[data-device]").count(), 8);
      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 760 });
        await page.waitForFunction(() =>
          [...document.querySelectorAll("[data-device]")].every((card) => {
            if (
              ["sde", "sdf"].includes(card.dataset.device) &&
              (!card.querySelector(".disk-foot button:disabled") ||
                !card.querySelector(".disk-foot span[tabindex]"))
            )
              return false;
            const grid = card.closest(".card-grid");
            const metadata = card.querySelector(".disk-meta");
            const footer = card.querySelector(".disk-foot");
            if (["sdd", "mmcblk0"].includes(card.dataset.device))
              return !footer;
            return (
              getComputedStyle(grid).alignItems === "start" &&
              metadata.getBoundingClientRect().bottom <=
                footer.getBoundingClientRect().top &&
              footer.scrollWidth <= footer.clientWidth &&
              card.scrollWidth <= card.clientWidth
            );
          }),
        );
      }
    }
    await checkDiskLayout();
    await page.setViewportSize({ width: 375, height: 760 });
    assert.equal(await multiCard.getByText("SMART").count(), 0);
    await multiCard.getByRole("button", { name: "Mount", exact: true }).click();
    const oneDialog = page.getByRole("dialog");
    await oneDialog.waitFor();
    assert.equal(await oneDialog.count(), 1);
    await oneDialog.getByRole("combobox").click();
    await page.getByRole("option", { name: /sdc2/ }).click();
    await oneDialog.getByText("part2", { exact: true }).waitFor();
    await oneDialog.getByLabel("Mount folder").fill("/srv/sda");
    await oneDialog.getByText("Mount directory in use.").waitFor();
    assert(await button("Save").isDisabled());
    await button("Cancel").click();
    await oneDialog.waitFor({ state: "hidden" });
    await button("Standby 30m").first().click();
    const standby = page.getByRole("switch", { name: "Automatic standby" });
    await standby.press("Space");
    assert.equal(await standby.isChecked(), false);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await button("Cancel").click();
    await page.setViewportSize({ width: 1280, height: 760 });
    await visit("Settings");
    await page.locator("#language").selectOption("zh-CN");
    await visit("存储管理");
    await checkDiskLayout();
    await button("休眠设置").waitFor();
    await button("休眠 30 分钟").first().click();
    const idlePreset = page.getByRole("combobox", { name: "空闲时间" });
    assert.equal(await idlePreset.inputValue(), "30 分钟");
    await idlePreset.click();
    const activeOption = page.getByRole("option", { name: "30 分钟" });
    assert(
      await activeOption.evaluate(
        (el) =>
          getComputedStyle(el).color === "rgb(245, 194, 231)" &&
          el.querySelector("svg").getBoundingClientRect().left >
            el.querySelector("span").getBoundingClientRect().left,
      ),
    );
    await page.getByRole("option", { name: "自定义" }).click();
    await page.getByLabel("空闲时间（分钟）").fill("1441");
    assert(await button("应用").isDisabled());
    await page.getByLabel("空闲时间（分钟）").fill("0");
    assert(await button("应用").isDisabled());
    await page.getByLabel("空闲时间（分钟）").fill("");
    await page.getByText(/请输入数值/).waitFor();
    const idleSwitch = page.getByRole("switch", { name: "自动休眠" });
    await idleSwitch.press("Space");
    assert.equal(await page.getByText(/请输入数值/).count(), 0);
    assert(await button("应用").isEnabled());
    await idleSwitch.press("Space");
    await page.getByLabel("空闲时间（分钟）").fill("35");
    await bilingual("idle", page.getByRole("dialog"));
    await button("选择预设").click();
    await page.getByRole("option", { name: "30 分钟" }).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.getByLabel("空闲时间（分钟）").inputValue(), "35");
    await button("应用").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.deepEqual(writes.pop(), {
      Action: "idle",
      Revision: "d",
      Timers: { sda: 35, sdb: 0 },
    });
    await button("休眠日志").click();
    await page.waitForURL("**/#settings/logs");
    assert.equal(
      await page.getByRole("combobox", { name: "日志来源" }).inputValue(),
      "硬盘休眠",
    );
    const sourceList = page.getByRole("combobox", { name: "日志来源" });
    await sourceList.click();
    await page.getByRole("option").last().waitFor();
    assert.deepEqual(await page.getByRole("option").allTextContents(), [
      "BareNAS",
      "系统",
      "硬盘休眠",
      "磁盘维护",
      "文件共享",
      "Docker",
      "UPS",
      "定时开关机",
    ]);
    await page.keyboard.press("Escape");
    await page.reload();
    await selected("系统日志");
    assert.equal(
      await page.getByRole("combobox", { name: "日志来源" }).inputValue(),
      "硬盘休眠",
    );
    await visit("电源管理");
    await tab("电源策略").click();
    for (const [wake, auto, label] of [
      ["0", true, "已启用"],
      ["0", false, "未启用"],
      ["", false, "不可用"],
      ["1800000000", true, "已占用"],
      ["0", true, "已启用"],
    ]) {
      power.Wake = wake;
      power.Auto = auto;
      await button("刷新").click();
      await page.waitForFunction(
        (label) =>
          Array.from(document.querySelectorAll(".kv-row")).some((row) =>
            row.textContent.startsWith("RTC" + label),
          ),
        label,
      );
    }
    const times = page.locator("input[type=time]");
    await times.first().waitFor();
    assert.equal(await times.count(), 3);
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.waitForTimeout(200);
    assert.equal(
      await page
        .locator(".weekdays label")
        .evaluateAll((labels) => new Set(labels.map((x) => x.offsetTop)).size),
      1,
    );
    assert.equal(
      await page
        .locator(".weekdays label")
        .first()
        .evaluate((el) => getComputedStyle(el).color),
      "rgb(245, 194, 231)",
    );
    await times.evaluateAll((inputs) =>
      inputs.forEach((el) => {
        const open = el.showPicker.bind(el);
        el.showPicker = () => {
          open();
          el.dataset.picked = "yes";
        };
      }),
    );
    await page
      .getByRole("switch", { name: "自动关机", exact: true })
      .press("Tab");
    assert(await times.first().evaluate((el) => el === document.activeElement));
    const from = await times.first().inputValue();
    await page.keyboard.press("ArrowUp");
    assert.notEqual(await times.first().inputValue(), from);
    await page.keyboard.press("ArrowDown");
    assert.equal(await times.first().inputValue(), from);
    assert.equal(await times.first().getAttribute("data-picked"), null);
    for (const time of await times.all()) {
      await time.click();
      assert.equal(await time.getAttribute("data-picked"), "yes");
      await page.keyboard.press("Escape");
    }
    assert.equal(
      await page
        .locator(".mantine-Tabs-panel:visible .mantine-Paper-root")
        .count(),
      3,
    );
    await page.getByRole("combobox", { name: "连续空闲", exact: true }).click();
    await page.getByRole("option", { name: "自定义" }).click();
    await page.getByLabel("自定义 连续空闲（分钟）").fill("5");
    await page.getByRole("combobox", { name: "检查间隔" }).click();
    await page.getByRole("option", { name: "10 分钟", exact: true }).click();
    await page.getByText("检查间隔不能超过连续空闲时间").waitFor();
    assert(await button("应用").isDisabled());
    await page.getByLabel("自定义 连续空闲（分钟）").fill("45");
    await bilingual(
      "power",
      page
        .locator(".mantine-Paper-root")
        .filter({ has: page.locator(".mantine-NumberInput-input") })
        .last(),
    );
    await page.getByRole("switch", { name: "保持开机至重启" }).press("Space");
    await page.getByRole("switch", { name: "eth0 WOL" }).press("Space");
    assert.equal(await page.locator("#policy-actions .action-bar").count(), 1);
    await button("应用").click();
    await button("应用").waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].Revision, "a");
    assert.deepEqual(
      writes[0].Changes.map((c) => c.Action),
      ["auto", "hold", "wol"],
    );
    await page.getByText("临时保持开机", { exact: true }).waitFor();
    for (const l of power.Links)
      await page.getByRole("switch", { name: l.Name + " WOL" }).press("Space");
    await button("应用").click();
    await page.getByText(/配置已变化，请刷新/).waitFor();
    await page.getByText(/已应用 eth0/).waitFor();
    assert(!(await page.getByRole("switch", { name: "eth0 WOL" }).isChecked()));
    assert(!(await page.getByRole("switch", { name: "eth1 WOL" }).isChecked()));
    await page.unroute("**/api/v1/power");
    console.log(
      "PASS shared page actions, column alignment, draft reset, single policy request and partial failure",
    );
    let logReads = 0;
    await page.route("**/api/v1/logs?*", async (route) => {
      logReads++;
      await sleep(400);
      await route.fulfill({
        json:
          new URL(route.request().url()).searchParams.get("cursor") === "s=123"
            ? { Lines: ["previous"], Error: "", Cursor: "" }
            : { Lines: ["first", "second"], Error: "", Cursor: "s=123" },
      });
    });
    await visit("系统设置");
    await tab("系统日志").click();
    await page.getByLabel("日志记录").waitFor();
    await button("刷新").click();
    await page.getByText("加载中", { exact: true }).waitFor();
    assert(await button("刷新").isDisabled());
    assert.equal(await page.getByText("暂无记录").count(), 0);
    await page.getByLabel("日志记录").waitFor();
    await button("加载更早记录").click();
    await page.getByText(/previous\s+first\s+second/).waitFor();
    await page.getByLabel("筛选日志").fill("FIRST");
    assert.equal(await page.getByLabel("日志记录").innerText(), "first");
    await button("复制").click();
    await page.getByText("已复制", { exact: true }).waitFor();
    await button("清空视图").click();
    await page.getByText("暂无记录").waitFor();
    assert.equal(logReads, 3);
    await button("刷新").click();
    await page.getByLabel("日志记录").waitFor();
    const aborted = page.waitForEvent("requestfailed", {
      predicate: (req) => req.url().includes("logs?source=barenas&cursor="),
    });
    await button("加载更早记录").click();
    await button("清空视图").click();
    await aborted;
    await page.getByText("暂无记录").waitFor();
    await page.unroute("**/api/v1/logs?*");
    await visit("系统设置");
    await page.locator(".user").click();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.getByRole("menuitem", { name: "修改密码" }).click();
    await checkModal(page, 380);
    await page.locator(".user").click();
    await page.getByRole("menuitem", { name: "修改密码" }).click();
    await page.getByLabel("当前密码").fill("draft");
    await page.goBack();
    await button("放弃修改并离开").waitFor();
    await page.waitForURL("**/#settings/general");
    await button("放弃修改并离开").click();
    await selected("系统日志");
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
      route.fulfill({
        json: [
          merged,
          { ...merged, target: "/srv/pool", members: ["/srv/c", "/srv/d"] },
        ],
      }),
    );
    await page.route("**/api/v1/services", (route) =>
      route.fulfill({
        json: {
          Volumes: targets.slice(membersOnly ? 1 : 0).map(({ path }) => ({
            Path: path,
            usedBytes: 1024,
            availableBytes: 2048,
          })),
          Samba: sharing,
          Docker: true,
          Power: true,
          Failed: sharing ? [] : ["smbd"],
          UPS: "OB",
          Charge: "50",
        },
      }),
    );
    let membersOnly = true,
      sharing = false;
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
    await button("服务异常 smbd").click();
    await page.waitForURL("**/#settings/logs");
    assert.equal(
      await page.getByRole("combobox", { name: "日志来源" }).inputValue(),
      "文件共享",
    );
    await page.goBack();
    await button("UPS 电池供电 50%").click();
    await page.waitForURL("**/#power/ups");
    await page.goBack();
    testVolumes.push(
      ...["c", "d"].map((name) => ({
        ...testVolumes[0],
        name: "sd" + name + "1",
        uuid: name,
        mountpoints: ["/srv/" + name],
      })),
    );
    await button(merged.target).click();
    await page.waitForURL("**/#storage/merged");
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
    await button("解除合并").last().click();
    const removal = page.getByRole("dialog");
    await removal.getByText("/srv/c").waitFor();
    assert.equal(
      await removal.getByText("4.0 KiB", { exact: true }).count(),
      2,
    );
    await page.keyboard.press("Escape");
    await removal.waitFor({ state: "hidden" });
    await page
      .getByRole("tabpanel", { name: "合并存储" })
      .getByRole("button", { name: "＋ 新建合并" })
      .click();
    const dialog21 = page.getByRole("dialog");
    await page.waitForTimeout(240);
    await dialog21.getByRole("combobox", { name: "最小剩余空间" }).click();
    await page.getByRole("option", { name: "自定义" }).click();
    await bilingual("pool", dialog21);
    const top = (await dialog21.boundingBox()).y;
    assert.equal(
      await dialog21.getByLabel("挂载目录").inputValue(),
      "/srv/pool2",
    );
    assert.equal(await dialog21.getByLabel("/srv/c").count(), 0);
    await dialog21.getByLabel("/srv/sda").check();
    assert.equal(await dialog21.getByRole("alert").count(), 0);
    assert(await button("保存").isDisabled());
    await dialog21.getByText("至少选择 2 个成员").waitFor();
    await dialog21.getByLabel("/srv/sdb").check();
    assert(await button("保存").isEnabled());
    await dialog21.getByLabel("挂载目录").fill("/srv/sda");
    await dialog21.getByText("挂载目录不能与成员路径相同").waitFor();
    assert(await button("保存").isDisabled());
    await dialog21.getByLabel("挂载目录").fill("/srv/pool");
    await dialog21.getByText("挂载目录已占用").waitFor();
    assert(await button("保存").isDisabled());
    await dialog21.getByLabel("挂载目录").fill("/srv/pool2");
    await page.waitForTimeout(250);
    assert(Math.abs((await dialog21.boundingBox()).y - top) <= 1);
    await page.screenshot({ path: "build/create30.png" });
    await checkModal(page, 620, true);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dialog21.waitFor({ state: "hidden" });
    await page.waitForSelector("[role=tabpanel] button:focus");
    assert.equal(await page.locator("nav [data-dirty=true]").count(), 0);
    await button("＋ 新建合并").click();
    await dialog21.waitFor();
    await page.keyboard.press("Escape");
    await dialog21.waitFor({ state: "hidden" });
    assert.equal(await page.locator("nav [data-dirty=true]").count(), 0);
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
    await require("./tasks.cjs")(page);
    let deploymentID = 7000;
    await page.route("**/api/v1/docker*", async (route) => {
      if (route.request().method() !== "POST")
        return route.fulfill({ json: fixture });
      const { Action, Template } = route.request().postDataJSON();
      const ID = ++deploymentID;
      await route.fulfill({ status: 202, json: { ID } });
      await page.evaluate(
        ({ ID, Template, Action }) => {
          const task = {
            ID,
            Kind: "docker",
            Target: Template,
            Action,
            Started: Date.now(),
            Running: true,
            Stage: "",
            Error: "",
            Index: 0,
            Total: 0,
            Changed: 0,
            Partial: 0,
            Skipped: 0,
          };
          const emit = () =>
            window.events.dispatchEvent(
              new MessageEvent("task.progress", {
                data: JSON.stringify({
                  Version: (window.ver = (window.ver ?? 3000000000000000) + 1),
                  Tasks: [task],
                }),
              }),
            );
          emit();
          setTimeout(() => {
            task.Running = false;
            task.Error =
              Action === "redeploy"
                ? "目录权限不足"
                : "Compose 部署失败，原因未确认，请查看日志。项目已保留，未发现容器，可手动重试";
            if (Action === "redeploy")
              task.Blocks = [
                { code: "permissions", name: "2755", path: "/srv/b/TV Show" },
              ];
            emit();
          }, 150);
        },
        { ID, Template, Action },
      );
    });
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
      assert.equal(await page.getByRole("tab").count(), 0);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await button("部署").last().click();
      const localFolder = page.getByLabel("子目录（选填）");
      assert.equal(await localFolder.count(), 0);
      await page
        .getByLabel("本地存储")
        .filter({ visible: true })
        .first()
        .click();
      await page.getByRole("option", { name: /^\/srv\/a / }).click();
      await localFolder.fill("影集");
      await page.getByText("/srv/a/影集", { exact: true }).waitFor();
      await page
        .getByLabel("本地存储")
        .filter({ visible: true })
        .first()
        .click();
      await page.getByRole("option", { name: "不挂载" }).click();
      assert.equal(await localFolder.count(), 0);
      await button("取消").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await button("部署").nth(1).click();
      await page.getByText("/srv/media", { exact: true }).waitFor();
      const login = page.getByLabel("WebUI 用户名", { exact: true }),
        pw = page.getByLabel("WebUI 密码", { exact: true });
      await checkLogin(login, pw, button("确认部署"));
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
      await checkModal(page, 440, true);
      await button("部署").first().press("Enter");
      await checkModal(page, 440);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await button("部署").first().press("Enter");
      await page.getByText(/Docker socket/).waitFor();
      await button("确认部署").click();
      await page.locator(".task-control").click();
      await page
        .locator(".mantine-Popover-dropdown")
        .getByText(
          "Compose 部署失败，原因未确认，请查看日志。项目已保留，未发现容器，可手动重试",
        )
        .waitFor();
      await button("返回部署表单").click();
      await Promise.all([
        page.waitForRequest(
          (r) => r.method() === "POST" && r.url().endsWith("/docker"),
        ),
        button("确认部署").click(),
      ]);
      await page.locator(".task-control").click();
      await page
        .locator(".mantine-Popover-dropdown")
        .getByText(/可手动重试/)
        .waitFor();
      await button("关闭").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await button("部署").nth(1).click();
      await page
        .getByLabel("存储空间")
        .filter({ visible: true })
        .first()
        .click();
      await page.getByRole("option", { name: new RegExp("^/srv/a ") }).click();
      await page.getByText("/srv/a", { exact: true }).waitFor();
      await button("取消").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await visit("总览");
      console.log(
        "PASS Docker presets, keyboard and service confirmation",
        width,
      );
    }
    {
      let writes = 0;
      fixture.Targets = [];
      await visit("Docker");
      await button("部署").nth(1).click();
      await button("前往物理磁盘").click();
      await page.waitForURL("**/#storage/disks");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      fixture.Targets = targets;
      let beeper = "enabled";
      await page.route("**/api/v1/ups", (route) => {
        if (route.request().method() === "POST") {
          writes++;
          if (
            route.request().postDataJSON().Action === "test.battery.start.quick"
          )
            return route.fulfill({ status: 202, json: { ID: 8301 } });
          assert.equal(route.request().postDataJSON().Action, "beeper.disable");
          beeper = "disabled";
        }
        return route.fulfill({
          json: {
            Device: "dummy",
            Revision: "a",
            Installed: true,
            Monitor: true,
            Commands: [
              "beeper.enable",
              "beeper.disable",
              "test.battery.start.quick",
            ],
            Active: true,
            Delay: 90,
            Charge: 15,
            Runtime: 0,
            Values: {
              "ups.status": "OL",
              "battery.charge": "50",
              "ups.beeper.status": beeper,
              "ups.test.result": "Done and passed",
              "driver.name": "usbhid-ups",
              "battery.runtime": "1800",
              "ups.load": "21",
            },
          },
        });
      });
      await visit("电源管理");
      await page.getByText("配置不受支持，请重新选择").waitFor();
      const condition = page.getByRole("combobox", { name: "关机条件" });
      for (const [mode, label, start, choice, max] of [
        ["断电时长", "断电时长（秒）", 90, "自定义", 86400],
        ["剩余电量", "剩余电量（%）", 15, "15%", 100],
        ["剩余续航", "剩余续航（秒）", 300, "5 分钟", 86400],
      ]) {
        await condition.click();
        await page.getByRole("option", { name: mode }).click();
        const threshold = page.getByRole("combobox", { name: "阈值" });
        if (choice !== "自定义") {
          assert.equal(await threshold.inputValue(), choice);
          await threshold.click();
          await page.getByRole("option", { name: "自定义" }).click();
        }
        const input = page.getByLabel(label);
        assert.equal(await input.inputValue(), String(start));
        if (start === 90)
          await bilingual(
            "ups",
            page
              .locator(".mantine-Paper-root")
              .filter({ has: page.locator(".mantine-NumberInput-input") })
              .last(),
          );
        assert.equal(
          await page.locator(".mantine-NumberInput-controls").count(),
          0,
        );
        for (const value of ["", "0", String(max + 1)]) {
          await input.fill(value);
          assert(await button("应用").isDisabled());
        }
        await input.fill(String(max));
        assert(await button("应用").isEnabled());
        await button("复位").click();
      }
      assert.equal(writes, 0);
      await page
        .locator(".mantine-Badge-root")
        .filter({ hasText: "成功" })
        .waitFor();
      await page.screenshot({ path: "build/ups35.png" });
      await page.setViewportSize({ width: 375, height: 760 });
      await page.screenshot({ path: "build/ups35-mobile.png" });
      assert(
        await page
          .locator(".ups-metrics")
          .evaluate(
            (el) =>
              new Set([...el.children].map((x) => x.offsetTop)).size === 1 &&
              document.documentElement.scrollWidth <= innerWidth,
          ),
      );
      await page.setViewportSize({ width: 1280, height: 760 });
      const buzzer = page.getByRole("switch", { name: "蜂鸣器" });
      assert(await buzzer.isChecked());
      await buzzer.press("Space");
      await page
        .getByRole("switch", { name: "蜂鸣器", checked: false })
        .waitFor();
      await button("电池短测").click();
      await button("开始自检").waitFor();
      await page.getByText(/将短暂切换至电池供电/).waitFor();
      await page.keyboard.press("Escape");
      assert.equal(writes, 1);
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await button("电池短测").click();
      await button("开始自检").click();
      const battery = (Running, Unconfirmed = false) =>
        page.evaluate(
          ([Running, Unconfirmed]) =>
            window.events.dispatchEvent(
              new MessageEvent("task.progress", {
                data: JSON.stringify({
                  Version: ++window.ver,
                  Tasks: [
                    {
                      ID: 8301,
                      Unconfirmed,
                      Started: Date.now(),
                      Kind: "battery",
                      Target: "UPS",
                      Stage: "等待自检结果",
                      Running,
                      Index: 0,
                      Total: 0,
                      Changed: 0,
                      Skipped: 0,
                      Partial: 0,
                      Error: Unconfirmed ? "自检结果未确认，请重新检查" : "",
                    },
                  ],
                }),
              }),
            ),
          [Running, Unconfirmed],
        );
      await battery(true);
      await page.getByText("自检中", { exact: true }).waitFor();
      assert(await button("电池短测").isDisabled());
      await battery(false, true);
      await page
        .locator(".mantine-Badge-root")
        .getByText("结果未确认", { exact: true })
        .waitFor();
      await battery(false);
      assert.equal(writes, 2);
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await visit("系统设置");
      await page.locator("#language").selectOption("en");
      await visit("Power");
      await button("Quick battery test").click();
      await button("Start self-test").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await visit("Settings");
      await page.locator("#language").selectOption("zh-CN");
      console.log("PASS UPS presets, custom limits and reset");
      await page.unroute("**/api/v1/ups");
    }
    const saved = structuredClone(fixture);
    for (const [App, State, Ports] of [
      ["dockge", "running", "127.0.0.1:5001->5001/tcp"],
      ["qbittorrent", "running", ""],
      ["openlist", "exited", "0.0.0.0:5244->5244/tcp"],
      ["peerbanhelper", "running", ""],
    ]) {
      fixture.Containers.push({
        Name: App + "-1",
        App,
        State,
        Ports,
        HostPort: App === "qbittorrent" ? "8080" : undefined,
      });
      fixture.Presets[App] = "deployed";
    }
    fixture.Settings = {
      openlist: {
        Subpath: "openlist/storage",
        Disk: "/srv/a",
        Cache: "",
        Revision: "openlist",
      },
      qbittorrent: {
        Subpath: "",
        Disk: "/srv/a",
        Cache: "/srv/b",
        Revision: "first",
      },
    };
    await page.route("**/api/v1/interfaces", (route) =>
      route.fulfill({
        json: [
          {
            Name: "bond0",
            Connected: true,
            Addresses: [
              "192.0.2.19/24",
              "2001:db8:abcd:abcd:abcd:abcd:abcd:abcd/64",
            ],
            Speed: 2500,
          },
          { Name: "eth3", Connected: false, Addresses: [], Speed: 0 },
        ],
      }),
    );
    await visit("Docker");
    const open = page.getByRole("link", { name: "打开" });
    await open.waitFor();
    async function icons() {
      await page.waitForFunction(
        () =>
          document.querySelectorAll("img.app-icon").length === 4 &&
          [...document.querySelectorAll("img.app-icon")].every(
            (el) => el.naturalWidth > 0,
          ),
      );
      assert.deepEqual(
        await page
          .locator("img.app-icon")
          .evaluateAll((nodes) =>
            nodes
              .map(
                (el) =>
                  el.alt === "" &&
                  el.offsetWidth === 32 &&
                  getComputedStyle(el).objectFit === "contain" &&
                  el.getAttribute("src"),
              )
              .sort(),
          ),
        [
          "/apps/dockge.svg",
          "/apps/openlist.svg",
          "/apps/peerbanhelper.png",
          "/apps/qbittorrent.svg",
        ],
      );
    }
    await icons();
    assert.equal(
      await page
        .locator(".preset")
        .filter({ hasText: "PeerBanHelper" })
        .locator(".card-foot")
        .count(),
      0,
    );
    for (const [key, label] of [
      ["qbittorrent", "qBittorrent"],
      ["openlist", "OpenList"],
    ]) {
      fixture.Settings[key].RefreshZone = true;
      await button("刷新").click();
      await page
        .locator(".preset")
        .filter({ hasText: label })
        .getByRole("button", { name: "编辑" })
        .click();
      await page.getByText("重新部署将同步 NAS 时区并短暂中断服务").waitFor();
      assert(await button("重新部署").isEnabled());
      await button("取消").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      fixture.Settings[key].RefreshZone = false;
    }
    await button("刷新").click();
    const expected = "http://" + new URL(page.url()).hostname + ":8080/";
    assert.equal(await open.getAttribute("href"), expected);
    assert.equal(await page.locator("table a").count(), 0);
    await page
      .locator(".preset")
      .filter({ hasText: "OpenList" })
      .getByRole("button", { name: "编辑" })
      .click();
    const openFolder = page.getByLabel("子目录（选填）");
    assert.equal(await openFolder.inputValue(), "openlist/storage");
    assert(await button("重新部署").isDisabled());
    await openFolder.fill("");
    await page
      .getByText("/srv/a/openlist/storage → /srv/a", { exact: false })
      .waitFor();
    assert(await button("重新部署").isEnabled());
    await bilingual("openlist-edit", page.getByRole("dialog"));
    await button("取消").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page
      .locator(".preset")
      .filter({ hasText: "qBittorrent" })
      .getByRole("button", { name: "编辑" })
      .click();
    await page.getByText("/srv/a", { exact: true }).waitFor();
    assert.equal(
      await page.getByLabel("WebUI 密码", { exact: true }).count(),
      0,
    );
    assert(await button("重新部署").isDisabled());
    await page.getByLabel("子目录（选填）").fill("TV Show");
    await page.getByText(/\/srv\/a → \/srv\/a\/TV Show/).waitFor();
    await page.getByLabel("存储空间").filter({ visible: true }).first().click();
    await page.getByRole("option", { name: /^\/srv\/b / }).click();
    await page.getByLabel("子目录（选填）").fill("TV Show");
    const posted = page.waitForRequest(
      (r) => r.method() === "POST" && r.url().endsWith("/docker"),
    );
    await button("重新部署").click();
    assert.deepEqual((await posted).postDataJSON(), {
      Action: "redeploy",
      Template: "qbittorrent",
      Subpath: "TV Show",
      Disk: "/srv/b",
      Cache: "/srv/b",
      Revision: "first",
    });
    await page.locator(".task-control").click();
    const repair = button("统一权限 /srv/b/TV Show");
    await repair.waitFor();
    assert.equal(await repair.getAttribute("data-variant"), "light");
    await repair.press("Enter");
    await page.getByText(/将 \/srv\/b\/TV Show 下目录和文件/).waitFor();
    assert.equal(await page.getByLabel("子目录（选填）").count(), 0);
    await button("取消").click();
    assert.equal(
      await page.getByLabel("子目录（选填）").inputValue(),
      "TV Show",
    );
    await button("取消").click();
    await visit("总览");
    const app = page.locator("a.app-link");
    await app.waitFor();
    await icons();
    assert.equal(await app.getAttribute("href"), expected);
    assert.equal(await app.getAttribute("target"), "_blank");
    assert.equal(await app.getAttribute("rel"), "noopener noreferrer");
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.evaluate(() =>
      document.addEventListener(
        "copy",
        () => {
          window.copied = document.activeElement.value;
        },
        { once: true },
      ),
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 375, height: 800 });
    await page.evaluate(() => {
      window.motion = [];
      const notice = document.querySelector(".notice");
      new MutationObserver(() => {
        const el = notice.firstElementChild;
        if (el)
          window.motion.push([
            el.style.transform,
            document.documentElement.scrollWidth <= innerWidth,
          ]);
      }).observe(notice, { childList: true, subtree: true, attributes: true });
    });
    await button("复制 IP 地址 192.0.2.19/24").press("Enter");
    assert.equal(
      await page.evaluate(
        () => navigator.clipboard?.readText() ?? window.copied,
      ),
      "192.0.2.19",
    );
    await page.getByText(/2.5 Gbps/).waitFor();
    await page.getByText("IP 已复制").waitFor();
    assert.equal(await page.locator(".notice [role=alert]").count(), 0);
    assert(
      (await page.locator(".notice .mantine-Notification-root").boundingBox())
        .height >= 60,
    );
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(250);
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: "build/apps30-" + width + ".png",
        fullPage: true,
      });
    }
    console.log(
      "PASS app ownership, ports, redeploy, network copy and responsive layout",
    );
    const showNotice = () =>
      page.evaluate(() =>
        window.dispatchEvent(
          new CustomEvent("barenas:notice", {
            detail: { message: "停止 Samba 会断开共享连接", color: "green" },
          }),
        ),
      );
    await showNotice();
    await page
      .locator(".notice:empty")
      .waitFor({ state: "attached", timeout: 4300 });
    const motion = await page.evaluate(() => window.motion);
    assert(
      motion.some(([x]) => x === "translateX(16px)"),
      JSON.stringify(motion),
    );
    assert(
      motion.every(([x, noScroll]) => noScroll && !x.includes("translateY")),
    );
    for (const [name, port] of [
      ["qbittorrent", "8080"],
      ["peerbanhelper", "9898"],
    ]) {
      const c = fixture.Containers.find((c) => c.App === name);
      c.HostPort = port;
      c.Ports = "";
    }
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Docker", exact: true })
      .click();
    await page.locator('.preset a[href$=":9898/"]').waitFor();
    assert.equal(await open.count(), 2);
    await visit("总览");
    await page.locator('a.app-link[href$=":8080/"]').waitFor();
    assert.equal(await app.count(), 2);
    delete fixture.Settings;
    Object.assign(fixture, saved);
    await visit("系统设置");
    await page.locator("#language").selectOption("en");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await showNotice();
    const toast = page.locator(".notice .mantine-Notification-root");
    await toast.waitFor();
    await page.waitForTimeout(3500);
    assert(await toast.isVisible());
    assert.equal(
      await toast.evaluate((el) => getComputedStyle(el).transitionDuration),
      "0s",
    );
    await toast.waitFor({ state: "hidden", timeout: 2500 });
    console.log(
      "PASS horizontal notice, reduced motion, 3/5s localized timeout",
    );
    await visit("Docker");
    await page.getByText("Built-in apps").waitFor();
    await page.getByRole("switch", { name: "Docker service" }).waitFor();
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 760 });
      await button("Deploy").nth(1).press("Enter");
      const login = page.getByLabel("WebUI username", { exact: true });
      assert.equal(await login.inputValue(), "admin");
      await login.press("Tab");
      const pw = page.getByLabel("WebUI password", { exact: true });
      await checkLogin(login, pw, button("Confirm deployment"));
      await button("Cancel").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    }
    await button("Deploy").last().click();
    await page
      .getByLabel("Local storage")
      .filter({ visible: true })
      .first()
      .click();
    await page.getByRole("option", { name: /^\/srv\/a / }).click();

    const folder = page.getByLabel("Subfolder (optional)");
    await page.getByText("/srv/a", { exact: true }).waitFor();
    await page.getByText(/Binding the root/).waitFor();
    await bilingual("openlist", page.getByRole("dialog"));
    await folder.fill("openlist/storage");
    await page.getByText("/srv/a/openlist/storage", { exact: true }).waitFor();
    await page
      .getByLabel("Local storage")
      .filter({ visible: true })
      .first()
      .click();
    await page.getByRole("option", { name: "No mount" }).click();
    assert.equal(await folder.count(), 0);
    await button("Cancel").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await button("Deploy").nth(2).click();
    await button("Cancel").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await button("Deploy").first().click();
    await page.getByText(/root access/).waitFor();
    await button("Confirm deployment").click();
    await page.locator(".task-control").click();
    await page
      .locator(".mantine-Popover-dropdown")
      .getByText(
        "Compose deployment failed. Cause unknown. Check logs. Project kept. No container found. Retry manually.",
      )
      .waitFor();
    await button("Close").click();
    await page.route("**/api/v1/docker", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 409, json: { error: "Docker 已停止" } })
        : route.fallback(),
    );
    await button("Deploy").first().click();
    await button("Confirm deployment").click();
    await page.getByText("Docker is stopped").waitFor();
    await page.locator(".task-control").waitFor({ state: "hidden" });
    proc.kill();
    await once(proc, "exit");
    await page.locator(".offline").waitFor();
    assert(await button("Deploy").first().isDisabled());
    proc = service();
    await ready();
    await page.locator(".system-power:enabled").waitFor({ timeout: 12000 });
    await visit("Settings");
    sharing = true;
    await button("Show setup checklist").click();
    await page.getByText("Setup checklist", { exact: true }).waitFor();
    assert(await page.getByRole("checkbox", { name: "Docker" }).isChecked());
    for (const name of ["Docker", "Power", "Storage", "Sharing"]) {
      const item = page.getByRole("checkbox", { name, checked: true });
      await item.waitFor();
      assert(await item.isDisabled());
    }
    await page.screenshot({ path: "build/checklist35.png" });
    sharing = false;
    await button("Refresh").click();
    const stopped = page.getByRole("checkbox", {
      name: "Sharing",
      checked: false,
    });
    await stopped.waitFor();
    assert(await stopped.isEnabled());
    await button("Dismiss checklist").click();
    let populated = false;
    let saves = 0;
    await page.route("**/api/v1/shares", (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: {
            installed: true,
            running: true,
            failed: false,
            targets: populated
              ? [targets[0], { path: "/srv/archive", source: "UUID=archive" }]
              : [
                  saves === 2
                    ? { path: "/srv/homes", source: "UUID=test" }
                    : targets[0],
                ],
            users: populated ? ["alice"] : [],
            shares: populated
              ? [
                  {
                    ...targets[0],
                    name: "Media",
                    subpath: "",
                    guest: true,
                    readers: [],
                    writers: [],
                  },
                ]
              : [],
            revision: "test",
          },
        });
      assert.equal(route.request().postDataJSON().revision, "test");
      return ++saves === 1
        ? route.fulfill({ status: 503, json: { error: "保存失败" } })
        : route.fulfill({ status: 204 });
    });
    await visit("Files");
    await tab("Sharing").click();
    await button("Go to create user").click();
    await page
      .getByRole("dialog")
      .getByLabel("Username", { exact: true })
      .waitFor();
    await button("Cancel").click();
    await tab("Sharing").click();
    assert.equal(
      await button("＋ New share").getAttribute("data-variant"),
      "default",
    );
    assert.equal(
      await button("＋ New user").getAttribute("data-variant"),
      "light",
    );
    const guideDialog = page.getByRole("dialog");
    for (const dirty of [false, true]) {
      await button("＋ New share").click();
      if (dirty) await guideDialog.getByLabel("Subfolder").fill("TV Show");
      await guideDialog
        .getByRole("button", { name: "Go to create user" })
        .click();
      if (dirty) {
        assert.equal(await guideDialog.count(), 1);
        await button("Back").click();
        assert.equal(
          await guideDialog.getByLabel("Subfolder").inputValue(),
          "TV Show",
        );
        await guideDialog
          .getByRole("button", { name: "Go to create user" })
          .click();
        await button("Discard changes and leave").click();
      }
      await page
        .getByRole("dialog")
        .getByLabel("Username", { exact: true })
        .waitFor();
      await button("Cancel").click();
      await guideDialog.waitFor({ state: "hidden" });
      await tab("Sharing").click();
    }
    await page.setViewportSize({ width: 375, height: 760 });
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 760 });
      for (const [section, action] of [
        ["Users", "＋ New user"],
        ["Shares", "＋ New share"],
      ]) {
        await tab("Sharing").click();
        const create = page
          .getByRole("tabpanel", { name: "Sharing" })
          .getByRole("button", { name: action });
        await create.waitFor();
        if (width === 1280) {
          await create.click();
          const form = page.getByRole("dialog");
          const field = form.getByLabel(
            section === "Users" ? "Username" : "Share name",
            { exact: true },
          );
          await field.fill("-bad");
          await form.getByText(/Use 1–32/).waitFor();
          const y = await form
            .locator(".mantine-SimpleGrid-root")
            .first()
            .evaluate((el) =>
              Array.from(el.children)
                .filter((c) => c.getClientRects().length)
                .slice(0, 2)
                .map((c) => c.getBoundingClientRect().top),
            );
          assert.equal(y[0], y[1]);
          const inputs = await form
            .locator(".mantine-SimpleGrid-root")
            .first()
            .locator(
              ".mantine-TextInput-input, .mantine-PasswordInput-input, .mantine-Select-input",
            )
            .evaluateAll((nodes) =>
              nodes.map((n) => n.getBoundingClientRect().top),
            );
          assert(inputs.length >= 2);
          assert.equal(inputs[0], inputs[1]);
          await form.getByRole("button", { name: "Cancel" }).click();
          await form.waitFor({ state: "hidden" });
        }
        assert.equal(
          await page.locator("#service-status").getByRole("switch").count(),
          0,
        );
        assert.equal(
          await page
            .locator(".page-toolbar button.mantine-Button-root")
            .count(),
          0,
        );
        assert(
          await page.evaluate(() => {
            const head = document.querySelector(".page-toolbar");
            const y = [...head.children]
              .filter((c) => c.offsetWidth)
              .map((c) => c.getBoundingClientRect())
              .map((b) => b.y + b.height / 2);
            return (
              Math.max(...y) - Math.min(...y) < 4 &&
              document.documentElement.scrollWidth <= innerWidth
            );
          }),
        );
        assert(
          await create.evaluate(
            (el) =>
              Math.abs(
                el.getBoundingClientRect().right -
                  el.closest("[role=tabpanel]").getBoundingClientRect().right,
              ) < 3,
          ),
        );
      }
    }
    await page.setViewportSize({ width: 375, height: 760 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await button("＋ New share").click();
    await checkModal(page, 620, true);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await button("＋ New share").click();
    const editor = page.getByRole("dialog");
    assert.equal(await editor.getByLabel("Share name").inputValue(), "media");
    assert.equal(
      await editor.getByText("Select at least one permission").count(),
      0,
    );
    for (const path of ["备份", "TV Show", "photos/", "global", "printers"]) {
      await editor.getByLabel("Subfolder").fill(path);
      assert.equal(await editor.getByLabel("Share name").inputValue(), "media");
    }
    await editor.getByLabel("Subfolder").fill("photos/2026");
    assert.equal(await editor.getByLabel("Share name").inputValue(), "2026");
    await editor.getByLabel("Share name").fill("Media");
    await editor.getByLabel("Subfolder").fill("../invalid");
    assert.equal(await editor.locator("code").count(), 0);
    await editor.getByLabel("Subfolder").fill("");
    assert.equal(await editor.getByLabel("Share name").inputValue(), "Media");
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
    assert.equal(await editor.getByLabel("Share name").inputValue(), "Media");
    await button("Save").click();
    await editor.waitFor({ state: "hidden" });
    assert.equal(saves, 2);
    await button("＋ New share").click();
    await editor.getByText("/srv/homes").first().waitFor();
    assert.equal(await editor.getByLabel("Share name").inputValue(), "");
    await editor.getByLabel("Subfolder").fill("photos");
    assert.equal(await editor.getByLabel("Share name").inputValue(), "photos");
    await button("Cancel").click();
    await editor.waitFor({ state: "hidden" });
    populated = true;
    await button("Refresh").click();
    await page.getByText("Media", { exact: true }).waitFor();
    assert.equal(
      await button("＋ New share").getAttribute("data-variant"),
      "light",
    );
    assert.equal(
      await button("＋ New user").getAttribute("data-variant"),
      "default",
    );
    await button("＋ New share").click();
    const selectSpace = async (path) => {
      await editor.getByRole("combobox", { name: "Storage spaces" }).click();
      await page.getByRole("option", { name: new RegExp(path) }).click();
    };
    await selectSpace("/srv/media");
    await editor.getByLabel("Subfolder").fill("备份");
    await editor.getByText("Share name in use.").waitFor();
    assert(await button("Save").isDisabled());
    await selectSpace("/srv/archive");
    assert.equal(await editor.getByLabel("Share name").inputValue(), "archive");
    await editor.getByLabel("Share name").fill("custom");
    await selectSpace("/srv/media");
    assert.equal(await editor.getByLabel("Share name").inputValue(), "custom");
    await button("Cancel").click();
    await tab("Sharing").click();
    await bilingual("user", page.locator(".user-row").first().locator(".."));
    await button("＋ New user").click();
    await editor.getByLabel("Username").fill("alice");
    await editor.getByText("Username already exists.").waitFor();
    assert(await button("Save").isDisabled());
    await editor.getByLabel("Username").fill("testuser36");
    const smbPassword = editor.locator('input[autocomplete="new-password"]');
    for (const value of ["1234567", "1234567汉", "1234567 ", "a".repeat(129)]) {
      await smbPassword.fill(value);
      assert(await button("Save").isDisabled());
    }
    await smbPassword.fill("Abc1234!");
    assert(await button("Save").isEnabled());
    await button("Cancel").click();
    await editor.waitFor({ state: "hidden" });
    await page.route("**/api/v1/shares", (r) =>
      r.fulfill({
        json: {
          installed: true,
          running: true,
          failed: false,
          targets: [],
          users: [],
          shares: [],
          revision: "empty",
        },
      }),
    );
    await tab("Sharing").click();
    await button("Refresh").click();
    await button("Go to physical disks").click();
    await page.waitForURL("**/#storage/disks");
    await page.unroute("**/api/v1/shares");
    await page.setViewportSize({ width: 1280, height: 760 });
    await visit("Settings");
    console.log("PASS English checklist, share validation, save and retry");
    await page.locator("#language").selectOption("zh-CN");
    await page.unroute("**/api/v1/services");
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
    await other.getByLabel("新密码").fill("1234567");
    assert(
      await other
        .getByRole("button", { name: "保存", exact: true })
        .isDisabled(),
    );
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
    for (const box of await page
      .locator(".checklist input:not(:disabled)")
      .all())
      await box.check();
    await page.getByText(/初始化已完成/).waitFor();
    await page.locator(".checklist").waitFor({ state: "hidden" });
    await visit("系统设置");
    await button("重新显示引导").click();
    await page.locator(".checklist").waitFor();
    await page.reload();
    await page.locator(".checklist").waitFor();
    assert.equal(await page.locator(".checklist input:checked").count(), 5);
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
