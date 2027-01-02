const assert = require("node:assert/strict");
module.exports = async function files(page) {
  const targets = ["Download", "Archive", "Media"].map((n) => ({
    path: "/srv/" + n,
    source: n === "Media" ? n : "UUID=" + n,
  }));
  let id = 8,
    lists = 0,
    installed = false,
    last,
    cancel;
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.route("**/api/v1/storage/pools", (r) =>
    r.fulfill({
      json: [
        {
          target: targets[2].path,
          members: [targets[0].path],
          policy: "mfs",
          minimum: 0,
          revision: "1",
          mounted: true,
        },
      ],
    }),
  );
  await page.route("**/api/v1/files", (r) => {
    const req = r.request().postDataJSON();
    if (req.Action === "roots")
      return r.fulfill({
        json: {
          Skipped: 0,
          Targets: targets,
          Capacity: targets.map(({ path }, i) => ({
            Path: path,
            availableBytes: (5 - i) * 2 ** 37,
            usedBytes: (2 + i) * 2 ** 37,
          })),
        },
      });
    if (req.Action === "list") {
      lists++;
      return r.fulfill({
        json: {
          Skipped: 0,
          Entries: [
            { Name: "Movie", Directory: true, Size: 0 },
            { Name: "Summer 2026", Directory: true, Size: 0 },
            { Name: "Episode 01.mkv", Directory: false, Size: 3000000000 },
          ],
        },
      });
    }
    last = req;
    return r.fulfill({ status: 202, json: { ID: ++id } });
  });
  await page.route("**/api/v1/files/cancel", (r) => {
    cancel = r.request().postDataJSON();
    return r.fulfill({ status: 204 });
  });
  await page.route("**/api/v1/components", (r) =>
    r.fulfill({
      json: {
        Groups: [{ ID: "shares", Packages: ["rsync", "samba", "wsdd2"] }],
        Features: { transfer: ["rsync"] },
        Installed: { rsync: installed, samba: false, wsdd2: false },
        DockerSource: false,
      },
    }),
  );
  await page.route("**/api/v1/shares", (r) =>
    r.fulfill({
      json: {
        installed: true,
        running: true,
        failed: false,
        targets,
        revision: "1",
        users: ["alice", "bob"],
        shares: [
          {
            ...targets[1],
            name: "Videos",
            subpath: "Movie",
            guest: false,
            readers: ["alice"],
            writers: ["bob"],
          },
        ],
      },
    }),
  );
  const task = (Running) =>
    page.evaluate(
      ([Running, id]) =>
        window.events.dispatchEvent(
          new MessageEvent("task.progress", {
            data: JSON.stringify({
              Version: (window.ver = (window.ver ?? 3000000000000000) + 1),
              Tasks: [
                {
                  Started: Date.now(),
                  ID: id,
                  Kind: "copy",
                  Stage: "",
                  Target: "",
                  Running,
                  Index: Running ? 53 : 100,
                  Total: 0,
                  Rate: 64000000,
                  Skipped: 0,
                  Changed: 1,
                  Partial: 0,
                  Error: "",
                },
              ],
            }),
          }),
        ),
      [Running, id],
    );
  for (const lang of ["zh-CN", "en"])
    for (const width of [375, 1280]) {
      const en = lang === "en";
      const button = (name) => page.getByRole("button", { name, exact: true });
      const volume = (n) =>
        page.locator(".volume-button").filter({ hasText: n });
      const shot = async (key) => {
        await page.waitForTimeout(280);
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          key,
        );
        await page.screenshot({
          path: "build/b1-" + key + "-" + lang + "-" + width + ".png",
          fullPage: true,
        });
      };
      await page.setViewportSize({ width, height: 812 });
      await page.evaluate(
        (lang) => localStorage.setItem("barenas.language", lang),
        lang,
      );
      await page.goto(new URL("/#shares/browse", page.url()).href);
      await page.reload();
      const before = lists;
      await volume("Download").waitFor();
      assert.equal(lists, before);
      assert.equal(await page.locator("#service-status input").count(), 0);
      await shot("volumes");
      await volume("Download").press("Enter");
      await button(en ? "New folder" : "新建文件夹").click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("textbox").fill("../unsafe");
      assert(
        await dialog
          .getByRole("button", {
            name: en ? "New folder" : "新建文件夹",
            exact: true,
          })
          .isDisabled(),
      );
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      const choose = async () => {
        await page
          .getByRole("checkbox", { name: "Movie", exact: true })
          .press("Space");
        const copy = button(en ? "Copy (1)" : "复制 (1)");
        assert.equal(await copy.getAttribute("data-variant"), "default");
        assert.equal(
          await button(en ? "Move (1)" : "移动 (1)").getAttribute(
            "data-variant",
          ),
          "light",
        );
        await shot("selected");
        await copy.click();
      };
      await page
        .getByRole("checkbox", { name: "Movie", exact: true })
        .waitFor();
      await shot("list");
      await choose();
      const paste = button(en ? "Copy here" : "复制到此处");
      assert(await paste.isDisabled());
      await button("Movie").click();
      assert(await paste.isDisabled());
      await button(en ? "Storage spaces" : "存储空间").click();
      assert(await volume("Media").isDisabled());
      await shot("clipboard");
      await volume("Archive").click();
      await paste.click();
      if (!installed) {
        await dialog.getByText("rsync", { exact: true }).waitFor();
        assert(!/samba/.test(await dialog.innerText()));
        installed = true;
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await paste.click();
      }
      const toggle = dialog.getByRole("switch");
      assert(!(await toggle.isChecked()));
      await toggle.press("Space");
      await shot("confirm");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await paste.click();
      assert(!(await toggle.isChecked()));
      if (width === 1280) await toggle.press("Space");
      await Promise.all([
        page.waitForResponse(
          (r) => r.url().endsWith("/files") && r.status() === 202,
        ),
        dialog
          .getByRole("button", {
            name: en ? "Confirm copy" : "确认复制",
            exact: true,
          })
          .click(),
      ]);
      assert.equal(last.Replace, width === 1280);
      assert.equal(last.To.path, "/srv/Archive");
      await task(true);
      await page.locator(".task-control").click();
      const stop = button(en ? "Cancel task" : "取消任务");
      await stop.waitFor();
      await shot("task");
      assert.equal(await stop.getAttribute("data-variant"), "subtle");
      assert.equal(
        await page.getByRole("progressbar").getAttribute("aria-valuenow"),
        "53",
      );
      await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/files/cancel")),
        stop.click(),
      ]);
      assert.equal(cancel.ID, id);
      await task(false);
      await page
        .getByRole("checkbox", { name: "Movie", exact: true })
        .press("Space");
      await button(en ? "Move (1)" : "移动 (1)").click();
      await button(en ? "Storage spaces" : "存储空间").click();
      await volume("Download").click();
      const move = button(en ? "Move here" : "移动到此处");
      await move.click();
      await dialog
        .getByText(
          en ? /Canceling keeps completed moves/ : /取消不会撤回已移动的文件/,
        )
        .waitFor();
      assert(!(await toggle.isChecked()));
      await shot("move");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await page
        .getByRole("tab", { name: en ? "Sharing" : "文件共享" })
        .click();
      await button(en ? "＋ New user" : "＋ 新建用户").waitFor();
      assert.equal(await paste.count(), 0);
      for (const [label, action] of en
        ? [
            ["Shares", "＋ New share"],
            ["Share users", "＋ New user"],
          ]
        : [
            ["共享目录", "＋ 新建共享"],
            ["共享用户", "＋ 新建用户"],
          ]) {
        await button(action)
          .locator("..")
          .getByText(label, { exact: true })
          .waitFor();
      }
      assert.equal(await page.locator("#service-status input").count(), 0);
      await page
        .getByRole("switch", { name: en ? "Samba service" : "Samba 服务" })
        .waitFor();
      assert.equal(
        await button(en ? "＋ New share" : "＋ 新建共享").getAttribute(
          "data-variant",
        ),
        "light",
      );
      assert.equal(
        await button(en ? "＋ New user" : "＋ 新建用户").getAttribute(
          "data-variant",
        ),
        "default",
      );
      await shot("sharing");
      await page.getByRole("tab", { name: en ? "Browse" : "文件浏览" }).click();
      await volume("Archive").waitFor();
      assert.equal(await move.count(), 0);
      assert.equal(await paste.count(), 0);
      await require("./visual.cjs")(page, shot, en, width);
      console.log("PASS Files", lang, width);
    }
  assert.deepEqual(errors, []);
};
