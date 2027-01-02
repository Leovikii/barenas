import { useTasks } from "./Task";
import { Permissions } from "./Permissions";
import { PresetNumber } from "./PresetNumber";
import {
  IconArrowRight,
  IconActivity,
  IconDatabase,
  IconServer,
  IconMoon,
  IconPlug,
  IconShieldCheck,
  IconPlugOff,
  IconEraser,
  IconEdit,
  IconUnlink,
} from "@tabler/icons-react";
import {
  CardGrid,
  AppModal,
  LoadingState,
  Guide,
  EmptyState,
  Capacity,
  notify,
} from "./feedback";
import { useAction } from "./Components";
import { readPower, type Disk } from "./Power";
import { usePools, useServices, memberPaths, type Pool } from "./spaces";
import { useLocale } from "./locale";
import { useField, useMemory } from "./draft";
import { useEffect, useState } from "react";
import {
  Button,
  Tooltip,
  Checkbox,
  Text,
  TextInput,
  Select,
  Group,
  Alert,
  Badge,
  Paper,
  Stack,
  Tabs,
  Switch,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { Failure, call, queries } from "./api";
import { size } from "./size";

const disabledReasons: Record<string, string> = {
  system: "系统盘",
  readonly: "只读",
  mounted: "已挂载",
  busy: "设备正在使用",
  fstab: "请先解除 fstab 中的挂载引用",
  identity: "缺少标识",
  size: "容量不足",
  unsupported: "不支持",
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
  return parseDevices(await call("storage"));
}
function parseDevices(rows: unknown): Device[] {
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
  navigate: (
    page: "storage" | "shares" | "docker" | "settings",
    section?: string,
    source?: "idle",
  ) => void;
  page: "disks" | "merged";
  online: boolean;
};
type Volume = {
  pool?: Pool;
  action: "format" | "mount" | "unmount" | "create" | "update" | "delete";
  name: string;
  id: string;
  size: number;
  fs: string;
  target: string;
};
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
  const storageTask = useTasks().find(
    (x) => x.Running && (x.Kind === "format" || x.Kind === "volume"),
  );
  const { t, msg } = useLocale();
  const [selected, select] = useMemory<Volume | undefined>(
    "storage/" + page + "/selection",
    undefined,
  );

  const restore = useQuery<Volume | null>({
    queryKey: ["restore-volume", page],
    enabled: false,
  }).data;
  useEffect(() => {
    if (restore && !selected) {
      select(restore);
      queries.setQueryData(["restore-volume", page], null);
    }
  }, [restore, selected, select, page]);
  const { data, error, isFetching } = useQuery({
    queryKey: ["storage"],
    queryFn: devices,
    staleTime: 0,
  });
  const {
    data: pools,
    error: poolError,
    isFetching: refreshingPools,
  } = usePools();
  const canChange = online && !storageTask && !isFetching && !refreshingPools;
  const { data: services } = useServices();
  const {
    data: power,
    error: powerError,
    refetch,
  } = useQuery({
    queryKey: ["storage", "power"],
    queryFn: readPower,
    enabled: page === "disks",
    staleTime: 0,
  });
  const review = useAction(online);
  const [detail, show] = useState<{ smart: Device } | { idle: Disk }>();
  const [align, setAlign] = useState<Volume>();

  const closeAlign = () => setAlign(undefined);
  const closeDetail = () => show(undefined);
  if (error) return <Alert color="red">{msg(error.message)}</Alert>;
  if (!data) return <LoadingState />;
  const disks = data.filter((d) => d.type === "disk");
  const options = data
    .filter(
      (d) =>
        /^(sd[a-z]+[0-9]*|nvme[0-9]+n[0-9]+(p[0-9]+)?)$/.test(d.name) &&
        !d.ro &&
        d.uuid &&
        ["disk", "part"].includes(d.type) &&
        ["ext4", "xfs"].includes(d.fstype) &&
        (!d.mountpoints.length ||
          (d.mountpoints.length === 1 && d.mountpoints[0].startsWith("/srv/"))),
    )
    .map(asVolume);
  const parent = (name: string) =>
    data.find((d) => d.name === name)?.pkname || name;
  const occupied = new Set([
    ...data.flatMap((d) => d.mountpoints),
    ...(pools ?? []).map((p) => p.target),
    ...(services?.Volumes ?? []).map((v) => v.Path),
  ]);
  const members = memberPaths(
    (pools ?? []).filter(
      (p) =>
        selected?.action === "create" || p.target !== selected?.pool?.target,
    ),
  );
  const single = options.filter(
    (v) => v.action === "unmount" && !members.has(v.target),
  );
  const partitions = (name: string) =>
    options.filter((v) => parent(v.name) === name);
  const editor = (
    <VolumeEditor
      occupied={occupied}
      page={page}
      navigate={navigate}
      model={disks.find((d) => d.name === parent(selected?.name ?? ""))?.model}
      options={
        page === "merged" ? single : partitions(parent(selected?.name ?? ""))
      }
      volume={selected}
      close={() => select(undefined)}
      online={online}
    />
  );
  return (
    <>
      {storageTask && (
        <Text role="status">
          {t("正在应用")} {storageTask.Target}
        </Text>
      )}
      {editor}
      <AppModal opened={!!align} onClose={closeAlign} title={t("统一权限")}>
        {align && (
          <Permissions
            target={{ path: align.target, source: "UUID=" + align.id }}
            online={online}
            close={closeAlign}
          />
        )}
      </AppModal>
      {page === "merged" ? (
        <Tabs.Panel value="merged">
          {poolError ? (
            <Alert color="red">{msg(poolError.message)}</Alert>
          ) : !pools ? (
            <LoadingState />
          ) : (
            <Spaces
              occupied={occupied}
              navigate={navigate}
              options={options}
              pools={pools}
              services={services}
              select={select}
              online={canChange}
            />
          )}
        </Tabs.Panel>
      ) : (
        <Tabs.Panel value="disks">
          {review.modal(
            detail &&
              ("smart" in detail
                ? {
                    title: "SMART",
                    close: closeDetail,
                    size: "lg",
                    form: (
                      <Smart
                        disk={detail.smart}
                        online={online}
                        review={review}
                      />
                    ),
                  }
                : power
                  ? {
                      title: t("休眠设置"),
                      size: "sm",
                      close: closeDetail,
                      form: (
                        <Idle
                          d={detail.idle}
                          power={power}
                          online={online}
                          review={review}
                          refresh={refetch}
                          close={closeDetail}
                        />
                      ),
                    }
                  : undefined),
          )}
          {powerError && <Alert color="red">{msg(powerError.message)}</Alert>}
          {power?.Installed && (
            <Group justify="end" mb="md">
              <Button
                variant="default"
                size="xs"
                rightSection={<IconArrowRight size={15} />}
                onClick={() => navigate("settings", "logs", "idle")}
              >
                {t("休眠日志")}
              </Button>
            </Group>
          )}
          {!disks.length && <EmptyState>{t("未发现物理磁盘")}</EmptyState>}
          <CardGrid>
            {disks.map((d) => {
              const choices = d.blocked === "system" ? [] : partitions(d.name);
              const reason = d.blocked || "";
              const blocked = ["mounted", "busy", "fstab"].includes(reason);
              const tip =
                reason === "mounted"
                  ? t("请先卸载后再格式化")
                  : msg(disabledReasons[reason] || "");
              const mounted = choices.filter((v) => v.action === "unmount");
              const smart = !!d.wwn && ["sata", "nvme"].includes(d.tran);
              const mount = choices.some((v) => v.action === "mount");
              const unmount = choices.some((v) => v.action === "unmount");
              const timer = power?.Disks.find(
                (x) => x.ID === d.wwn && x.Name === d.name,
              );
              const parts = data.filter((p) => p.pkname === d.name);
              const volumes = parts.length ? parts : [d];
              const paths = [
                ...new Set([
                  ...d.mountpoints,
                  ...volumes.flatMap((p) => p.mountpoints),
                ]),
              ];
              const capacities =
                services?.Volumes.filter((v) => paths.includes(v.Path)) ?? [];
              const metadata = (
                <Text
                  component="span"
                  className="disk-meta"
                  size="xs"
                  c="dimmed"
                >
                  WWN {d.wwn || "—"}{" "}
                  {!d.canFormat &&
                    !blocked &&
                    msg(disabledReasons[d.blocked || ""] || "不支持")}
                </Text>
              );
              return (
                <Paper
                  key={d.name}
                  data-device={d.name}
                  p="lg"
                  style={{ overflowWrap: "anywhere" }}
                >
                  <Group justify="space-between" gap="xs">
                    <Group className="disk-name" gap="xs">
                      <b>
                        <IconServer className="module-icon" />
                        {d.model}
                      </b>
                      <Text size="sm" c="dimmed">
                        /dev/{d.name}
                      </Text>
                    </Group>
                    <Group gap="sm" ml="auto">
                      {smart && <Temperature disk={d} />}
                      <b>{size(d.size)}</b>
                    </Group>
                  </Group>
                  <Group mt="sm" gap="xs" justify="space-between" wrap="nowrap">
                    <Group gap="xs" miw={0}>
                      <Badge size="md" color="blue">
                        {volumes.length === 1
                          ? volumes[0].fstype ||
                            (d.canFormat ? t("空白") : t("文件系统未知"))
                          : volumes.length + " " + t("分区")}
                      </Badge>
                      <Badge
                        size="md"
                        color={
                          paths.length || d.blocked === "mounted"
                            ? "green"
                            : "gray"
                        }
                      >
                        {paths.length
                          ? t("已挂载") + " " + paths.join(", ")
                          : d.blocked === "mounted"
                            ? t("已挂载")
                            : t("未挂载")}
                      </Badge>
                      {timer?.State === "休眠" && (
                        <Badge size="md" color="gray">
                          {t("休眠中")}
                        </Badge>
                      )}
                    </Group>
                    {smart && (
                      <Button
                        size="xs"
                        variant="subtle"
                        ml="auto"
                        flex="none"
                        leftSection={<IconActivity size={15} />}
                        disabled={!online}
                        onClick={() => show({ smart: d })}
                      >
                        SMART
                      </Button>
                    )}
                  </Group>
                  {capacities.map((v, i) => (
                    <div key={v.Path} className="disk-capacity">
                      {paths.length > 1 && <small>{v.Path}</small>}
                      <Capacity {...v} extra={i === 0 ? metadata : null} />
                    </div>
                  ))}
                  {!capacities.length && metadata}
                  {(d.canFormat || blocked || timer || choices.length > 0) && (
                    <Group
                      className="card-foot disk-foot"
                      gap="xs"
                      wrap="wrap-reverse"
                      justify="space-between"
                    >
                      {(d.canFormat || blocked) && (
                        <Tooltip
                          disabled={!blocked}
                          label={tip}
                          events={{ hover: true, focus: true, touch: true }}
                        >
                          <span
                            role={blocked ? "group" : undefined}
                            tabIndex={blocked ? 0 : undefined}
                            aria-label={
                              blocked ? t("格式化") + " " + tip : undefined
                            }
                          >
                            <Button
                              variant="subtle"
                              color="red"
                              leftSection={<IconEraser size={15} />}
                              size="xs"
                              disabled={!canChange || !d.canFormat}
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
                          </span>
                        </Tooltip>
                      )}
                      <Group gap={6} className="disk-actions">
                        {mounted.map((v) => (
                          <Button
                            key={v.target}
                            leftSection={<IconShieldCheck size={15} />}
                            size="xs"
                            variant="subtle"
                            disabled={!online}
                            onClick={() => setAlign(v)}
                          >
                            {t("统一权限")}
                            {mounted.length > 1 && " " + v.target}
                          </Button>
                        ))}
                        {timer && (
                          <Button
                            size="xs"
                            color={timer.Minutes ? "rose" : "gray"}
                            variant="subtle"
                            leftSection={<IconMoon size={15} />}
                            onClick={() => show({ idle: timer })}
                          >
                            {timer.Minutes
                              ? t("休眠 {minutes} 分钟").replace(
                                  "{minutes}",
                                  String(timer.Minutes),
                                )
                              : t("休眠设置")}
                          </Button>
                        )}
                        {choices.length > 0 && (
                          <Button
                            variant={mount ? "light" : "subtle"}
                            leftSection={
                              mount ? (
                                <IconPlug size={15} />
                              ) : (
                                <IconPlugOff size={15} />
                              )
                            }
                            size="xs"
                            disabled={!canChange}
                            onClick={() => select(choices[0])}
                          >
                            {mount && unmount
                              ? t("挂载或卸载")
                              : mount
                                ? t("挂载")
                                : t("卸载")}
                          </Button>
                        )}
                      </Group>
                    </Group>
                  )}
                </Paper>
              );
            })}
          </CardGrid>
        </Tabs.Panel>
      )}
    </>
  );
}
let reading = 0;
const queue: (() => void)[] = [];
async function readHealth(signal: AbortSignal, params: URLSearchParams) {
  if (reading === 2) await new Promise<void>((resolve) => queue.push(resolve));
  else reading++;
  try {
    signal.throwIfAborted();
    return await call("health?" + params);
  } finally {
    const next = queue.shift();
    if (next) next();
    else reading--;
  }
}
function useHealth({ name, wwn }: Device, card = false) {
  return useQuery({
    queryKey: ["storage", "health", name, wwn],
    staleTime: card ? 0 : Infinity,
    queryFn: async ({ signal }) => {
      const h = await readHealth(signal, new URLSearchParams({ name, wwn }));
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
      return h;
    },
  });
}
function Temperature({ disk }: { disk: Device }) {
  const { data, error } = useHealth(disk, true);
  if (error || data?.temp == null) return null;
  const temp = data.temp + " °C";
  return data.temp >= 55 ? (
    <Badge size="md" color="yellow">
      {temp}
    </Badge>
  ) : (
    <Text size="sm">{temp}</Text>
  );
}
function Smart({
  disk,
  online,
  review,
}: {
  disk: Device;
  online: boolean;
  review: ReturnType<typeof useAction>;
}) {
  const { t, msg, locale } = useLocale();
  const { name, tran } = disk;
  const [failure, report] = useState("");
  const { data: h, error, refetch, isFetching } = useHealth(disk);
  const state = error ? error.message : (h?.state ?? "读取中");
  const temp = h?.temp == null ? "—" : h.temp + " °C";
  return (
    <Stack>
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
          <div className="readings">
            <div className="kv-row">
              <span>{t("温度")}</span>
              {h.temp >= 55 ? <Badge color="yellow">{temp}</Badge> : temp}
            </div>
            <div className="kv-row">
              <span>{t("通电时间")}</span>
              {h.hours == null ? "—" : h.hours + " h"}
            </div>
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
            <div className="kv-row" style={{ gridColumn: "1 / -1" }}>
              <span>{t("最近自检")}</span>
              {h.tests?.[0] || "—"}
            </div>
          </div>
          <small>
            {state === "休眠" ? t("上次采样") : t("采样于")}{" "}
            {new Date(h.at).toLocaleString(locale)}
          </small>
        </>
      )}
      {failure && <Alert color="red">{msg(failure)}</Alert>}
      <Group justify="end">
        {state === "未安装 smartmontools" ? (
          <Button
            disabled={!online || review.busy}
            onClick={async () => {
              try {
                const refresh = () =>
                  queries.invalidateQueries({
                    queryKey: ["storage", "health"],
                  });
                await review.run(["health"], refresh, refresh);
              } catch (e) {
                report((e as Error).message);
              }
            }}
          >
            {t("安装 smartmontools")}
          </Button>
        ) : (
          <Button
            disabled={!online}
            loading={isFetching}
            onClick={() => void refetch()}
          >
            {t("刷新")}
          </Button>
        )}
      </Group>
    </Stack>
  );
}
function Idle({
  review,
  d,
  power,
  online,
  refresh,
  close,
}: {
  review: ReturnType<typeof useAction>;
  d: Disk;
  power: Awaited<ReturnType<typeof readPower>>;
  online: boolean;
  refresh: () => Promise<unknown>;
  close: () => void;
}) {
  const { t, msg } = useLocale();
  const [revision, setRevision] = useState(power.Revision);
  const [enabled, toggle] = useState(d.Minutes > 0);
  const [minutes, set] = useState(d.Minutes || 30);
  const [error, report] = useState("");
  const conflict =
    revision !== power.Revision || !power.Disks.some((x) => x.ID === d.ID);
  const value = enabled ? minutes : 0;
  async function apply() {
    report("");
    try {
      await review.run(
        power.Installed ? [] : ["idle"],
        async () => {
          const Timers = Object.fromEntries(
            power.Disks.map((x) => [x.ID, x.ID === d.ID ? value : x.Minutes]),
          );
          await call(
            "power",
            "POST",
            { Action: "idle", Revision: revision, Timers },
            true,
          );
          await refresh();
          close();
        },
        async () => {
          const latest = queries.getQueryData<typeof power>([
            "storage",
            "power",
          ]);
          if (latest?.Installed) setRevision(latest.Revision);
        },
      );
    } catch (e) {
      report((e as Error).message);
    }
  }
  return (
    <Stack>
      <b>
        {d.Model} /dev/{d.Name}
      </b>
      <Switch
        label={t("自动休眠")}
        checked={enabled}
        disabled={review.busy}
        onChange={(e) => toggle(e.currentTarget.checked)}
      />
      <PresetNumber
        kind="Idle"
        label={t("空闲时间")}
        inputLabel={t("空闲时间（分钟）")}
        disabled={!enabled || review.busy}
        value={minutes}
        onChange={set}
      />
      {(conflict || error) && (
        <Alert color="red">
          {conflict ? t("配置已变化，请重新打开") : msg(error)}
        </Alert>
      )}
      <Group justify="end">
        <Button disabled={review.busy} variant="default" onClick={close}>
          {t("取消")}
        </Button>
        <Button
          disabled={
            !online ||
            conflict ||
            value === d.Minutes ||
            !Number.isInteger(value) ||
            (enabled && value < 1) ||
            value > 1440
          }
          loading={review.busy}
          onClick={apply}
        >
          {t("应用")}
        </Button>
      </Group>
    </Stack>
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
function policyName(policy: string) {
  return policy === "epmfs"
    ? "已有目录中剩余空间最多"
    : policy === "mfs"
      ? "剩余空间最多"
      : policy;
}
function Spaces({
  occupied,
  navigate,
  pools,
  services,
  options,
  select,
  online,
}: {
  occupied: Set<string>;
  navigate: Props["navigate"];
  pools: Pool[];
  services: ReturnType<typeof useServices>["data"];
  options: Volume[];

  select: (v: Volume) => void;
  online: boolean;
}) {
  const { t, msg } = useLocale();
  const members = memberPaths(pools);
  const mounted = options.filter((v) => v.action === "unmount");
  const single = mounted.filter((v) => !members.has(v.target));
  let target = "/srv/pool";
  for (let n = 2; occupied.has(target); n++) target = "/srv/pool" + n;
  function capacity(path: string) {
    const c = services?.Volumes.find((d) => d.Path === path);
    return c && <Capacity {...c} />;
  }
  return (
    <Stack>
      <Group justify="end">
        <Button
          variant="light"
          disabled={!online || single.length < 2}
          onClick={() =>
            select(
              merged("create", {
                target,
                members: [],
                policy: "epmfs",
                minimum: 4,
                revision: "",
                mounted: false,
              }),
            )
          }
        >
          ＋ {t("新建合并")}
        </Button>
      </Group>
      {!pools.length && (
        <EmptyState
          action={
            single.length < 2 && (
              <Guide onClick={() => navigate("storage", "disks")} />
            )
          }
        >
          {single.length < 2
            ? t("至少需要 2 个已挂载存储卷，请先在物理磁盘中挂载")
            : t("暂无数据")}
        </EmptyState>
      )}
      <CardGrid>
        {pools.map((p) => (
          <Paper key={p.target} style={{ overflowWrap: "anywhere" }}>
            <div className="card-head">
              <b>
                <IconDatabase className="module-icon" />
                {p.target}
              </b>
              <Group gap="xs">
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
            <Group mt="sm" gap="xs">
              <Badge color="gray">{msg(policyName(p.policy))}</Badge>
              <Badge color="blue">
                {t("保留")} ≥ {p.minimum} GiB
              </Badge>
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
            <Group className="card-foot" justify="space-between">
              {(["delete", "update"] as const).map((a) => (
                <Button
                  key={a}
                  variant="subtle"
                  color={a === "delete" ? "red" : undefined}
                  leftSection={
                    a === "delete" ? (
                      <IconUnlink size={15} />
                    ) : (
                      <IconEdit size={15} />
                    )
                  }
                  disabled={!online || !p.mounted}
                  onClick={() => select(merged(a, p))}
                >
                  {a === "update" ? t("编辑") : t("解除合并")}
                </Button>
              ))}
            </Group>
          </Paper>
        ))}
      </CardGrid>
    </Stack>
  );
}
function VolumeEditor({
  occupied,
  page,
  navigate,
  model,
  options,
  volume,
  close,
  online,
}: {
  options: Volume[];
  occupied: Set<string>;
  page: Props["page"];
  volume?: Volume;
  navigate: Props["navigate"];
  model?: string;
  close: () => void;
  online: boolean;
}) {
  const { t, msg } = useLocale();
  const [draft, setPlan, reset, dirty] = useField("storage/" + page, volume);
  const [preview, setPreview] = useState<{ token: string; layout: Device[] }>();
  const token = preview?.token;
  const [blocks, setBlocks] = useState<Failure["blocks"]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const review = useAction(online);

  if (!volume || !draft) return <AppModal opened={false} onClose={close} />;
  const plan = draft;
  function dismiss() {
    reset();
    setPreview(undefined);
    setBlocks([]);
    setError("");
    close();
  }
  function cancel() {
    if (!busy && !review.busy) dismiss();
  }

  const format = plan.action === "format",
    unmount = plan.action === "unmount";
  const creating = volume.action === "create";
  const pool = plan.pool;
  const existing = pool?.members ?? [];
  const change = (patch: Partial<Pool>) => {
    if (pool)
      setPlan({
        ...plan,
        target: patch.target ?? plan.target,
        id: patch.target ?? plan.id,
        pool: { ...pool, ...patch },
      });
  };
  const title = creating
    ? t("新建合并")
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
      if (token) {
        await call("storage/apply", "POST", { token }, true);
        dismiss();
      } else if (format) {
        await review.run(
          [plan.fs],
          async () => {
            const result = await call("storage/preview", "POST", plan, true);
            if (typeof result?.token !== "string" || !result.token)
              throw Error("预览失败");
            const layout = parseDevices(result.layout);
            if (!layout.length || layout[0].wwn !== plan.id)
              throw Error("预览失败");
            setPreview({ token: result.token, layout });
          },
          undefined,
          undefined,
          false,
        );
      } else {
        await review.run(
          pool && !danger ? ["pool"] : [],
          async () => {
            const ack = await call("storage", "POST", plan, true);
            if (Number.isSafeInteger(ack?.ID))
              queries.setQueryData(["volume", ack.ID], plan);
            dismiss();
          },
          undefined,
          undefined,
          false,
        );
      }
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof Failure) setBlocks(e.blocks);
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }
  const danger = unmount || plan.action === "delete";

  const valid = (path: string) =>
    /^\/srv\/[a-zA-Z0-9][a-zA-Z0-9_]{0,47}$/.test(path);
  const targetError = pool?.members.includes(plan.target)
    ? t("挂载目录不能与成员路径相同")
    : (creating || plan.action === "mount") && occupied.has(plan.target)
      ? t("挂载目录已占用")
      : plan.target !== "/srv/" && !valid(plan.target)
        ? t("/srv/ 后接 1–48 位字母、数字或下划线，以字母或数字开头")
        : undefined;
  const invalidPool =
    pool &&
    (pool.members.length < (creating ? 2 : 1) ||
      pool.members.length > 32 ||
      pool.members.includes(pool.target) ||
      new Set(pool.members).size !== pool.members.length ||
      pool.members.some(
        (m) => !valid(m) || !options.some((v) => v.target === m),
      ) ||
      !Number.isFinite(pool.minimum) ||
      pool.minimum < 0 ||
      pool.minimum > 1048576);
  function back() {
    if (busy || review.busy) return;
    if (review.panel) review.back();
    else if (token) {
      setPreview(undefined);
    } else cancel();
  }
  const form = (
    <Stack inert={busy} style={{ overflowWrap: "anywhere" }}>
      {!format && !pool && options.length > 1 && (
        <Select
          label={t("分区")}
          disabled={busy}
          allowDeselect={false}
          value={plan.name}
          data={options.map((v) => ({
            value: v.name,
            label:
              "/dev/" +
              v.name +
              "  " +
              v.fs +
              "  " +
              size(v.size) +
              "  " +
              (v.action === "mount" ? t("挂载") : t("卸载") + " " + v.target),
          }))}
          onChange={(name) => {
            const item = options.find((v) => v.name === name);
            if (item) {
              setBlocks([]);
              setError("");
              setPlan(item);
            }
          }}
        />
      )}
      {pool ? (
        <>
          {plan.action !== "delete" ? (
            <>
              <TextInput
                label={t("挂载目录")}
                error={targetError}
                description={t("/srv/ 后接字母、数字或下划线")}
                value={pool.target}
                disabled={busy || plan.action !== "create"}
                onChange={(e) => change({ target: e.currentTarget.value })}
              />
              <Checkbox.Group
                label={t("成员")}
                description={
                  creating ? t("至少选择 2 个成员") : t("至少保留 1 个成员")
                }
                value={existing}
                onChange={(members) => change({ members })}
              >
                <Stack gap="xs" mt="sm">
                  {options.map(({ target: path }) => (
                    <Checkbox
                      key={path}
                      label={path}
                      value={path}
                      disabled={busy}
                    />
                  ))}
                </Stack>
              </Checkbox.Group>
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
              <PresetNumber
                kind="Minimum"
                label={t("最小剩余空间")}
                inputLabel={t("自定义") + " " + t("最小剩余空间") + " (GiB)"}
                disabled={busy}
                value={pool.minimum}
                onChange={(minimum) => change({ minimum })}
              />
            </>
          ) : (
            <>
              <b>{pool.target}</b>
              <Text size="sm" c="dimmed">
                {t("保留独立挂载")}
              </Text>{" "}
              {existing.map((path) => {
                const disk = options.find((v) => v.target === path);
                return (
                  <Group justify="space-between" key={path}>
                    {path}
                    <Badge color="gray">{disk ? size(disk.size) : "—"}</Badge>
                  </Group>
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
              {preview?.layout
                .filter((p) => p.type === "part" || p.fstype)
                .map((p) => (
                  <Text size="sm" key={p.name}>
                    /dev/{p.name}　{size(p.size)}　{p.fstype || "—"}
                  </Text>
                ))}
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
              error={targetError}
              description={t("/srv/ 后接字母、数字或下划线")}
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
        <Alert color="red" title={t("请先解除以下引用")}>
          <Stack gap="xs">
            {[...blocks]
              .sort((a, b) => a.code.localeCompare(b.code))
              .map(({ code, name, path }, i) => (
                <Group key={i} gap="xs">
                  {code === "share" || code === "container" ? (
                    <Badge
                      size="md"
                      color={code === "share" ? "blue" : "yellow"}
                    >
                      {code === "share" ? t("共享") : t("容器")}
                    </Badge>
                  ) : (
                    msg(restrictions[code] ?? error)
                  )}
                  <b>{name}</b>
                  {path}
                </Group>
              ))}
          </Stack>
          <Group gap="xs" mt="sm">
            {blocks.some((b) => b.code === "pool") && (
              <Button
                variant="default"
                size="xs"
                rightSection={<IconArrowRight size={15} />}
                onClick={() => {
                  cancel();
                  navigate("storage", "merged");
                }}
              >
                {t("前往合并存储")}
              </Button>
            )}
            {blocks.some((b) => b.code === "share") && (
              <Button
                variant="default"
                size="xs"
                rightSection={<IconArrowRight size={15} />}
                onClick={() => {
                  cancel();
                  navigate("shares", "dirs");
                }}
              >
                {t("前往文件共享")}
              </Button>
            )}
            {blocks.some((b) =>
              ["engine", "docker", "container"].includes(b.code),
            ) && (
              <Button
                variant="default"
                size="xs"
                rightSection={<IconArrowRight size={15} />}
                onClick={() => {
                  cancel();
                  navigate("docker");
                }}
              >
                {t("前往 Docker")}
              </Button>
            )}
          </Group>
        </Alert>
      ) : (
        error && <Alert color="red">{msg(error)}</Alert>
      )}

      <Group justify="end" key={token || "form"}>
        <Button
          data-autofocus={token || danger ? true : undefined}
          autoFocus={!!token}
          variant="default"
          disabled={busy}
          onClick={back}
        >
          {token ? t("返回") : t("取消")}
        </Button>
        <Button
          loading={busy || review.busy}
          variant={blocks.length ? "default" : "filled"}
          color={
            blocks.length ? undefined : token || danger ? "red" : undefined
          }
          disabled={
            !online ||
            (!danger &&
              ((!dirty && plan.action !== "mount") ||
                (format
                  ? !plan.fs
                  : !!targetError ||
                    !valid(plan.target) ||
                    (pool ? invalidPool : !plan.name))))
          }
          onClick={submit}
        >
          {blocks.length
            ? t("重试")
            : token || danger
              ? t("确认{action}").replace("{action}", title)
              : format
                ? t("预览")
                : t("保存")}
        </Button>
      </Group>
    </Stack>
  );
  return (
    <AppModal
      anchored={!review.panel}
      size={
        !review.panel && (creating || plan.action === "update") ? "lg" : "md"
      }
      opened
      onClose={back}
      title={review.panel ? t("安装组件") : title}
    >
      {review.panel ?? form}
    </AppModal>
  );
}
