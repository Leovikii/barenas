import { Components } from "./Components";
import { usePools, useServices, memberPaths } from "./spaces";
import { useLocale, LanguagePicker, LanguageProvider } from "./locale";
import { Drafts, useWorkspace, ActionBar, useUnloadWarning } from "./draft";
import { Fragment, lazy, Suspense } from "react";
import { size } from "./size";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  MantineProvider,
  Button,
  TextInput,
  PasswordInput,
  Paper,
  Alert,
  Stack,
  Group,
  Modal,
  Drawer,
  Tabs,
  Progress,
  Menu,
  ActionIcon,
  Loader,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  IconMenu2,
  IconLayoutDashboard,
  IconSettings,
  IconServer,
  IconListDetails,
  IconPower,
  IconBatteryCharging,
  IconBrandDocker,
  IconFolderShare,
  IconCpu,
  IconTemperature,
  IconDeviceSdCard,
  IconDatabase,
  IconNetwork,
  IconRefresh,
  IconChevronDown,
  IconUser,
  IconArrowDown,
  IconArrowUp,
} from "@tabler/icons-react";
import "@mantine/core/styles.css";
import "./style.css";
import { theme } from "./theme";
import {
  call,
  queries,
  refreshStorage,
  snapshot,
  Failure,
  type Snapshot,
} from "./api";

const session = async (
  active = false,
): Promise<{ username?: string; required?: boolean }> => {
  try {
    const data = await call("session", "GET", undefined, active);
    if (typeof data?.username !== "string") throw Error("账号格式错误");
    return data;
  } catch (err) {
    if (err instanceof Failure && err.status === 401)
      return await call("setup");
    throw err;
  }
};
function Brand() {
  return (
    <div className="brand">
      <img src="/barenas.svg" width="32" height="32" alt="" />
      BareNAS
    </div>
  );
}
function Login({ setup }: { setup: boolean }) {
  const { t, msg } = useLocale();
  const form = useForm({
    initialValues: { username: "", password: "" },
  });
  const [err, error] = useState("");
  return (
    <main className="center">
      <Paper className="auth" p="xl">
        <Brand />
        <LanguagePicker />
        <h1>{setup ? t("创建管理员") : t("登录")}</h1>
        <form
          onSubmit={form.onSubmit(async (values) => {
            error("");
            try {
              const user = await call(
                setup ? "setup" : "session",
                "POST",
                values,
              );
              if (setup)
                history.replaceState({ select: true }, "", "#settings/general");
              queries.setQueryData(["session"], user);
            } catch (e) {
              error((e as Error).message);
              if (e instanceof Failure && e.status === 409)
                void queries.invalidateQueries({ queryKey: ["session"] });
            }
          })}
        >
          <Stack>
            <TextInput
              label={t("用户名")}
              autoComplete="username"
              required
              {...form.getInputProps("username")}
            />
            <PasswordInput
              visibilityToggleButtonProps={{
                "aria-label": t("显示或隐藏密码"),
              }}
              label={t("密码")}
              autoComplete={setup ? "new-password" : "current-password"}
              required
              {...form.getInputProps("password")}
            />
            {err && <Alert color="red">{msg(err)}</Alert>}
            <Button type="submit" loading={form.submitting}>
              {setup ? t("创建并登录") : t("登录")}
            </Button>
            {!setup && (
              <small>{t("忘记密码？在 NAS 上运行 barenas reset-admin")}</small>
            )}
          </Stack>
        </form>
      </Paper>
    </main>
  );
}

