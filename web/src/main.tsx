import { Capacity, LoadingState, notify, Notice } from "./feedback";
import { Components, status } from "./Components";
import { usePools, useServices, memberPaths } from "./spaces";
import { useLocale, LanguagePicker, LanguageProvider } from "./locale";
import { Drafts, useWorkspace, useLeavePrompt } from "./draft";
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
  Badge,
  Checkbox,
  CloseButton,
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
    initialValues: { username: "", password: "", confirm: "" },
  });
  const [err, error] = useState("");
  return (
    <main className="center">
      <Paper className="auth" p="xl">
        <Group justify="space-between" gap={4} wrap="nowrap">
          <Brand />
          <LanguagePicker />
        </Group>
        <h1>{setup ? t("创建管理员") : t("登录")}</h1>
        <form
          onSubmit={form.onSubmit(async (values) => {
            if (setup && values.confirm !== values.password) return;
            error("");
            try {
              const user = await call(setup ? "setup" : "session", "POST", {
                username: values.username,
                password: values.password,
              });
              if (setup) {
                saveChecklist({ visible: true, checked: [] });
                history.replaceState({ index: 0 }, "", "#overview");
              }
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
              description={setup ? t("至少 8 字节") : undefined}
              autoComplete={setup ? "new-password" : "current-password"}
              required
              {...form.getInputProps("password")}
            />
            {setup && (
              <PasswordInput
                required
                label={t("确认密码")}
                autoComplete="new-password"
                visibilityToggleButtonProps={{
                  "aria-label": t("显示或隐藏密码"),
                }}
                {...form.getInputProps("confirm")}
                error={
                  form.values.confirm &&
                  form.values.confirm !== form.values.password
                    ? t("两次密码不一致")
                    : undefined
                }
              />
            )}
            {err && <Alert color="red">{msg(err)}</Alert>}
            <Button
              type="submit"
              disabled={
                setup &&
                (new TextEncoder().encode(form.values.password).length < 8 ||
                  form.values.password !== form.values.confirm)
              }
              loading={form.submitting}
            >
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

const checklistKey = "barenas.setupChecklist";
let checklist: { visible: boolean; checked: string[] } = {
  visible: false,
  checked: [],
};
try {
  const data = JSON.parse(localStorage.getItem(checklistKey) ?? "null");
  if (
    typeof data?.visible === "boolean" &&
    Array.isArray(data.checked) &&
    data.checked.every((v: unknown) => typeof v === "string")
  )
    checklist = data;
} catch {
  /* Use tab memory. */
}
function saveChecklist(value: typeof checklist) {
  checklist = value;
  try {
    localStorage.setItem(checklistKey, JSON.stringify(value));
  } catch {
    /* Use tab memory. */
  }
}
type Navigate = (page: Page, section?: string) => void;
function Checklist({
  navigate,
  mounted,
}: {
  navigate: Navigate;
  mounted: boolean;
}) {
  const { t } = useLocale();
  const [{ visible, checked }, set] = useState(checklist);
  function update(value: typeof checklist) {
    saveChecklist(value);
    set(value);
  }
  const { data } = useQuery({
    queryKey: ["components"],
    queryFn: status,
    enabled: visible,
  });
  if (!visible) return null;
  const installed = data?.Groups.some(
    (g) => g.ID !== "base" && g.Packages.every((p) => data.Installed[p]),
  );
  const rows = [
    ["settings", t("系统组件"), !!installed],
    ["spaces", t("存储空间"), mounted],
    ["shares", t("文件共享")],
    ["docker", "Docker"],
    ["power", t("电源与 UPS")],
  ] as const;
  return (
    <Paper mb="md">
      <div className="card-head">
        <b>{t("初始化清单")}</b>
        <CloseButton
          aria-label={t("关闭引导")}
          onClick={() => {
            update({ visible: false, checked });
            notify("可在系统设置的常规设置中重新显示引导");
          }}
        />
      </div>
      {rows.map(([key, label, done]) => (
        <Group key={key} gap="xs" my={4}>
          <Checkbox
            aria-label={label}
            checked={done ?? checked.includes(key)}
            disabled={done !== undefined}
            onChange={(e) => {
              const next = e.currentTarget.checked
                ? [...checked, key]
                : checked.filter((k) => k !== key);
              update({ visible: true, checked: next });
            }}
          />
          <Button
            variant="subtle"
            onClick={() =>
              navigate(key, key === "docker" ? "presets" : undefined)
            }
          >
            {label}
          </Button>
          {key === "spaces" && (
            <Button
              ml="auto"
              variant="subtle"
              onClick={() => navigate("storage")}
            >
              {t("磁盘管理")}
            </Button>
          )}
          {key === "power" && (
            <Button ml="auto" variant="subtle" onClick={() => navigate("ups")}>
              UPS
            </Button>
          )}
        </Group>
      ))}
    </Paper>
  );
}
function Overview({ navigate }: { navigate: Navigate }) {
  const { data: x } = useQuery<Snapshot>({
    queryKey: ["overview"],
    enabled: false,
  });
  const { t, msg, locale } = useLocale();
  const { data: services } = useServices(true);
  const { data: pools = [] } = usePools();
  if (!x) return <LoadingState />;
  const members = memberPaths(pools.filter((p) => p.mounted));
  const volumes = services?.Volumes.filter((d) => !members.has(d.Path)) ?? [];
  const { cpuPercent: cpu, cpuTempC: temp, memory: m, network: n, root: d } = x;
  const ratio = (a: number, b: number) => (b ? (100 * a) / b : 0);
  const seconds = x.uptimeSeconds;
  return (
    <>
      <Checklist navigate={navigate} mounted={!!services?.Volumes.length} />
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
          <strong className="metric-value">
            {cpu === null ? "—" : cpu.toFixed(1) + "%"}
          </strong>
          <Progress value={cpu ?? 0} />
        </Paper>
        <Paper>
          <h3>
            <IconDeviceSdCard />
            {t("内存")}
          </h3>
          <strong className="metric-value">
            {m ? ratio(m.usedBytes, m.totalBytes).toFixed(1) + "%" : "—"}
          </strong>
          <Progress
            color="blue"
            value={m ? ratio(m.usedBytes, m.totalBytes) : 0}
          />
          <small>{m && size(m.usedBytes) + " / " + size(m.totalBytes)}</small>
        </Paper>
        <Paper>
          <h3>
            <IconTemperature />
            {t("CPU 温度")}
          </h3>
          <strong className="metric-value">
            {temp === null ? "—" : temp + " °C"}
          </strong>
          <small>{temp === null && msg(x.unavailable?.cpuTempC ?? "")}</small>
        </Paper>
      </div>
      <div className="details">
        <Paper>
          <h3>
            <IconNetwork />
            {t("网络")}
          </h3>
          <div className="kv-row">
            <span>
              <IconArrowDown />
              {t("接收")}
            </span>
            <b>{n ? size(n.rxBytesPerSecond) + "/s" : "—"}</b>
          </div>
          <div className="kv-row">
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
              <div className="kv-row">
                <span>{t("可用")}</span>
                <b>{size(d.availableBytes)}</b>
              </div>
              <Capacity {...d} />
            </>
          ) : (
            "—"
          )}
        </Paper>
      </div>
      {services && (
        <>
          {volumes.length > 0 && (
            <Paper mt="md">
              <h3>
                <IconDatabase />
                {t("挂载卷")}
              </h3>
              {volumes.map((d) => (
                <div key={d.Path} className="volume-row">
                  <Button
                    size="compact-sm"
                    variant="subtle"
                    onClick={() => navigate("spaces")}
                  >
                    {d.Path}
                  </Button>
                  <Capacity {...d} />
                </div>
              ))}
            </Paper>
          )}
          <div className="summaries">
            {services.Standby > 0 && (
              <Paper
                component="button"
                onClick={() => navigate("storage", "smart")}
              >
                <IconServer />
                {t("上次检测休眠")}{" "}
                <Badge color="blue">
                  {services.Standby}
                  {t(" 块")}
                </Badge>
              </Paper>
            )}
            {services.UPS && (
              <Paper component="button" onClick={() => navigate("ups")}>
                <IconBatteryCharging />
                UPS{" "}
                <Badge
                  color={
                    services.UPS.split(" ").includes("OB") ? "yellow" : "green"
                  }
                >
                  {services.UPS.split(" ").includes("OB")
                    ? t("电池供电")
                    : services.UPS}{" "}
                  {services.Charge && services.Charge + "%"}
                </Badge>
              </Paper>
            )}
            {services.Failed.length > 0 && (
              <Paper component="button" onClick={() => navigate("logs")}>
                <Badge color="red">{t("服务异常")}</Badge>
                {services.Failed.slice(0, 3).join(t("、"))}
              </Paper>
            )}
          </div>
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
  power: { idle: "硬盘休眠", auto: "定时开关机", wol: "网络唤醒" },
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
    idleLogs: page === "logs" && section === "idle",
  };
}
function Dashboard({ user }: { user: string }) {
  const { t, msg, locale } = useLocale();
  const [logRevision, refreshLogs] = useState(0);
  const [online, connect] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [{ page, tab, index, idleLogs }, show] = useState(currentRoute);
  const [dockerStage, setDockerStage] = useState("");
  const [busy, saving] = useState(false),
    [err, error] = useState(""),
    [dialog, open] = useState("");
  const pass = useForm({ initialValues: { current: "", password: "" } });
  const { data: version } = useQuery<Snapshot, Error, string>({
    select: (s) => s.version,
    queryKey: ["overview"],
    enabled: false,
  });
  const { memory, marked } = useWorkspace();

  const prompt = useLeavePrompt(pass.isDirty() && !busy, close);
  const [logsLoading, setLogsLoading] = useState(false);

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
      const next = currentRoute(),
        destination = location.href;
      if (
        next.index === index &&
        next.page === page &&
        next.tab === tab &&
        next.idleLogs === idleLogs
      )
        return;
      if (
        !window.dispatchEvent(
          new CustomEvent("barenas:leave", {
            cancelable: true,
            detail: () => {
              if (next.index !== index) history.go(next.index - index);
              else {
                history.pushState({ index: index + 1 }, "", destination);
                show(currentRoute());
              }
            },
          }),
        )
      ) {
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
  }, [index, page, tab, idleLogs]);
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
    // Notify the mounted session observer before clearing its cache entry.
    queries.setQueryData(["session"], u);
    queries.clear();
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
    if (
      page === to &&
      (to === "logs"
        ? idleLogs === (section === "idle")
        : !section || section === tab)
    )
      return;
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
      <small>{version}</small>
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
              <Menu.Item onClick={() => open("修改密码")}>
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
                loading={busy || (page === "logs" && logsLoading)}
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
                    if (page === "overview") {
                      await refreshStorage();
                      if (checklist.visible)
                        await queries.invalidateQueries({
                          queryKey: ["components"],
                        });
                    }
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
            {!online && version && (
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
              {!version ? (
                <LoadingState />
              ) : page === "logs" ? (
                <Suspense fallback={<LoadingState />}>
                  <Logs
                    loading={setLogsLoading}
                    revision={logRevision}
                    initialSource={idleLogs ? "idle" : "barenas"}
                  />
                </Suspense>
              ) : page === "power" ? (
                <Suspense fallback={<LoadingState />}>
                  <Power
                    online={online}
                    viewLogs={() => navigate("logs", "idle")}
                  />
                </Suspense>
              ) : page === "ups" ? (
                <Suspense fallback={<LoadingState />}>
                  <UPS online={online} />
                </Suspense>
              ) : page === "docker" ? (
                <Suspense fallback={<LoadingState />}>
                  <Docker
                    presets={tab === "presets"}
                    online={online}
                    stage={dockerStage}
                  />
                </Suspense>
              ) : page === "shares" ? (
                <Suspense fallback={<LoadingState />}>
                  <Shares online={online} />
                </Suspense>
              ) : page === "storage" || page === "spaces" ? (
                <Suspense fallback={<LoadingState />}>
                  <Storage page={page} online={online} />
                </Suspense>
              ) : page === "settings" ? (
                <>
                  <Tabs.Panel value="general">
                    <Paper>
                      <LanguagePicker />
                      <div className="kv-row">
                        <span>{t("版本")}</span>
                        {version}
                      </div>
                    </Paper>
                    <Paper mt="md">
                      <div className="kv-row">
                        <b>{t("初始化引导")}</b>
                        <Button
                          variant="default"
                          onClick={() => {
                            saveChecklist({ ...checklist, visible: true });
                            navigate("overview");
                          }}
                        >
                          {t("重新显示引导")}
                        </Button>
                      </div>
                    </Paper>
                    {tab === "general" && <Components online={online} />}
                  </Tabs.Panel>
                  <Tabs.Panel value="maintenance">
                    <Suspense fallback={<LoadingState />}>
                      <Maintenance />
                    </Suspense>
                  </Tabs.Panel>
                </>
              ) : (
                <Overview navigate={navigate} />
              )}
            </Tabs>
            <div id="policy-actions" />
          </div>
        </main>
        <Modal
          closeButtonProps={{ "aria-label": t("关闭窗口") }}
          opened={!!dialog}
          onClose={() => {
            if (!busy) close();
          }}
          title={msg(dialog)}
        >
          {prompt}
          {dialog === "修改密码" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && online)
                  void perform(async () => {
                    await call("password", "PUT", pass.getValues());
                    expire();
                    close();
                  });
              }}
            >
              <Stack>
                {(["current", "password"] as const).map((k) => (
                  <PasswordInput
                    key={k}
                    id={k === "current" ? "current-password" : undefined}
                    autoComplete={
                      k === "current" ? "current-password" : "new-password"
                    }
                    label={k === "current" ? t("当前密码") : t("新密码")}
                    description={
                      k === "password" ? t("至少 8 字节") : undefined
                    }
                    visibilityToggleButtonProps={{
                      "aria-label": t("显示或隐藏密码"),
                    }}
                    required
                    {...pass.getInputProps(k)}
                  />
                ))}
                {t("所有浏览器都将退出登录。")}
                {err && <Alert color="red">{msg(err)}</Alert>}
                <Group justify="end">
                  <Button variant="default" disabled={busy} onClick={close}>
                    {t("取消")}
                  </Button>
                  <Button
                    type="submit"
                    loading={busy}
                    disabled={
                      !online ||
                      !pass.values.current ||
                      new TextEncoder().encode(pass.values.password).length < 8
                    }
                  >
                    {t("保存")}
                  </Button>
                </Group>
              </Stack>
            </form>
          ) : (
            <Stack>
              {t("所有浏览器都将退出登录。")}
              {err && <Alert color="red">{msg(err)}</Alert>}
              <Group justify="flex-end">
                <Button
                  variant="default"
                  data-autofocus
                  autoFocus
                  disabled={busy}
                  onClick={() => close()}
                >
                  {t("取消")}
                </Button>
                <Button
                  disabled={!online}
                  loading={busy}
                  onClick={() =>
                    perform(async () => {
                      await call("sessions", "DELETE");
                      expire();
                      close();
                    })
                  }
                >
                  {t("确认")}
                </Button>
              </Group>
            </Stack>
          )}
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
        <LoadingState />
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
        <Notice />
      </LanguageProvider>
    </QueryClientProvider>
  </MantineProvider>,
);
