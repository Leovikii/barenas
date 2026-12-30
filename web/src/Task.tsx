import { Button, Group, Popover, Stack, Text, Loader } from "@mantine/core";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { queries, Failure } from "./api";
import { notify } from "./feedback";
import type { Navigate } from "./main";
import { useLocale } from "./locale";
import type { Target } from "./spaces";

type Task = {
  ID: number;
  Kind: string;
  Target: string;
  Stage: string;
  Running: boolean;
  Error: string;
  Index: number;
  Total: number;
  Skipped: number;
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
    ![next.ID, next.Index, next.Total, next.Skipped].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  )
    return;
  const prev = queries.getQueryData<Task>(key);
  if (!next.Kind && prev?.Kind === "update" && prev.Running) return;
  if (next.Running && next.Kind === "docker" && next.ID !== prev?.ID)
    queries.setQueryData(["failed-deployment"], null);
  queries.setQueryData(key, next);
  if (!next.Running && prev?.Running && next.Kind) {
    if (next.Error) window.dispatchEvent(new Event("barenas:task"));
    else
      notify(
        next.Skipped
          ? "统一权限完成，部分项目已跳过"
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
  const { t, msg } = useLocale();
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
  const title =
    Kind === "permissions"
      ? t("统一权限") + " " + Index.toLocaleString()
      : Kind === "docker"
        ? t("部署") + " " + Target
        : Kind === "update"
          ? t("更新") + " " + Target
          : t("安装组件") + (Total ? " " + Index + "/" + Total : "");
  const detail =
    Kind === "update"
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
                shares: "文件共享",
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
          radius="xl"
          size="compact-sm"
          maw="32vw"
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
          <b>{title}</b>
          <Text size="sm" c={task.Error ? "red" : undefined}>
            {task.Error ? msg(task.Error) : detail}
          </Text>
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
