import {
  Progress,
  Button,
  Group,
  Popover,
  Stack,
  Text,
  Loader,
} from "@mantine/core";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { size } from "./size";
import { call, queries, Failure } from "./api";
import { notify } from "./feedback";
import type { Navigate } from "./main";
import { useLocale } from "./locale";
import type { Target } from "./spaces";

type Task = {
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
const key = ["task"];
export function startTask(Kind: string, Target = "") {
  queries.setQueryData<Task>(key, {
    Kind,
    Target,
    ID: 0,
    Stage: "",
    Running: true,
    Error: "",
    Index: 0,
    Total: 0,
    Skipped: 0,
    Changed: 0,
    Partial: 0,
  });
  window.dispatchEvent(new Event("barenas:task"));
}
export function taskFailure(e: unknown) {
  const current = queries.getQueryData<Task>(key);
  if (!current || current.Error) return;
  queries.setQueryData<Task>(
    key,
    (prev) =>
      prev && {
        ...prev,
        Running: false,
        Error: e instanceof Failure ? e.message : "操作结果未知，请刷新后检查",
      },
  );
  window.dispatchEvent(new Event("barenas:task"));
}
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
export function taskEvent(event: MessageEvent) {
  let next: Task;
  try {
    next = JSON.parse(event.data);
  } catch {
    return;
  }
  if (
    ![next?.Kind, next?.Stage, next?.Target, next?.Error].every(
      (x) => typeof x === "string",
    ) ||
    typeof next.Running !== "boolean" ||
    ((next.Kind === "move" || next.Kind === "copy") &&
      (!Number.isFinite(next.Rate) || next.Index > 100)) ||
    next.Partial > next.Skipped ||
    ![
      next.ID,
      next.Index,
      next.Total,
      next.Changed,
      next.Partial,
      next.Skipped,
    ].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    return;
  const prev = queries.getQueryData<Task>(key);
  if (!next.Kind && prev?.Kind === "update" && prev.Running) return;
  if (next.Running && next.Kind === "docker" && next.ID !== prev?.ID)
    queries.setQueryData(["failed-deployment"], null);
  queries.setQueryData(key, next);
  if (
    !next.Running &&
    prev?.Running &&
    next.Kind &&
    prev.Kind === next.Kind &&
    (prev.ID === 0 || prev.ID === next.ID)
  ) {
    if (next.Kind === "move" || next.Kind === "copy") {
      void queries.invalidateQueries({ queryKey: ["storage", "files"] });
      if (!next.Error) {
        const en = document.documentElement.lang === "en";
        notify(
          next.Skipped
            ? (en ? "Transfer complete. Skipped " : "传输完成，已跳过 ") +
                next.Skipped
            : "传输完成",
          next.Skipped ? "yellow" : "green",
        );
        return;
      }
    }
    if (next.Error) window.dispatchEvent(new Event("barenas:task"));
    else
      notify(
        next.Kind === "permissions"
          ? result(next)
          : next.Kind === "components"
            ? "已安装"
            : "已应用",
        next.Skipped ? "yellow" : "green",
      );
    if (next.Kind === "components")
      void queries.invalidateQueries({ queryKey: ["components"] });
  }
}
export function useTask() {
  return useQuery<Task>({ queryKey: key, enabled: false }).data;
}
export function TaskMenu({
  navigate,
  route,
}: {
  navigate: Navigate;
  route: string;
}) {
  const task = useTask();
  const { t, msg, locale } = useLocale();
  const [opened, open] = useState(false);
  const [dismissed, dismiss] = useState(-1);
  const recovery = useQuery<Recovery>({
    queryKey: ["failed-deployment"],
    enabled: false,
  }).data;
  useEffect(() => {
    const show = () => {
      dismiss(-1);
      open(true);
    };
    window.addEventListener("barenas:task", show);
    return () => window.removeEventListener("barenas:task", show);
  }, []);
  useEffect(() => open(false), [route]);
  if (!task || (!task.Running && (!task.Error || dismissed === task.ID)))
    return null;
  const { Kind, Index, Total, Stage, Target } = task;
  const transferring = Kind === "move" || Kind === "copy";
  const title = transferring
    ? t(Kind === "move" ? "移动" : "复制") + " " + Index + "%"
    : Kind === "permissions"
      ? task.Error
        ? t("统一权限")
        : t("已检查") + " " + Index.toLocaleString(locale)
      : Kind === "docker"
        ? t("部署") + " " + Target
        : Kind === "update"
          ? t("更新") + " " + Target
          : t("安装组件") + (Total ? " " + Index + "/" + Total : "");
  const detail = transferring
    ? size(task.Rate ?? 0) +
      "/s" +
      (task.Skipped ? "  " + t("已跳过") + " " + task.Skipped : "")
    : Kind === "update"
      ? t(
          Stage === "install"
            ? "正在更新并重启服务…"
            : Stage === "verify"
              ? "校验 SHA-256"
              : "下载安装包",
        )
      : Kind === "components"
        ? msg(
            (
              {
                docker: "Docker",
                power: "电源管理",
                shares: "文件管理",
                storage: "存储管理",
                update: "正在更新软件包索引",
              } as Record<string, string>
            )[Stage] || "组件正在安装",
          )
        : Kind === "docker"
          ? msg(Stage || "部署中")
          : Target;
  function restore(repair?: string) {
    open(false);
    queries.setQueryData(["restore-deployment"], { ...recovery, repair });
    navigate("docker");
  }
  return (
    <Popover
      opened={opened}
      onDismiss={() => open(false)}
      width={320}
      position="bottom-end"
      shadow="md"
    >
      <Popover.Target>
        <Button
          className="top-control task-control"
          size="compact-sm"
          maw="min(48vw, 24rem)"
          color={task.Error ? "red" : undefined}
          variant="light"
          aria-expanded={opened}
          onClick={() => open(!opened)}
          leftSection={task.Running ? <Loader size={13} /> : undefined}
        >
          {title}
        </Button>
      </Popover.Target>
      <Popover.Dropdown mah="75dvh" style={{ overflowY: "auto" }}>
        <Stack gap="xs" style={{ overflowWrap: "anywhere" }} role="status">
          {transferring && task.Running && task.ID > 0 ? (
            <>
              <Group justify="space-between">
                <b>{t(Kind === "move" ? "移动" : "复制")}</b>
                <Text style={{ fontVariantNumeric: "tabular-nums" }}>
                  {Index}%
                </Text>
              </Group>
              <Progress aria-label={title} value={Index} size="sm" />
            </>
          ) : (
            <b>{Kind === "permissions" ? t("统一权限") : title}</b>
          )}
          {Kind === "permissions" && (
            <>
              <Text size="sm">{Target}</Text>
              {!task.Error && (
                <Text size="sm">
                  {locale === "en"
                    ? Index.toLocaleString(locale) +
                      (Index === 1 ? " item checked" : " items checked")
                    : title + " 项"}
                </Text>
              )}
            </>
          )}
          {(task.Error || Kind !== "permissions") && (
            <Text
              size="sm"
              c={task.Error ? "red" : transferring ? "dimmed" : undefined}
            >
              {task.Error ? msg(task.Error) : detail}
            </Text>
          )}
          {transferring && task.Running && (
            <Button
              color="red"
              variant="subtle"
              disabled={!task.ID}
              onClick={() =>
                void call("files/cancel", "POST", { ID: task.ID }, true).catch(
                  (e) => notify(e.message, "red"),
                )
              }
            >
              {t("取消任务")}
            </Button>
          )}
          {task.Error && (
            <>
              {Kind === "docker" && recovery?.Template === Target && (
                <>
                  {recovery.blocks.map((b) =>
                    recovery.targets.some(
                      (v) =>
                        v.source.startsWith("UUID=") &&
                        (b.path === v.path || b.path.startsWith(v.path + "/")),
                    ) ? (
                      <Button
                        key={b.path}
                        variant="default"
                        onClick={() => restore(b.path)}
                      >
                        {t("统一权限")} {b.path}
                      </Button>
                    ) : null,
                  )}
                  <Button variant="default" onClick={() => restore()}>
                    {t("返回部署表单")}
                  </Button>
                </>
              )}
              <Group justify="end">
                <Button
                  variant="default"
                  onClick={() => {
                    open(false);
                    navigate("settings", "logs", "barenas");
                  }}
                >
                  {t("查看日志")}
                </Button>
                <Button
                  onClick={() => {
                    dismiss(task.ID);
                    open(false);
                  }}
                >
                  {t("关闭")}
                </Button>
              </Group>
            </>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
