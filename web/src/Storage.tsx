import { usePools, useServices, memberPaths, type Pool } from "./spaces";
import { useLocale } from "./locale";
import { useDiscard } from "./draft";
import { useState, type ReactNode } from "react";
import {
  Button,
  Checkbox,
  NumberInput,
  TextInput,
  Select,
  Modal,
  Group,
  Alert,
  Loader,
  Paper,
  Stack,
  Tabs,
  Menu,
  SegmentedControl,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { call, queries, refreshStorage } from "./api";
import { size } from "./size";

type Device = {
  tran: string;
  canFormat: boolean;
  name: string;
  model: string;
  type: string;
  pkname: string;
  ro: boolean;
  wwn: string;
  uuid: string;
  fstype: string;
  size: number;
  mountpoints: string[];
};

async function devices(): Promise<Device[]> {
  const rows = await call("storage");
  if (
    !Array.isArray(rows) ||
    !rows.every(
      (d) =>
        d &&
        [
          "tran",
          "name",
          "model",
          "type",
          "pkname",
          "wwn",
          "uuid",
          "fstype",
        ].every((k) => typeof d[k] === "string") &&
        typeof d.canFormat === "boolean" &&
        typeof d.ro === "boolean" &&
        Number.isFinite(d.size) &&
        Array.isArray(d.mountpoints) &&
        d.mountpoints.every((m: unknown) => typeof m === "string"),
    )
  )
    throw Error("磁盘数据无效");
  return rows;
}

type Props = { page: "storage" | "spaces"; online: boolean };
type PlanPool = Pool & { mounts?: Volume[] };
type Volume = {
  pool?: PlanPool;
  action: "format" | "mount" | "unmount" | "create" | "update" | "delete";
  name: string;
  id: string;
  size: number;
  fs: string;
  target: string;
};
function Tools({
  feature,
  online,
  children,
  busy,
  setBusy,
}: {
  feature: string;
  online: boolean;
  children?: ReactNode;
  busy: boolean;
  setBusy: (b: boolean) => void;
}) {
  const { t, msg } = useLocale();
  const [message, report] = useState("");
  const { data, error, refetch } = useQuery({
    queryKey: ["storage", "tools"],
    staleTime: 0,
    enabled: !!feature,
    queryFn: async () => {
      const result = await call("storage/tools");
      for (const key of ["xfs", "ext4", "pool", "health"]) {
        if (
          !Array.isArray(result?.[key]) ||
          !result[key].every((p: unknown) => typeof p === "string")
        )
          throw Error("组件状态无效");
      }
      return result as Record<string, string[]>;
    },
  });
  if (!feature) return children;
  if (error) return <Alert color="red">{msg(error.message)}</Alert>;
  if (!data) return <Loader size="sm" />;
  const packages = data[feature];
  if (!packages?.length) return children;
  async function install() {
    setBusy(true);
    report("");
    try {
      await call("storage/tools", "POST", { feature, packages }, true);
      if (feature === "health")
        await queries.invalidateQueries({ queryKey: ["storage", "health"] });
    } catch (e) {
      report((e as Error).message);
    } finally {
      await refetch();
      setBusy(false);
    }
  }
  return (
    <Stack gap="xs">
      {message && <Alert color="red">{msg(message)}</Alert>}
      <Button loading={busy} disabled={!online || busy} onClick={install}>
        {t("安装")} {packages.join(t("、"))}
      </Button>
    </Stack>
  );
}

function asVolume(d: Device): Volume {
  const path = d.mountpoints[0];
  return {
    name: d.name,
    size: d.size,
    id: d.uuid,
    fs: d.fstype,
    action: path ? "unmount" : "mount",
    target: path ?? "/srv/disk_" + d.uuid.slice(0, 8),
  };
}
export default function Storage({ page, online }: Props) {
  const { t, msg } = useLocale();
  const [selected, select] = useState<Volume>();
  const [installing, setInstalling] = useState(false);
  const { data, error } = useQuery({
    queryKey: ["storage"],
    queryFn: devices,
    staleTime: 0,
  });
  if (error) return <Alert color="red">{msg(error.message)}</Alert>;
  if (!data) return <Loader />;
  const disks = data.filter((d) => d.type === "disk");
  const options = data
    .filter(
      (d) =>
        !d.ro &&
        d.uuid &&
        ["disk", "part"].includes(d.type) &&
        ["ext4", "xfs"].includes(d.fstype) &&
        (!d.mountpoints.length ||
          (d.mountpoints.length === 1 && d.mountpoints[0].startsWith("/srv/"))),
    )
    .map(asVolume);
  return (
    <>
      {selected && (
        <VolumeDialog
          options={options}
          volume={selected}
          close={() => select(undefined)}
          online={online}
        />
      )}
      {page === "spaces" ? (
        <Spaces options={options} select={select} online={online} />
      ) : (
        <>
          <Tabs.Panel value="disks">
            <Stack>
              {!disks.length && <Paper>{t("未发现物理磁盘")}</Paper>}
              {disks.map((d) => {
                const partitions = data.filter((p) => p.pkname === d.name);
                const volumes = partitions.length ? partitions : [d];
                const paths = volumes.flatMap((p) => p.mountpoints);
                return (
                  <Paper
                    key={d.name}
                    data-device={d.name}
                    style={{ overflowWrap: "anywhere" }}
                  >
                    <div className="speed">
                      <b>
                        {d.model} /dev/{d.name}
                      </b>
                      {size(d.size)}
                    </div>
                    <div className="speed">
                      <span>
                        {[
                          ...new Set(
                            volumes.map((p) => p.fstype).filter(Boolean),
                          ),
                        ].join(" · ") ||
                          (d.canFormat ? t("空白") : t("文件系统未知"))}
                        {d.ro ? t(" · 只读") : ""}
                      </span>
                      {paths.join(" · ") || t("未挂载")}
                    </div>
                    <details>
                      <summary>{t("详情")}</summary>
                      {d.wwn && <small>WWN {d.wwn}</small>}
                      {volumes.map((p) => (
                        <small key={p.name}>
                          /dev/{p.name} · {p.fstype || t("未知")} ·{" "}
                          {size(p.size)} ·{" "}
                          {p.mountpoints.join(" · ") || t("未挂载")}
                          {p.uuid && " · UUID " + p.uuid}
                        </small>
                      ))}
                    </details>
                    {d.canFormat && (
                      <Button
                        mt="md"
                        disabled={!online}
                        onClick={() =>
                          select({
                            name: d.name,
                            size: d.size,
                            id: d.wwn,
                            action: "format",
                            fs: "xfs",
                            target: "/srv/",
                          })
                        }
                      >
                        {t("初始化并挂载")}
                      </Button>
                    )}
                  </Paper>
                );
              })}
            </Stack>
          </Tabs.Panel>
          <Tabs.Panel value="smart">
            <Stack>
              <Tools
                feature="health"
                online={online}
                busy={installing}
                setBusy={setInstalling}
              />
              {disks.length ? (
                disks.map((d) => <Disk key={d.name} disk={d} online={online} />)
              ) : (
                <Paper>{t("未发现物理磁盘")}</Paper>
              )}
            </Stack>
          </Tabs.Panel>
        </>
      )}
    </>
  );
}
function Disk({ disk, online }: { disk: Device; online: boolean }) {
  const { t, msg, locale } = useLocale();
  const { name, wwn, tran } = disk;
  const [action, setAction] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const supported = !!wwn && ["sata", "nvme"].includes(tran);
  const {
    data: h,
    error,
    isFetching,
  } = useQuery({
    queryKey: ["storage", "health", name, wwn],
    enabled: supported,
    staleTime: 60000,
    queryFn: async () => {
      const h = await call("health?" + new URLSearchParams({ name, wwn }));
      if (
        typeof h?.state !== "string" ||
        !Number.isFinite(Date.parse(h.at)) ||
        ![
          h.temp,
          h.hours,
          h.starts,
          h.loads,
          h.wear,
          h.mediaErrors,
          h.reallocated ?? null,
          h.pending ?? null,
          h.uncorrectable ?? null,
        ].every((n) => n === null || Number.isFinite(n)) ||
        !(
          h.tests === null ||
          (Array.isArray(h.tests) &&
            h.tests.every((t: unknown) => typeof t === "string"))
        )
      )
        throw Error("健康数据无效");
      void queries.invalidateQueries({ queryKey: ["storage", "services"] });
      return h;
    },
  });
  const state = !supported
    ? "未识别"
    : error
      ? error.message
      : (h?.state ?? "读取中");
  const temp = h?.temp == null ? "—" : h.temp + " °C";
  async function start() {
    setBusy(true);
    try {
      setMessage((await call("health", "POST", { name, wwn, action })).state);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setAction("");
      setBusy(false);
    }
  }
  return (
    <Paper>
      <div className="speed">
        <b>
          {disk.model} /dev/{name}
        </b>
        {size(disk.size)}
      </div>
      <div className="speed">
        <span>SMART</span>
        {msg(state)}
      </div>
      {h && !h.at.startsWith("0001") && (
        <>
          <div className="speed">
            <span>{t("温度")}</span>
            {temp}
          </div>
          <div className="speed">
            <span>{t("通电时间")}</span>
            {h.hours == null ? "—" : h.hours + " h"}
          </div>
          {state === "休眠" && (
            <small>
              {t("上次采样")} {new Date(h.at).toLocaleString(locale)}
            </small>
          )}
          <details>
            <summary>{t("详情")}</summary>
            {tran === "sata" &&
              (
                [
                  ["重映射扇区", h.reallocated],
                  ["待处理扇区", h.pending],
                  ["不可校正扇区", h.uncorrectable],
                ] as const
              ).map(
                ([key, n]) =>
                  n != null && (
                    <div className="speed" key={key}>
                      <span>{t(key)}</span>
                      {n}
                    </div>
                  ),
              )}
            {tran === "sata" ? (
              <div className="speed">
                <span>{t("主轴启停 / 磁头加载")}</span>
                {h.starts ?? "—"} / {h.loads ?? "—"}
              </div>
            ) : (
              <div className="speed">
                <span>{t("已用寿命 / 介质错误")}</span>
                {h.wear == null ? "—" : h.wear + "%"} / {h.mediaErrors ?? "—"}
              </div>
            )}
            {h.tests?.length > 0 && (
              <details>
                <summary>{t("自检记录")}</summary>
                {h.tests.map((v: string, i: number) => (
                  <small key={i}>{v}</small>
                ))}
              </details>
            )}
            {state !== "休眠" && (
              <small>
                {t("采样于")} {new Date(h.at).toLocaleString(locale)}
              </small>
            )}
          </details>
        </>
      )}
      {supported && h && h.state !== "未安装 smartmontools" && (
        <Menu>
          <Menu.Target>
            <Button
              mt="md"
              variant="default"
              disabled={busy || !online || isFetching}
            >
              {t("自检")}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            {["short", "long"].map((a) => (
              <Menu.Item key={a} onClick={() => setAction(a)}>
                {a === "short" ? t("短测") : t("长测")}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      )}
      {message && <small role="status">{msg(message)}</small>}
      <Modal
        closeButtonProps={{ "aria-label": t("关闭窗口") }}
        opened={!!action}
        onClose={() => !busy && setAction("")}
        title={action === "short" ? t("短测") : t("长测")}
        centered
      >
        {t("自检可能唤醒 /dev/{name}。").replace("{name}", () => name)}
        <Group justify="flex-end" mt="md">
          <Button
            data-autofocus
            variant="default"
            disabled={busy}
            onClick={() => setAction("")}
          >
            {t("取消")}
          </Button>
          <Button loading={busy} disabled={!online} onClick={start}>
            {t("开始自检")}
          </Button>
        </Group>
      </Modal>
    </Paper>
  );
}
function merged(action: Volume["action"], pool: Pool): Volume {
  return {
    action,
    pool,
    target: pool.target,
    id: pool.target,
    fs: "mergerfs",
    name: "",
    size: 0,
  };
}
const blank: Volume = {
  action: "mount",
  name: "",
  fs: "",
  size: 0,
  target: "/srv/",
  id: "",
};
function Spaces({
  options,
  select,
  online,
}: {
  options: Volume[];
  select: (v: Volume) => void;
  online: boolean;
}) {
  const { t, msg } = useLocale();
  const { data: pools, error } = usePools();
  const { data: services } = useServices();
  if (error) return <Alert color="red">{msg(error.message)}</Alert>;
  if (!pools) return <Loader />;
  const members = memberPaths(pools);
  const mounted = options.filter((v) => v.action === "unmount");
  const single = mounted.filter((v) => !members.has(v.target));
  function capacity(path: string) {
    const c = services?.Volumes.find((d) => d.Path === path);
    return (
      c && (
        <small>
          {t("可用")} {size(c.availableBytes)} /{" "}
          {size(c.availableBytes + c.usedBytes)}
        </small>
      )
    );
  }
  return (
    <Stack>
      <Group justify="flex-end">
        <Button disabled={!online} onClick={() => select(blank)}>
          {t("新建存储空间")}
        </Button>
      </Group>
      {!pools.length && !single.length && <Paper>{t("暂无存储空间")}</Paper>}
      {pools.map((p) => (
        <Paper key={p.target} style={{ overflowWrap: "anywhere" }}>
          <div className="speed">
            <b>{p.target}</b>
            <span>
              {t("合并")} · {p.mounted ? t("已挂载") : t("未挂载")}
            </span>
          </div>
          {p.mounted && capacity(p.target)}
          <details>
            <summary>
              {t("成员")} · {p.members.length}
            </summary>
            {p.members.map((path) => {
              const disk = mounted.find((m) => m.target === path);
              return (
                <small key={path}>
                  {path} ·{" "}
                  {disk ? "/dev/" + disk.name + " · " + disk.fs : t("未挂载")}
                </small>
              );
            })}
            <small>
              {p.policy} · {t("最少保留")} {p.minimum} GiB
            </small>
          </details>
          <Group mt="md">
            {(["update", "delete"] as const).map((a) => (
              <Button
                key={a}
                variant="default"
                disabled={!online || !p.mounted}
                onClick={() => select(merged(a, p))}
              >
                {a === "update" ? t("编辑") : t("删除")}
              </Button>
            ))}
          </Group>
        </Paper>
      ))}
      {single.map((v) => (
        <Paper
          key={v.target}
          data-device={v.name}
          style={{ overflowWrap: "anywhere" }}
        >
          <div className="speed">
            <b>{v.target}</b>
            <span>
              {t("独立")} · {v.fs} · /dev/{v.name}
            </span>
          </div>
          {capacity(v.target)}
          <Button
            mt="md"
            variant="default"
            disabled={!online}
            onClick={() => select(v)}
          >
            {t("卸载")}
          </Button>
        </Paper>
      ))}
    </Stack>
  );
}
function VolumeDialog({
  options,
  volume,
  close,
  online,
}: {
  options: Volume[];
  volume: Volume;
  close: () => void;
  online: boolean;
}) {
  const { t, msg } = useLocale();
  const [plan, setPlan] = useState(volume);
  const [token, setToken] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { guard, prompt, editor } = useDiscard(
    JSON.stringify(plan) !== JSON.stringify(volume) || !!confirm,
  );
  function cancel() {
    if (!busy) guard(close);
  }
  const format = plan.action === "format",
    unmount = plan.action === "unmount";
  const creating = volume.action === "mount";
  const pool = plan.pool;
  const free = options.filter((v) => v.action === "mount");
  const pending = pool?.mounts ?? [];
  const selected = pending.map((m) => m.target);
  const existing =
    pool?.members.slice(0, pool.members.length - pending.length) ?? [];
  function updateMounts(mounts: Volume[]) {
    change({ mounts, members: [...existing, ...mounts.map((m) => m.target)] });
  }
  const change = (patch: Partial<PlanPool>) => {
    if (pool)
      setPlan({
        ...plan,
        target: patch.target ?? plan.target,
        id: patch.target ?? plan.id,
        pool: { ...pool, ...patch },
      });
  };
  const title = creating
    ? t("新建存储空间")
    : plan.action === "update"
      ? t("编辑合并空间")
      : plan.action === "delete"
        ? t("删除合并空间")
        : format
          ? t("初始化并挂载")
          : unmount
            ? t("卸载")
            : t("挂载");
  async function submit() {
    setBusy(true);
    setError("");
    try {
      if (!token) {
        const result = await call("storage/preview", "POST", plan, true);
        if (typeof result?.token !== "string" || !result.token)
          throw Error("预览失败");
        setToken(result.token);
      } else {
        await call(
          "storage/apply",
          "POST",
          { token, confirm: format ? confirm : plan.id },
          true,
        );
        await refreshStorage();
        close();
      }
    } catch (e) {
      setError((e as Error).message);
      setToken("");
      setConfirm("");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Modal {...editor} centered opened onClose={cancel} title={title}>
        <Stack style={{ overflowWrap: "anywhere" }}>
          {creating && !token && (
            <>
              <SegmentedControl
                fullWidth
                disabled={busy}
                value={pool ? "merged" : "single"}
                data={[
                  { label: t("独立"), value: "single" },
                  { label: t("合并"), value: "merged" },
                ]}
                onChange={(mode) =>
                  setPlan(
                    mode === "single"
                      ? blank
                      : merged("create", {
                          target: "/srv/pool",
                          members: [],
                          policy: "epmfs",
                          minimum: 4,
                          revision: "",
                          mounted: false,
                        }),
                  )
                }
              />
              {!pool && (
                <Select
                  label={t("磁盘")}
                  disabled={busy}
                  allowDeselect={false}
                  value={plan.name || null}
                  data={free.map((v) => ({
                    label:
                      "/dev/" + v.name + " · " + v.fs + " · " + size(v.size),
                    value: v.name,
                  }))}
                  onChange={(name) => {
                    const disk = free.find((v) => v.name === name);
                    if (disk) setPlan({ ...disk, target: plan.target });
                  }}
                />
              )}
              {((!pool && !free.length) || (pool && !options.length)) && (
                <small>{t("没有可用的文件系统")}</small>
              )}
            </>
          )}
          {pool ? (
            <>
              {!token && plan.action !== "delete" ? (
                <>
                  <TextInput
                    label={t("挂载目录")}
                    value={pool.target}
                    disabled={busy || plan.action !== "create"}
                    onChange={(e) => change({ target: e.currentTarget.value })}
                  />
                  <Checkbox.Group
                    label={t("成员")}
                    value={existing}
                    onChange={(members) =>
                      change({ members: [...members, ...selected] })
                    }
                  >
                    <Stack gap="xs" mt="sm">
                      {options
                        .filter((v) => v.action === "unmount")
                        .map(({ target: path }) => (
                          <Checkbox
                            key={path}
                            label={path}
                            value={path}
                            disabled={busy}
                          />
                        ))}
                    </Stack>
                  </Checkbox.Group>
                  {creating &&
                    free.map((v) => {
                      const checked = pending.find((m) => m.name === v.name);
                      return (
                        <Stack gap="xs" key={v.name}>
                          <Checkbox
                            disabled={busy}
                            checked={!!checked}
                            label={
                              "/dev/" +
                              v.name +
                              " · " +
                              v.fs +
                              " · " +
                              size(v.size)
                            }
                            onChange={() =>
                              updateMounts(
                                checked
                                  ? pending.filter((m) => m !== checked)
                                  : [...pending, v],
                              )
                            }
                          />
                          {checked && (
                            <TextInput
                              label={t("成员挂载点") + " · " + v.name}
                              disabled={busy}
                              value={checked.target}
                              onChange={(e) =>
                                updateMounts(
                                  pending.map((m) =>
                                    m === checked
                                      ? { ...m, target: e.currentTarget.value }
                                      : m,
                                  ),
                                )
                              }
                            />
                          )}
                        </Stack>
                      );
                    })}
                  <Select
                    label={t("创建策略")}
                    data={[
                      { value: "epmfs", label: t("已有目录中剩余空间最多") },
                      { value: "mfs", label: t("剩余空间最多") },
                    ]}
                    value={pool.policy}
                    allowDeselect={false}
                    disabled={busy}
                    onChange={(policy) => policy && change({ policy })}
                  />
                  <NumberInput
                    label={t("最小剩余空间")}
                    suffix=" GiB"
                    allowDecimal={false}
                    min={0}
                    disabled={busy}
                    value={pool.minimum}
                    onChange={(v) => change({ minimum: Number(v) })}
                  />
                </>
              ) : (
                <>
                  <b>{pool.target}</b>
                  {existing.map((path) => (
                    <div key={path}>
                      {t("复用")} · {path}
                    </div>
                  ))}
                  {pending.map((m) => (
                    <div key={m.name}>
                      {t("挂载")} · /dev/{m.name} · {m.fs} → {m.target}
                    </div>
                  ))}
                  <div>
                    {pool.policy} · {pool.minimum} GiB
                  </div>
                  {plan.action !== "create" && (
                    <Alert color="yellow">
                      {t("将中断合并空间访问，原盘文件保留")}
                    </Alert>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              {plan.name && (
                <>
                  <b>
                    /dev/{plan.name} · {size(plan.size)}
                  </b>
                  <div>{plan.id}</div>
                  {format && !token ? (
                    <Select
                      label={t("文件系统")}
                      data={["xfs", "ext4"]}
                      allowDeselect={false}
                      disabled={busy}
                      value={plan.fs}
                      onChange={(fs) => fs && setPlan({ ...plan, fs })}
                    />
                  ) : (
                    <div>
                      {format ? t("GPT 单分区 · ") : ""}
                      {plan.fs}
                    </div>
                  )}
                </>
              )}
              {unmount || token ? (
                <div>
                  {plan.target} ·{" "}
                  {unmount ? t("取消开机挂载") : t("开机自动挂载")}
                </div>
              ) : (
                <TextInput
                  label={t("挂载目录")}
                  value={plan.target}
                  disabled={busy}
                  onChange={(e) =>
                    setPlan({ ...plan, target: e.currentTarget.value })
                  }
                />
              )}
              {token && format && (
                <>
                  <Alert color="red">
                    {t("格式化将清除盘上数据，无法撤销")}
                  </Alert>
                  <TextInput
                    label={t("输入完整 WWN 确认")}
                    disabled={busy}
                    value={confirm}
                    onChange={(e) => setConfirm(e.currentTarget.value)}
                  />
                </>
              )}
              {token && unmount && (
                <Alert color="yellow">{t("卸载会中断共享及容器访问")}</Alert>
              )}
            </>
          )}
          {error && <Alert color="red">{msg(error)}</Alert>}
          <Group justify="flex-end">
            <Button
              data-autofocus
              variant="default"
              disabled={busy}
              onClick={cancel}
            >
              {t("取消")}
            </Button>
            <Tools
              feature={format ? plan.fs : pool ? "pool" : ""}
              online={online}
              busy={busy}
              setBusy={setBusy}
            >
              <Button
                loading={busy}
                color={
                  token && (format || unmount || plan.action === "delete")
                    ? "red"
                    : undefined
                }
                disabled={
                  !online ||
                  (!!token && format && confirm !== plan.id) ||
                  (creating &&
                    (pool
                      ? pool.members.length < 2 ||
                        new Set(pool.members).size !== pool.members.length
                      : !plan.name))
                }
                onClick={submit}
              >
                {token
                  ? t("确认{action}").replace("{action}", title)
                  : t("预览")}
              </Button>
            </Tools>
          </Group>
        </Stack>
      </Modal>
      {prompt}
    </>
  );
}
