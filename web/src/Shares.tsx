import { LoadingState, EmptyState } from "./feedback";
import { useAction } from "./Components";
import { useLocations, useServices, type Target } from "./spaces";
import { useLocale } from "./locale";
import { useDraft, useLeavePrompt, PageActions } from "./draft";
import { useState } from "react";
import {
  Alert,
  Button,
  Group,
  Paper,
  PasswordInput,
  Select,
  Stack,
  SimpleGrid,
  Switch,
  Tabs,
  TextInput,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { call } from "./api";

type Share = Target & {
  name: string;
  guest: boolean;
  readers: string[];
  writers: string[];
};
type State = {
  installed: boolean;
  running: boolean;
  failed: boolean;
  discovery: boolean;
  discoveryInstalled: boolean;
  targets: Target[];
  users: string[];
  shares: Share[];
  revision: string;
};
const titles = {
  service: "Samba 服务",
  discovery: "Windows 网络发现",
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
  path: "",
  source: "",
  guest: false,
  readers: [],
  writers: [],
};
const names = (v: unknown) =>
  Array.isArray(v) && v.every((x) => typeof x === "string");
const target = (v: Target) =>
  typeof v?.path === "string" && typeof v.source === "string";
async function read(): Promise<State> {
  const v = await call("shares");
  if (
    !v ||
    ![
      "installed",
      "running",
      "failed",
      "discovery",
      "discoveryInstalled",
    ].every((k) => typeof v[k] === "boolean") ||
    typeof v.revision !== "string" ||
    !names(v.users) ||
    !Array.isArray(v.targets) ||
    !v.targets.every(target) ||
    !Array.isArray(v.shares) ||
    !v.shares.every(
      (s: Share) =>
        target(s) &&
        typeof s.name === "string" &&
        typeof s.guest === "boolean" &&
        names(s.readers) &&
        names(s.writers),
    )
  )
    throw Error("共享配置无效");
  return v;
}
export default function Shares({ online }: { online: boolean }) {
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
  const [password, change] = useState("");
  const [busy, pending] = useState(false);
  const [message, report] = useState("");
  function close() {
    set(undefined);
    change("");
    report("");
  }
  function open(action: Action, share = empty, user = "", enabled = false) {
    const value = { action, share, user, enabled, revision: s!.revision };
    if (
      action === "discovery" ||
      action === "service" ||
      action === "delete" ||
      action === "remove-user"
    ) {
      void save(value);
      return;
    }
    set(value);
  }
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
    if (draft) modify({ ...draft, share: { ...share, ...patch } });
  }
  async function save(value = draft) {
    const draft = value;
    const a = draft?.action;
    if (!draft) return;
    report("");
    try {
      const features = (
        a === "discovery" ? !s?.discoveryInstalled : !s?.installed
      )
        ? [a === "discovery" ? "discovery" : "samba"]
        : [];
      await review.run(
        features,
        () => apply(draft),
        async () => {
          const next = (await refetch()).data;
          if (!next) return;
          if (
            (a === "service" && next.running) ||
            (a === "discovery" && next.discovery)
          )
            close();
          else if (a !== "service" && a !== "discovery" && !s?.installed)
            modify({ ...draft, revision: next.revision });
        },
        a === "service" && !draft.enabled
          ? t("停止 Samba 会断开共享连接")
          : a === "delete" || a === "remove-user"
            ? msg(titles[draft.action]) +
              " — " +
              (draft.user ||
                draft.share.path +
                  "/" +
                  draft.share.name +
                  " — " +
                  t("保留目录和文件"))
            : undefined,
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
      await refetch({ cancelRefetch: false });
      pending(false);
    }
  }
  const resource = a === "create" || a === "edit";
  const name = resource ? share.name : (draft?.user ?? "");
  const invalid = !!name && !/^[a-z][a-z0-9_]{0,29}$/.test(name);
  const bytes = new TextEncoder().encode(password).length;
  const ready = resource
    ? dirty &&
      share.path &&
      (share.guest || share.readers.length || share.writers.length)
    : bytes >= 8 && bytes <= 128;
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
          <div className="settings-grid">
            <TextInput
              label={t("共享名")}
              error={invalid ? t("名称格式无效") : undefined}
              value={share.name}
              disabled={busy || a === "edit"}
              onChange={(e) => edit({ name: e.currentTarget.value })}
            />
            <Select
              label={t("存储空间")}
              data={paths}
              value={share.path || null}
              allowDeselect={false}
              disabled={busy}
              onChange={(path) => edit(s.targets.find((t) => t.path === path)!)}
            />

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
            <Switch
              label={t("访客只读")}
              checked={share.guest}
              disabled={busy}
              onChange={(e) => edit({ guest: e.currentTarget.checked })}
            />
          </div>
        ) : a === "add-user" || a === "password" ? (
          <div className="settings-grid">
            <TextInput
              label={t("用户名")}
              error={invalid ? t("名称格式无效") : undefined}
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
              description={t("密码需为 8 至 128 字节，不能包含换行")}
              autoComplete="new-password"
              disabled={busy}
              value={password}
              onChange={(e) => change(e.currentTarget.value)}
            />
          </div>
        ) : null}
        {resource && share.path && share.name && (
          <code>
            {share.path}/{share.name}
          </code>
        )}
        {resource && !s.users.length && (
          <Alert>{t("请先创建用户或启用访客只读")}</Alert>
        )}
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
        a ? { title: msg(titles[a]), form, close: cancel, prompt } : undefined,
      )}
      {!draft && message && <Alert color="red">{msg(message)}</Alert>}
      {error && <Alert color="red">{msg(error.message)}</Alert>}
      <Tabs.Panel value="shares">
        <Stack>
          <Paper>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Switch
                label={t("Samba 服务")}
                description={
                  !s.installed ? t("未安装") : s.failed ? t("异常") : undefined
                }
                checked={s.running}
                disabled={disabled}
                onChange={() => open("service", empty, "", !s.running)}
              />
              <Switch
                label={t("Windows 网络发现")}
                description={t(
                  "让 Windows 在网络中发现此设备，通过 IP 访问无需开启",
                )}
                checked={s.discovery}
                disabled={disabled}
                onChange={() => open("discovery", empty, "", !s.discovery)}
              />
            </SimpleGrid>
          </Paper>
          <PageActions>
            <Button
              disabled={disabled || !s.targets.length}
              onClick={() => open("create", { ...empty, ...only })}
            >
              ＋ {t("新建共享")}
            </Button>
          </PageActions>
          {!s.targets.length && <Alert>{t("请先挂载数据卷")}</Alert>}
          {!s.shares.length && s.targets.length > 0 && <EmptyState />}
          {s.shares.map((sh) => (
            <Paper key={sh.name}>
              <div className="card-head">
                <b>{sh.name}</b>
                {sh.path}/{sh.name}
              </div>
              {!s.targets.some(
                (t) => t.path === sh.path && t.source === sh.source,
              ) && <Alert color="red">{t("挂载不可用")}</Alert>}
              <small>
                {t("只读")}{" "}
                {[...sh.readers, ...(sh.guest ? [t("访客")] : [])].join(
                  t("、"),
                ) || "—"}
              </small>
              <small>
                {t("读写")} {sh.writers.join(t("、")) || "—"}
              </small>
              <Group mt="md">
                <Button
                  variant="default"
                  disabled={disabled}
                  onClick={() => open("edit", sh)}
                >
                  {t("编辑")}
                </Button>
                <Button
                  variant="default"
                  disabled={disabled}
                  onClick={() => open("delete", sh)}
                >
                  {t("解除共享")}
                </Button>
              </Group>
            </Paper>
          ))}
        </Stack>
      </Tabs.Panel>
      <Tabs.Panel value="users">
        <Stack>
          <PageActions>
            <Button disabled={disabled} onClick={() => open("add-user")}>
              ＋ {t("新建用户")}
            </Button>
          </PageActions>
          {!s.users.length && <EmptyState />}
          {s.users.map((user) => (
            <Paper key={user}>
              <div className="card-head">
                <b>{user}</b>
                <Group>
                  <Button
                    variant="default"
                    disabled={disabled}
                    onClick={() => open("password", empty, user)}
                  >
                    {t("修改密码")}
                  </Button>
                  <Button
                    variant="default"
                    disabled={disabled}
                    onClick={() => open("remove-user", empty, user)}
                  >
                    {t("移除")}
                  </Button>
                </Group>
              </div>
            </Paper>
          ))}
        </Stack>
      </Tabs.Panel>
    </Stack>
  );
}
