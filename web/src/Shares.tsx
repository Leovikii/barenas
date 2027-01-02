import { useTasks } from "./Task";
import type { Navigate } from "./main";
import {
  IconEdit,
  IconFolderShare,
  IconUser,
  IconKey,
  IconUnlink,
  IconUserMinus,
} from "@tabler/icons-react";
import { CardGrid, LoadingState, Guide, EmptyState } from "./feedback";
import { useAction } from "./Components";
import { useLocations, useServices, type Target } from "./spaces";
import { useLocale } from "./locale";
import { requestLeave, useDraft, useLeavePrompt, ServiceSwitch } from "./draft";
import { useState } from "react";
import {
  SimpleGrid,
  Alert,
  Badge,
  Text,
  Button,
  Group,
  Paper,
  PasswordInput,
  Select,
  Stack,
  Switch,
  TextInput,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { queries, validPassword, call } from "./api";

type Share = Target & {
  name: string;
  subpath: string;
  guest: boolean;
  readers: string[];
  writers: string[];
};
type State = {
  installed: boolean;
  running: boolean;
  failed: boolean;
  targets: Target[];
  users: string[];
  shares: Share[];
  revision: string;
};
const titles = {
  service: "Samba 服务",
  create: "新建共享",
  edit: "编辑共享",
  delete: "解除共享",
  "add-user": "新建用户",
  password: "修改共享密码",
  "remove-user": "移除用户",
};
type Action = keyof typeof titles;
const empty: Share = {
  name: "",
  subpath: "",
  path: "",
  source: "",
  guest: false,
  readers: [],
  writers: [],
};
function fullPath(s: Share) {
  return s.subpath ? s.path + "/" + s.subpath : s.path;
}
function validShareName(name: string) {
  return (
    /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/.test(name) &&
    !/^(homes|global|printers)$/i.test(name)
  );
}
function suggestedName(share: Share) {
  const candidate = fullPath(share).split("/").at(-1) ?? "";
  if (validShareName(candidate)) return candidate;
  const root = share.path.split("/").at(-1) ?? "";
  if (validShareName(root)) return root;
  return validShareName(share.name) ? share.name : "";
}
function validPath(path: string) {
  return (
    !path ||
    path
      .split("/")
      .every(
        (p) =>
          p &&
          p !== "." &&
          p !== ".." &&
          p.trim() === p &&
          !/[\\%\p{Cc}]/u.test(p),
      )
  );
}
const names = (v: unknown) =>
  Array.isArray(v) && v.every((x) => typeof x === "string");
const target = (v: Target) =>
  typeof v?.path === "string" && typeof v.source === "string";
async function read(): Promise<State> {
  const v = await call("shares");
  if (
    !v ||
    !["installed", "running", "failed"].every(
      (k) => typeof v[k] === "boolean",
    ) ||
    typeof v.revision !== "string" ||
    !names(v.users) ||
    !Array.isArray(v.targets) ||
    !v.targets.every(target) ||
    !Array.isArray(v.shares) ||
    !v.shares.every(
      (s: Share) =>
        target(s) &&
        typeof s.subpath === "string" &&
        validPath(s.subpath) &&
        typeof s.name === "string" &&
        typeof s.guest === "boolean" &&
        names(s.readers) &&
        names(s.writers),
    )
  )
    throw Error("共享配置无效");
  return v;
}
export default function Shares({
  online,
  navigate,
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
    queryKey: ["storage", "shares"],
    queryFn: read,
    staleTime: 0,
  });
  const { data: services } = useServices();
  const { paths, only } = useLocations(
    s?.targets ?? [],
    Object.fromEntries(
      services?.Volumes.map((v) => [v.Path, v.availableBytes]) ?? [],
    ),
  );
  const [draft, set, modify, dirty] = useDraft<
    | {
        action: Action;
        share: Share;
        user: string;
        revision: string;
        enabled: boolean;
      }
    | undefined
  >(undefined);
  const [named, setNamed] = useState(false);
  const [password, change] = useState("");
  const [busy, pending] = useState(false);
  const [message, report] = useState("");
  function close() {
    set(undefined);
    change("");
    report("");
  }
  function open(action: Action, share = empty, user = "", enabled = false) {
    setNamed(action !== "create");
    if (action === "create") share = { ...share, name: suggestedName(share) };
    const value = { action, share, user, enabled, revision: s!.revision };
    if (
      action === "service" ||
      action === "delete" ||
      action === "remove-user"
    ) {
      void save(value);
      return;
    }
    set(value);
  }
  const service = useTasks().find((x) => x.Running && x.Kind === "samba");
  const review = useAction(online);
  const prompt = useLeavePrompt(dirty || !!password, cancel);
  function cancel() {
    if (!busy && !review.busy) {
      review.back();
      close();
    }
  }
  if (!s)
    return error ? (
      <Alert color="red">{msg(error.message)}</Alert>
    ) : (
      <LoadingState />
    );
  const disabled = !online || busy || review.busy;
  const a = draft?.action;
  const share = draft?.share ?? empty;
  const conflict = !!draft && draft.revision !== s.revision;
  function edit(patch: Partial<Share>) {
    if (!draft) return;
    const next = { ...share, ...patch };
    if (patch.name !== undefined) setNamed(true);
    else if (
      !named &&
      (patch.path !== undefined || patch.subpath !== undefined)
    )
      next.name = suggestedName(next);
    modify({ ...draft, share: next });
  }
  async function save(value = draft) {
    const draft = value;
    const a = draft?.action;
    if (!draft) return;
    report("");
    try {
      const features = s?.installed ? [] : ["samba"];
      await review.run(
        features,
        () => apply(draft),
        () => {
          if (a === "service") return close();
          const next = queries.getQueryData<State>(["storage", "shares"]);
          if (next) modify({ ...draft, revision: next.revision });
        },
        a === "service" && !draft.enabled ? (
          t("停止 Samba 会断开共享连接")
        ) : a === "delete" || a === "remove-user" ? (
          <Stack gap="xs">
            <b>{msg(titles[draft.action])}</b>
            <Text>{draft.user || fullPath(draft.share)}</Text>
            {!draft.user && <Text c="dimmed">{t("保留目录和文件")}</Text>}
          </Stack>
        ) : undefined,
        a === "delete" ? "已解除共享" : a !== "service",
        a === "service" ? t("停止服务") : msg(titles[draft.action]),
        a === "service" && draft.enabled ? "samba" : undefined,
      );
    } catch (e) {
      report((e as Error).message);
    }
  }
  async function apply(value = draft) {
    pending(true);
    report("");
    try {
      await call("shares", "POST", { ...value, password }, true);
      close();
    } finally {
      if (value?.action !== "service") await refetch({ cancelRefetch: false });
      pending(false);
    }
  }
  const resource = a === "create" || a === "edit";
  const name = resource ? share.name : (draft?.user ?? "");
  const needUser = !!s.targets.length && !s.users.length && !s.shares.length;
  const users = () => open("add-user");
  const duplicate =
    a === "create" &&
    s.shares.some((sh) => sh.name.toLowerCase() === name.toLowerCase())
      ? t("共享名已占用")
      : a === "add-user" && s.users.includes(name)
        ? t("用户名已存在")
        : undefined;
  const invalid =
    !!duplicate ||
    (!!name &&
      (resource
        ? !validShareName(name)
        : !/^[a-z_][a-z0-9_-]{0,31}$/.test(name) ||
          /^(root|nobody|barenas)$/.test(name)));
  const valid = validPath(share.subpath);

  const ready = resource
    ? dirty &&
      valid &&
      share.path &&
      (share.guest || share.readers.length || share.writers.length)
    : validPassword(password) && password.length <= 128;
  const form = draft && (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !disabled && !conflict && !invalid && name) void save();
      }}
    >
      <Stack>
        {conflict && (
          <Alert color="yellow">{t("配置已变化，请重新打开")}</Alert>
        )}
        {message && <Alert color="red">{msg(message)}</Alert>}
        {a === "create" || a === "edit" ? (
          <>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <Select
                label={t("存储空间")}
                data={paths}
                value={share.path || null}
                allowDeselect={false}
                disabled={busy}
                onChange={(path) =>
                  edit(s.targets.find((t) => t.path === path)!)
                }
              />

              <TextInput
                label={t("子目录（选填）")}
                value={share.subpath}
                disabled={busy}
                error={
                  valid
                    ? undefined
                    : t(
                        "请用相对路径，不能含空段、点路径、首尾空格、控制字符、百分号或反斜杠",
                      )
                }
                onChange={(e) => edit({ subpath: e.currentTarget.value })}
              />
            </SimpleGrid>
            {valid && share.path && <code>{fullPath(share)}</code>}
            <TextInput
              label={t("共享名")}
              error={
                duplicate ??
                (invalid
                  ? t(
                      "共享名限 1–32 位英文字母、数字、下划线或短横线，以字母或数字开头，不能用 global、homes、printers",
                    )
                  : undefined)
              }
              value={share.name}
              disabled={busy || a === "edit"}
              onChange={(e) => edit({ name: e.currentTarget.value })}
            />
            <Group justify="space-between" gap="xs">
              <Text size="sm" c="dimmed">
                {s.users.length
                  ? t("请至少选择一项权限")
                  : t("尚未创建共享用户")}
              </Text>
              {!s.users.length && (
                <Guide
                  users
                  compact
                  disabled={busy || review.busy}
                  onClick={() => {
                    if (requestLeave(users)) {
                      cancel();
                      users();
                    }
                  }}
                />
              )}
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              {s.users.map((user) => (
                <Select
                  key={user}
                  label={user}
                  allowDeselect={false}
                  disabled={busy}
                  data={["禁止", "只读", "读写"].map((value) => ({
                    value,
                    label: msg(value),
                  }))}
                  value={
                    share.readers.includes(user)
                      ? "只读"
                      : share.writers.includes(user)
                        ? "读写"
                        : "禁止"
                  }
                  onChange={(v) =>
                    edit({
                      readers: [
                        ...share.readers.filter((n) => n !== user),
                        ...(v === "只读" ? [user] : []),
                      ],
                      writers: [
                        ...share.writers.filter((n) => n !== user),
                        ...(v === "读写" ? [user] : []),
                      ],
                    })
                  }
                />
              ))}
            </SimpleGrid>
            <Switch
              label={t("访客只读")}
              checked={share.guest}
              disabled={busy}
              onChange={(e) => edit({ guest: e.currentTarget.checked })}
            />
          </>
        ) : a === "add-user" || a === "password" ? (
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <TextInput
              label={t("用户名")}
              inputWrapperOrder={["label", "input", "description", "error"]}
              description={
                a === "add-user"
                  ? t("可复用本机普通用户，新用户仅用于文件共享")
                  : undefined
              }
              error={
                duplicate ??
                (invalid
                  ? t(
                      "用户名限 1–32 位小写英文字母、数字、下划线或短横线，以小写字母或下划线开头，不能用 root、nobody、barenas",
                    )
                  : undefined)
              }
              disabled={busy || a === "password"}
              value={draft.user}
              onChange={(e) =>
                modify({ ...draft, user: e.currentTarget.value })
              }
            />
            <PasswordInput
              label={t("密码")}
              visibilityToggleButtonProps={{
                "aria-label": t("显示或隐藏密码"),
              }}
              inputWrapperOrder={["label", "input", "description", "error"]}
              description={t(
                "8 至 128 位，仅限英文字母、数字和半角标点，不含空格",
              )}
              autoComplete="new-password"
              disabled={busy}
              value={password}
              onChange={(e) => change(e.currentTarget.value)}
            />
          </SimpleGrid>
        ) : null}

        <Group justify="end">
          <Button variant="default" disabled={review.busy} onClick={cancel}>
            {t("取消")}
          </Button>
          <Button
            type="submit"
            loading={review.busy}
            disabled={disabled || conflict || !name || invalid || !ready}
          >
            {t("保存")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
  return (
    <Stack>
      {review.modal(
        a
          ? {
              title: msg(titles[a]),
              anchored: true,
              size: "lg",
              form,
              close: cancel,
              prompt,
            }
          : undefined,
      )}
      {!draft && message && <Alert color="red">{msg(message)}</Alert>}
      {error && <Alert color="red">{msg(error.message)}</Alert>}
      <Paper>
        <Group justify="space-between">
          <ServiceSwitch
            busyAction={service?.Action}
            name={t("Samba 服务")}
            installed={s.installed}
            running={s.running}
            failed={s.failed}
            disabled={disabled}
            toggle={() => open("service", empty, "", !s.running)}
            inline
          />
        </Group>
      </Paper>
      <Stack>
        <Group justify="space-between">
          <b>
            <IconFolderShare className="module-icon" />
            {t("共享目录")}
          </b>
          <Button
            variant={needUser ? "default" : "light"}
            disabled={disabled || !s.targets.length}
            onClick={() =>
              open("create", {
                ...empty,
                ...only,
              })
            }
          >
            ＋ {t("新建共享")}
          </Button>
        </Group>
        {!s.targets.length ? (
          <EmptyState
            action={<Guide onClick={() => navigate("storage", "disks")} />}
          >
            {t("请先挂载数据卷")}
          </EmptyState>
        ) : (
          !s.shares.length && (
            <EmptyState action={needUser && <Guide users onClick={users} />} />
          )
        )}
        <CardGrid>
          {s.shares.map((sh) => (
            <Paper key={sh.name}>
              <div className="card-head">
                <b>
                  <IconFolderShare className="module-icon" />
                  {sh.name}
                </b>
                {fullPath(sh)}
              </div>
              {!s.targets.some(
                (t) => t.path === sh.path && t.source === sh.source,
              ) && <Alert color="red">{t("挂载不可用")}</Alert>}
              <Group mt="xs" gap="xs">
                <Badge color="blue">{t("只读")}</Badge>
                {[...sh.readers, ...(sh.guest ? [t("访客")] : [])].join(
                  t("、"),
                ) || "—"}
              </Group>
              <Group mt="xs" gap="xs">
                <Badge color="green">{t("读写")}</Badge>
                {sh.writers.join(t("、")) || "—"}
              </Group>
              <Group className="card-foot" justify="space-between">
                <Button
                  variant="subtle"
                  color="red"
                  leftSection={<IconUnlink size={15} />}
                  disabled={disabled}
                  onClick={() => open("delete", sh)}
                >
                  {t("解除共享")}
                </Button>
                <Button
                  variant="subtle"
                  leftSection={<IconEdit size={15} />}
                  disabled={disabled}
                  onClick={() => open("edit", sh)}
                >
                  {t("编辑")}
                </Button>
              </Group>
            </Paper>
          ))}
        </CardGrid>
      </Stack>
      <Stack>
        <Group justify="space-between">
          <b>
            <IconUser className="module-icon" />
            {t("共享用户")}
          </b>
          <Button
            variant={needUser ? "light" : "default"}
            disabled={disabled}
            onClick={() => open("add-user")}
          >
            ＋ {t("新建用户")}
          </Button>
        </Group>
        {!s.users.length && <EmptyState />}
        <CardGrid>
          {s.users.map((user) => (
            <Paper key={user}>
              <div className="card-head user-row">
                <b>
                  <IconUser className="module-icon" />
                  {user}
                </b>
                <Group justify="end">
                  <Button
                    variant="subtle"
                    color="red"
                    leftSection={<IconUserMinus size={15} />}
                    disabled={disabled}
                    onClick={() => open("remove-user", empty, user)}
                  >
                    {t("移除")}
                  </Button>
                  <Button
                    variant="subtle"
                    leftSection={<IconKey size={15} />}
                    disabled={disabled}
                    onClick={() => open("password", empty, user)}
                  >
                    {t("修改密码")}
                  </Button>
                </Group>
              </div>
            </Paper>
          ))}
        </CardGrid>
      </Stack>
    </Stack>
  );
}
