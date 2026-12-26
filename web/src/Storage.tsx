import { useFocusReturn } from "@mantine/hooks";
import { LoadingState, EmptyState, Capacity, notify } from "./feedback";
import { useReview, Diff, type Changes } from "./Components";
import { status, More } from "./Components";
import { usePools, useServices, memberPaths, type Pool } from "./spaces";
import { useLocale } from "./locale";
import { useField, useMemory, PageActions } from "./draft";
import { useState, useEffect } from "react";
import {
  Button,
  Checkbox,
  NumberInput,
  TextInput,
  Select,
  Modal,
  Group,
  Alert,
  Badge,
  Paper,
  Stack,
  Tabs,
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
function HealthTools({ online }: { online: boolean }) {
  const { t, msg } = useLocale();
  const { data, error } = useQuery({
    queryKey: ["components"],
    queryFn: status,
    staleTime: 0,
  });
  const [failure, report] = useState("");
  const review = useReview(online);
  async function check() {
    report("");
    try {
      const refresh = () =>
        queries.invalidateQueries({ queryKey: ["storage", "health"] });
      await review.review(["health"], "", null, refresh, refresh);
    } catch (e) {
      report((e as Error).message);
    }
  }
  return (
    <>
      {(error || failure) && (
        <Alert color="red">{msg(error?.message || failure)}</Alert>
      )}
      {data && !data.Installed.smartmontools && (
        <Button disabled={!online || review.busy} onClick={check}>
          {t("读取健康信息")}
        </Button>
      )}
      {review.modal()}
    </>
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
  const [selected, select] = useMemory<Volume | undefined>(
    page + "/selection",
    undefined,
  );

  useFocusReturn({ opened: !!selected });
  const { data, error } = useQuery({
    queryKey: ["storage"],
    queryFn: devices,
    staleTime: 0,
  });
  if (error) return <Alert color="red">{msg(error.message)}</Alert>;
  if (!data) return <LoadingState />;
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
  const editor = selected && (
    <VolumeEditor
      options={options}
      volume={selected}
      close={() => select(undefined)}
      online={online}
    />
  );
  return (
    <>
      {editor}{" "}
      {page === "spaces" ? (
        <Spaces options={options} select={select} online={online} />
      ) : (
        <>
          <Tabs.Panel value="disks">
            <Stack>
              {!disks.length && <EmptyState>{t("未发现物理磁盘")}</EmptyState>}
              {!!disks.length && (
                <div className="device-row device-head">
                  <span>{t("磁盘")}</span>
                  <span>{t("容量")}</span>
                  <span>{t("文件系统")}</span>
                  <span>{t("挂载点")}</span>
                  <span className="device-action">{t("操作")}</span>
                </div>
              )}
              {disks.map((d) => {
                const partitions = data.filter((p) => p.pkname === d.name);
                const volumes = partitions.length ? partitions : [d];
                const paths = [
                  ...new Set([
                    ...d.mountpoints,
                    ...volumes.flatMap((p) => p.mountpoints),
                  ]),
                ];
                return (
                  <Paper
                    key={d.name}
                    data-device={d.name}
                    style={{ overflowWrap: "anywhere" }}
                  >
                    <div className="device-row">
                      <div>
                        <b>{d.model || "/dev/" + d.name}</b>
                        {d.model && <small>/dev/{d.name}</small>}
                      </div>
                      <span>{size(d.size)}</span>
                      <div>
                        {volumes.length === 1
                          ? volumes[0].fstype ||
                            (d.canFormat ? t("空白") : t("文件系统未知"))
                          : volumes.length + " " + t("分区")}
                      </div>
                      <div>
                        {paths.length ? (
                          paths.join(", ")
                        ) : (
                          <Badge color="gray">{t("未挂载")}</Badge>
                        )}
                      </div>
                      <div className="device-action">
                        <Button
                          variant="default"
                          size="xs"
                          disabled={
                            !online ||
                            !d.canFormat ||
                            d.ro ||
                            !d.wwn ||
                            !!paths.length
                          }
                          onClick={() =>
                            select({
                              name: d.name,
                              size: d.size,
                              id: d.wwn,
                              action: "format",
                              fs: "",
                              target: "",
                            })
                          }
                        >
                          {t("格式化")}
                        </Button>
                        {(d.ro ||
                          paths.length > 0 ||
                          !d.canFormat ||
                          !d.wwn) && (
                          <small>
                            {d.ro
                              ? t("只读")
                              : paths.length
                                ? t("请先卸载")
                                : t("此磁盘受保护")}
                          </small>
                        )}
                      </div>
                    </div>
                    {d.wwn && <small>WWN {d.wwn}</small>}
                    {volumes.length > 1 &&
                      volumes.map((p) => (
                        <div className="member-row" key={p.name}>
                          <span>/dev/{p.name}</span>
                          <span>{size(p.size)}</span>
                          <span>{p.fstype || t("未知")}</span>
                          <span>{p.mountpoints.join(", ") || t("未挂载")}</span>
                        </div>
                      ))}
                  </Paper>
                );
              })}
            </Stack>
          </Tabs.Panel>
          <Tabs.Panel value="smart">
            <Stack>
              <HealthTools online={online} />
              {disks.length ? (
                disks.map((d) => <Disk key={d.name} disk={d} online={online} />)
              ) : (
                <EmptyState>{t("未发现物理磁盘")}</EmptyState>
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
      <div className="card-head">
        <b>
          {disk.model} /dev/{name}
        </b>
        {size(disk.size)}
      </div>
      {state !== "未安装 smartmontools" && (
        <div className="kv-row">
          <span>SMART</span>
          <Badge
            color={
              state === "正常"
                ? "green"
                : state === "告警" || error
                  ? "red"
                  : "blue"
            }
          >
            {msg(state)}
          </Badge>
        </div>
      )}
      {h && !h.at.startsWith("0001") && (
        <>
          <div className="kv-row">
            <span>{t("温度")}</span>
            {h.temp >= 55 ? <Badge color="yellow">{temp}</Badge> : temp}
          </div>
          <div className="kv-row">
            <span>{t("通电时间")}</span>
            {h.hours == null ? "—" : h.hours + " h"}
          </div>
          {state === "休眠" && (
            <small>
              {t("上次采样")} {new Date(h.at).toLocaleString(locale)}
            </small>
          )}
          <div className="readings">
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
                    <div className="kv-row" key={key}>
                      <span>{t(key)}</span>
                      {n > 0 ? <Badge color="red">{n}</Badge> : n}
                    </div>
                  ),
              )}
            {tran === "sata" ? (
              <div className="kv-row">
                <span>{t("主轴启停 / 磁头加载")}</span>
                {h.starts ?? "—"} / {h.loads ?? "—"}
              </div>
            ) : (
              <div className="kv-row">
                <span>{t("已用寿命 / 介质错误")}</span>
                {h.wear == null ? "—" : h.wear + "%"} / {h.mediaErrors ?? "—"}
              </div>
            )}
            {h.tests?.length > 0 && (
              <More label={t("自检记录")}>
                {h.tests.map((v: string, i: number) => (
                  <small key={i}>{v}</small>
                ))}
              </More>
            )}
            {state !== "休眠" && (
              <small>
                {t("采样于")} {new Date(h.at).toLocaleString(locale)}
              </small>
            )}
          </div>
        </>
      )}
      {supported && h && h.state !== "未安装 smartmontools" && (
        <Group mt="md">
          {["short", "long"].map((a) => (
            <Button
              key={a}
              variant="default"
              disabled={busy || !online || isFetching}
              onClick={() => setAction(a)}
            >
              {a === "short" ? t("短测") : t("长测")}
            </Button>
          ))}
        </Group>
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
function policyName(policy: string) {
  return policy === "epmfs"
    ? "已有目录中剩余空间最多"
    : policy === "mfs"
      ? "剩余空间最多"
      : policy;
}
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
  if (!pools) return <LoadingState />;
  const members = memberPaths(pools);
  const mounted = options.filter((v) => v.action === "unmount");
  const single = mounted.filter((v) => !members.has(v.target));
  function capacity(path: string) {
    const c = services?.Volumes.find((d) => d.Path === path);
    return c && <Capacity {...c} />;
  }
  return (
    <Stack>
      <PageActions>
        <Button disabled={!online} onClick={() => select(blank)}>
          ＋ {t("新建存储空间")}
        </Button>
      </PageActions>
      {!pools.length && !single.length && (
        <EmptyState>{t("暂无存储空间")}</EmptyState>
      )}
      {pools.map((p) => (
        <Paper key={p.target} style={{ overflowWrap: "anywhere" }}>
          <div className="card-head">
            <b>{p.target}</b>
            <Group gap="xs">
              <Badge color="blue">{t("合并")}</Badge>
              <Badge color={p.mounted ? "green" : "yellow"}>
                {p.mounted ? t("已挂载") : t("未挂载")}
              </Badge>
            </Group>
          </div>
          {p.mounted && capacity(p.target)}
          <Group mt="sm" gap="lg">
            <b>
              {t("成员")} ({p.members.length})
            </b>
            <span>{msg(policyName(p.policy))}</span>
            <span>
              {t("最少保留")} {p.minimum} GiB
            </span>
          </Group>
          {p.members.map((path) => {
            const disk = mounted.find((m) => m.target === path);
            return (
              <div key={path} className="member-row pool-member">
                <span>{path}</span>
                <span>{disk ? "/dev/" + disk.name : t("未挂载")}</span>
                <span>{disk?.fs}</span>
              </div>
            );
          })}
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
          <div className="card-head">
            <b>{v.target}</b>
            <Group gap="xs">
              <Badge color="blue">{t("独立")}</Badge>
              <Badge color="green">{t("已挂载")}</Badge>
              <span>{v.fs}</span>
              <span>/dev/{v.name}</span>
            </Group>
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
function VolumeEditor({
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
  const [plan, setPlan, reset, dirty] = useField(
    volume.action === "format" ? "storage/disks" : "spaces",
    volume,
  );
  const [token, setToken] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const review = useReview(online);
  const [changes, setChanges] = useState<Changes>();

  function cancel() {
    if (!busy && !review.busy) {
      reset();
      close();
    }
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
          ? t("格式化")
          : unmount
            ? t("卸载")
            : t("挂载");
  async function submit() {
    setBusy(true);
    setError("");
    try {
      if (!token) {
        await review.review(
          format ? [plan.fs] : pool ? ["pool"] : [],
          "",
          null,
          async () => {
            const result = await call("storage/preview", "POST", plan, true);
            if (typeof result?.token !== "string" || !result.token)
              throw Error("预览失败");
            setToken(result.token);
            setChanges(result.changes);
          },
        );
      } else {
        await call(
          "storage/apply",
          "POST",
          { token, confirm: format ? confirm : plan.id },
          true,
        );
        await refreshStorage();
        notify();
        reset();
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
  const danger = unmount || plan.action === "delete";
  useEffect(() => {
    if (danger) void submit();
  }, []);
  const valid = (path: string) =>
    /^\/srv\/[a-zA-Z0-9][a-zA-Z0-9_]{0,47}$/.test(path);
  const invalidPool =
    pool &&
    (pool.members.length < (creating ? 2 : 1) ||
      pool.members.length > 32 ||
      pool.members.includes(pool.target) ||
      new Set(pool.members).size !== pool.members.length ||
      pool.members.some((m) => !valid(m)) ||
      pool.minimum > 1048576);
  function back() {
    if (busy || review.busy) return;
    if (review.panel) review.back();
    else if (token && !danger) {
      setToken("");
      setConfirm("");
    } else cancel();
  }
  const form = (
    <Stack inert={busy} style={{ overflowWrap: "anywhere" }}>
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
                label: "/dev/" + v.name + " — " + v.fs + " — " + size(v.size),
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
                error={
                  plan.target !== "/srv/" && !valid(plan.target)
                    ? t("挂载目录格式无效")
                    : undefined
                }
                description={t(
                  "/srv/ 后接 1–48 位字母、数字或下划线，以字母或数字开头",
                )}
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
                          "/dev/" + v.name + " — " + v.fs + " — " + size(v.size)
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
                          label={t("成员挂载点") + " — " + v.name}
                          error={
                            !valid(checked.target)
                              ? t("挂载目录格式无效")
                              : undefined
                          }
                          disabled={busy}
                          value={checked.target}
                          onChange={(e) =>
                            updateMounts(
                              pending.map((m) =>
                                m === checked
                                  ? {
                                      ...m,
                                      target: e.currentTarget.value,
                                    }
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
                  {t("复用")} — {path}
                </div>
              ))}
              {pending.map((m) => (
                <div key={m.name}>
                  {t("挂载")} — /dev/{m.name} — {m.fs} → {m.target}
                </div>
              ))}
              <div>
                {msg(policyName(pool.policy))} — {pool.minimum} GiB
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
              <div className="kv-row">
                <b>/dev/{plan.name}</b>
                {size(plan.size)}
              </div>
              <code>{plan.id}</code>
              {format && !token ? (
                <Select
                  label={t("文件系统")}
                  data={["xfs", "ext4"]}
                  allowDeselect={false}
                  disabled={busy}
                  placeholder={t("请选择文件系统")}
                  value={plan.fs || null}
                  onChange={(fs) => fs && setPlan({ ...plan, fs })}
                />
              ) : (
                <div>
                  {format ? t("GPT 单分区 ") : ""}
                  {plan.fs}
                </div>
              )}
            </>
          )}
          {format ? null : unmount || token ? (
            <div>
              {plan.target} — {unmount ? t("取消开机挂载") : t("开机自动挂载")}
            </div>
          ) : (
            <TextInput
              label={t("挂载目录")}
              error={
                plan.target !== "/srv/" && !valid(plan.target)
                  ? t("挂载目录格式无效")
                  : undefined
              }
              description={t(
                "/srv/ 后接 1–48 位字母、数字或下划线，以字母或数字开头",
              )}
              value={plan.target}
              disabled={busy}
              onChange={(e) =>
                setPlan({ ...plan, target: e.currentTarget.value })
              }
            />
          )}
          {token && format && (
            <>
              <Alert color="red">{t("格式化将清除盘上数据，无法撤销")}</Alert>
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
      {token && changes && <Diff changes={changes} />}
      {error && <Alert color="red">{msg(error)}</Alert>}
      {invalidPool && dirty && pool?.members.length !== 0 && !token && (
        <Alert color="yellow">{t("请核对成员数量和挂载点")}</Alert>
      )}
      <Group justify="end" key={token || "form"}>
        <Button
          data-autofocus
          autoFocus={!!token}
          variant="default"
          disabled={busy}
          onClick={back}
        >
          {token && !danger ? t("返回") : t("取消")}
        </Button>
        <Button
          loading={busy || review.busy}
          color={token && (format || danger) ? "red" : undefined}
          disabled={
            !online ||
            (!danger &&
              (!dirty ||
                (format
                  ? !plan.fs
                  : !valid(plan.target) ||
                    (pool ? invalidPool : !plan.name)))) ||
            (!!token && format && confirm !== plan.id)
          }
          onClick={submit}
        >
          {token
            ? t("确认{action}").replace("{action}", title)
            : danger
              ? t("重试")
              : t("预览")}
        </Button>
      </Group>
    </Stack>
  );
  return (
    <Modal
      opened
      returnFocus={false}
      onClose={back}
      title={review.panel ? t("变更预览") : title}
      closeButtonProps={{ "aria-label": t("关闭窗口") }}
    >
      {review.panel ?? form}
    </Modal>
  );
}
