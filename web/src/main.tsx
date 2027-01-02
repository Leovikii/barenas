import { TaskMenu, taskEvent, useTasks } from "./Task";
import { useUpdate } from "./Update";
import {
  CardGrid,
  AppModal,
  Capacity,
  LoadingState,
  notify,
  Notice,
} from "./feedback";
import { Components, status } from "./Components";
import { type Services, usePools, useServices, memberPaths } from "./spaces";
import { useLocale, LanguagePicker, LanguageProvider } from "./locale";
import { requestLeave, Drafts, useWorkspace, useLeavePrompt } from "./draft";
import { memo, useCallback, lazy, Suspense } from "react";
import { size } from "./size";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  MantineProvider,
  Button,
  Select,
  Text,
  TextInput,
  PasswordInput,
  Paper,
  Alert,
  Stack,
  Group,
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
  IconMoon,
  IconKey,
  IconLogout,
  IconDevicesOff,
  IconListCheck,
  IconLayoutDashboard,
  IconSettings,
  IconServer,
  IconPower,
  IconBatteryCharging,
  IconBrandDocker,
  IconFolderShare,
  IconCpu,
  IconArrowRight,
  IconDeviceSdCard,
  IconDatabase,
  IconNetwork,
  IconRefresh,
  IconChevronDown,
  IconUser,
  IconArrowDown,
  IconArrowUp,
} from "@tabler/icons-react";
import "@mantine/core/styles/baseline.css";
import "@mantine/core/styles/default-css-variables.css";
import "@mantine/core/styles/global.css";
import "@mantine/core/styles/ScrollArea.css";
import "@mantine/core/styles/UnstyledButton.css";
import "@mantine/core/styles/VisuallyHidden.css";
import "@mantine/core/styles/Paper.css";
import "@mantine/core/styles/Overlay.css";
import "@mantine/core/styles/Popover.css";
import "@mantine/core/styles/Loader.css";
import "@mantine/core/styles/ActionIcon.css";
import "@mantine/core/styles/CloseButton.css";
import "@mantine/core/styles/Group.css";
import "@mantine/core/styles/ModalBase.css";
import "@mantine/core/styles/Input.css";
import "@mantine/core/styles/Alert.css";
import "@mantine/core/styles/Text.css";
import "@mantine/core/styles/Anchor.css";
import "@mantine/core/styles/Combobox.css";
import "@mantine/core/styles/InlineInput.css";
import "@mantine/core/styles/CheckboxCard.css";
import "@mantine/core/styles/CheckboxIndicator.css";
import "@mantine/core/styles/Checkbox.css";
import "@mantine/core/styles/Badge.css";
import "@mantine/core/styles/Breadcrumbs.css";
import "@mantine/core/styles/Button.css";
import "@mantine/core/styles/Center.css";
import "@mantine/core/styles/Chip.css";
import "@mantine/core/styles/Drawer.css";
import "@mantine/core/styles/Menu.css";
import "@mantine/core/styles/Modal.css";
import "@mantine/core/styles/Notification.css";
import "@mantine/core/styles/NumberInput.css";
import "@mantine/core/styles/PasswordInput.css";
import "@mantine/core/styles/Progress.css";
import "@mantine/core/styles/Tooltip.css";
import "@mantine/core/styles/SimpleGrid.css";
import "@mantine/core/styles/Stack.css";
import "@mantine/core/styles/Switch.css";
import "@mantine/core/styles/Table.css";
import "@mantine/core/styles/Tabs.css";
import "./style.css";
import { theme } from "./theme";
import {
  validPassword,
  call,
  queries,
  refreshStorage,
  syncStorage,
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
            if (
              setup &&
              (!validPassword(values.password) ||
                values.confirm !== values.password)
            )
              return;
            error("");
            try {
              const user = await call(setup ? "setup" : "session", "POST", {
                username: values.username,
                password: values.password,
              });
              if (setup) {
                saveChecklist({ visible: true, manual: false, checked: [] });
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
              description={
                setup
                  ? t("至少 8 位，仅限英文字母、数字和半角标点，不含空格")
                  : undefined
              }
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
                (!validPassword(form.values.password) ||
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
let checklist: { visible: boolean; manual: boolean; checked: string[] } = {
  visible: false,
  manual: false,
  checked: [],
};
try {
  const data = JSON.parse(localStorage.getItem(checklistKey) ?? "null");
  if (
    typeof data?.visible === "boolean" &&
    typeof data.manual === "boolean" &&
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
function serviceSource(unit: string) {
  if (/^(smbd|wsdd2)/.test(unit)) return "samba";
  if (/^(docker|containerd)/.test(unit)) return "docker";
  if (/^nut-/.test(unit)) return "ups";
  if (unit.startsWith("barenas-auto")) return "auto";
  if (unit.startsWith("barenas-ups")) return "ups";
  if (/^hd-idle/.test(unit)) return "idle";
  return unit.startsWith("barenas") ? "barenas" : "system";
}
export type Navigate = (
  page: Page,
  section?: string,
  source?: ReturnType<typeof serviceSource>,
) => void;

function ChecklistView({
  navigate,
  services,
  ready,
}: {
  navigate: Navigate;
  services?: Services;
  ready: boolean;
}) {
  const { t } = useLocale();
  const [{ visible, manual, checked }, set] = useState(checklist);
  function update(value: typeof checklist) {
    saveChecklist(value);
    set(value);
  }
  const { data, isSuccess, isFetching } = useQuery({
    queryKey: ["components"],
    queryFn: status,
    enabled: visible,
    staleTime: 0,
  });
  const installed = data?.Groups.some(
    (g) => g.ID !== "base" && g.Packages.every((p) => data.Installed[p]),
  );
  const rows = [
    ["settings", t("系统组件"), !!installed],
    ["storage", t("存储管理"), !!services?.Volumes.length],
    ["shares", t("文件共享"), !!services?.Samba],
    ["docker", "Docker", !!services?.Docker],
    ["power", t("电源管理"), !!services?.Power],
  ] as const;
  const nextStep = rows.find(
    ([key, , done]) => !(done || checked.includes(key)),
  )?.[0];
  useEffect(() => {
    if (
      visible &&
      !manual &&
      isSuccess &&
      !isFetching &&
      ready &&
      services &&
      !nextStep
    ) {
      update({ visible: false, manual: false, checked });
      notify("初始化已完成，可在系统设置的常规设置中重新显示引导", "green");
    }
  }, [
    visible,
    manual,
    isSuccess,
    isFetching,
    ready,
    services,
    nextStep,
    checked,
  ]);
  if (!visible) return null;
  return (
    <Paper className="checklist" mb="md">
      <div className="card-head">
        <b>
          <IconListCheck className="module-icon" />
          {t("初始化清单")}
        </b>
        <CloseButton
          aria-label={t("关闭引导")}
          onClick={() => {
            update({ visible: false, manual: false, checked });
            notify("可在系统设置的常规设置中重新显示引导", "blue");
          }}
        />
      </div>
      {rows.map(([key, label, done]) => (
        <Group key={key} gap="xs" my={4}>
          <Checkbox
            aria-label={label}
            checked={done || checked.includes(key)}
            disabled={done}
            onChange={(e) => {
              const next = e.currentTarget.checked
                ? [...checked, key]
                : checked.filter((k) => k !== key);
              update({ visible: true, manual, checked: next });
            }}
          />
          <Button
            variant={key === nextStep ? "light" : "subtle"}
            rightSection={<IconArrowRight size={15} />}
            onClick={() => navigate(key, key === "shares" ? "dirs" : undefined)}
          >
            {label}
          </Button>
        </Group>
      ))}
    </Paper>
  );
}
const Checklist = memo(ChecklistView),
  AppCards = memo(Apps),
  NetworkInterfaces = memo(Interfaces);
function Overview({ navigate }: { navigate: Navigate }) {
  const manage = useCallback(() => navigate("docker"), [navigate]);
  const { data: x } = useQuery<Snapshot>({
    queryKey: ["overview"],
    enabled: false,
  });
  const { t, locale } = useLocale();
  const {
    data: services,
    isSuccess: ready,
    isFetching: refreshing,
  } = useServices(true);
  const { data: pools = [] } = usePools();
  if (!x) return <LoadingState />;
  const members = memberPaths(pools.filter((p) => p.mounted));
  const volumes = services?.Volumes.filter((d) => !members.has(d.Path)) ?? [];
  const { cpuPercent: cpu, cpuTempC: temp, memory: m, network: n, root: d } = x;
  const ratio = (a: number, b: number) => (b ? (100 * a) / b : 0);
  const seconds = x.uptimeSeconds;
  return (
    <>
      <Checklist
        navigate={navigate}
        ready={ready && !refreshing}
        services={services}
      />
      {services && services.Failed.length > 0 && (
        <Button
          mb="sm"
          color="red"
          variant="light"
          rightSection={<IconArrowRight size={16} />}
          onClick={() =>
            navigate("settings", "logs", serviceSource(services.Failed[0]))
          }
        >
          {t("服务异常")} {services.Failed.join(t("、"))}
        </Button>
      )}
      <div className="meta">
        <b>{x.hostname}</b>
        <span>{x.os}</span>
        <span>
          {t("运行")} {Math.floor(seconds / 86400)} {t("天")}{" "}
          {Math.floor((seconds % 86400) / 3600)} {t("小时")}{" "}
          {Math.floor((seconds % 3600) / 60)} {t("分钟")}
        </span>
        {services?.UPS && (
          <Button
            ml="auto"
            size="xs"
            variant="light"
            color={services.UPS.includes("OB") ? "yellow" : "green"}
            leftSection={<IconBatteryCharging size={16} />}
            rightSection={<IconArrowRight size={16} />}
            onClick={() => navigate("power", "ups")}
          >
            UPS{" "}
            {services.UPS.includes("OB")
              ? t("电池供电")
              : services.UPS.split(" ").includes("OL")
                ? t("市电供电")
                : services.UPS}{" "}
            {services.Charge && services.Charge + "%"}
          </Button>
        )}
      </div>
      <div className="metrics">
        <Paper>
          <h3>
            <IconCpu />
            CPU
          </h3>
          <strong className="metric-value">
            {cpu === null ? "—" : cpu.toFixed(1)}
            {cpu !== null && <span>%</span>}
          </strong>
          <Progress aria-label="CPU" value={cpu ?? 0} />
          <small>
            {t("温度")} {temp == null ? "—" : temp + " °C"}
          </small>
        </Paper>
        <Paper>
          <h3>
            <IconDeviceSdCard />
            {t("内存")}
          </h3>
          <strong className="metric-value">
            {m ? ratio(m.usedBytes, m.totalBytes).toFixed(1) : "—"}
            {m && <span>%</span>}
          </strong>
          <Progress
            aria-label={t("内存")}
            color="blue"
            value={m ? ratio(m.usedBytes, m.totalBytes) : 0}
          />
          <small>{m && size(m.usedBytes) + " / " + size(m.totalBytes)}</small>
        </Paper>
        <Paper>
          <h3>
            <IconDatabase />
            {t("系统盘")}
          </h3>
          <strong className="metric-value">
            {d
              ? ratio(d.usedBytes, d.usedBytes + d.availableBytes).toFixed(1)
              : "—"}
            {d && <span>%</span>}
          </strong>
          {d && <Capacity {...d} />}
        </Paper>
      </div>
      <AppCards manage={manage} />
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
          <NetworkInterfaces />
        </Paper>
        {volumes.length > 0 && (
          <Paper>
            <h3>
              <IconDatabase />
              {t("挂载卷")}
            </h3>
            {volumes.map((d) => {
              const total = d.usedBytes + d.availableBytes;
              const percent = ratio(d.usedBytes, total);
              return (
                <div key={d.Path} className="volume-row">
                  <Group justify="space-between" gap="xs">
                    <Button
                      size="compact-sm"
                      variant="default"
                      rightSection={<IconArrowRight size={15} />}
                      onClick={() =>
                        navigate(
                          "storage",
                          pools.some((p) => p.target === d.Path)
                            ? "merged"
                            : "disks",
                        )
                      }
                    >
                      {d.Path}
                    </Button>
                    <small>
                      {t("已用")} {size(d.usedBytes)} ({Math.round(percent)}%)
                    </small>
                  </Group>
                  <Progress color="green" aria-label={d.Path} value={percent} />
                </div>
              );
            })}
          </Paper>
        )}
      </div>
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
import { Apps } from "./Apps";
const Docker = lazy(() => import("./Docker"));
import Interfaces from "./Interfaces";
const Browse = lazy(() => import("./Browse"));
const Shares = lazy(() => import("./Shares"));
const Storage = lazy(() => import("./Storage"));
const pages = {
  overview: ["总览", IconLayoutDashboard],
  storage: ["存储管理", IconServer],
  shares: ["文件管理", IconFolderShare],
  docker: ["Docker", IconBrandDocker],
  power: ["电源管理", IconPower],
  settings: ["系统设置", IconSettings],
} as const;
type Page = keyof typeof pages;
const sections: Partial<Record<Page, Record<string, string>>> = {
  storage: { disks: "物理磁盘", merged: "合并存储" },
  shares: { browse: "文件浏览", dirs: "文件共享" },
  power: { ups: "UPS", auto: "电源策略" },
  settings: { general: "常规设置", maintenance: "系统维护", logs: "系统日志" },
};
function currentRoute() {
  const hash = location.hash.slice(1);
  const [key, path] = hash.split("/");
  const section = hash === "power/wol" ? "auto" : path;
  const page = Object.hasOwn(pages, key) ? (key as Page) : "overview";
  const tabs = sections[page];
  const tab =
    tabs && (Object.hasOwn(tabs, section) ? section : Object.keys(tabs)[0]);
  return {
    page,
    tab,
    index: history.state?.index ?? 0,
    logSource: history.state?.source ?? "barenas",
  };
}
function observeTop(node: HTMLDivElement | null) {
  if (!node) return;
  const shell = node.parentElement!;
  const observer = new IntersectionObserver(
    ([entry]) => {
      shell.dataset.stuck = String(!entry.isIntersecting);
    },
    { threshold: 1 },
  );
  observer.observe(node);
  return () => observer.disconnect();
}
const systemActions = {
  suspend: [
    "睡眠",
    "连接和传输将暂停。请使用电源键或已启用的唤醒方式恢复。",
    "正在睡眠…",
  ],
  reboot: ["重启", "连接和传输将中断，系统重启后可重新连接。", "正在重启…"],
  poweroff: [
    "关机",
    "连接和传输将中断。请使用电源键或已启用的网络唤醒重新开机。",
    "正在关机…",
  ],
} as const;
function Timezone({
  disabled,
  perform,
}: {
  disabled: boolean;
  perform: (action: () => Promise<void>) => Promise<void>;
}) {
  const { t, msg } = useLocale();
  const { data, error, isFetching } = useQuery({
    queryKey: ["timezone"],
    staleTime: 0,
    queryFn: async () => {
      const x = await call("timezone");
      if (
        typeof x?.Zone !== "string" ||
        typeof x.Local !== "string" ||
        !Array.isArray(x.Zones) ||
        !x.Zones.every((v: unknown) => typeof v === "string") ||
        !x.Zones.includes(x.Zone)
      )
        throw new Error("无法读取系统时区");
      return x as { Zone: string; Local: string; Zones: string[] };
    },
  });
  return (
    <div className="setting-line zone">
      <div>
        <label htmlFor="timezone">{t("时区")}</label>
        <Text size="sm" c={error ? "red" : "dimmed"}>
          {error ? msg(error.message) : (data?.Local ?? t("加载中"))}
        </Text>
      </div>
      <Select
        id="timezone"
        searchable
        allowDeselect={false}
        nothingFoundMessage={t("无匹配时区")}
        data={data?.Zones ?? []}
        value={data?.Zone ?? null}
        disabled={disabled || !data || !!error || isFetching}
        onChange={(to) => {
          if (!to || !data || to === data.Zone) return;
          void perform(async () => {
            try {
              await call("timezone", "POST", { From: data.Zone, To: to });
              notify("时区已更新");
            } finally {
              await Promise.all([
                queries.invalidateQueries({ queryKey: ["timezone"] }),
                queries.invalidateQueries({ queryKey: ["storage", "power"] }),
              ]);
            }
          });
        }}
      />
    </div>
  );
}
function Dashboard({ user }: { user: string }) {
  const { t, msg } = useLocale();
  const [logRevision, refreshLogs] = useState(0);
  const [suspend, setSuspend] = useState(false);
  const [online, connect] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [{ page, tab, index, logSource }, show] = useState(currentRoute);
  const tasks = useTasks();
  const running = tasks.some((x) => x.Running);
  const writable = online;
  const [busy, saving] = useState(false),
    [err, error] = useState(""),
    [dialog, open] = useState("");
  const system = Object.hasOwn(systemActions, dialog)
    ? systemActions[dialog as keyof typeof systemActions]
    : undefined;
  const pass = useForm({ initialValues: { current: "", password: "" } });
  const { data: version } = useQuery<Snapshot, Error, string>({
    select: (s) => s.version,
    queryKey: ["overview"],
    enabled: false,
  });
  const update = useUpdate(version, online);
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
    history.replaceState({ index, source: logSource }, "");
    function restore() {
      const next = currentRoute(),
        destination = location.href;
      if (
        next.index === index &&
        next.page === page &&
        next.tab === tab &&
        next.logSource === logSource
      )
        return;
      if (
        !requestLeave(() => {
          if (next.index !== index) history.go(next.index - index);
          else {
            history.pushState(
              { index: index + 1, source: next.logSource },
              "",
              destination,
            );
            show(currentRoute());
          }
        })
      ) {
        if (next.index !== index) history.go(index - next.index);
        else history.replaceState({ index, source: logSource }, "", routeURL);
        return;
      }
      close();
      setDrawer(false);
      show(next);
    }
    const routeURL = location.href;
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [index, page, tab, logSource]);
  useEffect(() => {
    let closed = false;
    const events = new EventSource("/api/v1/events");
    events.addEventListener(
      "update.changed",
      () => void queries.invalidateQueries({ queryKey: ["update"] }),
    );
    events.addEventListener("storage.updated", syncStorage);
    events.addEventListener("system.suspend", (e) =>
      setSuspend(e.data === "true"),
    );
    let initial = true;
    events.addEventListener("task.progress", (e: MessageEvent) => {
      taskEvent(e, initial);
      initial = false;
    });
    events.onopen = () => {
      initial = true;
      void queries.invalidateQueries({ queryKey: ["update"] });
      void queries.invalidateQueries({ queryKey: ["components"] });
      void syncStorage();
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
          old &&
          old.version === v.version &&
          Date.parse(old.sampledAt) > Date.parse(v.sampledAt)
            ? old
            : v,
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
  function navigate(
    to: Page,
    section?: string,
    source: ReturnType<typeof serviceSource> = "barenas",
  ) {
    setDrawer(false);
    section ??= Object.keys(sections[to] ?? {})[0];
    if (page === to && tab === section) return;
    error("");
    history.pushState(
      { index: index + 1, source },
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
          const [label, Icon] = pages[key];
          return (
            <button
              key={key}
              data-update={key === "settings" && !!update.available}
              data-dirty={marked(key)}
              aria-current={page === key ? "page" : undefined}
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
          );
        })}
      </div>
      <small>{version}</small>
    </nav>
  );
  return (
    <Drafts.Provider value={memory}>
      <div className="shell">
        <div className="top-marker" ref={observeTop} aria-hidden="true" />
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
          <Group ml="auto" gap="xs" wrap="nowrap">
            {!online && (
              <div className="offline" role="status">
                {t("○ 连接中")}
              </div>
            )}
            <TaskMenu navigate={navigate} route={page + "/" + tab} />
            <Menu width={168} position="bottom-end">
              <Menu.Target>
                <Button
                  variant="subtle"
                  aria-label={t("系统电源")}
                  className="system-power top-control"
                  disabled={!writable || running || busy}
                >
                  <IconPower size={18} />
                  <span>{t("电源")}</span>
                  <IconChevronDown size={15} />
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item
                  leftSection={<IconMoon size={16} />}
                  disabled={!suspend || !online}
                  onClick={() => open("suspend")}
                >
                  {t("睡眠")}
                  {!suspend && " (" + t("此设备不支持睡眠") + ")"}
                </Menu.Item>
                <Menu.Item
                  leftSection={<IconRefresh size={16} />}
                  disabled={!online}
                  onClick={() => open("reboot")}
                >
                  {t("重启")}
                </Menu.Item>
                <Menu.Divider />
                <Menu.Item
                  leftSection={<IconPower size={16} />}
                  color="red"
                  disabled={!online}
                  onClick={() => open("poweroff")}
                >
                  {t("关机")}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
          <Menu width={180} position="bottom-end">
            <Menu.Target>
              <button aria-label={user} className="user top-control">
                <IconUser size={17} />
                <span>{user}</span>
                <IconChevronDown size={15} />
              </button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<IconKey size={16} />}
                onClick={() => open("修改密码")}
              >
                {t("修改密码")}
              </Menu.Item>
              <Menu.Item
                leftSection={<IconDevicesOff size={16} />}
                onClick={() => open("退出所有设备")}
              >
                {t("退出所有设备")}
              </Menu.Item>
              <Menu.Item
                leftSection={<IconLogout size={16} />}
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
            <Tabs
              key={page}
              value={tab ?? null}
              onChange={(v) => {
                if (v) navigate(page, v);
              }}
              keepMounted={false}
              activateTabWithKeyboard={false}
            >
              <div className="page-heading">
                <div className="page-width">
                  <Group className="page-toolbar" gap="xs">
                    <h1>{msg(title)}</h1>
                    <div id="service-status" />
                    <ActionIcon
                      aria-label={t("刷新")}
                      loading={
                        busy ||
                        (page === "settings" && tab === "logs" && logsLoading)
                      }
                      variant="subtle"
                      onClick={() =>
                        perform(async () => {
                          if (page === "settings" && tab === "logs") {
                            refreshLogs((v) => v + 1);
                            return;
                          }
                          if (page === "settings" && tab === "general")
                            void queries.invalidateQueries({
                              queryKey: ["timezone"],
                            });
                          if (page === "settings")
                            await queries.invalidateQueries({
                              queryKey: [
                                tab === "general"
                                  ? "components"
                                  : "maintenance",
                              ],
                            });
                          if (page !== "settings" && page !== "overview") {
                            await queries.invalidateQueries({
                              queryKey: ["storage"],
                            });
                            return;
                          }
                          if (page === "overview") {
                            await Promise.all([
                              refreshStorage(),
                              queries.invalidateQueries({
                                queryKey: ["interfaces"],
                              }),
                            ]);
                            if (checklist.visible)
                              await queries.invalidateQueries({
                                queryKey: ["components"],
                              });
                          }
                          const v = snapshot(
                            await call("overview", "GET", undefined, true),
                          );
                          queries.setQueryData<Snapshot>(["overview"], (old) =>
                            old &&
                            Date.parse(old.sampledAt) > Date.parse(v.sampledAt)
                              ? old
                              : v,
                          );
                        })
                      }
                    >
                      <IconRefresh size={20} />
                    </ActionIcon>
                  </Group>
                  {tabs.length > 0 && (
                    <Tabs.List
                      className="sections"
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
                          {msg(label)}
                        </Tabs.Tab>
                      ))}
                    </Tabs.List>
                  )}
                </div>
              </div>
              <div className="page-width">
                {err && !dialog && <Alert color="red">{msg(err)}</Alert>}
                {!online && version && (
                  <Alert color="yellow">{t("连接中，显示上次采样")}</Alert>
                )}

                {!version ? (
                  <LoadingState />
                ) : page === "settings" && tab === "logs" ? (
                  <Suspense fallback={<LoadingState />}>
                    <Tabs.Panel value="logs">
                      <Logs
                        loading={setLogsLoading}
                        revision={logRevision}
                        initialSource={logSource}
                      />
                    </Tabs.Panel>
                  </Suspense>
                ) : page === "power" ? (
                  <Suspense fallback={<LoadingState />}>
                    {tab === "ups" ? (
                      <Tabs.Panel value="ups">
                        <UPS online={writable} />
                      </Tabs.Panel>
                    ) : (
                      <Power online={writable} />
                    )}
                  </Suspense>
                ) : page === "docker" ? (
                  <Suspense fallback={<LoadingState />}>
                    <Docker navigate={navigate} online={writable} />
                  </Suspense>
                ) : page === "shares" ? (
                  <Suspense fallback={<LoadingState />}>
                    <Tabs.Panel value={tab!}>
                      {tab === "browse" ? (
                        <Browse online={writable} />
                      ) : (
                        <Shares navigate={navigate} online={writable} />
                      )}
                    </Tabs.Panel>
                  </Suspense>
                ) : page === "storage" ? (
                  <Suspense fallback={<LoadingState />}>
                    <Storage
                      key={tab}
                      navigate={navigate}
                      page={tab === "merged" ? "merged" : "disks"}
                      online={writable}
                    />
                  </Suspense>
                ) : page === "settings" ? (
                  <>
                    <Tabs.Panel value="general" className="general">
                      <CardGrid>
                        <Stack gap="md">
                          <Paper>
                            <b>
                              <IconSettings className="module-icon" />
                              {t("常规设置")}
                            </b>
                            <LanguagePicker settings />
                            {tab === "general" && (
                              <Timezone
                                disabled={
                                  !writable ||
                                  busy ||
                                  tasks.some(
                                    (x) => x.Running && x.Kind === "docker",
                                  )
                                }
                                perform={perform}
                              />
                            )}
                            <div className="setting-line">
                              <span>{t("初始化引导")}</span>
                              <Button
                                variant="default"
                                onClick={() => {
                                  saveChecklist({
                                    ...checklist,
                                    visible: true,
                                    manual: true,
                                  });
                                  navigate("overview");
                                }}
                              >
                                {t("重新显示引导")}
                              </Button>
                            </div>
                          </Paper>
                          {update.card}
                        </Stack>
                        {tab === "general" && <Components online={writable} />}
                      </CardGrid>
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
              </div>
            </Tabs>
            <div id="policy-actions" className="page-width" />
          </div>
        </main>
        <AppModal
          size="sm"
          opened={!!dialog}
          onClose={() => {
            if (!busy) close();
          }}
          title={system ? t(system[0]) : msg(dialog)}
        >
          {prompt}
          {dialog === "修改密码" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && online && validPassword(pass.values.password))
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
                      k === "password"
                        ? t("至少 8 位，仅限英文字母、数字和半角标点，不含空格")
                        : undefined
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
                      !validPassword(pass.values.password)
                    }
                  >
                    {t("保存")}
                  </Button>
                </Group>
              </Stack>
            </form>
          ) : (
            <Stack>
              {system ? t(system[1]) : t("所有浏览器都将退出登录。")}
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
                  color={dialog === "poweroff" ? "red" : undefined}
                  disabled={!writable || running}
                  loading={busy}
                  onClick={() =>
                    perform(async () => {
                      if (system) {
                        await call(
                          "system/power",
                          "POST",
                          { Action: dialog },
                          true,
                        );
                        notify(system[2], "blue");
                        close();
                        return;
                      }
                      await call("sessions", "DELETE");
                      expire();
                      close();
                    })
                  }
                >
                  {system ? t(system[0]) : t("确认")}
                </Button>
              </Group>
            </Stack>
          )}
        </AppModal>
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
