import {
  Alert,
  Button,
  Group,
  Loader,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { call, queries } from "./api";
import { notify } from "./feedback";
import { useLocale } from "./locale";
import type { Target } from "./spaces";

type Job = Target & {
  Subpath: string;
  Processed: number;
  Changed: number;
  Skipped: number;
  Done: boolean;
  Error: string;
};
const key = ["permissions"];
export function permissionEvent(event: MessageEvent) {
  let job: Job;
  try {
    job = JSON.parse(event.data);
  } catch {
    return;
  }
  if (
    ![job?.path, job?.source, job?.Subpath, job?.Error].every(
      (v) => typeof v === "string",
    ) ||
    typeof job.Done !== "boolean" ||
    ![job.Processed, job.Changed, job.Skipped].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  )
    return;
  const prev = queries.getQueryData<Job>(key);
  queries.setQueryData(key, job);
  if (job.Done && prev && !prev.Done)
    notify(
      job.Error ||
        (job.Skipped ? "统一权限完成，部分项目已跳过" : "统一权限完成"),
      job.Error ? "red" : job.Skipped ? "yellow" : "green",
    );
}
export function usePermissions() {
  return useQuery<Job>({ queryKey: key, enabled: false }).data;
}
export function Permissions({
  target,
  online,
  close,
  subpath = "",
}: {
  target: Target;
  online: boolean;
  close: () => void;
  subpath?: string;
}) {
  const { t, msg } = useLocale();
  const [folder, setFolder] = useState(subpath);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const job = usePermissions();
  const running = job && !job.Done;
  const same = job?.source === target.source && job.path === target.path;
  const active = same && running;
  const [started, setStarted] = useState(!!active);
  useEffect(() => {
    if (active) {
      setFolder(job.Subpath);
      setStarted(true);
    }
    if (
      started &&
      same &&
      job.Subpath === folder &&
      job.Done &&
      !job.Error &&
      !job.Skipped
    )
      close();
  }, [active, started, same, job, folder, close]);
  async function apply() {
    setPending(true);
    setError("");
    try {
      await call(
        "storage/permissions",
        "POST",
        { ...target, Subpath: folder },
        true,
      );
      setStarted(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  const result = same && (active || job.Subpath === folder) && job;
  return (
    <Stack>
      <Text style={{ overflowWrap: "anywhere" }}>
        {target.path}
        {(active ? job.Subpath : folder) &&
          "/" + (active ? job.Subpath : folder)}
      </Text>
      {!active && (
        <>
          <TextInput
            label={t("子目录（选填）")}
            value={folder}
            disabled={pending}
            onChange={(e) => {
              setFolder(e.currentTarget.value);
              setStarted(false);
            }}
          />
          <Text>
            {t(
              "将此目录及其内容的属组改为 users，所有组成员均可读写。保留属主，目录增加进入和组继承权限。",
            )}
          </Text>
          <Text size="sm" c="dimmed">
            {t(
              "跳过符号链接、跨盘挂载、硬链接、特殊项和扩展 ACL。请勿选择含私人数据的目录。",
            )}
          </Text>
        </>
      )}
      {result && (
        <Stack gap="xs">
          {active && (
            <Group role="status">
              <Loader size="xs" />
              {t("正在统一权限")}
            </Group>
          )}
          <Group>
            <Text>
              {t("已处理")} {result.Processed}
            </Text>
            <Text>
              {t("已修改")} {result.Changed}
            </Text>
            <Text>
              {t("已跳过")} {result.Skipped}
            </Text>
          </Group>
          {result.Error && <Alert color="red">{msg(result.Error)}</Alert>}
        </Stack>
      )}
      {error && <Alert color="red">{msg(error)}</Alert>}
      <Group justify="end">
        <Button data-autofocus variant="default" onClick={close}>
          {active ? t("转入后台") : t("取消")}
        </Button>
        {!active && (
          <Button
            disabled={!online || !!running}
            loading={pending}
            onClick={apply}
          >
            {t("统一权限")}
          </Button>
        )}
      </Group>
    </Stack>
  );
}
