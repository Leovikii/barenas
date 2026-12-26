import { useLocale } from "./locale";
import { useDraft, useDiscard } from "./draft";
import { useLocations, type Target } from "./spaces";
import Logs from "./Logs";
import {
  Alert,
  Button,
  FileButton,
  Group,
  Loader,
  Modal,
  Paper,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { call } from "./api";

type Project = { Name: string; Revision: string; Status: string };

const presets = [
  { value: "qbittorrent", label: "qBittorrent" },
  { value: "peerbanhelper", label: "PeerBanHelper" },
  { value: "openlist", label: "OpenList" },
  { value: "custom", label: "自定义" },
];
const empty = {
  Name: "",
  Revision: "",
  Template: "",
  Cache: "",
  Directory: "",
  CacheDirectory: "",
  Disk: "",
  Alternate: false,
  yaml: "",
  env: "",
};
const actions = {
  install: "安装 Docker",
  enable: "开启自启",
  disable: "关闭自启",
  "start-engine": "启动 Docker",
  "stop-engine": "停止 Docker",
  start: "启动",
  stop: "停止",
  restart: "重启",
  update: "部署或更新",
  down: "移除部署",
  delete: "删除项目",
  logs: "日志",
  edit: "编辑",
  create: "新建项目",
  save: "保存",
  deploy: "保存并部署",
};
type Action = keyof typeof actions;
async function read() {
  const v = await call("docker");
  if (
    !Array.isArray(v?.Projects) ||
    !v.Space ||
    !Object.values(v.Space).every(Number.isFinite) ||
    !Array.isArray(v.Targets) ||
    !v.Projects.every((p: Project) =>
      [p.Name, p.Revision, p.Status].every((x) => typeof x === "string"),
    ) ||
    !v.Targets.every(
      (p: Target) => typeof p.path === "string" && typeof p.source === "string",
    ) ||
    typeof v.Running !== "boolean" ||
    typeof v.Enabled !== "boolean" ||
    typeof v.Version !== "string" ||
    typeof v.Compose !== "string"
  )
    throw Error("Docker 状态格式错误");
  return v as {
    Projects: Project[];
    Targets: Target[];
    Space: Record<string, number>;
    Running: boolean;
    Enabled: boolean;
    PortBusy: boolean;
    AlternateBusy: boolean;
    Version: string;
    Compose: string;
  };
}
export default function Docker({
  online,
  stage,
}: {
  online: boolean;
  stage: string;
}) {
  const { t, msg } = useLocale();
  const {
    data: s,
    error,
    refetch,
  } = useQuery({
    queryKey: ["storage", "docker"],
    queryFn: read,
    staleTime: 0,
  });
  const [draft, set, modify, dirty] = useDraft(empty),
    [action, show] = useState<Action>(),
    [busy, pending] = useState(false),
    [message, report] = useState(""),
    [visible, reveal] = useState(false);
  const { guard, prompt, editor } = useDiscard(dirty);
  function cancel() {
    if (!busy) guard(close);
  }
  function close() {
    show(undefined);
    set(empty);
    report("");
    reveal(false);
  }
  function patch(fields: Partial<typeof empty>) {
    modify({ ...draft, ...fields });
  }
  async function submit(a: Action, d = draft) {
    pending(true);
    report("");
    try {
      const v = await call("docker", "POST", { Action: a, ...d }, true);
      if (a === "edit") {
        if (typeof v.yaml !== "string" || typeof v.env !== "string")
          throw Error("配置格式错误");
        set({ ...d, yaml: v.yaml, env: v.env });
      } else close();
    } catch (e) {
      report((e as Error).message);
    } finally {
      if (a !== "edit") await refetch({ cancelRefetch: false });
      pending(false);
    }
  }
  function open(a: Action, p?: Project) {
    const d = { ...empty, Name: p?.Name ?? "", Revision: p?.Revision ?? "" };
    set(d);
    show(a);
    if (a === "edit") void submit(a, d);
  }
  const { paths, available, only } = useLocations(s?.Targets ?? [], s?.Space);
  if (!s)
    return error ? <Alert color="red">{msg(error.message)}</Alert> : <Loader />;
  const current = s.Projects.find((p) => p.Name === draft.Name);
  const conflict =
    action === "edit" && !busy && current?.Revision !== draft.Revision;
  const disabled = !online || busy || !!stage;
  const progress = stage && online && (
    <Text role="status" c="pink">
      {msg(stage)}
    </Text>
  );
  const qbit = draft.Template === "qbittorrent";
  function mount(cache: boolean) {
    const required = qbit && !cache;
    const path = cache ? draft.Cache : draft.Disk;
    const suffix = cache ? "incomplete" : qbit ? "Downloads" : "data";
    const base = path || (required ? "" : "/opt/docker/" + draft.Name);
    const def = (required || !path ? "" : draft.Name + "/") + suffix;
    const key = cache ? "CacheDirectory" : "Directory";
    const label = cache ? t("下载缓存") : qbit ? t("下载目录") : t("数据目录");
    return (
      <Stack gap="xs">
        <Select
          label={label}
          required={required}
          data={
            required
              ? paths
              : [
                  {
                    label: t("系统盘") + available("/opt/docker/"),
                    value: "system",
                  },
                  ...paths,
                ]
          }
          allowDeselect={false}
          value={path || (required ? null : "system")}
          onChange={(v) =>
            patch({
              [cache ? "Cache" : "Disk"]: v === "system" ? "" : v,
              [key]: "",
            })
          }
          placeholder={paths.length ? t("选择挂载点") : t("请先挂载数据盘")}
        />
        <TextInput
          aria-label={label + t("子目录")}
          placeholder={def}
          value={draft[key]}
          onChange={(e) => patch({ [key]: e.currentTarget.value })}
          description={base && base + "/" + (draft[key] || def)}
          disabled={!base}
        />
        {cache && !path && (
          <Text c="dimmed" size="xs">
            {t("请为系统运行预留空间")}
          </Text>
        )}
      </Stack>
    );
  }
  return (
    <Stack>
      {error && <Alert color="red">{msg(error.message)}</Alert>}
      {!action && progress}
      <Paper>
        <Group justify="space-between">
          <b>{s.Version || "Docker"}</b>
          {!s.Version || !s.Compose ? (
            <Button disabled={disabled} onClick={() => open("install")}>
              {t("安装 Docker")}
            </Button>
          ) : (
            <>
              <Text size="sm">Compose {s.Compose}</Text>
              <Switch
                label={t("开机启动")}
                checked={s.Enabled}
                disabled={disabled}
                onChange={() => open(s.Enabled ? "disable" : "enable")}
              />
              <Switch
                label={s.Running ? t("运行中") : t("已停止")}
                checked={s.Running}
                disabled={disabled}
                onChange={() =>
                  open(s.Running ? "stop-engine" : "start-engine")
                }
              />
            </>
          )}
        </Group>
      </Paper>
      {s.Compose && (
        <>
          <Group justify="space-between">
            <b>{t("Compose 项目")}</b>
            <Button disabled={disabled} onClick={() => open("create")}>
              {t("新建项目")}
            </Button>
          </Group>
          {s.Projects.map((p) => (
            <Paper key={p.Name}>
              <Stack>
                <b>{p.Name}</b>
                <Text
                  size="sm"
                  style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                >
                  {s.Running ? p.Status || t("未部署") : t("Docker 已停止")}
                </Text>
                <Group gap="xs">
                  {(
                    [
                      "edit",
                      "update",
                      "start",
                      "stop",
                      "restart",
                      "logs",
                      "down",
                      "delete",
                    ] as const
                  ).map((a) => (
                    <Button
                      key={a}
                      variant="light"
                      size="xs"
                      color={a === "delete" ? "red" : undefined}
                      disabled={disabled || (!s.Running && a !== "edit")}
                      onClick={() => open(a, p)}
                    >
                      {msg(actions[a])}
                    </Button>
                  ))}
                </Group>
              </Stack>
            </Paper>
          ))}
        </>
      )}
      <Modal
        {...editor}
        opened={!!action}
        onClose={cancel}
        title={
          action &&
          msg(actions[action]) + " " + (action === "create" ? "" : draft.Name)
        }
        size="lg"
      >
        <Stack>
          {message && <Alert color="red">{msg(message)}</Alert>}
          {conflict && (
            <Alert color="yellow">
              {current ? (
                <>
                  {t("配置已更新")}{" "}
                  <Button
                    variant="subtle"
                    disabled={disabled}
                    onClick={() =>
                      guard(
                        () =>
                          void submit("edit", {
                            ...empty,
                            Name: current.Name,
                            Revision: current.Revision,
                          }),
                      )
                    }
                  >
                    {t("重新加载")}
                  </Button>
                </>
              ) : (
                t("项目已移除")
              )}
            </Alert>
          )}
          {progress}
          {action === "logs" ? (
            <Logs revision={0} project={draft.Name} />
          ) : action === "create" || action === "edit" ? (
            <>
              {action === "create" && (
                <>
                  <Select
                    label={t("模板")}
                    data={presets.map((p) => ({ ...p, label: msg(p.label) }))}
                    allowDeselect={false}
                    value={draft.Template || "custom"}
                    onChange={(v) => {
                      const name = v === "custom" ? "" : v!;
                      guard(() =>
                        modify({
                          ...empty,
                          Template: name,
                          Name: name,
                          Disk: name === "qbittorrent" && only ? only.path : "",
                        }),
                      );
                    }}
                  />
                  <TextInput
                    label={t("项目名")}
                    required
                    value={draft.Name}
                    onChange={(e) => patch({ Name: e.currentTarget.value })}
                    description={"/opt/docker/" + draft.Name}
                  />
                </>
              )}
              {draft.Template ? (
                <>
                  {qbit && mount(true)}
                  {qbit &&
                    s.PortBusy &&
                    (s.AlternateBusy ? (
                      <Alert color="yellow">
                        {t("8080 和 8081 已占用，请使用自定义 YAML")}
                      </Alert>
                    ) : (
                      <Switch
                        label={t("8080 已占用，改用 8081")}
                        checked={draft.Alternate}
                        onChange={() => patch({ Alternate: !draft.Alternate })}
                      />
                    ))}
                  {mount(false)}
                </>
              ) : (
                <>
                  {action === "create" && (
                    <FileButton
                      accept=".yml,.yaml"
                      onChange={async (f) => {
                        if (f && f.size <= 32768) {
                          const yaml = await f.text();
                          if (draft.yaml && yaml !== draft.yaml)
                            guard(() => patch({ yaml }));
                          else patch({ yaml });
                        } else if (f) report("文件超过 32 KiB");
                      }}
                    >
                      {(props) => (
                        <Button variant="light" {...props}>
                          {t("导入 YAML")}
                        </Button>
                      )}
                    </FileButton>
                  )}
                  {action === "edit" && (
                    <Switch
                      label={t("显示配置与敏感值")}
                      checked={visible}
                      onChange={() => reveal(!visible)}
                    />
                  )}
                  {(action === "create" || visible) && (
                    <>
                      <Textarea
                        label="compose.yml"
                        readOnly={busy}
                        rows={10}
                        value={draft.yaml}
                        onChange={(e) => patch({ yaml: e.currentTarget.value })}
                      />
                      <Textarea
                        label=".env"
                        readOnly={busy}
                        value={draft.env}
                        onChange={(e) => patch({ env: e.currentTarget.value })}
                      />
                    </>
                  )}
                </>
              )}
              <Group justify="end">
                <Button variant="default" disabled={busy} onClick={cancel}>
                  {t("取消")}
                </Button>
                {(["save", "deploy"] as const).map((a) => (
                  <Button
                    key={a}
                    loading={busy}
                    disabled={
                      disabled ||
                      conflict ||
                      !draft.Name ||
                      (a === "save" && !dirty) ||
                      (!draft.Template && !draft.yaml) ||
                      (qbit &&
                        (!draft.Disk || (s.PortBusy && !draft.Alternate))) ||
                      (a === "deploy" && !s.Running)
                    }
                    variant={a === "save" ? "light" : "filled"}
                    onClick={() => submit(a)}
                  >
                    {msg(actions[a])}
                  </Button>
                ))}
              </Group>
            </>
          ) : (
            action && (
              <>
                {action === "delete" && (
                  <Text>
                    {t("移除部署并删除 compose.yml 与 .env，保留数据目录。")}
                  </Text>
                )}
                {action === "install" && (
                  <Text>
                    {t(
                      "添加 Docker 官方 Debian 软件源，安装 Engine、CLI、containerd 和 Compose 插件。",
                    )}
                  </Text>
                )}
                <Group justify="flex-end">
                  <Button
                    variant="default"
                    data-autofocus
                    disabled={busy}
                    onClick={cancel}
                  >
                    {t("取消")}
                  </Button>
                  <Button
                    loading={busy}
                    disabled={disabled}
                    onClick={() => submit(action)}
                  >
                    {t("确认")}
                  </Button>
                </Group>
              </>
            )
          )}
        </Stack>
      </Modal>
      {prompt}
    </Stack>
  );
}
