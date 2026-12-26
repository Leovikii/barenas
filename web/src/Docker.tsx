import {
  Alert,
  Button,
  Group,
  Loader,
  Paper,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { call } from "./api";
import { useReview } from "./Components";
import { ServiceHeader } from "./draft";
import { useLocale } from "./locale";
import { useLocations, type Target } from "./spaces";

const apps = {
  dockge: "Dockge",
  qbittorrent: "qBittorrent",
  peerbanhelper: "PeerBanHelper",
  openlist: "OpenList",
};
const states: Record<string, string> = {
  running: "运行中",
  exited: "已退出",
  paused: "已暂停",
  restarting: "重启中",
  created: "已创建",
  removing: "移除中",
  dead: "已失效",
};
type Container = { Name: string; State: string; Ports: string };
type State = {
  Installed: boolean;
  Running: boolean;
  Failed: boolean;
  ListError: boolean;
  Containers: Container[];
  Presets: Record<string, string>;
  Targets: Target[];
  Space: Record<string, number>;
};
async function read(presets: boolean): Promise<State> {
  const v = await call(presets ? "docker?presets" : "docker");
  if (
    !["Installed", "Running", "Failed", "ListError"].every(
      (k) => typeof v?.[k] === "boolean",
    ) ||
    !Array.isArray(v.Containers) ||
    !v.Containers.every((c: Container) =>
      [c?.Name, c?.State, c?.Ports].every((x) => typeof x === "string"),
    ) ||
    (presets &&
      (!v.Space ||
        !Object.values(v.Space).every(Number.isFinite) ||
        !Array.isArray(v.Targets) ||
        !v.Targets.every(
          (t: Target) =>
            typeof t?.path === "string" && typeof t.source === "string",
        ) ||
        !Object.keys(apps).every((k) =>
          ["", "conflict", "deployed"].includes(v.Presets?.[k]),
        )))
  )
    throw Error("Docker 状态格式错误");
  return v;
}

export default function Docker({
  online,
  stage,
  presets,
}: {
  online: boolean;
  stage: string;
  presets: boolean;
}) {
  const { t, msg } = useLocale();
  const {
    data: s,
    error,
    refetch,
  } = useQuery({
    queryKey: ["storage", "docker", presets],
    queryFn: () => read(presets),
    staleTime: 0,
  });
  const review = useReview(online);
  const [message, report] = useState("");
  if (!s)
    return error ? <Alert color="red">{msg(error.message)}</Alert> : <Loader />;
  const disabled = !online || review.busy || !!stage || !!error;
  async function submit(Template?: string, Disk = "", Cache = "") {
    if (!s) return;
    report("");
    const body = Template
      ? { Action: "deploy", Template, Disk, Cache }
      : { Action: s.Running ? "disable" : "enable" };
    try {
      await review.review(
        Template || !s.Installed ? ["docker"] : [],
        Template ? "docker" : "",
        body,
        async () => {
          try {
            await call("docker", "POST", body, true);
          } finally {
            await refetch({ cancelRefetch: false });
          }
        },
        async () => {
          await refetch({ cancelRefetch: false });
        },
        Template === "dockge" ? (
          <Alert color="yellow">
            {t(
              "Dockge 通过 Docker socket 获得宿主机 root 权限。部署后立即创建管理员。",
            )}
          </Alert>
        ) : Template ? undefined : s.Running ? (
          t("停止 Docker 会影响运行中的容器")
        ) : (
          t("启动 Docker")
        ),
      );
    } catch (e) {
      report((e as Error).message);
    }
  }
  return (
    <Stack>
      <ServiceHeader
        name={t("Docker 服务")}
        installed={s.Installed}
        running={s.Running}
        failed={s.Failed}
        disabled={disabled}
        toggle={() => submit()}
      />
      {(error || message) && (
        <Alert color="red">{msg(error?.message || message)}</Alert>
      )}
      {stage && online && (
        <Text role="status" c="pink">
          {msg(stage)}
        </Text>
      )}
      {s.ListError && <Alert color="red">{t("无法读取容器列表")}</Alert>}
      <Tabs.Panel value="apps">
        {!s.Running || s.ListError ? null : !s.Containers.length ? (
          <Text c="dimmed">{t("暂无容器")}</Text>
        ) : (
          <Paper>
            <Table style={{ tableLayout: "fixed", overflowWrap: "anywhere" }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("容器")}</Table.Th>
                  <Table.Th w="26%">{t("状态")}</Table.Th>
                  <Table.Th>{t("发布端口")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {s.Containers.map((c) => (
                  <Table.Tr key={c.Name}>
                    <Table.Td>{c.Name}</Table.Td>
                    <Table.Td>
                      {Object.hasOwn(states, c.State)
                        ? msg(states[c.State])
                        : c.State}
                    </Table.Td>
                    <Table.Td>{c.Ports || "—"}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Paper>
        )}
      </Tabs.Panel>
      <Tabs.Panel value="presets">
        {presets && (
          <Presets
            s={s}
            disabled={disabled || s.ListError || (s.Installed && !s.Running)}
            submit={submit}
          />
        )}
      </Tabs.Panel>
      {review.modal}
    </Stack>
  );
}
function Presets({
  s,
  disabled,
  submit,
}: {
  s: State;
  disabled: boolean;
  submit: (name: string, disk: string, cache: string) => void;
}) {
  const [download, setDownload] = useState<string>();
  const [cache, setCache] = useState("");
  const [local, setLocal] = useState("");
  const { t } = useLocale();
  const { paths, only, available } = useLocations(s.Targets, s.Space);
  const disk = download ?? only?.path ?? "";
  const valid = (path: string) => s.Targets.some((t) => t.path === path);
  function mount(
    label: string,
    path: string,
    change: (v: string) => void,
    suffix: string,
    fallback?: string,
    defaultPath?: string,
  ) {
    return (
      <Select
        label={label}
        required={!fallback}
        allowDeselect={false}
        placeholder={paths.length ? t("选择挂载点") : t("请先挂载数据盘")}
        data={
          fallback ? [{ value: "default", label: fallback }, ...paths] : paths
        }
        value={path || (fallback ? "default" : null)}
        onChange={(v) => change(v === "default" ? "" : (v ?? ""))}
        description={path ? path + suffix : defaultPath}
        error={path && !valid(path) ? t("选择挂载点") : undefined}
      />
    );
  }
  return (
    <Paper>
      <Stack>
        {Object.entries(apps).map(([key, name]) => {
          const q = key === "qbittorrent",
            o = key === "openlist",
            status = s.Presets[key];
          return (
            <div key={key} className="setting-line preset">
              <b>{name}</b>
              {status ? (
                <Text style={{ gridColumn: "-2" }} size="sm" c="dimmed">
                  {status === "deployed" ? t("已部署") : t("名称冲突")}
                </Text>
              ) : (
                <>
                  <div className="settings-grid">
                    {q && mount(t("下载目录"), disk, setDownload, "/Downloads")}
                    {q &&
                      mount(
                        t("下载缓存"),
                        cache,
                        setCache,
                        "/qbittorrent/incomplete",
                        t("系统盘") + available("/opt/docker/"),
                        "/opt/docker/qbittorrent/incomplete",
                      )}
                    {o &&
                      mount(
                        t("本地存储"),
                        local,
                        setLocal,
                        "/openlist/storage",
                        t("不挂载"),
                      )}
                  </div>
                  <Button
                    size="xs"
                    variant="light"
                    disabled={
                      disabled ||
                      (q && (!valid(disk) || (!!cache && !valid(cache)))) ||
                      (o && !!local && !valid(local))
                    }
                    onClick={() =>
                      submit(key, q ? disk : o ? local : "", q ? cache : "")
                    }
                  >
                    {t("部署")}
                  </Button>
                </>
              )}
            </div>
          );
        })}
      </Stack>
    </Paper>
  );
}
