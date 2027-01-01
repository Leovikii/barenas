import {
  Badge,
  Button,
  Group,
  Paper,
  Stack,
  Switch,
  Text,
} from "@mantine/core";
import { IconInfoCircle, IconExternalLink } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, useRef } from "react";
import { call, Failure, queries } from "./api";
import { AppModal } from "./feedback";
import { startTask, taskFailure, useTask } from "./Task";
import { useLocale } from "./locale";

type Status = {
  version: string;
  summary: string;
  includePrerelease: boolean;
  checked: boolean;
  result: { Version: string; Error: string };
};
function status(x: Status) {
  if (
    typeof x?.version !== "string" ||
    typeof x.summary !== "string" ||
    typeof x.includePrerelease !== "boolean" ||
    typeof x.checked !== "boolean" ||
    typeof x.result?.Version !== "string" ||
    typeof x.result.Error !== "string"
  )
    throw Error("请求失败");
  return x;
}
const queryKey = ["update"];
export function useUpdate(version: string | undefined, online: boolean) {
  const { t, msg } = useLocale();
  const {
    data,
    isFetching,
    error: statusError,
  } = useQuery({
    queryKey,
    queryFn: async () => status(await call("update?auto=1")),
    enabled: online,
    refetchOnMount: "always",
  });
  const initialVersion = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!version) return;
    initialVersion.current ??= version;
    if (version !== initialVersion.current) location.reload();
  }, [version]);
  const [target, confirm] = useState("");
  const task = useTask();
  const [pending, setPending] = useState("");
  useEffect(() => {
    if (task?.Running && task.Kind === "update" && task.Target)
      setPending(task.Target);
    if (task?.Kind === "update" && task.Error) setPending("");
  }, [task?.ID, task?.Kind, task?.Running, task?.Target, task?.Error]);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  useEffect(() => {
    if (!pending) return;
    if (
      data?.result.Version === pending &&
      data.result.Error &&
      online &&
      task?.Stage === "install"
    ) {
      taskFailure(new Failure(409, data.result.Error));
      setPending("");
      return;
    }
  }, [pending, data?.result, task?.Stage, online]);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => {
      setPending("");
      taskFailure(new Failure(503, "无法确认更新结果，请刷新"));
    }, 635000);
    return () => clearTimeout(timer);
  }, [pending]);
  async function change(preview?: boolean) {
    setBusy(true);
    fail("");
    try {
      const next = status(
        await (preview === undefined
          ? call("update/check", "POST")
          : call("update", "PUT", { includePrerelease: preview })),
      );
      queries.setQueryData(queryKey, next);
    } catch (e) {
      fail(e instanceof Failure ? e.message : "请求失败");
      void queries.invalidateQueries({ queryKey });
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    const version = target;
    confirm("");
    startTask("update", version);
    setPending(version);
    fail("");
    try {
      await call("update/apply", "POST", { version });
    } catch (e) {
      if (e instanceof Failure && e.status !== 503) {
        taskFailure(e);
        setPending("");
        return;
      }
      // The service may close the HTTP connection while dpkg restarts it.
      try {
        const { result } = status(await call("update"));
        if (result.Version === version && result.Error) {
          taskFailure(new Failure(409, result.Error));
          setPending("");
        }
      } catch {
        /* Wait for SSE. */
      }
    }
  }
  const available = data?.version;
  const disabled = !online || task?.Running || busy || isFetching || !!pending;
  return {
    available,
    card: (
      <Paper>
        <Group justify="space-between">
          <b>
            <IconInfoCircle className="module-icon" />
            {t("关于")}
          </b>
          <Badge tt="none">{version}</Badge>
        </Group>
        <div className="setting-line">
          <div>
            {t("软件更新")}
            <Text size="sm" c="dimmed" role="status">
              {busy || isFetching
                ? t("正在检查更新…")
                : available
                  ? t("发现新版本") + " " + available
                  : data?.checked
                    ? t("当前已是最新版本")
                    : t("尚未检查")}
            </Text>
          </div>
          <Group gap="xs" ml="auto" justify="end">
            <Button
              variant="default"
              disabled={disabled}
              onClick={() => change()}
            >
              {t("检查更新")}
            </Button>
            {available && (
              <Button
                variant="light"
                disabled={disabled}
                onClick={() => confirm(available)}
              >
                {t("更新")}
              </Button>
            )}
          </Group>
        </div>
        {(error || statusError instanceof Failure) && (
          <Text role="alert" c="red" size="sm">
            {msg(error || statusError?.message || "请求失败")}
          </Text>
        )}
        <div className="setting-line">
          <label htmlFor="previews">{t("包含预览版")}</label>
          <Switch
            id="previews"
            disabled={disabled || !data}
            checked={data?.includePrerelease ?? false}
            onChange={(e) => change(e.currentTarget.checked)}
          />
        </div>
        <div className="setting-line">
          <Group gap="sm">
            Leovikii
            <Text size="sm" c="dimmed">
              GPLv3
            </Text>
          </Group>
          <Button
            component="a"
            href="https://github.com/Leovikii/barenas"
            target="_blank"
            rel="noopener noreferrer"
            variant="default"
            rightSection={<IconExternalLink size={16} />}
          >
            GitHub
          </Button>
        </div>
        <AppModal
          title={t("确认更新")}
          opened={!!target}
          onClose={() => confirm("")}
        >
          <Stack>
            <b>
              {version} → {target}
            </b>
            <Badge>{target.includes("-") ? t("预览版") : t("正式版")}</Badge>
            <Text
              size="sm"
              style={{
                maxHeight: "35vh",
                overflow: "auto",
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
              }}
            >
              {data?.summary}
            </Text>
            <Text>
              {t(
                "从官方 GitHub Release 下载并验证 SHA-256。BareNAS 将短暂重启，原生服务继续运行。",
              )}
            </Text>
            <Group justify="end">
              <Button
                data-autofocus
                variant="default"
                onClick={() => confirm("")}
              >
                {t("取消")}
              </Button>
              <Button
                disabled={disabled || target !== available}
                onClick={apply}
              >
                {t("确认更新")}
              </Button>
            </Group>
          </Stack>
        </AppModal>
      </Paper>
    ),
  };
}
