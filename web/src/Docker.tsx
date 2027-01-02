import type { Navigate } from "./main";
import { CardGrid, LoadingState, Guide, EmptyState } from "./feedback";
import {
  Alert,
  Button,
  Group,
  Badge,
  Paper,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  PasswordInput,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import {
  IconEdit,
  IconBrandDocker,
  IconExternalLink,
} from "@tabler/icons-react";
import { startTask, useTasks, type Recovery } from "./Task";
import { useEffect, useState } from "react";
import { Permissions } from "./Permissions";
import { validPassword, call, queries, Failure } from "./api";
import { useAction } from "./Components";
import { ServiceSwitch, useLeavePrompt } from "./draft";
import { useLocale } from "./locale";
import { useLocations, type Target } from "./spaces";

import {
  apps,
  states,
  uiPorts,
  type State,
  read,
  link,
  Status,
  AppIcon,
} from "./Apps";
const info: Record<string, [string, string]> = {
  dockge: ["管理 Compose 项目", "5001"],
  qbittorrent: ["BT 下载", "8080"],
  peerbanhelper: ["过滤异常节点", "9898"],
  openlist: ["聚合文件存储", "5244"],
};
type Login = { Username: string; Password: string };
export default function Docker({
  navigate,
  online,
}: {
  online: boolean;

  navigate: Navigate;
}) {
  const { t, msg } = useLocale();
  const {
    data: s,
    error,
    refetch,
  } = useQuery({
    queryKey: ["storage", "docker", true],
    queryFn: () => read(true),
    staleTime: 0,
  });
  const review = useAction(online);
  const tasks = useTasks().filter((x) => x.Running);
  const service = tasks.find((x) => x.Kind === "docker-service");
  const [template, choose] = useState<keyof typeof apps>();
  const restore = useQuery<Recovery | null>({
    queryKey: ["restore-deployment"],
    enabled: false,
  }).data;
  const [draft, setDraft] = useState<Recovery>();
  useEffect(() => {
    if (restore && Object.hasOwn(apps, restore.Template)) {
      setDraft(restore);
      choose(restore.Template as keyof typeof apps);
      report(restore.error);
      setBlocks(restore.blocks);
      queries.setQueryData(["restore-deployment"], null);
    }
  }, [restore]);
  const [message, report] = useState("");
  const [blocks, setBlocks] = useState<Failure["blocks"]>([]);
  if (!s)
    return error ? (
      <Alert color="red">{msg(error.message)}</Alert>
    ) : (
      <LoadingState />
    );
  const others = s.Containers.filter((c) => !c.App);
  const disabled = !online || review.busy || !!error || !!service;
  async function submit(
    Template?: string,
    Disk = "",
    Cache = "",
    Revision = "",
    Subpath = "",
    Credentials?: Login,
  ) {
    if (!s) return;
    report("");
    setBlocks([]);
    const body = Template
      ? {
          Action: Revision ? "redeploy" : "deploy",
          Template,
          Credentials,
          Disk,
          Cache,
          Revision,
          Subpath,
        }
      : { Action: s.Running ? "disable" : "enable" };
    try {
      await review.run(
        Template || !s.Installed ? ["docker"] : [],
        async () => {
          try {
            if (!Template) {
              await call("docker", "POST", body, true);
              return;
            }
            choose(undefined);
            setDraft(undefined);
            const failed = startTask("docker", Template);
            try {
              const accepted = await call("docker", "POST", body, true);
              if (Number.isSafeInteger(accepted?.ID))
                queries.setQueryData(["deployment", accepted.ID], {
                  Template,
                  Disk,
                  Cache,
                  Revision,
                  Subpath,
                  targets: s.Targets,
                  blocks: [],
                  error: "",
                });
            } catch (e) {
              failed(e);
            }
          } finally {
            await refetch({ cancelRefetch: false });
          }
        },
        async () => {
          await refetch({ cancelRefetch: false });
        },
        !Template && s.Running
          ? t("停止 Docker 会影响运行中的容器")
          : undefined,
        false,
        t("停止服务"),
        !Template && !s.Running ? "docker" : undefined,
      );
    } catch (e) {
      if (e instanceof Failure) setBlocks(e.blocks);
      report((e as Error).message);
    }
  }
  return (
    <Stack>
      <ServiceSwitch
        busyAction={service?.Action}
        name={t("Docker 服务")}
        installed={s.Installed}
        running={s.Running}
        failed={s.Failed}
        disabled={disabled || tasks.some((x) => x.Kind === "docker")}
        toggle={() => submit()}
      />
      {(error || (!template && message)) && (
        <Alert color="red">{msg(error?.message || message)}</Alert>
      )}
      {s.ListError && <Alert color="red">{t("无法读取容器列表")}</Alert>}

      <b>
        <IconBrandDocker className="module-icon" />
        {t("内置应用")}
      </b>
      <CardGrid>
        {Object.entries(apps).map(([key, name]) => {
          const job = tasks.find(
            (x) => x.Kind === "docker" && x.Target === key,
          );
          const state = s.Presets[key],
            c = s.Containers.find((x) => x.App === key),
            url = c && link(c);
          const edit = !!s.Settings?.[key] && !!c;
          const deploy = edit || !state || state === "retry";
          const nativeOnly =
            c && !edit && (key === "qbittorrent" || key === "openlist");
          return (
            <Paper className="preset" key={key}>
              <Stack gap="sm">
                <Group justify="space-between">
                  <b>
                    <AppIcon app={key as keyof typeof apps} />
                    {name}
                  </b>
                  {job ? (
                    <Badge color="blue">
                      {job.Waiting
                        ? t("等待部署")
                        : job.Action === "redeploy"
                          ? t("重新部署中")
                          : t("部署中")}
                    </Badge>
                  ) : c ? (
                    <Status c={c} />
                  ) : (
                    s.Running &&
                    !s.ListError && (
                      <Badge color={state ? "red" : "gray"}>
                        {state === "deployed" || state === "retry"
                          ? t("容器缺失")
                          : state
                            ? t("名称冲突")
                            : t("未部署")}
                      </Badge>
                    )
                  )}
                </Group>
                <Text size="sm">{msg(info[key][0])}</Text>
                <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
                  {c?.HostPort ? "Host" : c ? t("发布端口") : t("默认端口")}{" "}
                  {c ? c.HostPort || c.Ports || "—" : info[key][1]}
                </Text>
                {(deploy || url || nativeOnly) && (
                  <Group className="card-foot" justify="end">
                    {nativeOnly && (
                      <Text size="sm">{t("请通过原生 Compose 维护")}</Text>
                    )}
                    {deploy && (
                      <Button
                        variant={edit ? "subtle" : "light"}
                        leftSection={edit ? <IconEdit size={15} /> : undefined}
                        disabled={
                          !!job ||
                          disabled ||
                          s.ListError ||
                          (s.Installed && !s.Running)
                        }
                        onClick={() => {
                          report("");
                          setBlocks([]);
                          setDraft(undefined);
                          choose(key as keyof typeof apps);
                        }}
                      >
                        {edit
                          ? t("编辑")
                          : state === "retry"
                            ? t("重试")
                            : t("部署")}
                      </Button>
                    )}
                    {url && (
                      <Button
                        variant="light"
                        component="a"
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        rightSection={<IconExternalLink size={16} />}
                      >
                        {t("打开")}
                      </Button>
                    )}
                  </Group>
                )}
              </Stack>
            </Paper>
          );
        })}
      </CardGrid>
      <b>
        <IconBrandDocker className="module-icon" />
        {t("其他容器")}
      </b>

      {s.ListError ? null : !s.Running ? (
        <EmptyState>{t("请在页顶开启 Docker")}</EmptyState>
      ) : !others.length ? (
        <EmptyState>{t("暂无容器")}</EmptyState>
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
              {others.map((c) => (
                <Table.Tr key={c.Name}>
                  <Table.Td>{c.Name}</Table.Td>
                  <Table.Td>
                    <Badge
                      color={
                        c.State === "running"
                          ? "green"
                          : c.State === "dead"
                            ? "red"
                            : "gray"
                      }
                    >
                      {Object.hasOwn(states, c.State)
                        ? msg(states[c.State])
                        : c.State}
                    </Badge>
                  </Table.Td>
                  <Table.Td>{c.Ports || "—"}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Paper>
      )}

      {review.modal(
        template
          ? {
              title: apps[template],
              size: "md",
              anchored: template === "qbittorrent" || template === "openlist",
              close: () => {
                choose(undefined);
                report("");
              },
              form: (
                <Paths
                  draft={draft}
                  navigate={navigate}
                  s={s}
                  template={template}
                  disabled={
                    disabled ||
                    s.ListError ||
                    (s.Installed && !s.Running) ||
                    (!!s.Presets[template] && !s.Settings?.[template])
                  }
                  message={message}
                  blocks={blocks}
                  online={online}
                  cancel={() => {
                    choose(undefined);
                    report("");
                  }}
                  submit={submit}
                />
              ),
            }
          : undefined,
      )}
    </Stack>
  );
}
function Paths({
  draft,
  navigate,
  s,
  template,
  disabled,
  message,
  blocks,
  online,
  cancel,
  submit,
}: {
  navigate: Navigate;
  s: State;
  draft?: Recovery;
  template: string;
  disabled: boolean;
  message: string;
  blocks: Failure["blocks"];
  online: boolean;
  cancel: () => void;
  submit: (
    key: string,
    disk: string,
    cache: string,
    revision?: string,
    subpath?: string,
    credentials?: Login,
  ) => void;
}) {
  const [repair, setRepair] = useState<
    { target: Target; folder: string } | undefined
  >(() => {
    const path = draft?.repair;
    if (!path) return;
    const target = s.Targets.find(
      (v) =>
        v.source.startsWith("UUID=") &&
        (v.path === path || path.startsWith(v.path + "/")) &&
        draft.targets.some(
          (old) => old.path === v.path && old.source === v.source,
        ),
    );
    if (target) return { target, folder: path.slice(target.path.length + 1) };
  });
  const [initial] = useState(s.Settings?.[template]);
  const createLogin = template === "qbittorrent" && !initial;
  const [Username, setUsername] = useState("admin");
  const [Password, setPassword] = useState("");
  const validUsername = /^[A-Za-z0-9_.-]{1,64}$/.test(Username);
  const passwordOK = validPassword(Password);
  function loginHint(value: string, valid: boolean, rule: string) {
    return value && !valid
      ? { error: rule, "aria-invalid": true }
      : { description: rule };
  }
  const [download, setDownload] = useState<string | undefined>(
    draft?.Disk || initial?.Disk,
  );
  const [subpath, setSubpath] = useState(
    draft?.Subpath ?? initial?.Subpath ?? "",
  );
  const [cache, setCache] = useState(draft?.Cache ?? initial?.Cache ?? "");
  const [local, setLocal] = useState(draft?.Disk ?? initial?.Disk ?? "");
  const { t, msg } = useLocale();
  const changed = initial
    ? template === "qbittorrent"
      ? download !== initial.Disk ||
        cache !== initial.Cache ||
        subpath !== initial.Subpath
      : local !== initial.Disk || subpath !== initial.Subpath
    : !!Password ||
      Username !== "admin" ||
      !!download ||
      !!cache ||
      !!local ||
      !!subpath;
  const prompt = useLeavePrompt(changed, cancel);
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
        disabled={disabled || initial?.Retry}
        label={label}
        required={!fallback}
        allowDeselect={false}
        placeholder={
          paths.length || !fallback ? t("选择挂载点") : t("请先挂载数据盘")
        }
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
  if (repair)
    return (
      <Permissions
        target={repair.target}
        subpath={repair.folder}
        online={online}
        submitted={cancel}
        close={() => setRepair(undefined)}
      />
    );
  const q = template === "qbittorrent",
    o = template === "openlist";
  const previous =
    (initial?.Disk ?? "") + (initial?.Subpath ? "/" + initial.Subpath : "");
  const suffix = subpath ? "/" + subpath : "";
  const next = (q ? disk : local) + suffix;
  return (
    <Stack>
      {prompt}
      <code style={{ overflowWrap: "anywhere" }}>
        /opt/docker/{template}/compose.yml
      </code>
      <Text size="sm">
        {t("默认端口")} {info[template][1]}
      </Text>
      {createLogin && (
        <>
          <TextInput
            label={t("WebUI 用户名")}
            {...loginHint(
              Username,
              validUsername,
              t("1–64 位英文字母、数字、点、短横线或下划线"),
            )}
            value={Username}
            onChange={(e) => setUsername(e.currentTarget.value)}
            autoComplete="off"
            disabled={disabled}
          />
          <PasswordInput
            label={t("WebUI 密码")}
            autoComplete="new-password"
            visibilityToggleButtonProps={{ "aria-label": t("显示或隐藏密码") }}
            {...loginHint(
              Password,
              passwordOK,
              t("至少 8 位，仅限英文字母、数字和半角标点，不含空格"),
            )}
            value={Password}
            onChange={(e) => setPassword(e.currentTarget.value)}
            disabled={disabled}
          />
        </>
      )}
      {template === "dockge" && (
        <Alert color="yellow">
          {t(
            "Dockge 通过 Docker socket 获得宿主机 root 权限。部署后立即创建管理员。",
          )}
        </Alert>
      )}
      {(q || template === "peerbanhelper") && (
        <Alert color="yellow">
          {t("Host 模式共享宿主网络，请仅向可信网络开放管理端口。")} WebUI TCP{" "}
          {uiPorts[template]} {q && t("BT 入站端口由 qBittorrent 管理。")}
        </Alert>
      )}
      {q && mount(t("存储空间"), disk, setDownload, suffix)}
      {o &&
        mount(
          t("本地存储"),
          local,
          (value) => {
            setLocal(value);
            if (!value) setSubpath("");
          },
          suffix,
          t("不挂载"),
        )}
      {((q && disk) || (o && local)) && (
        <TextInput
          disabled={disabled || initial?.Retry}
          label={t("子目录（选填）")}
          value={subpath}
          onChange={(e) => setSubpath(e.currentTarget.value)}
          description={
            !subpath
              ? t("绑定根目录后，容器可访问该卷下的全部顶层目录。")
              : undefined
          }
        />
      )}
      {q && !paths.length && (
        <Group justify="space-between" gap="xs">
          <Text size="sm" c="dimmed">
            {t("尚未挂载数据盘")}
          </Text>
          <Guide
            compact
            disabled={disabled}
            onClick={() => {
              cancel();
              navigate("storage", "disks");
            }}
          />
        </Group>
      )}
      {q &&
        mount(
          t("下载缓存"),
          cache,
          setCache,
          "/qbittorrent/incomplete",
          t("系统盘") + available("/opt/docker/"),
          "/opt/docker/qbittorrent/incomplete",
        )}
      {initial?.RefreshZone && (
        <Alert color="yellow">
          {t("重新部署将同步 NAS 时区并短暂中断服务")}
        </Alert>
      )}
      {initial && changed && (
        <Alert color="yellow">
          {t("重新部署会中断服务，原文件不会自动迁移")}
          <div>
            {t("容器用户和组")} {q ? "911:100" : "912:100"}
          </div>
          {next !== previous && (
            <div>
              {q ? t("下载目录") : t("本地存储")} {previous || t("不挂载")} →{" "}
              {next || t("不挂载")}
            </div>
          )}
          {q && cache !== initial.Cache && (
            <div>
              {t("下载缓存")} {initial.Cache || t("系统盘")} →{" "}
              {cache || t("系统盘")}
            </div>
          )}
        </Alert>
      )}
      {message && (
        <Alert color="red">
          {msg(message)}
          {blocks.map((b) => {
            const target = s.Targets.find(
              (t) => b.path === t.path || b.path.startsWith(t.path + "/"),
            );
            return (
              <Stack gap="xs" key={b.path}>
                <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                  {b.path} ({b.name})
                </Text>
                {target?.source.startsWith("UUID=") ? (
                  <Button
                    variant="default"
                    disabled={disabled}
                    onClick={() =>
                      setRepair({
                        target,
                        folder: b.path.slice(target.path.length + 1),
                      })
                    }
                  >
                    {t("统一权限")}
                  </Button>
                ) : (
                  <Text size="sm">
                    {target
                      ? t("请在物理磁盘中分别检查合并成员权限")
                      : t("请通过 SSH 检查应用配置目录权限")}
                  </Text>
                )}
              </Stack>
            );
          })}
        </Alert>
      )}
      <Group justify="end">
        <Button disabled={disabled} variant="default" onClick={cancel}>
          {t("取消")}
        </Button>
        <Button
          disabled={
            disabled ||
            (createLogin && (!validUsername || !passwordOK)) ||
            (!!initial && !initial.Retry && !changed && !initial.RefreshZone) ||
            (!!initial?.Retry && changed) ||
            (q && (!valid(disk) || (!!cache && !valid(cache)))) ||
            (o && !!local && !valid(local))
          }
          onClick={() =>
            submit(
              template,
              q ? disk : local,
              q ? cache : "",
              initial?.Retry ? "" : initial?.Revision,
              subpath,
              createLogin ? { Username, Password } : undefined,
            )
          }
        >
          {initial?.Retry ? t("重试") : initial ? t("重新部署") : t("确认部署")}
        </Button>
      </Group>
    </Stack>
  );
}
