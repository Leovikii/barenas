import { useReview } from "./Components";
import { useLocale } from "./locale";
import { useField, ActionBar } from "./draft";
import {
  Alert,
  Button,
  Group,
  Loader,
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
  KeepSeeding: false,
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
  editSchedule,
}: {
  online: boolean;
  viewLogs: () => void;
  editSchedule: () => void;
}) {
  const { t, msg, locale } = useLocale();
  const days =
    locale === "en"
      ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
      : Array.from("一二三四五六日");
  const {
    data: s,
    error,
    refetch,
  } = useQuery({ queryKey: ["storage", "power"], queryFn: read, staleTime: 0 });

  const review = useReview(online);
  const [message, report] = useState("");
  if (!s)
    return error ? <Alert color="red">{msg(error.message)}</Alert> : <Loader />;
  const disabled = !online || review.busy;
  const save: Submit = async (changes, reset) => {
    report("");
    const previews = changes
      .map((c) => c.body)
      .filter((b) => ["idle", "auto", "wol"].includes(b.Action));
    try {
      await review.review(
        [...new Set(changes.flatMap((c) => (c.feature ? [c.feature] : [])))],
        previews.length ? "power" : "",
        previews,
        async () => {
          const done: string[] = [];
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
            reset();
          } catch (e) {
            if (done.length) {
              report(t("已应用") + " " + done.join(", "));
              reset();
            }
            throw e;
          } finally {
            await refetch();
          }
        },
        async () => {
          await refetch();
        },
        changes.map(({ summary }, i) => <Text key={i}>{summary}</Text>),
      );
    } catch (e) {
      report((e as Error).message);
    }
  };
  return (
    <Stack>
      {review.modal}
      {(error || message) && (
        <Alert color="red">{msg(error?.message || message)}</Alert>
      )}
      <Tabs.Panel value="idle">
        <Paper>
          <Group justify="space-between">
            <b>hd-idle</b>
            <Group>
              <Text size="sm">
                {!s.Installed
                  ? t("未安装")
                  : s.Active
                    ? t("运行中")
                    : t("已停止")}
              </Text>
              <Button size="xs" variant="light" onClick={viewLogs}>
                {t("查看日志")}
              </Button>
            </Group>
          </Group>
          {!s.Disks.length && <Text>{t("未发现可用机械盘")}</Text>}
          <Devices s={s} disabled={disabled} submit={save} idle />
        </Paper>
      </Tabs.Panel>
      <Tabs.Panel value="auto">
        <SchedulePanel s={s} disabled={disabled} submit={save} />
      </Tabs.Panel>
      <Tabs.Panel value="wake">
        <Stack>
          <Paper>
            <div className="speed">
              <b>RTC</b>
              {!s.Wake
                ? t("不可用")
                : s.Wake === "0"
                  ? t("未设置")
                  : new Date(Number(s.Wake) * 1000).toLocaleString(locale)}
            </div>
            <div className="speed">
              <b>{t("下次计划")}</b>
              {s.Auto ? s.NextWake || t("时间无效") : t("未启用")}
            </div>
            {s.Auto && (
              <div className="speed">
                <span>
                  {s.Schedule.WakeTime}
                  {"　"}
                  {Array.from(s.Schedule.Days)
                    .map((x) => days[Number(x) - 1])
                    .join(t("、"))}
                </span>
                <Button variant="light" onClick={editSchedule}>
                  {t("修改计划")}
                </Button>
              </div>
            )}
          </Paper>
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
    "power/" + (idle ? "idle" : "wake"),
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
  d,
  n,
  edit,
}: {
  d: Disk;
  n: number;
  edit: (n: number) => void;
}) {
  const { t, msg } = useLocale();

  return (
    <div className="idle-row">
      <div>
        <b>{d.Model}</b>
        <small>/dev/{d.Name}</small>
      </div>
      <Text size="sm" c="dimmed">
        {msg(d.State)}
      </Text>
      <Switch
        label={t("自动休眠")}
        aria-label={d.Name + " " + t("自动休眠")}
        checked={n > 0}
        onChange={() => edit(n ? 0 : d.Minutes || 30)}
      />
      <NumberInput
        aria-label={d.Name + " " + t("空闲时间（分钟）")}
        min={0}
        max={1440}
        disabled={!n}
        suffix={t(" 分钟")}
        value={n}
        allowDecimal={false}
        onChange={(v) => edit(Number(v))}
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
        ? t("确认后将自动关机。请先在固件中启用 RTC 唤醒。")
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
        <fieldset className="schedule" disabled={!enabled}>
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
              min={5}
              max={1440}
              allowDecimal={false}
              label={t("连续空闲（分钟）")}
              value={plan.Idle}
              onChange={(v) => adjust({ Idle: Number(v) })}
            />
            <NumberInput
              min={1}
              max={60}
              allowDecimal={false}
              label={t("检查间隔（分钟）")}
              value={plan.Interval}
              onChange={(v) => adjust({ Interval: Number(v) })}
            />
          </div>

          <div className="settings-grid">
            <TextInput
              label={t("在线时保持开机")}
              placeholder={t("局域网 IPv4，空格分隔")}
              value={plan.Hosts}
              onChange={(e) => adjust({ Hosts: e.currentTarget.value })}
            />
            <TextInput
              type="time"
              label={t("唤醒时间（NAS 本地）")}
              value={plan.WakeTime}
              onChange={(e) => adjust({ WakeTime: e.currentTarget.value })}
            />
          </div>
          <div className="setting-line">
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
                        Days: v ? plan.Days + key : plan.Days.replace(key, ""),
                      })
                    }
                  >
                    {day}
                  </Chip>
                );
              })}
            </div>

            <Switch
              label={t("做种时保持开机")}
              checked={plan.KeepSeeding}
              onChange={() => adjust({ KeepSeeding: !plan.KeepSeeding })}
            />
          </div>
        </fieldset>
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
