import { useFocusReturn } from "@mantine/hooks";
import { LoadingState, EmptyState, Capacity, notify } from "./feedback";
import { useAction } from "./Components";
import { status, More } from "./Components";
import { usePools, useServices, memberPaths, type Pool } from "./spaces";
import { useLocale } from "./locale";
import { useField, useMemory, PageActions } from "./draft";
import { useState } from "react";
import {
  Button,
  Checkbox,
  NumberInput,
  Text,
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
import { Failure, call, queries, refreshStorage } from "./api";
import { size } from "./size";

const disabledReasons: Record<string, string> = {
  system: "系统盘或交换设备无法格式化",
  readonly: "只读",
  mounted: "已挂载，仅支持格式化空白盘",
  unknownfs: "已有其他文件系统，无法挂载或重新格式化",
  filesystem: "已有文件系统，请在存储空间管理",
  partition: "已有分区，不支持重新格式化",
  identity: "无法核实唯一磁盘标识，请重新检测",
  size: "磁盘容量不足 512 MiB",
  unsupported: "仅支持空白物理盘",
};
const restrictions: Record<string, string> = {
  pool: "请先移出成员或解除合并",
  share: "请先解除文件共享",
  container: "请通过 Docker 修改或移除以下容器挂载，停用容器仍会保留引用",
  engine: "无法核对容器挂载，请先启动 Docker",
  docker: "请恢复 Docker 连接后重试",
  samba: "请检查 Samba 配置后重试",
};
type Device = {
  blocked?: string;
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
        (d.blocked === undefined || typeof d.blocked === "string") &&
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

type Props = {
  navigate: (page: "spaces" | "shares" | "docker") => void;
  page: "storage" | "spaces";
  online: boolean;
};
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
  const review = useAction(online);
  async function check() {
    report("");
    try {
      const refresh = () =>
        queries.invalidateQueries({ queryKey: ["storage", "health"] });
      await review.run(["health"], refresh, refresh);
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
export default function Storage({ page, online, navigate }: Props) {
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
      navigate={navigate}
      model={disks.find((d) => d.name === selected.name)?.model}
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
                            {msg(
                              disabledReasons[d.blocked ?? ""] ??
                                "无法确认安全，请重新检测",
                            )}
                            {(d.blocked === "filesystem" ||
                              d.blocked === "mounted") && (
                              <Button
                                variant="subtle"
                                size="compact-xs"
                                onClick={() => navigate("spaces")}
                              >
                                {t("存储空间")}
                              </Button>
                            )}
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
                disks.map((d) => <Disk key={d.name} disk={d} />)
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
function Disk({ disk }: { disk: Device }) {
  const { t, msg, locale } = useLocale();
  const { name, wwn, tran } = disk;
  const supported = !!wwn && ["sata", "nvme"].includes(tran);
  const { data: h, error } = useQuery({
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
              <More context={name} label={t("自检记录")}>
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
          {p.mounted ? (
            capacity(p.target)
          ) : (
            <small>{t("请先恢复成员挂载和合并空间")}</small>
          )}
          <small>{t("卸载成员前请先移出成员或解除合并")}</small>
          <Group mt="sm" gap="lg">
            <b>
              {t("成员")} ({p.members.length})
            </b>
            <span>{msg(policyName(p.policy))}</span>
            <span>
              {t("最少保留")} {p.minimum} GiB
            </span>
          </Group>
          <Text size="sm" c="dimmed">
            {t("卸载成员前，请先编辑移出成员或解除合并")}
          </Text>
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
                {a === "update" ? t("编辑") : t("解除合并")}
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
  navigate,
  model,
  options,
  volume,
  close,
  online,
}: {
  options: Volume[];
  volume: Volume;
  navigate: Props["navigate"];
  model?: string;
  close: () => void;
  online: boolean;
}) {
  const { t, msg } = useLocale();
  const [plan, setPlan, reset, dirty] = useField(
    volume.action === "format" ? "storage/disks" : "spaces",
    volume,
  );
  const [token, setToken] = useState("");
  const [blocks, setBlocks] = useState<Failure["blocks"]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const review = useAction(online);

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
        ? t("解除合并")
        : format
          ? t("格式化")
          : unmount
            ? t("卸载")
            : t("挂载");
  async function submit() {
    setBusy(true);
    setError("");
    setBlocks([]);
    try {
      const finish = async () => {
        await refreshStorage();
        reset();
        close();
      };
      if (token) {
        await call("storage/apply", "POST", { token }, true);
        await finish();
        notify();
      } else if (format) {
        await review.run(
          [plan.fs],
          async () => {
            const result = await call("storage/preview", "POST", plan, true);
            if (typeof result?.token !== "string" || !result.token)
              throw Error("预览失败");
            setToken(result.token);
          },
          undefined,
          undefined,
          false,
        );
      } else {
        await review.run(pool && !danger ? ["pool"] : [], async () => {
          await call("storage", "POST", plan, true);
          await finish();
        });
      }
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof Failure) setBlocks(e.blocks);
      setToken("");
    } finally {
      setBusy(false);
    }
  }
  const danger = unmount || plan.action === "delete";

  const valid = (path: string) =>
    /^\/srv\/[a-zA-Z0-9][a-zA-Z0-9_]{0,47}$/.test(path);
  const invalidPool =
    pool &&
    (pool.members.length < (creating ? 2 : 1) ||
      pool.members.length > 32 ||
      pool.members.includes(pool.target) ||
      new Set(pool.members).size !== pool.members.length ||
      pool.members.some((m) => !valid(m)) ||
      !Number.isFinite(pool.minimum) ||
      pool.minimum < 0 ||
      pool.minimum > 1048576);
  function back() {
    if (busy || review.busy) return;
    if (review.panel) review.back();
    else if (token) {
      setToken("");
    } else cancel();
  }
  const form = (
    <Stack inert={busy} style={{ overflowWrap: "anywhere" }}>
      {creating && (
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
          {plan.action !== "delete" ? (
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
                step={10}
                max={1048576}
                suffix=" GiB"
                allowNegative={false}
                allowDecimal={false}
                min={0}
                disabled={busy}
                value={Number.isFinite(pool.minimum) ? pool.minimum : ""}
                onChange={(v) =>
                  change({ minimum: v === "" ? NaN : Number(v) })
                }
              />
            </>
          ) : (
            <>
              <b>{pool.target}</b>
              {existing.map((path) => {
                const disk = options.find((v) => v.target === path);
                return (
                  <div key={path}>
                    {t("保留独立挂载")} {path} {disk ? size(disk.size) : "—"}
                  </div>
                );
              })}
              <Alert color="yellow">
                {t("将中断合并空间访问，原盘文件保留")}
              </Alert>
            </>
          )}
        </>
      ) : (
        <>
          {plan.name && (
            <>
              <div className="kv-row">
                <b>
                  {model} /dev/{plan.name}
                </b>
                {size(plan.size)}
              </div>
              <code>
                {format ? "WWN " : ""}
                {plan.id}
              </code>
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
          {format ? null : unmount ? (
            <div>
              {plan.target} — {t("取消开机挂载")}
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
          {token && (
            <>
              <Alert color="red">{t("格式化将清除盘上数据，无法撤销")}</Alert>
            </>
          )}
          {unmount && (
            <Alert color="yellow">{t("卸载会中断共享及容器访问")}</Alert>
          )}
        </>
      )}

      {plan.action === "update" &&
        volume.pool?.members.some((m) => !existing.includes(m)) && (
          <Alert color="yellow">
            {t("移出后无法从合并路径访问该成员上的文件")}
          </Alert>
        )}
      {plan.action === "update" && (
        <Alert color="yellow">{t("将中断合并空间访问，原盘文件保留")}</Alert>
      )}
      {blocks.length ? (
        <Alert color="red">
          {blocks.map(({ code, name, path }, i) => (
            <div key={i}>
              {msg(restrictions[code] ?? error)} {name} {path}
            </div>
          ))}
          {blocks.some((b) => b.code === "share") && (
            <Button
              variant="subtle"
              onClick={() => {
                cancel();
                navigate("shares");
              }}
            >
              {t("文件共享")}
            </Button>
          )}
          {blocks.some((b) =>
            ["engine", "docker", "container"].includes(b.code),
          ) && (
            <Button
              variant="subtle"
              onClick={() => {
                cancel();
                navigate("docker");
              }}
            >
              Docker
            </Button>
          )}
        </Alert>
      ) : (
        error && <Alert color="red">{msg(error)}</Alert>
      )}
      {invalidPool && dirty && pool?.members.length !== 0 && (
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
          {token ? t("返回") : t("取消")}
        </Button>
        <Button
          loading={busy || review.busy}
          color={token || danger ? "red" : undefined}
          disabled={
            !online ||
            (!danger &&
              (!dirty ||
                (format
                  ? !plan.fs
                  : !valid(plan.target) || (pool ? invalidPool : !plan.name))))
          }
          onClick={submit}
        >
          {token || danger
            ? t("确认{action}").replace("{action}", title)
            : format
              ? t("预览")
              : t("保存")}
        </Button>
      </Group>
    </Stack>
  );
  return (
    <Modal
      opened
      returnFocus={false}
      onClose={back}
      title={review.panel ? t("安装组件") : title}
      closeButtonProps={{ "aria-label": t("关闭窗口") }}
    >
      {review.panel ?? form}
    </Modal>
  );
}
