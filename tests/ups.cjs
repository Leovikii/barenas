const assert = require("node:assert/strict");
const measure = require("./trace.cjs");
const { chromium } = require("playwright");
const password = JSON.parse(require("fs").readFileSync(0, "utf8"));
const create = process.argv[2] === "create";
async function main() {
  const b = await chromium.launch();
  try {
    const page = await b.newPage({
      locale: "zh-CN",
      timezoneId: "Asia/Shanghai",
    });
    page.setDefaultTimeout(45000);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    async function install(noDevice = false) {
      const done = page.waitForResponse(
        (r) =>
          r.request().method() === "POST" && r.url().endsWith("/components"),
        { timeout: 235000 },
      );
      await click("确认安装");
      const result = await done;
      if (noDevice) {
        assert.equal(result.status(), 409);
        assert.match(
          (await result.json()).error,
          /组件已安装，后续操作未完成：请连接一台支持 USB HID 的 UPS/,
        );
        return;
      }
      assert(result.ok(), await result.text());
    }
    async function apply(label = "确认") {
      const [r] = await Promise.all([
        page.waitForResponse(
          (r) =>
            /\/v1\/(ups|power)$/.test(r.url()) &&
            r.request().method() === "POST",
          { timeout: 235000 },
        ),
        click("应用"),
      ]);
      if (!r.ok()) throw Error(await r.text());
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      console.log("PASS", label);
    }
    await page.goto("http://127.0.0.1");
    await page.getByLabel("用户名").fill("test");
    await page.locator("input[type=password]").first().fill(password);
    if (create)
      await page.locator("input[type=password]").last().fill(password);
    await click(create ? "创建并登录" : "登录");
    if (create) await page.getByLabel("关闭引导").click();
    if (process.argv[2] === "maintenance") {
      await page.locator(".system-power:enabled").waitFor();
      const codes = await page.evaluate(async () => {
        const controller = new AbortController();
        try {
          const open = () =>
            fetch("/api/v1/logs?source=idle&follow=1", {
              signal: controller.signal,
            }).then((r) => r.status);
          return [
            await open(),
            await open(),
            await open(),
            (await fetch("/api/v1/power")).status,
          ];
        } finally {
          controller.abort();
        }
      });
      if (codes.join() !== "200,200,429,200") throw Error("log slots " + codes);
      console.log("PASS log concurrency", codes);
      const timers = page.waitForResponse((r) =>
        r.url().endsWith("/maintenance"),
      );
      await click("系统设置");
      await page.getByRole("tab", { name: "系统维护" }).click();
      const trim = (await (await timers).json()).find(
        (t) => t.Name === "fstrim",
      );
      assert.equal(trim.Next, "2099-01-02T19:10:32Z");
      assert.match(trim.Finished, /Z$/);
      await page.getByText(/2099.*3:10:32/).waitFor();
      console.log("PASS maintenance UTC and local display");
      await page.getByTitle("exit-code").filter({ hasText: "失败" }).waitFor();
      await page.getByText("未安装", { exact: true }).first().waitFor();
      await page.getByRole("tab", { name: "系统日志" }).click();
      await page
        .getByLabel("日志来源")
        .filter({ visible: true })
        .first()
        .click();
      await page.getByRole("option", { name: "磁盘维护" }).click();
      const follow = page.getByRole("switch", { name: "实时跟随" });
      const cdp = await page.context().newCDPSession(page);
      for (const reducedMotion of ["no-preference", "reduce"]) {
        await page.emulateMedia({ reducedMotion });
        await measure(cdp, reducedMotion, async () => {
          await page.evaluate(() => {
            const gaps = [];
            let last;
            window.sampleFrame = (now) => {
              if (last) gaps.push(now - last);
              last = now;
              window.frameID = requestAnimationFrame(window.sampleFrame);
            };
            window.frameGaps = gaps;
            window.sampleFrame(performance.now());
          });
          await page.getByRole("button", { name: "刷新" }).click();
          await page.getByLabel("日志记录").waitFor();
          await follow.click();
          const log = page.getByLabel("日志记录");
          await log.waitFor();
          console.log("PASS maintenance status and log stream");
          await page.waitForFunction(() => {
            const el = document.querySelector("pre");
            return (
              el?.textContent.includes("burst-") &&
              el.textContent.split("\n").length === 300 &&
              el.scrollTop > 0 &&
              el.scrollTop + el.clientHeight >= el.scrollHeight - 1
            );
          });
          const lines = await log.innerText();
          if (
            lines.includes("fixture-hidden") ||
            !lines.includes("[敏感内容已隐藏]")
          )
            throw Error("redaction");
          const stopped = page.waitForResponse(
            (r) => r.url().endsWith("logs?source=maintenance") && r.ok(),
          );
          await follow.click();
          await stopped;
          await page.waitForFunction(
            () =>
              document.querySelector("pre")?.textContent.split("\n").length <=
              100,
          );
          const frozen = await log.innerText();
          await page.waitForTimeout(900);
          if ((await log.innerText()) !== frozen)
            throw Error("log still following");
          await log.evaluate(async (el) => {
            for (let i = 0; i < 20; i++) {
              el.scrollTop = (i % 2) * el.scrollHeight;
              await new Promise(requestAnimationFrame);
            }
          });
          return page.evaluate(() => {
            cancelAnimationFrame(window.frameID);
            const gaps = window.frameGaps.slice(1).sort((a, b) => a - b);
            return {
              frames: gaps.length,
              p95ms: gaps[Math.ceil(gaps.length * 0.95) - 1],
              framesOver25ms: gaps.filter((x) => x > 25).length,
            };
          });
        });
      }
      await cdp.detach();
      console.log(
        "PASS failed timer, missing XFS, live redaction, 300 line limit, scroll and unsubscribe",
      );
      return;
    }
    await click("电源管理");
    if (create) {
      await click("连接 USB UPS");
      await page.getByText("安装 NUT 并连接 UPS").waitFor();
      await install(true);
      await page
        .getByRole("dialog")
        .waitFor({ state: "hidden", timeout: 235000 });
    } else {
      await page.getByText("市电供电").waitFor();
      await page.getByText("98%").waitFor();
      const select = page.getByRole("combobox", { name: "关机条件" });
      await select.click();
      await page.getByRole("option", { name: "断电时长" }).click();
      const threshold = page.getByRole("combobox", { name: "阈值" });
      const custom = async () => {
        await threshold.click();
        await page.getByRole("option", { name: "自定义" }).click();
      };
      assert.equal(await threshold.inputValue(), "5 分钟");
      await custom();
      const delay = page.getByLabel("断电时长（秒）");
      await delay.fill("");
      assert(
        await page
          .getByRole("button", { name: "应用", exact: true })
          .isDisabled(),
      );
      await delay.fill("900");
      await require("./draft.cjs")(page, page.getByLabel("断电时长（秒）"));
      await select.click();
      await page.getByRole("option", { name: "剩余电量" }).click();
      await custom();
      await page.getByLabel("剩余电量（%）").fill("10");
      await apply();
      await page
        .getByRole("button", { name: "应用", exact: true })
        .waitFor({ state: "hidden" });
      await select.click();
      await page.getByRole("option", { name: "UPS 低电量告警" }).click();
      await apply("native protection");
      await page
        .getByRole("button", { name: "应用", exact: true })
        .waitFor({ state: "hidden" });
      await select.click();
      await page.getByRole("option", { name: "断电时长" }).click();
      await custom();
      await page.getByLabel("断电时长（秒）").fill("900");
      await apply("delay only");
      await page
        .getByRole("button", { name: "应用", exact: true })
        .waitFor({ state: "hidden" });
      await click("系统设置");
      await page.getByRole("tab", { name: "系统维护" }).click();
      await page.getByText("SSD TRIM", { exact: true }).waitFor();
      await page.getByText("XFS 检查", { exact: true }).waitFor();
      await page.getByRole("tab", { name: "系统日志" }).click();
      await page.getByLabel("日志记录").waitFor();
      await page.getByRole("switch", { name: "实时跟随" }).click();
      await page.getByLabel("日志记录").waitFor();
      await page.getByRole("switch", { name: "实时跟随" }).click();
      console.log("PASS timers and journal");
      await click("存储管理");
      const buttons = page.getByRole("button", {
        name: /^休眠(设置| \d+ 分钟)$/,
        exact: true,
      });
      await buttons.nth(1).waitFor();
      const count = await buttons.count();
      async function setIdle(i) {
        await buttons.nth(i).click();
        await page.getByRole("switch", { name: "自动休眠" }).press("Space");
        const field = page.getByRole("combobox", { name: "空闲时间" });
        assert.equal(await field.inputValue(), "30 分钟");
        await require("./draft.cjs")(page, field);
      }
      await setIdle(0);
      await click("应用");
      await install();
      await page
        .getByRole("switch", { name: "自动休眠" })
        .waitFor({ timeout: 235000 });
      const initial = await (
        await page.request.get("http://127.0.0.1/api/v1/power")
      ).json();
      if (
        !initial.Installed ||
        initial.Active ||
        initial.Disks.length !== count ||
        !initial.Disks.every((d) => d.Minutes === 0)
      )
        throw Error("package standby defaults changed");
      if (
        (
          await (
            await page.request.get("http://127.0.0.1/api/v1/services")
          ).json()
        ).Failed.includes("hd-idle")
      )
        throw Error("disabled hd-idle failure");
      await page
        .locator(".mantine-Modal-content input:checked")
        .first()
        .waitFor({ state: "attached" });
      assert(await page.getByRole("switch", { name: "自动休眠" }).isChecked());
      console.log("PASS no standby timers before applying disk settings");
      await apply();
      for (let i = 1; i < count; i++) {
        await setIdle(i);
        await apply();
      }
      const powerData = await (
        await page.request.get("http://127.0.0.1/api/v1/power")
      ).json();
      if (!powerData.Active || !powerData.Disks.every((d) => d.Minutes === 30))
        throw Error("multi-disk standby not saved");
      const idleLog = page.waitForResponse(
        (r) => r.url().endsWith("logs?source=idle") && r.ok(),
      );
      await click("休眠日志");
      const logBatch = await (await idleLog).json();
      if (logBatch.Error || !Array.isArray(logBatch.Lines))
        throw Error("idle journal unavailable");
      if (
        (await page
          .getByLabel("日志来源")
          .filter({ visible: true })
          .first()
          .inputValue()) !== "硬盘休眠"
      )
        throw Error("wrong log source");
      const startLogs = Date.now();
      const [logsResponse] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("logs?source=barenas")),
        page
          .getByRole("combobox", { name: "日志来源" })
          .click()
          .then(() => page.getByRole("option", { name: "BareNAS" }).click()),
      ]);
      const apiTime = Date.now() - startLogs;
      await page.getByLabel("日志记录").waitFor();
      assert.equal(
        await page.getByLabel("日志记录").innerText(),
        (await logsResponse.json()).Lines.join("\n"),
      );
      console.log(
        "PASS log selection to HTTP and display ms",
        apiTime,
        Date.now() - startLogs,
      );
      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(250);
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        await page.screenshot({ path: "build/logs61-" + width + ".png" });
      }
      console.log(
        "PASS idle journal shortcut and return",
        logBatch.Lines.length,
      );
      await click("电源管理");
      await page.getByRole("tab", { name: "电源策略" }).click();
      if (
        await page.getByRole("button", { name: "检测网络唤醒" }).isVisible()
      ) {
        await click("检测网络唤醒");
        await install();
        await page
          .getByRole("dialog")
          .waitFor({ state: "hidden", timeout: 235000 });
      }
      await page.getByText("不支持或无法读取").first().waitFor();
      console.log("PASS unsupported WOL");
      const auto = page.getByRole("switch", { name: "自动关机", exact: true });
      if (await auto.isEnabled()) {
        await auto.press("Space");
        if (await page.getByText(/做种/).count()) throw Error("seeding switch");
        await apply();
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        const second = await b.newContext({
          locale: "zh-CN",
          extraHTTPHeaders: { Origin: "http://127.0.0.1" },
        });
        const api = "http://127.0.0.1/api/v1/";
        if (
          !(
            await second.request.post(api + "session", {
              data: { username: "test", password },
            })
          ).ok()
        )
          throw Error("second login");
        const power = async () =>
          (await second.request.get(api + "power")).json();
        const before = await power();
        if (!before.Auto || before.Hold) throw Error("unexpected timer state");
        if (!/^\d{4}-\d{2}-\d{2} 08:00 \S+$/.test(before.NextWake))
          throw Error("invalid wake preview " + before.NextWake);
        await page.getByText(before.NextWake, { exact: false }).waitFor();
        console.log("PASS planned wake", before.NextWake);
        await page
          .getByRole("switch", { name: "保持开机至重启" })
          .press("Space");
        await apply();
        const stale = async (Action, Revision) => {
          const response = await second.request.post(api + "power", {
            data: {
              Action: "policy",
              Revision,
              Changes: [{ Action, Schedule: before.Schedule }],
            },
          });
          if (
            response.status() !== 409 ||
            !(await response.text()).includes("策略已变化")
          )
            throw Error("stale " + Action);
        };
        await stale("disable-auto", before.PolicyRevision);
        const held = await power();
        if (!held.Auto || !held.Hold) throw Error("stale disable removed hold");
        await page.getByText("临时保持开机", { exact: true }).waitFor();
        await page
          .getByRole("switch", {
            name: "自动关机",
            exact: true,
            disabled: false,
          })
          .press("Space");
        await apply();
        await stale("auto", held.PolicyRevision);
        const disabled = await power();
        if (disabled.Auto || disabled.NextWake)
          throw Error("stale schedule re-enabled shutdown");
        await second.close();
        console.log("PASS second session rejected stale disable and re-enable");
        console.log("PASS schedule, hold, disable");
      } else {
        await page.getByText(/RTC 不可用/).waitFor();
        console.log("PASS unavailable RTC");
      }
    }
  } finally {
    await b.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
