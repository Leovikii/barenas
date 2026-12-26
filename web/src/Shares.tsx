import { useLocations, useServices, type Target } from "./spaces";
import { useLocale } from "./locale";
import { useDraft, useDiscard } from "./draft";
import { useState } from "react";
import {
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  Paper,
  PasswordInput,
  Select,
  Stack,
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
  discovery: boolean;
  discoveryInstalled: boolean;
  targets: Target[];
  users: string[];
  shares: Share[];
  revision: string;
};
const titles = {
  install: "安装 Samba",
  service: "Samba 服务",
  discovery: "Windows 网络发现",
  create: "新建共享",
  edit: "编辑共享",
  delete: "删除共享",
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
    !["installed", "running", "discovery", "discoveryInstalled"].every(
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
    set({ action, share, user, enabled, revision: s!.revision });
  }
  const { guard, prompt, editor } = useDiscard(dirty || !!password);
  function cancel() {
    if (!busy) guard(close);
  }
  if (!s)
    return error ? <Alert color="red">{msg(error.message)}</Alert> : <Loader />;
  const disabled = !online || busy;
  const a = draft?.action;
  const share = draft?.share ?? empty;
  const conflict = !!draft && draft.revision !== s.revision;
  function edit(patch: Partial<Share>) {
    if (draft) modify({ ...draft, share: { ...share, ...patch } });
  }
  async function save() {
    pending(true);
    report("");
    try {
      await call("shares", "POST", { ...draft, password }, true);
      close();
    } catch (e) {
      report((e as Error).message);
    } finally {
      await refetch({ cancelRefetch: false });
      pending(false);
    }
  }
  return (
    <Stack>
      {error && <Alert color="red">{msg(error.message)}</Alert>}
      <Paper>
        <div className="speed">
          <b>Samba</b>
          {s.installed ? (
            <Switch
              label={s.running ? t("运行中") : t("已停止")}
              checked={s.running}
              disabled={disabled}
              onChange={() => open("service", empty, "", !s.running)}
            />
          ) : (
            <Button disabled={disabled} onClick={() => open("install")}>
              {t("安装 Samba")}
            </Button>
          )}
        </div>
      </Paper>
      {s.installed && (
        <>
          <Tabs.Panel value="shares">
            <Stack>
              <Group justify="flex-end">
                <Button
                  disabled={disabled || !s.targets.length}
                  onClick={() => open("create", { ...empty, ...only })}
                >
                  {t("新建共享")}
                </Button>
              </Group>
              {!s.targets.length && <Alert>{t("请先挂载数据卷")}</Alert>}
              {s.shares.map((sh) => (
                <Paper key={sh.name}>
                  <div className="speed">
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
                      {t("删除")}
                    </Button>
                  </Group>
                </Paper>
              ))}
            </Stack>
          </Tabs.Panel>
          <Tabs.Panel value="users">
            <Stack>
              <Group justify="flex-end">
                <Button disabled={disabled} onClick={() => open("add-user")}>
                  {t("新建用户")}
                </Button>
              </Group>
              {s.users.map((user) => (
                <Paper key={user}>
                  <div className="speed">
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
          <Tabs.Panel value="discovery">
            <Paper>
              <Switch
                label={t("Windows 网络发现")}
                checked={s.discovery}
                disabled={disabled || !s.running}
                onChange={() => open("discovery", empty, "", !s.discovery)}
              />
            </Paper>
          </Tabs.Panel>
        </>
      )}
      {draft && a && (
        <Modal
          {...editor}
          centered
          opened
          onClose={cancel}
          title={msg(titles[a])}
        >
          <Stack>
            {a === "create" || a === "edit" ? (
              <>
                <TextInput
                  label={t("共享名")}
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
                  onChange={(path) =>
                    edit(s.targets.find((t) => t.path === path)!)
                  }
                />
                {share.path && share.name && (
                  <small>
                    {share.path}/{share.name}
                  </small>
                )}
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
              </>
            ) : a === "add-user" || a === "password" ? (
              <>
                <TextInput
                  label={t("用户名")}
                  disabled={busy || a === "password"}
                  value={draft.user}
                  onChange={(e) =>
                    modify({ ...draft, user: e.currentTarget.value })
                  }
                />
                <PasswordInput
                  label={t("密码")}
                  autoComplete="new-password"
                  disabled={busy}
                  value={password}
                  onChange={(e) => change(e.currentTarget.value)}
                />
              </>
            ) : a === "delete" ? (
              t("删除共享 {name}，保留文件。").replace(
                "{name}",
                () => share.name,
              )
            ) : a === "remove-user" ? (
              t("移除 {name} 的 Samba 账号。").replace(
                "{name}",
                () => draft.user,
              )
            ) : a === "install" ? (
              t("安装并启用 Samba")
            ) : a === "discovery" && !s.discoveryInstalled ? (
              t("安装 wsdd2 并开启网络发现")
            ) : (
              (draft.enabled ? t("开启") : t("停用")) + msg(titles[a])
            )}
            {conflict && (
              <Alert color="yellow">{t("配置已变化，请重新打开")}</Alert>
            )}
            {message && <Alert color="red">{msg(message)}</Alert>}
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
                disabled={!online || conflict}
                onClick={save}
              >
                {a === "create" || a === "edit" ? t("应用") : t("确认")}
              </Button>
            </Group>
          </Stack>
        </Modal>
      )}
      {prompt}
    </Stack>
  );
}
