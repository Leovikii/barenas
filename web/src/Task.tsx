import {
  IconX,
  IconClock,
  IconAlertCircle,
  IconPlayerPlay,
} from "@tabler/icons-react";
import {
  Progress,
  ActionIcon,
  Badge,
  ScrollArea,
  Divider,
  VisuallyHidden,
  Button,
  Group,
  Popover,
  Stack,
  Text,
  Loader,
} from "@mantine/core";
import { useEffect, useState, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { size } from "./size";
import { call, queries, Failure } from "./api";
import { notify } from "./feedback";
import type { Navigate } from "./main";
import { useLocale } from "./locale";
import type { Target } from "./spaces";

type Task = {
  Started: number;
  Waiting?: boolean;
  Unconfirmed?: boolean;
  Canceled?: boolean;
  Canceling?: boolean;
  Delayed?: boolean;
  Action?: string;
  Blocks?: Failure["blocks"];
  ID: number;
  Rate?: number;
  Kind: string;
  Target: string;
  Stage: string;
  Running: boolean;
  Error: string;
  Index: number;
  Total: number;
  Skipped: number;
  Changed: number;
  Partial: number;
};
export type Recovery = {
  Template: string;
  Disk: string;
  Cache: string;
  Subpath: string;
  Revision: string;
  targets: Target[];
  blocks: Failure["blocks"];
  error: string;
  repair?: string;
};
function result({ Changed: c, Skipped: s, Partial: p }: Task) {
  const lang = document.documentElement.lang;
  const en = lang === "en";
  const items = (n: number) =>
    n.toLocaleString(lang) + (n === 1 ? " item" : " items");
  if (!s && !c)
    return en ? "Permissions already meet the requirements" : "权限已符合要求";
  const parts: string[] = [];
  if (c)
    parts.push(
      en
        ? "Updated permissions for " + items(c)
        : "已修改 " + c.toLocaleString(lang) + " 项权限",
    );
  else if (!p) parts.push(en ? "No permissions changed" : "未修改权限");
  if (s)
    parts.push(
      en
        ? (parts.length ? "skipped " : "Skipped ") + items(s)
        : "跳过 " + s.toLocaleString(lang) + " 项",
    );
  if (p)
    parts.push(
      en
        ? "group changed but mode failed for " + items(p)
        : "其中 " + p.toLocaleString(lang) + " 项仅修改了属组",
    );
  return parts.join(en ? ", " : "，");
}
const key = ["tasks"];
type List = { Version: number; Tasks: Task[] };
const empty: Task[] = [];
export function useTasks() {
  return useQuery<List>({ queryKey: key, enabled: false }).data?.Tasks ?? empty;
}
export function useTask() {
  return useTasks().find((x) => x.Running);
}
let localID = 0;
export function startTask(Kind: string, Target = "") {
  const ID = --localID;
  queries.setQueryData<List>(key, (old) => ({
    Version: old?.Version ?? 0,
    Tasks: [
      ...(old?.Tasks ?? []),
      {
        ID,
        Kind,
        Target,
        Stage: "提交中",
        Running: true,
        Error: "",
        Index: 0,
        Total: 0,
        Skipped: 0,
        Changed: 0,
        Partial: 0,
        Started: Date.now(),
      },
    ],
  }));
  return (e: unknown) => taskFailure(e, ID);
}
export function taskFailure(e: unknown, ID?: number) {
  const text = e instanceof Failure ? e.message : "操作结果未知，请刷新后检查";
  queries.setQueryData<List>(key, (old) => {
    if (!old) return old;
    const tasks = old.Tasks.filter((t) =>
      ID === undefined ? t.Kind !== "update" : t.ID !== ID,
    );
    if (!old.Tasks.some((t) => t.Error === text)) notify(text, "red");
    return { ...old, Tasks: tasks };
  });
}
function valid(x: Task) {
  return (
    !!x &&
    (x.Action === undefined || typeof x.Action === "string") &&
    [x.Kind, x.Stage, x.Target, x.Error].every((v) => typeof v === "string") &&
    typeof x.Running === "boolean" &&
    [x.Unconfirmed, x.Waiting, x.Canceled, x.Canceling, x.Delayed].every(
      (v) => v === undefined || typeof v === "boolean",
    ) &&
    [x.ID, x.Started, x.Index, x.Total, x.Changed, x.Partial, x.Skipped].every(
      (v) => Number.isSafeInteger(v) && v >= 0,
    ) &&
    x.Partial <= x.Skipped &&
    (!transfer(x) || (Number.isFinite(x.Rate) && x.Index <= 100)) &&
    (!x.Blocks ||
      (Array.isArray(x.Blocks) &&
        x.Blocks.every((b) => typeof b?.path === "string")))
  );
}
function transfer(t: Task) {
  return t.Kind === "move" || t.Kind === "copy";
}
export function taskEvent(event: MessageEvent, initial = false) {
  let next: List;
  try {
    next = JSON.parse(event.data);
  } catch {
    return;
  }
  if (
    !Number.isSafeInteger(next?.Version) ||
    !Array.isArray(next.Tasks) ||
    !next.Tasks.every(valid)
  )
    return;
  const prev = queries.getQueryData<List>(key);
  if (!initial && prev && prev.Version > next.Version) return;
  const before = prev?.Tasks ?? [];
  const pending = before.filter((t) => t.ID < 0);
  for (const x of next.Tasks) {
    if (before.some((t) => t.ID === x.ID && !t.Running)) continue;
    const index = pending.findIndex(
      (t) => t.Kind === x.Kind && (!t.Target || x.Target === t.Target),
    );
    if (index >= 0) pending.splice(index, 1);
    if (x.Running || !prev?.Version) continue;
    if (!x.Error) {
      queries.removeQueries({ queryKey: ["deployment", x.ID] });
      queries.removeQueries({ queryKey: ["volume", x.ID] });
    }
    if (x.Kind === "components")
      void queries.invalidateQueries({ queryKey: ["components"] });
    if (transfer(x))
      void queries.invalidateQueries({ queryKey: ["storage", "files"] });
    if (x.Canceled)
      notify(x.Changed ? "任务已取消，已完成的项目不会回滚" : "已取消", "blue");
    else if (!x.Error)
      notify(
        x.Kind === "permissions"
          ? result(x)
          : x.Kind === "components"
            ? "已安装"
            : transfer(x)
              ? x.Skipped
                ? (document.documentElement.lang === "en"
                    ? "Transfer complete. Skipped "
                    : "传输完成，已跳过 ") + x.Skipped
                : "传输完成"
              : "已应用",
        x.Skipped ? "yellow" : "green",
      );
  }
  queries.setQueryData(key, {
    Version: next.Version,
    Tasks: [...next.Tasks, ...pending],
  });
}
function title(x: Task, msg: (s: string) => string) {
  const k = x.Kind;
  if (transfer(x)) return msg(k === "copy" ? "复制" : "移动");
  if (k === "docker")
    return msg(x.Action === "redeploy" ? "重新部署" : "部署") + " " + x.Target;
  if (k === "docker-service" || k === "samba")
    return x.Target + " " + msg(x.Action === "enable" ? "启动" : "停止");
  if (k === "volume")
    return msg(
      (
        {
          mount: "挂载",
          unmount: "卸载",
          create: "新建合并池",
          update: "编辑合并池",
          delete: "解除合并",
        } as Record<string, string>
      )[x.Action ?? ""] ?? "存储管理",
    );
  if (k === "format") return msg("格式化");
  if (k === "battery") return msg("UPS 电池短测");
  if (k === "ups")
    return msg(x.Action === "restore" ? "恢复监控" : "连接 USB UPS");
  if (k === "permissions") return msg("统一权限");
  if (k === "update") return msg("更新") + " " + x.Target;
  return msg("安装组件") + (x.Total ? " " + x.Index + "/" + x.Total : "");
}
function TaskRow({
  task: x,
  close,
  dismiss,
  navigate,
}: {
  task: Task;
  close: () => void;
  dismiss: () => void;
  navigate: Navigate;
}) {
  const { t, msg, locale } = useLocale();
  const [busy, setBusy] = useState(false);
  const recovery = useQuery<Recovery>({
    queryKey: ["deployment", x.ID],
    enabled: false,
  }).data;
  const name = title(x, msg);
  function restore(repair?: string) {
    close();
    dismiss();
    queries.setQueryData(["restore-deployment"], {
      ...recovery,
      blocks: x.Blocks ?? [],
      error: x.Error,
      repair,
    });
    navigate("docker");
  }
  async function cancel() {
    setBusy(true);
    try {
      await call(
        "files/cancel",
        "POST",
        { ID: x.ID, Waiting: !!x.Waiting },
        true,
      );
    } catch (e) {
      notify((e as Error).message, "red");
      setBusy(false);
    }
  }
  const unknown = x.Unconfirmed;
  const status = x.Error
    ? unknown
      ? t("结果未确认")
      : t("失败")
    : x.Waiting
      ? t("等待中")
      : x.Canceling || busy
        ? t("取消中")
        : x.ID < 0
          ? t("提交中")
          : transfer(x)
            ? x.Index + "%"
            : t("运行中");
  const stage =
    x.Kind === "update"
      ? msg(
          x.Stage === "install"
            ? "正在更新并重启服务…"
            : x.Stage === "verify"
              ? "校验 SHA-256"
              : "下载安装包",
        )
      : x.Kind === "components"
        ? msg(
            (
              {
                docker: "Docker",
                power: "电源管理",
                shares: "文件管理",
                storage: "存储管理",
                update: "正在更新软件包索引",
                verify: "验证安装",
              } as Record<string, string>
            )[x.Stage] ||
              x.Stage ||
              "组件正在安装",
          )
        : msg(x.Stage.replace(/^\w+ — /, ""));
  return (
    <Stack gap="xs">
      <Group justify="space-between" wrap="nowrap">
        <Text fw={600} size="sm">
          {name}
        </Text>
        <Group gap={4} wrap="nowrap">
          {x.Waiting ? (
            <Badge color="gray">{status}</Badge>
          ) : (
            <Text
              size="sm"
              c={x.Error ? "red" : "dimmed"}
              style={{
                whiteSpace: "nowrap",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {status}
            </Text>
          )}
          {x.Waiting && (
            <ActionIcon
              variant="subtle"
              color="gray"
              disabled={busy}
              aria-label={t("移出队列") + " " + name + " " + x.Target}
              onClick={cancel}
            >
              <IconX size={16} />
            </ActionIcon>
          )}
        </Group>
      </Group>
      {x.Target && !name.includes(x.Target) && (
        <Text size="sm" c="dimmed">
          {x.Target}
        </Text>
      )}
      {x.Kind === "permissions" && (
        <Text size="sm">
          {locale === "en"
            ? x.Index.toLocaleString(locale) + " items checked"
            : t("已检查") + " " + x.Index.toLocaleString(locale) + " 项"}
        </Text>
      )}
      {x.Error ? (
        <Text size="sm" c="red">
          {msg(x.Error)}
        </Text>
      ) : (
        !x.Waiting &&
        x.ID > 0 &&
        (transfer(x) ? (
          <>
            <Progress aria-label={name} value={x.Index} size="sm" />
            <Text size="sm" c="dimmed">
              {size(x.Rate ?? 0)}/s{" "}
              {x.Skipped ? t("已跳过") + " " + x.Skipped : ""}
            </Text>
            <Button
              color="red"
              variant="subtle"
              style={{ alignSelf: "start" }}
              disabled={busy || x.Canceling}
              onClick={cancel}
            >
              {t("取消任务")}
            </Button>
          </>
        ) : (
          stage && stage !== name && <Text size="sm">{stage}</Text>
        ))
      )}
      {x.Error && (
        <>
          {recovery && x.Kind === "docker" && (
            <>
              {x.Blocks?.map((b) =>
                recovery.targets.some(
                  (v) =>
                    v.source.startsWith("UUID=") &&
                    (b.path === v.path || b.path.startsWith(v.path + "/")),
                ) ? (
                  <Button
                    variant="light"
                    key={b.path}
                    onClick={() => restore(b.path)}
                  >
                    {t("统一权限")} {b.path}
                  </Button>
                ) : null,
              )}
              <Button variant="light" onClick={() => restore()}>
                {t("返回部署表单")}
              </Button>
            </>
          )}
          {(x.Kind === "battery" || x.Kind === "ups") && (
            <Button
              variant="light"
              onClick={() => {
                close();
                navigate("power", "ups");
                void queries.invalidateQueries({
                  queryKey: ["storage", "ups"],
                });
              }}
            >
              {t("重新检查")}
            </Button>
          )}
          {(x.Kind === "volume" || x.Kind === "format") && (
            <Button
              variant="light"
              onClick={() => {
                close();
                const plan = queries.getQueryData<{ pool?: unknown }>([
                  "volume",
                  x.ID,
                ]);
                const page = plan?.pool ? "merged" : "disks";
                if (x.Kind === "volume" && plan)
                  queries.setQueryData(["restore-volume", page], plan);
                navigate("storage", page);
                void queries.invalidateQueries({ queryKey: ["storage"] });
              }}
            >
              {t("存储管理")}
            </Button>
          )}
          <Group justify="end" gap="xs">
            <Button
              variant="default"
              onClick={() => {
                close();
                navigate("settings", "logs", "barenas");
              }}
            >
              {t("查看日志")}
            </Button>
            <Button variant="subtle" onClick={dismiss}>
              {t("关闭")}
            </Button>
          </Group>
        </>
      )}
    </Stack>
  );
}
export function TaskMenu({
  navigate,
  route,
}: {
  navigate: Navigate;
  route: string;
}) {
  const tasks = useTasks();
  const { t, msg } = useLocale();
  const [opened, open] = useState(false);
  const [dismissed, dismiss] = useState<number[]>([]);
  const trigger = useRef<HTMLButtonElement>(null);
  const [, tick] = useState(0);
  const now = Date.now();
  const delay = (x: Task) =>
    x.Delayed &&
    x.Running &&
    route ===
      (x.Kind === "samba"
        ? "shares/dirs"
        : ["create", "delete", "update"].includes(x.Action ?? "")
          ? "storage/merged"
          : "storage/disks")
      ? x.Started + 2000 - now
      : 0;
  const wait = Math.min(...tasks.map(delay).filter((n) => n > 0));
  useEffect(() => {
    if (!Number.isFinite(wait)) return;
    const id = setTimeout(() => tick((n) => n + 1), wait);
    return () => clearTimeout(id);
  }, [wait]);
  const active = tasks.filter((x) => x.Running && !x.Waiting && delay(x) <= 0);
  const waiting = tasks.filter((x) => x.Waiting);
  const failed = tasks.filter((x) => x.Error && !dismissed.includes(x.ID));
  const list = [...active, ...waiting, ...failed];
  const groups = [t("运行中"), t("等待中"), t("需处理")];
  const sets = [active, waiting, failed];
  const summary = sets
    .map((a, i) => (a.length ? groups[i] + " " + a.length : ""))
    .filter(Boolean)
    .join("　");
  const x = list[0];
  useEffect(() => open(false), [route, !!x]);
  useEffect(() => {
    if (!opened) return;
    const esc = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !document.querySelector('[role="dialog"][aria-modal="true"]')
      ) {
        open(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, [opened]);
  if (!x) return null;
  const single =
    (x.Kind === "permissions" && !x.Error
      ? t("已检查") + " " + x.Index.toLocaleString()
      : title(x, msg)) +
    (x.Waiting
      ? " " + t("等待中")
      : x.Canceling
        ? " " + t("取消中")
        : x.Error
          ? " " + (x.Unconfirmed ? t("结果未确认") : t("失败"))
          : transfer(x) && x.ID > 0
            ? " " + x.Index + "%"
            : "");
  const label = list.length === 1 ? single : summary;
  return (
    <>
      <VisuallyHidden role="status" aria-live="polite">
        {list
          .map(
            (y) =>
              (y.Kind === "components" ? t("安装组件") : title(y, msg)) +
              " " +
              msg(y.Error || y.Stage || (y.Waiting ? "等待中" : "运行中")),
          )
          .join(", ")}
      </VisuallyHidden>
      <Popover
        opened={opened}
        onDismiss={() => open(false)}
        trapFocus
        middlewares={{ flip: true, shift: { padding: 12 } }}
        width="min(320px, calc(100vw - 24px))"
        position="bottom-end"
        shadow="md"
      >
        <Popover.Target>
          <Button
            ref={trigger}
            className="top-control task-control"
            size="compact-sm"
            maw="min(48vw, 24rem)"
            color={failed.length ? "red" : undefined}
            variant="light"
            aria-label={label}
            aria-expanded={opened}
            onClick={() => open(!opened)}
            leftSection={active.length ? <Loader size={13} /> : undefined}
          >
            {list.length === 1 ? (
              label
            ) : (
              <>
                <Text component="span" visibleFrom="sm" inherit>
                  {label}
                </Text>
                <Group
                  component="span"
                  hiddenFrom="sm"
                  wrap="nowrap"
                  gap={6}
                  aria-hidden
                >
                  {[IconPlayerPlay, IconClock, IconAlertCircle].map(
                    (Icon, i) =>
                      sets[i].length > 0 ? (
                        <Group component="span" key={i} gap={2} wrap="nowrap">
                          <Icon size={14} />
                          {sets[i].length}
                        </Group>
                      ) : null,
                  )}
                </Group>
              </>
            )}
          </Button>
        </Popover.Target>
        <Popover.Dropdown>
          <ScrollArea.Autosize
            mah="min(75dvh, calc(100dvh - 110px))"
            scrollbars="y"
          >
            <Stack gap="md" style={{ overflowWrap: "anywhere" }}>
              <span
                tabIndex={-1}
                data-autofocus
                style={{ position: "absolute" }}
              />
              {list.map((y, i) => (
                <Stack gap="sm" key={y.ID}>
                  {i > 0 && <Divider />}
                  <TaskRow
                    task={y}
                    navigate={navigate}
                    close={() => open(false)}
                    dismiss={() => {
                      dismiss((prev) => [...prev, y.ID]);
                      queries.removeQueries({ queryKey: ["deployment", y.ID] });
                    }}
                  />
                </Stack>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        </Popover.Dropdown>
      </Popover>
    </>
  );
}
