const assert = require("node:assert/strict");
module.exports = async (page) => {
  const trigger = page.locator(".task-control");
  const panel = page.locator(".mantine-Popover-dropdown:visible");
  const send = (tasks, stale = false) =>
    page.evaluate(
      ({ tasks, stale }) => {
        const Version = (window.ver = (window.ver ?? 3000000000000000) + 1);
        window.events.dispatchEvent(
          new MessageEvent("task.progress", {
            data: JSON.stringify({
              Version: stale ? Version - 4 : Version,
              Tasks: tasks.map((task, i) => ({
                ID: 500 + i,
                Kind: "copy",
                Target: "/srv/a → /srv/b",
                Stage: "",
                Started: Date.now(),
                Running: true,
                Rate: 124000,
                Index: 21,
                Total: 0,
                Partial: 0,
                Skipped: 0,
                Changed: 0,
                Error: "",
                ...task,
              })),
            }),
          }),
        );
      },
      { tasks, stale },
    );
  await send([
    { Kind: "samba", Target: "Samba", Delayed: true, Action: "enable" },
  ]);
  await trigger.waitFor();
  await send([]);
  await trigger.waitFor({ state: "hidden" });
  const delayed = [{ Kind: "volume", Action: "create", Delayed: true }];
  await send(delayed);
  await page.waitForTimeout(250);
  assert(!(await trigger.isVisible()));
  await send([]);
  await page.waitForTimeout(1850);
  assert(!(await trigger.isVisible()));
  await send(delayed);
  await trigger.waitFor({ timeout: 4000 });
  await send([]);
  await trigger.waitFor({ state: "hidden" });
  const list = [
    {},
    { Kind: "docker", Target: "qbittorrent", Action: "redeploy" },
    { Kind: "battery", Target: "UPS", Stage: "等待自检结果" },
    ...Array.from({ length: 5 }, (_, i) => ({
      Waiting: true,
      Target: "/srv/" + "Movie".repeat(12) + i,
    })),
    {
      Kind: "ups",
      Running: false,
      Error: "自检结果未确认，请重新检查",
      Target: "UPS",
    },
  ];
  for (const lang of ["zh-CN", "en"]) {
    await page.evaluate((lang) => {
      localStorage.setItem("barenas.language", lang);
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "barenas.language",
          newValue: lang,
        }),
      );
    }, lang);
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 760 });
      await send(list);
      await trigger.waitFor();
      await send([], true);
      await trigger.press("Enter");
      await panel.waitFor();
      await page.waitForTimeout(250);
      const rect = await panel.boundingBox();
      assert(
        rect.x >= 10 &&
          rect.x + rect.width <= width - 10 &&
          rect.y + rect.height <= 760,
        JSON.stringify(rect),
      );
      assert.equal(await panel.getByRole("progressbar").count(), 1);
      assert.equal(
        await panel
          .getByRole("button", { name: /移出队列|Remove from queue/ })
          .count(),
        5,
      );
      await page.screenshot({
        path: "build/tasks-" + lang + "-" + width + ".png",
      });
      await page.keyboard.press("Tab");
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "hidden" });
      assert(await trigger.evaluate((el) => el === document.activeElement));
      await send([]);
      await trigger.waitFor({ state: "hidden" });
    }
  }
  await page.evaluate(() => {
    localStorage.setItem("barenas.language", "zh-CN");
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "barenas.language",
        newValue: "zh-CN",
      }),
    );
  });
  await page.setViewportSize({ width: 1280, height: 760 });
  console.log("PASS multi-task layout, stale events, keyboard and focus");
};