function Overview({
  navigate,
  x,
}: {
  navigate: (page: Page, section?: string) => void;
  x: Snapshot;
}) {
  const { t, msg, locale } = useLocale();
  const { data: services } = useServices(true);
  const { data: pools = [] } = usePools();
  const members = memberPaths(pools.filter((p) => p.mounted));
  const { cpuPercent: cpu, cpuTempC: temp, memory: m, network: n, root: d } = x;
  const ratio = (a: number, b: number) => (b ? (100 * a) / b : 0);
  const seconds = x.uptimeSeconds;
  return (
    <>
      <div className="meta">
        <b>{x.hostname}</b>
        <span>{x.os}</span>
        <span>
          {t("运行")} {Math.floor(seconds / 86400)} {t("天")}{" "}
          {Math.floor((seconds % 86400) / 3600)} {t("小时")}{" "}
          {Math.floor((seconds % 3600) / 60)} {t("分钟")}
        </span>
      </div>
      <div className="metrics">
        <Paper>
          <h3>
            <IconCpu />
            CPU
          </h3>
          <strong>{cpu === null ? "—" : cpu.toFixed(1) + "%"}</strong>
          <Progress value={cpu ?? 0} />
        </Paper>
        <Paper>
          <h3>
            <IconDeviceSdCard />
            {t("内存")}
          </h3>
          <strong>
            {m ? ratio(m.usedBytes, m.totalBytes).toFixed(1) + "%" : "—"}
          </strong>
          <Progress
            color="#89b4fa"
            value={m ? ratio(m.usedBytes, m.totalBytes) : 0}
          />
          <small>{m && size(m.usedBytes) + " / " + size(m.totalBytes)}</small>
        </Paper>
        <Paper>
          <h3>
            <IconTemperature />
            {t("CPU 温度")}
          </h3>
          <strong>{temp === null ? "—" : temp + " °C"}</strong>
          <small>{temp === null && msg(x.unavailable?.cpuTempC ?? "")}</small>
        </Paper>
      </div>
      <div className="details">
        <Paper>
          <h3>
            <IconNetwork />
            {t("网络")}
          </h3>
          <div className="speed">
            <span>
              <IconArrowDown />
              {t("接收")}
            </span>
            <b>{n ? size(n.rxBytesPerSecond) + "/s" : "—"}</b>
          </div>
          <div className="speed">
            <span>
              <IconArrowUp />
              {t("发送")}
            </span>
            <b>{n ? size(n.txBytesPerSecond) + "/s" : "—"}</b>
          </div>
        </Paper>
        <Paper>
          <h3>
            <IconDatabase />
            {t("存储 /")}
          </h3>
          {d ? (
            <>
              <div className="speed">
                <span>{t("可用")}</span>
                <b>{size(d.availableBytes)}</b>
              </div>
              <Progress
                color="#a6e3a1"
                value={ratio(d.usedBytes, d.usedBytes + d.availableBytes)}
              />
              <small>
                {t("已用")} {size(d.usedBytes)}
              </small>
            </>
          ) : (
            "—"
          )}
        </Paper>
      </div>
      {services && (
        <>
          {services.Volumes.length > 0 && (
            <Paper mt="md">
              {services.Volumes.filter((d) => !members.has(d.Path)).map((d) => (
                <div key={d.Path} className="speed">
                  <Button
                    size="compact-sm"
                    variant="subtle"
                    onClick={() => navigate("spaces")}
                  >
                    {d.Path}
                  </Button>
                  <b>
                    {size(d.availableBytes)} {t("可用")}
                  </b>
                </div>
              ))}
            </Paper>
          )}
          <Group mt="md">
            {services.Standby > 0 && (
              <Button
                variant="light"
                onClick={() => navigate("storage", "smart")}
              >
                {t("上次检测休眠")} {services.Standby}
                {t(" 块")}
              </Button>
            )}
            {services.UPS && (
              <Button variant="light" onClick={() => navigate("ups")}>
                UPS{" "}
                {services.UPS.split(" ").includes("OB")
                  ? t("电池供电")
                  : services.UPS}{" "}
                {services.Charge && services.Charge + "%"}
              </Button>
            )}
            {services.Failed.length > 0 && (
              <Button
                variant="light"
                color="red"
                onClick={() => navigate("logs")}
              >
                {t("服务异常")} {services.Failed.slice(0, 3).join(t("、"))}
              </Button>
            )}
          </Group>
        </>
      )}
      <div className="stamp">
        {t("采样于")} {new Date(x.sampledAt).toLocaleTimeString(locale)}
      </div>
    </>
  );
}
const Logs = lazy(() => import("./Logs"));
const Maintenance = lazy(() => import("./Maintenance"));
const Power = lazy(() => import("./Power"));
const UPS = lazy(() => import("./UPS"));
const Docker = lazy(() => import("./Docker"));
const Shares = lazy(() => import("./Shares"));
const Storage = lazy(() => import("./Storage"));
const pages = {
  overview: ["总览", IconLayoutDashboard, ""],
  storage: ["磁盘管理", IconServer, "存储"],
  spaces: ["存储空间", IconDatabase, ""],
  shares: ["文件共享", IconFolderShare, "服务"],
  docker: ["Docker", IconBrandDocker, ""],
  power: ["电源策略", IconPower, "电源"],
  ups: ["UPS", IconBatteryCharging, ""],
  settings: ["系统设置", IconSettings, "系统"],
  logs: ["系统日志", IconListDetails, ""],
} as const;
type Page = keyof typeof pages;
const sections: Partial<Record<Page, Record<string, string>>> = {
  docker: { apps: "应用列表", presets: "预设" },
  storage: { disks: "物理磁盘", smart: "SMART" },
  shares: { shares: "共享目录", users: "用户", discovery: "网络发现" },
  power: { idle: "硬盘休眠", auto: "自动关机", wake: "定时唤醒" },
  settings: { general: "常规设置", maintenance: "系统维护" },
};
function currentRoute() {
  const hash = location.hash.slice(1);
  const [key, section] = hash.split("/");
  const page = Object.hasOwn(pages, key) ? (key as Page) : "overview";
  const tabs = sections[page];
  const tab =
    tabs && (Object.hasOwn(tabs, section) ? section : Object.keys(tabs)[0]);
  return {
    page,
    tab,
    index: history.state?.index ?? 0,
    select: history.state?.select === true,
    idleLogs: page === "logs" && section === "idle",
  };
}
function Dashboard({ user }: { user: string }) {
  const { t, msg, locale } = useLocale();
  const [logRevision, refreshLogs] = useState(0);
  const [online, connect] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [{ page, tab, index, idleLogs, select }, show] = useState(currentRoute);
  const [dockerStage, setDockerStage] = useState("");
  const [busy, saving] = useState(false),
    [err, error] = useState(""),
    [dialog, open] = useState("");
  const pass = useForm({ initialValues: { current: "", password: "" } });
  const { data: x } = useQuery<Snapshot>({
    queryKey: ["overview"],
    enabled: false,
  });
  const { memory, marked } = useWorkspace();
  useUnloadWarning(pass.isDirty(), true);

  useEffect(() => {
    const wide = matchMedia("(min-width: 851px)");
    const resize = () => {
      if (wide.matches) setDrawer(false);
    };
    wide.addEventListener("change", resize);
    return () => wide.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    history.replaceState({ index }, "");
    function restore() {
      const next = currentRoute();
      if (
        next.index === index &&
        next.page === page &&
        next.tab === tab &&
        next.idleLogs === idleLogs
      )
        return;
      if (
        !window.dispatchEvent(new Event("barenas:leave", { cancelable: true }))
      ) {
        error("请先应用或复位当前修改");
        if (next.index !== index) history.go(index - next.index);
        else history.replaceState({ index }, "", routeURL);
        return;
      }
      close();
      setDrawer(false);
      show(next);
    }
    const routeURL = location.href;
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [index, page, tab, idleLogs, t]);
  useEffect(() => {
    let closed = false;
    const events = new EventSource("/api/v1/events");
    events.addEventListener("storage.updated", refreshStorage);
    events.addEventListener("docker.progress", (event) =>
      setDockerStage(event.data),
    );
    events.onopen = () => {
      setDockerStage("");
      refreshStorage();
      connect(true);
    };
    events.onerror = async () => {
      connect(false);
      try {
        const u = await session();
        if (!closed && !u.username) expire(u);
      } catch {
        /* Offline. EventSource retries. */
      }
    };
    events.addEventListener("overview.updated", (e) => {
      try {
        const v = snapshot(JSON.parse(e.data));
        queries.setQueryData<Snapshot>(["overview"], (old) =>
          old && Date.parse(old.sampledAt) > Date.parse(v.sampledAt) ? old : v,
        );
      } catch {
        error("采样格式错误");
      }
    });
    let last = Date.now();
    function active() {
      if (Date.now() - last < 60000) return;
      last = Date.now();
      void session(true)
        .then((u) => {
          if (!closed && !u.username) expire(u);
        })
        .catch(() => connect(false));
    }
    window.addEventListener("pointerdown", active);
    window.addEventListener("keydown", active);
    return () => {
      closed = true;
      events.close();
      window.removeEventListener("pointerdown", active);
      window.removeEventListener("keydown", active);
    };
  }, []);
  function expire(u: object = {}) {
    queries.removeQueries({ queryKey: ["storage"] });
    queries.removeQueries({ queryKey: ["overview"] });
    queries.setQueryData(["session"], u);
  }
  async function perform(action: () => Promise<void>) {
    saving(true);
    error("");
    try {
      await action();
    } catch (e) {
      if (e instanceof Failure && e.status === 401) expire();
      else error((e as Error).message);
    } finally {
      saving(false);
    }
  }
  function navigate(to: Page, section?: string) {
    setDrawer(false);
    if (page === to && (!section || section === tab)) return;
    if (
      !window.dispatchEvent(new Event("barenas:leave", { cancelable: true }))
    ) {
      error("请先应用或复位当前修改");
      return;
    }
    error("");
    history.pushState(
      { index: index + 1 },
      "",
      "#" + to + (section ? "/" + section : ""),
    );
    show(currentRoute());
  }
  function close() {
    open("");
    pass.reset();
    error("");
  }
  const title = pages[page][0];
  const tabs = Object.entries(sections[page] ?? {});
  const nav = (
    <nav aria-label={t("主导航")}>
      <div className="links">
        {(Object.keys(pages) as Page[]).map((key) => {
          const [label, Icon, group] = pages[key];
          return (
            <Fragment key={key}>
              {group && <div className="group">{msg(group)}</div>}
              <button
                data-dirty={marked(key)}
                aria-current={page === key}
                onKeyDown={(e) => {
                  const step = ["ArrowRight", "ArrowDown"].includes(e.key)
                    ? 1
                    : ["ArrowLeft", "ArrowUp"].includes(e.key)
                      ? -1
                      : 0;
                  if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
                  e.preventDefault();
                  const buttons = Array.from(
                    e.currentTarget.parentElement!.querySelectorAll("button"),
                  );
                  buttons[
                    (buttons.indexOf(e.currentTarget) + step + buttons.length) %
                      buttons.length
                  ].focus();
                }}
                onClick={() => navigate(key)}
              >
                <Icon size={20} stroke={1.75} />
                {msg(label)}
              </button>
            </Fragment>
          );
        })}
      </div>
      <small>{x?.version}</small>
    </nav>
  );
  return (
    <Drafts.Provider value={memory}>
      <div className="shell">
        <header>
          <ActionIcon
            className="menu-toggle"
            variant="subtle"
            aria-label={t("打开导航")}
            aria-expanded={drawer}
            onClick={() => setDrawer(true)}
          >
            <IconMenu2 />
          </ActionIcon>
          <Brand />
          <div className={online ? "online" : "offline"} role="status">
            {online ? t("● 已连接") : t("○ 连接中")}
          </div>
          <Menu position="bottom-end">
            <Menu.Target>
              <button className="user">
                <IconUser size={17} />
                {user}
                <IconChevronDown size={15} />
              </button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                onClick={() => {
                  navigate("settings", "general");
                  setTimeout(
                    () => document.getElementById("current-password")?.focus(),
                    180,
                  );
                }}
              >
                {t("修改密码")}
              </Menu.Item>
              <Menu.Item onClick={() => open("退出所有设备")}>
                {t("退出所有设备")}
              </Menu.Item>
              <Menu.Item
                onClick={() =>
                  perform(async () => {
                    await call("session", "DELETE");
                    expire();
                  })
                }
              >
                {t("退出登录")}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </header>
        <aside>{nav}</aside>
        <Drawer
          title={<Brand />}
          opened={drawer}
          onClose={() => setDrawer(false)}
          size={250}
          padding={0}
          closeButtonProps={{ "aria-label": t("关闭导航") }}
        >
          {nav}
        </Drawer>
        <main>
          <div className="content">
            <Group className="page-toolbar" gap="xs">
              <h1>{msg(title)}</h1>
              <div id="service-status" />
              <div id="page-actions" />
              <ActionIcon
                aria-label={t("刷新")}
                variant="subtle"
                onClick={() =>
                  perform(async () => {
                    if (page === "logs") {
                      refreshLogs((v) => v + 1);
                      return;
                    }
                    if (page === "settings")
                      await queries.invalidateQueries({
                        queryKey: [
                          tab === "general" ? "components" : "maintenance",
                        ],
                      });
                    if (page === "storage" && tab === "smart")
                      await queries.invalidateQueries({
                        queryKey: ["components"],
                      });
                    if (page !== "settings" && page !== "overview") {
                      await queries.invalidateQueries({
                        queryKey: ["storage"],
                      });
                      return;
                    }
                    if (page === "overview") await refreshStorage();
                    const v = snapshot(
                      await call("overview", "GET", undefined, true),
                    );
                    queries.setQueryData<Snapshot>(["overview"], (old) =>
                      old && Date.parse(old.sampledAt) > Date.parse(v.sampledAt)
                        ? old
                        : v,
                    );
                  })
                }
              >
                <IconRefresh size={20} />
              </ActionIcon>
            </Group>
            {err && !dialog && <Alert color="red">{msg(err)}</Alert>}
            {!online && x && (
              <Alert color="yellow">{t("连接中，显示上次采样")}</Alert>
            )}
            <Tabs
              key={page}
              value={tab ?? null}
              onChange={(v) => {
                if (v) navigate(page, v);
              }}
              keepMounted={false}
              activateTabWithKeyboard={false}
            >
              {tabs.length > 0 && (
                <Tabs.List
                  className="sections"
                  mb="md"
                  style={{
                    "--tab-count": tabs.length,
                    "--tab-index": tabs.findIndex(([key]) => key === tab),
                  }}
                >
                  {tabs.map(([key, label]) => (
                    <Tabs.Tab
                      data-dirty={marked(page + "/" + key)}
                      key={key}
                      value={key}
                    >
                      {key === "apps" && locale === "zh-CN"
                        ? "应用"
                        : msg(label)}
                    </Tabs.Tab>
                  ))}
                </Tabs.List>
              )}
              {!x ? (
                <Loader />
              ) : page === "logs" ? (
                <Suspense fallback={<Loader />}>
                  <Logs
                    revision={logRevision}
                    initialSource={idleLogs ? "idle" : "barenas"}
                  />
                </Suspense>
              ) : page === "power" ? (
                <Suspense fallback={<Loader />}>
                  <Power
                    online={online}
                    viewLogs={() => navigate("logs", "idle")}
                    editSchedule={() => navigate("power", "auto")}
                  />
                </Suspense>
              ) : page === "ups" ? (
                <Suspense fallback={<Loader />}>
                  <UPS online={online} />
                </Suspense>
              ) : page === "docker" ? (
                <Suspense fallback={<Loader />}>
                  <Docker
                    presets={tab === "presets"}
                    online={online}
                    stage={dockerStage}
                  />
                </Suspense>
              ) : page === "shares" ? (
                <Suspense fallback={<Loader />}>
                  <Shares key={tab} online={online} tab={tab!} />
                </Suspense>
              ) : page === "storage" || page === "spaces" ? (
                <Suspense fallback={<Loader />}>
                  <Storage page={page} online={online} />
                </Suspense>
              ) : page === "settings" ? (
                <>
                  <Tabs.Panel value="general">
                    <Paper>
                      <LanguagePicker />
                      <div className="speed">
                        <span>{t("版本")}</span>
                        {x.version}
                      </div>
                    </Paper>
                    <Paper mt="md">
                      <Stack>
                        <div className="speed">
                          <b>{t("账号")}</b>
                          {user}
                        </div>
                        <div className="settings-grid">
                          <PasswordInput
                            id="current-password"
                            autoComplete="current-password"
                            visibilityToggleButtonProps={{
                              "aria-label": t("显示或隐藏密码"),
                            }}
                            label={t("当前密码")}
                            {...pass.getInputProps("current")}
                          />
                          <PasswordInput
                            autoComplete="new-password"
                            visibilityToggleButtonProps={{
                              "aria-label": t("显示或隐藏密码"),
                            }}
                            label={t("新密码")}
                            {...pass.getInputProps("password")}
                          />
                        </div>
                        {pass.isDirty() && (
                          <ActionBar
                            reset={close}
                            apply={() => open("修改密码")}
                            disabled={
                              !pass.values.current ||
                              !pass.values.password ||
                              !online
                            }
                          />
                        )}
                      </Stack>
                    </Paper>
                    {tab === "general" && (
                      <Components online={online} initial={select} />
                    )}
                  </Tabs.Panel>
                  <Tabs.Panel value="maintenance">
                    <Suspense fallback={<Loader />}>
                      <Maintenance />
                    </Suspense>
                  </Tabs.Panel>
                </>
              ) : (
                <Overview navigate={navigate} x={x} />
              )}
            </Tabs>
          </div>
        </main>
        <Modal
          closeButtonProps={{ "aria-label": t("关闭窗口") }}
          opened={!!dialog}
          onClose={() => open("")}
          title={msg(dialog)}
          centered
        >
          <Stack>
            {t("所有浏览器都将退出登录。")}
            {err && <Alert color="red">{msg(err)}</Alert>}
            <Group justify="flex-end">
              <Button variant="default" data-autofocus onClick={() => open("")}>
                {t("取消")}
              </Button>
              <Button
                loading={busy}
                onClick={() =>
                  perform(async () => {
                    if (dialog === "修改密码")
                      await call("password", "PUT", pass.getValues());
                    else await call("sessions", "DELETE");
                    expire();
                    close();
                  })
                }
              >
                {t("确认")}
              </Button>
            </Group>
          </Stack>
        </Modal>
      </div>
    </Drafts.Provider>
  );
}
function App() {
  const { t } = useLocale();
  const { data, error, refetch } = useQuery({
    queryKey: ["session"],
    queryFn: () => session(true),
  });
  if (error)
    return (
      <div className="center">
        <Button onClick={() => refetch()}>{t("重新连接")}</Button>
      </div>
    );
  if (!data)
    return (
      <div className="center">
        <Loader />
      </div>
    );
  return data.username ? (
    <Dashboard user={data.username} />
  ) : (
    <Login setup={!!data.required} />
  );
}
createRoot(document.getElementById("root")!).render(
  <MantineProvider theme={theme} forceColorScheme="dark">
    <QueryClientProvider client={queries}>
      <LanguageProvider>
        <App />
      </LanguageProvider>
    </QueryClientProvider>
  </MantineProvider>,
);
