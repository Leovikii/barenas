import { LoadingState, EmptyState } from "./feedback";
import { useAction } from "./Components";
import { useLocale } from "./locale";
import { useField, ActionBar } from "./draft";
import {
  Alert,
  Button,
  Group,
  Badge,
  NumberInput,
  Paper,
  Stack,
  Tabs,
  Switch,
  Text,
  TextInput,
  Chip,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { call } from "./api";

type Disk = {
  Name: string;
  ID: string;
  Model: string;
  State: string;
  Minutes: number;
};
const defaults = {
  From: "23:00",
  Until: "05:00",
  Idle: 30,
  Interval: 5,
  Hosts: "",
  WakeTime: "08:00",
  Days: "1234567",
};
type State = {
  Auto: boolean;
  Hold: boolean;
  Reason: string;
  AutoRevision: string;
  Schedule: typeof defaults;
  Revision: string;
  Active: boolean;
  Installed: boolean;
  Disks: Disk[];
  Wake: string;
  NextWake: string;
  Ethtool: boolean;
  Links: { Name: string; Supported: boolean; Enabled: boolean }[];
};
async function read(): Promise<State> {
  const v = await call("power");
  if (
    typeof v?.Auto !== "boolean" ||
    typeof v.Hold !== "boolean" ||
    typeof v.Reason !== "string" ||
    typeof v.AutoRevision !== "string" ||
    !Object.entries(defaults).every(
      ([k, x]) => typeof v.Schedule?.[k] === typeof x,
    ) ||
    !Array.isArray(v?.Links) ||
    typeof v.Ethtool !== "boolean" ||
    !v.Links.every(
      (l: State["Links"][number]) =>
        typeof l.Name === "string" &&
        typeof l.Enabled === "boolean" &&
        typeof l.Supported === "boolean",
    ) ||
    !Array.isArray(v?.Disks) ||
    !v.Disks.every(
      (d: Disk) =>
        [d.Name, d.ID, d.Model, d.State].every((x) => typeof x === "string") &&
        Number.isInteger(d.Minutes),
    ) ||
    typeof v.Active !== "boolean" ||
    typeof v.Installed !== "boolean" ||
    typeof v.Revision !== "string" ||
    typeof v.Wake !== "string" ||
    typeof v.NextWake !== "string"
  )
    throw Error("电源状态格式错误");
  return v;
}
type Command = {
  Action: string;
  Revision: string;
  ID?: string;
  Timers?: Record<string, number>;
  Enable?: boolean;
  Schedule?: typeof defaults;
};
type Change = { body: Command; summary: string; feature?: string };
type Submit = (changes: Change[], reset: () => void) => void;
export default function Power({
  online,
  viewLogs,
}: {
  online: boolean;
  viewLogs: () => void;
}) {
  const { t, msg } = useLocale();
  const {
    data: s,
    error,
    refetch,
  } = useQuery({ queryKey: ["storage", "power"], queryFn: read, staleTime: 0 });

  const review = useAction(online);
  const [message, report] = useState("");
  if (!s)
    return error ? (
      <Alert color="red">{msg(error.message)}</Alert>
    ) : (
      <LoadingState />
    );
  const disabled = !online || review.busy;
  const save: Submit = async (changes, reset) => {
    report("");
    try {
      const done: string[] = [];
      await review.run(
        [...new Set(changes.flatMap((c) => (c.feature ? [c.feature] : [])))],
        async () => {
          try {
            for (const { body, summary } of changes) {
              if (body.Action === "hold" && changes.length > 1) {
                const current = await read();
                const requested = changes[0].body.Schedule;
                if (
                  !current.Auto ||
                  current.Hold !== s.Hold ||
                  !requested ||
                  !Object.keys(defaults).every(
                    (k) =>
                      current.Schedule[k as keyof typeof defaults] ===
                      requested[k as keyof typeof defaults],
                  )
                )
                  throw Error("配置已变化，请刷新");
                body.Revision = current.AutoRevision;
              }
              if (body.Action !== "ethtool")
                await call("power", "POST", body, true);
              done.push(summary);
            }
            report("");
            reset();
          } catch (e) {
            if (done.length) {
              reset();
              throw new Error(
                t("已应用") +
                  " " +
                  done.join(", ") +
                  " — " +
                  msg((e as Error).message),
              );
            }
            throw e;
          } finally {
            await refetch();
          }
        },
        async () => {
          await refetch();
        },
      );
    } catch (e) {
      report((e as Error).message);
    }
  };
  return (
    <Stack>
      {review.modal()}
      {(error || message) && (
        <Alert color="red">{msg(error?.message || message)}</Alert>
      )}
      <Tabs.Panel value="idle">
        <Paper>
          <Group justify="space-between">
            <b>hd-idle</b>
            <Group>
              <Badge color={s.Active ? "green" : "gray"}>
                {!s.Installed
                  ? t("未安装")
                  : s.Active
                    ? t("运行中")
                    : t("已停止")}
              </Badge>
              <Button size="xs" variant="light" onClick={viewLogs}>
                {t("查看日志")}
              </Button>
            </Group>
          </Group>
          {!s.Disks.length && <EmptyState>{t("未发现可用机械盘")}</EmptyState>}
          <Devices s={s} disabled={disabled} submit={save} idle />
        </Paper>
      </Tabs.Panel>
      <Tabs.Panel value="auto">
        <SchedulePanel s={s} disabled={disabled} submit={save} />
      </Tabs.Panel>
      <Tabs.Panel value="wol">
        <Stack>
          <Paper>
            <Group justify="space-between">
              <b>{t("网络唤醒")}</b>
              {!s.Ethtool && (
                <Button
                  disabled={disabled}
                  onClick={() =>
                    save(
                      [
                        {
                          body: { Action: "ethtool", Revision: s.Revision },
                          summary: t("检测网络唤醒"),
                          feature: "wol",
                        },
                      ],
                      () => {},
                    )
                  }
                >
                  {t("检测网络唤醒")}
                </Button>
              )}
            </Group>
            {s.Ethtool && !s.Links.length && <EmptyState />}
            <Devices s={s} disabled={disabled} submit={save} />
          </Paper>
        </Stack>
      </Tabs.Panel>
    </Stack>
  );
}
type PanelProps = { s: State; disabled: boolean; submit: Submit };
function Devices({
  s,
  disabled,
  submit,
  idle = false,
}: PanelProps & { idle?: boolean }) {
  const { t } = useLocale();
  const [draft, edit, reset, dirty, base] = useField(
    "power/" + (idle ? "idle" : "wol"),
    {
      revision: s.Installed ? s.Revision : "",
      values: Object.fromEntries<number | boolean>(
        idle
          ? s.Disks.map((d) => [d.ID, d.Minutes])
          : s.Links.map((l) => [l.Name, l.Enabled]),
      ),
    },
  );
  const { values } = draft;
  const revision = draft.revision || s.Revision;
  function set(id: string, value: number | boolean) {
    edit({ ...draft, values: { ...values, [id]: value } });
  }
  const changes: Change[] = [];
  const timers: Record<string, number> = {};
  const labels: string[] = [];
  for (const [ID, value] of Object.entries(values)) {
    if (value === base.values[ID]) continue;
    if (typeof value === "number") {
      const disk = s.Disks.find((d) => d.ID === ID);
      timers[ID] = value;
      labels.push(
        (disk?.Name || ID) +
          "　" +
          base.values[ID] +
          " → " +
          value +
          t(" 分钟"),
      );
    } else
      changes.push({
        body: { Action: "wol", Revision: revision, ID, Enable: value },
        summary: ID + " — " + (value ? t("开启") : t("停用")),
      });
  }
  if (labels.length)
    changes.push({
      body: { Action: "idle", Revision: revision, Timers: timers },
      summary: labels.join(", "),
      feature: s.Installed ? "" : "idle",
    });
  return (
    <>
      {idle && !!s.Disks.length && (
        <div className="idle-row idle-head">
          <span>{t("磁盘")}</span>
          <span>{t("状态")}</span>
          <span>{t("自动休眠")}</span>
          <span>{t("空闲时间")}</span>
        </div>
      )}
      {idle
        ? s.Disks.map((d) => (
            <Idle
              disabled={disabled}
              key={d.ID}
              d={d}
              n={Number(values[d.ID] ?? d.Minutes)}
              edit={(n) => set(d.ID, n)}
            />
          ))
        : s.Links.map((l) => (
            <div className="setting-line" key={l.Name}>
              {l.Name} {l.Supported ? "" : t("不支持或无法读取")}
              <Switch
                aria-label={l.Name + " WOL"}
                disabled={disabled || !l.Supported}
                checked={Boolean(values[l.Name] ?? l.Enabled)}
                onChange={(e) => set(l.Name, e.currentTarget.checked)}
              />
            </div>
          ))}
      {dirty && (
        <ActionBar
          reset={reset}
          disabled={disabled}
          apply={() => submit(changes, reset)}
        />
      )}
    </>
  );
}
function Idle({
  disabled,
  d,
  n,
  edit,
}: {
  disabled: boolean;
  d: Disk;
  n: number;
  edit: (n: number) => void;
}) {
  const { t, msg } = useLocale();
  const [input, setInput] = useState<number | string>();
  const [last, remember] = useState(d.Minutes || 30);
  return (
    <div className="idle-row">
      <div>
        <b>{d.Model}</b>
        <small>/dev/{d.Name}</small>
      </div>
      <Badge color={d.State === "休眠" ? "blue" : "gray"}>{msg(d.State)}</Badge>
      <Switch
        label={t("自动休眠")}
        aria-label={d.Name + " " + t("自动休眠")}
        disabled={disabled}
        checked={n > 0}
        onChange={() => {
          if (n) remember(n);
          edit(n ? 0 : last);
        }}
      />
      <NumberInput
        step={10}
        aria-label={d.Name + " " + t("空闲时间（分钟）")}
        min={1}
        clampBehavior="none"
        max={1440}
        disabled={disabled || !n}
        suffix={t(" 分钟")}
        value={input ?? (n || last)}
        allowDecimal={false}
        allowNegative={false}
        onChange={(v) => {
          setInput(v);
          if (typeof v === "number" && v > 0 && v <= 1440) edit(v);
        }}
        onBlur={() => {
          if (Number(input) > 1440) edit(1440);
          setInput(undefined);
        }}
      />
    </div>
  );
}
function SchedulePanel({ s, disabled, submit }: PanelProps) {
  const { t, msg, locale } = useLocale();
  const days =
    locale === "en"
      ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
      : Array.from("一二三四五六日");
  const [draft, edit, reset, dirty, base] = useField("power/auto/plan", {
    hold: s.Hold,
    enabled: s.Auto,
    plan: s.Schedule.Days ? s.Schedule : defaults,
    revision: s.AutoRevision,
  });
  const { plan, enabled } = draft;
  const changes: Change[] = [];
  if (
    enabled !== base.enabled ||
    (enabled && JSON.stringify(plan) !== JSON.stringify(base.plan))
  )
    changes.push({
      body: {
        Action: enabled ? "auto" : "disable-auto",
        Schedule: plan,
        Revision: draft.revision,
      },
      summary: enabled
        ? t("自动关机需在固件中启用 RTC 唤醒")
        : t("停用自动关机"),
      feature: enabled && plan.Hosts ? "ping" : "",
    });
  if (enabled && draft.hold !== base.hold)
    changes.push({
      body: { Action: "hold", Enable: draft.hold, Revision: draft.revision },
      summary: draft.hold ? t("保持开机至重启") : t("恢复自动关机"),
    });
  function adjust(p: Partial<typeof defaults>) {
    edit({ ...draft, plan: { ...plan, ...p } });
  }
  return (
    <Paper>
      <Stack>
        <Group justify="space-between">
          <Switch
            label={t("自动关机")}
            disabled={disabled}
            checked={enabled}
            onChange={() => edit({ ...draft, enabled: !enabled })}
          />
          <Text size="sm" c="dimmed">
            {s.Hold
              ? t("临时保持开机")
              : s.Auto
                ? msg(s.Reason) || t("等待检查")
                : t("未启用")}
          </Text>
        </Group>
        {!s.Wake && (
          <Alert color="yellow">{t("RTC 不可用，无法启用自动关机")}</Alert>
        )}
        <fieldset className="schedule" disabled={disabled || !enabled}>
          <div className="settings-grid">
            <TextInput
              type="time"
              label={t("开始")}
              value={plan.From}
              onChange={(e) => adjust({ From: e.currentTarget.value })}
            />
            <TextInput
              type="time"
              label={t("结束")}
              value={plan.Until}
              onChange={(e) => adjust({ Until: e.currentTarget.value })}
            />

            <NumberInput
              step={10}
              min={5}
              max={1440}
              allowNegative={false}
              allowDecimal={false}
              label={t("连续空闲（分钟）")}
              value={plan.Idle || ""}
              onChange={(v) =>
                Number.isFinite(Number(v)) &&
                adjust({ Idle: v === "" ? NaN : Number(v) })
              }
            />
            <NumberInput
              step={10}
              min={1}
              max={60}
              error={
                plan.Interval > plan.Idle
                  ? t("检查间隔不能超过连续空闲时间")
                  : undefined
              }
              allowNegative={false}
              allowDecimal={false}
              label={t("检查间隔（分钟）")}
              value={plan.Interval || ""}
              onChange={(v) =>
                Number.isFinite(Number(v)) &&
                adjust({ Interval: v === "" ? NaN : Number(v) })
              }
            />
          </div>

          <div className="settings-grid">
            <TextInput
              label={t("在线时保持开机")}
              placeholder={t("局域网 IPv4，空格分隔")}
              value={plan.Hosts}
              onChange={(e) => adjust({ Hosts: e.currentTarget.value })}
            />
          </div>
          <div className="settings-grid">
            <TextInput
              type="time"
              label={t("唤醒时间（NAS 本地）")}
              value={plan.WakeTime}
              onChange={(e) => adjust({ WakeTime: e.currentTarget.value })}
            />
            <div role="group" aria-label={t("唤醒重复星期")}>
              <Text size="sm" mb={6}>
                {t("唤醒重复星期")}
              </Text>
              <div className="weekdays">
                {days.map((day, i) => {
                  const key = String(i + 1);
                  return (
                    <Chip
                      key={key}
                      size="xs"
                      checked={plan.Days.includes(key)}
                      onChange={(v) =>
                        adjust({
                          Days: v
                            ? (plan.Days + key).split("").sort().join("")
                            : plan.Days.replace(key, ""),
                        })
                      }
                    >
                      {day}
                    </Chip>
                  );
                })}
              </div>
            </div>
          </div>
          {enabled && !plan.Days && (
            <Text size="sm" c="yellow">
              {t("请至少选择一天")}
            </Text>
          )}
        </fieldset>
        <div className="kv-row">
          <span>RTC</span>
          {!s.Wake
            ? t("不可用")
            : s.Wake === "0"
              ? t("未设置")
              : new Date(Number(s.Wake) * 1000).toLocaleString(locale)}
        </div>
        <div className="kv-row">
          <span>{t("下次计划")}</span>
          {s.Auto ? s.NextWake || t("时间无效") : t("未启用")}
        </div>
        {s.Auto && enabled && (
          <div className="setting-line">
            {t("保持开机至重启")}
            <Switch
              aria-label={t("保持开机至重启")}
              disabled={disabled}
              checked={draft.hold}
              onChange={() => edit({ ...draft, hold: !draft.hold })}
            />
          </div>
        )}
        {dirty && (
          <ActionBar
            reset={reset}
            disabled={
              disabled ||
              !changes.length ||
              (enabled &&
                (!plan.Days ||
                  !plan.Idle ||
                  !plan.Interval ||
                  !plan.From ||
                  !plan.Until ||
                  !plan.WakeTime ||
                  plan.Idle < 5 ||
                  plan.Interval > plan.Idle ||
                  plan.Interval < 1)) ||
              (enabled &&
                !s.Wake &&
                changes.some((c) => c.body.Action === "auto"))
            }
            apply={() => submit(changes, reset)}
          />
        )}
      </Stack>
    </Paper>
  );
}
