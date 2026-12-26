const { chromium } = require("playwright");
const password = JSON.parse(require("fs").readFileSync(0, "utf8"));
const pool = process.env.VM_POOL;
const create = process.argv[2] === "create";
async function main() {
  const b = await chromium.launch();
  try {
    const page = await b.newPage({ locale: "zh-CN" });
    page.setDefaultTimeout(45000);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    async function apply(label = "确认", diff = label === "保存") {
      const res = page.waitForResponse(
        (r) =>
          r.url().endsWith("/v1/docker") && r.request().method() === "POST",
        { timeout: 235000 },
      );
      await click(label);
      if (diff) {
        await page.getByText("变更预览").waitFor();
        await click("确认应用");
      }
      const r = await res;
      if (!r.ok()) throw Error(await r.text());
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      console.log("PASS", label);
    }
    await page.goto("http://127.0.0.1");
    await page.getByLabel("用户名").fill("test");
    await page.locator("input[type=password]").fill(password);
    await click(create ? "创建并登录" : "登录");
    if (create && !pool) {
      for (const name of ["存储管理", "文件共享", "电源管理"])
        await page.getByRole("checkbox", { name }).uncheck();
      await click("预览");
      const dialog = page.getByRole("dialog");
      await dialog.getByText(/docker-ce-cli/).waitFor();
      if ((await dialog.innerText()).includes("samba"))
        throw Error("unselected group");
      await click("确认安装");
      await dialog.waitFor({ state: "hidden", timeout: 235000 });
      await click("安装组件");
      if (!(await page.getByRole("checkbox", { name: "Docker" }).isDisabled()))
        throw Error("installed group unlocked");
    }
    await click("Docker");
    if (create) {
      if (pool) {
        await click("存储空间");
        await click("＋ 新建存储空间");
        await page.getByText("合并", { exact: true }).click();

        const dialog = page.locator(".inline-editor");
        for (const name of ["/srv/data1", "/srv/data2"])
          await dialog.getByText(name, { exact: true }).click();
        await dialog.getByLabel("最小剩余空间").fill("0");
        await click("应用");
        await click("确认安装");
        await page
          .getByRole("button", { name: "应用", exact: true })
          .click({ timeout: 235000 });
        await click("确认新建存储空间");
        await dialog.waitFor({ state: "hidden" });
        await click("Docker");
      }
      if (pool) {
        await click("启动服务");
        await click("确认安装");
        await page
          .getByRole("dialog")
          .waitFor({ state: "hidden", timeout: 235000 });
      }
      await click("＋ 新建项目");
      let observer;
      if (!process.env.VM_PRESETS) {
        observer = await b.newPage({ locale: "zh-CN" });
        observer.setDefaultTimeout(45000);
        await observer.goto("http://127.0.0.1/#docker");
        await observer.getByLabel("用户名").fill("test");
        await observer.locator("input[type=password]").fill(password);
        await observer.getByRole("button", { name: "登录" }).click();
        await observer.getByRole("button", { name: "新建项目" }).waitFor();
      }
      await page.getByLabel("项目名").fill("demo");
      await page
        .getByLabel("compose.yml")
        .fill(
          "services:\n  demo:\n    image: localhost:5000/localdemo:latest\n    command: [/usr/bin/sleep, '3600']\n",
        );
      await page.getByLabel(".env", { exact: true }).fill("TAG=latest");
      await apply("保存");
      if (observer) {
        const edit = async (p) => {
          await p.getByRole("button", { name: "编辑", exact: true }).click();
          await p.getByRole("switch", { name: "显示配置与敏感值" }).click();
          await p.waitForFunction(() =>
            document.querySelector("textarea")?.value.includes("localdemo"),
          );
          return p.getByLabel("compose.yml");
        };
        const local = await edit(page);
        const remote = await edit(observer);
        const original = await local.inputValue();
        await local.fill(original + "# draft");
        await remote.fill("# saved\n" + original);
        await observer.evaluate(() =>
          window.dispatchEvent(new Event("offline")),
        );
        await observer
          .getByRole("button", { name: "保存", exact: true })
          .press("Enter");
        await observer.getByRole("button", { name: "确认应用" }).click();
        await observer.getByRole("dialog").waitFor({ state: "hidden" });
        await page.getByText(/配置已更新/).waitFor();
        if (
          (await local.inputValue()) !== original + "# draft" ||
          !(await page
            .getByRole("button", { name: "保存", exact: true })
            .isDisabled())
        )
          throw Error("stale edit");
        await click("重新加载");
        await click("继续编辑");
        if ((await local.inputValue()) !== original + "# draft")
          throw Error("lost draft");
        await click("重新加载");
        await click("放弃修改");
        await page.waitForFunction(() =>
          document.querySelector("textarea")?.value.includes("# saved"),
        );
        await click("收起");
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        await observer.close();
        console.log(
          "PASS two browsers, save only, SSE conflict, preserved draft and reload",
        );
      }
      await click("＋ 新建项目");
      await page.getByLabel("模板").filter({ visible: true }).first().click();
      await page.getByRole("option", { name: "qBittorrent" }).click();
      if (process.env.VM_PRESETS) {
        for (const [label, path] of pool
          ? [["下载目录", "/srv/pool"]]
          : [
              ["下载目录", "/srv/data1"],
              ["下载缓存", "/srv/data2"],
            ]) {
          await page
            .getByLabel(label)
            .filter({ visible: true })
            .first()
            .click();
          await page
            .getByRole("option", { name: new RegExp("^" + path + " .*可用") })
            .click();
        }
        if (!pool) {
          await page.getByLabel("下载缓存子目录").fill("bt/cache");
          await page
            .getByText("/srv/data2/bt/cache", { exact: true })
            .waitFor();
        }
      }
      await page
        .getByText(pool ? "/srv/pool/Downloads" : "/srv/data1/Downloads", {
          exact: true,
        })
        .waitFor();
      await apply("保存");
      if (!process.env.VM_PRESETS) {
        const yaml = `services:
  qbittorrent:
    image: lscr.io/linuxserver/qbittorrent:latest
    volumes:
      - type: bind
        source: /srv/data1/Custom Files
        target: /storage
        bind:
          create_host_path: false
  companion:
    image: localhost:5000/localdemo:latest
`;
        await click("＋ 新建项目");
        await page.getByLabel("项目名").fill("userimport");
        const chooser = page.waitForEvent("filechooser");
        await click("导入 YAML");
        await (
          await chooser
        ).setFiles({
          name: "custom.yml",
          mimeType: "application/yaml",
          buffer: Buffer.from(yaml),
        });
        await page.waitForFunction(
          (expected) => document.querySelector("textarea")?.value === expected,
          yaml,
        );
        if (await page.getByLabel("下载目录").count())
          throw Error("unexpected preset");
        await apply("保存");
        await page.getByText("userimport", { exact: true }).first().waitFor();
        const saved = await page.evaluate(async () => {
          const url = "/api/v1/docker";
          const { Projects } = await (await fetch(url)).json();
          const { Name, Revision } = Projects.find(
            (p) => p.Name === "userimport",
          );
          return (
            await fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ Action: "edit", Name, Revision }),
            })
          ).json();
        });
        if (saved.yaml !== yaml) throw Error("import rewritten");
        console.log(
          "PASS two-service YAML import, same image, unchanged mounts",
        );
      }
      if (process.env.VM_PRESETS) {
        for (const name of ["OpenList", "PeerBanHelper"]) {
          await click("＋ 新建项目");
          await page
            .getByLabel("模板")
            .filter({ visible: true })
            .first()
            .click();
          await page.getByRole("option", { name }).click();
          await apply("保存");
        }
        for (const name of ["qbittorrent", "openlist", "peerbanhelper"]) {
          const button = page
            .getByRole("button", { name: "部署或更新" })
            .nth(
              ["demo", "openlist", "peerbanhelper", "qbittorrent"].indexOf(
                name,
              ),
            );
          await button.click();
          const res = page.waitForResponse(
            (r) =>
              r.url().endsWith("/v1/docker") && r.request().method() === "POST",
            { timeout: 230000 },
          );
          await click("确认应用");
          const result = await res;
          const text = await result.text();
          if (result.status() !== 409 || !text.includes("拉取失败"))
            throw Error(text);
          await page
            .getByText(/拉取失败/)
            .first()
            .waitFor();
          await page.getByRole("dialog").waitFor({ state: "hidden" });
          console.log("PASS offline pull", name);
        }
      }
    } else {
      await page.getByText(/demo — running/).waitFor();
      const result = page.waitForResponse(
        (r) => r.url().includes("/logs?project=demo") && r.ok(),
      );
      await page
        .getByRole("button", { name: "日志", exact: true })
        .first()
        .click();
      const v = await (await result).json();
      if (v.Error || !Array.isArray(v.Lines)) throw Error("compose logs");
      const stream = page.waitForResponse(
        (r) => r.url().includes("project=demo&follow=1") && r.ok(),
      );
      await page.getByRole("switch", { name: "实时跟随" }).click();
      await stream;
      await click("收起");
      console.log("PASS compose logs");
      await page
        .getByRole("button", { name: "编辑", exact: true })
        .first()
        .click();
      await page.getByRole("switch", { name: "显示配置与敏感值" }).click();
      const yaml = page.getByLabel("compose.yml");
      await page.waitForFunction(() =>
        document.querySelector("textarea")?.value.includes("localdemo"),
      );
      const original = await yaml.inputValue();
      await yaml.fill(original + "    privileged: true\n");
      await click("保存");
      await page.getByText(/仅支持镜像/).waitFor();
      await page
        .getByRole("button", { name: "复位", exact: true, disabled: false })
        .waitFor();
      await require("./draft.cjs")(page, yaml);
      await yaml.fill(original + "    restart: unless-stopped\n");
      await apply("保存");
      await page
        .getByRole("button", { name: "重启", exact: true })
        .first()
        .click();
      await click("确认应用");
      await page.getByText(/部署与配置不一致/).waitFor();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      console.log("PASS reject privileged, edit and stale restart");
      for (const label of [
        "部署或更新",
        "停止",
        "启动",
        "重启",
        "移除部署",
        "删除项目",
      ]) {
        await page
          .getByRole("button", { name: label, exact: true })
          .first()
          .click();
        if (label === "部署或更新") {
          const dialog = page;
          await Promise.all([
            dialog.getByText("demo — 拉取镜像", { exact: true }).waitFor(),
            dialog
              .getByText("demo — 启动并检查服务", { exact: true })
              .waitFor(),
            apply("确认应用", false),
          ]);
          await page
            .getByText("demo — 启动并检查服务", { exact: true })
            .waitFor({ state: "hidden" });
          console.log("PASS deployment progress");
        } else await apply("确认应用", false);
        console.log("PASS", label);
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
