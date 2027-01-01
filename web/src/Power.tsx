import { PresetNumber, limits } from "./PresetNumber";
import { IconNetwork, IconClock, IconPower } from "@tabler/icons-react";
import { CardGrid, LoadingState, EmptyState } from "./feedback";
import { useAction } from "./Components";
import { useLocale } from "./locale";
import { useField, ActionBar } from "./draft";
import {
  SimpleGrid,
  Alert,
  Button,
  Group,
  Paper,
  Stack,
  Tabs,
  Switch,
  Text,
  TextInput,
  Chip,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { call, Failure } from "./api";

export type Disk = {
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
  PolicyRevision: string;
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
export async function readPower(): Promise<State> {
  const v = await call("power");
  if (
    typeof v?.Auto !== "boolean" ||
    typeof v.Hold !== "boolean" ||
    typeof v.Reason !== "string" ||
    typeof v.PolicyRevision !== "string" ||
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
  ID?: string;
  Enable?: boolean;
  Schedule?: typeof defaults;
};
type Change = { body: Command; summary: string; feature?: string };
type Submit = (changes: Change[], reset: () => void, revision: string) => void;
export default function Power({ online }: { online: boolean }) {
  const { t, msg } = useLocale();
  const {
    data: s,
    error,
    refetch,
  } = useQuery({
    queryKey: ["storage", "power"],
    queryFn: readPower,
    staleTime: 0,
  });

  const review = useAction(online);
  const [message, report] = useState("");
  if (!s)
    return error ? (
      <Alert color="red">{msg(error.message)}</Alert>
    ) : (
      <LoadingState />
    );
  const disabled = !online || review.busy;
  async function reload() {
    await refetch();
  }
  const save: Submit = async (changes, reset, revision) => {
    report("");
    try {
      await review.run(
        [...new Set(changes.flatMap((c) => (c.feature ? [c.feature] : [])))],
        async () => {
          try {
            if (changes.length)
              await call(
                "power",
                "POST",
                {
                  Action: "policy",
                  Revision: revision,
                  Changes: changes.map((c) => c.body),
                },
                true,
              );
            report("");
            reset();
          } finally {
            await refetch();
          }
        },
        reload,
      );
    } catch (e) {
      if (e instanceof Failure && e.applied > 0) {
        reset();
        report(
          t("已应用") +
            " " +
            changes
              .slice(0, e.applied)
              .map((c) => c.summary)
              .join(", ") +
            " — " +
            msg(e.message),
        );
      } else report(msg((e as Error).message));
    }
  };
  return (
    <Stack>
      {review.modal()}
      {(error || message) && (
        <Alert color="red">{error ? msg(error.message) : message}</Alert>
      )}

      <Tabs.Panel value="auto">
        <SchedulePanel
          s={s}
          disabled={disabled}
          submit={save}
          detect={() =>
            void review
              .run(["wol"], reload, reload)
              .catch((e) => report(msg(e.message)))
          }
        />
      </Tabs.Panel>
    </Stack>
  );
}
type PanelProps = {
  s: State;
  disabled: boolean;
  submit: Submit;
  detect: () => void;
};
function pickTime(event: React.MouseEvent<HTMLInputElement>) {
  try {
    event.currentTarget.showPicker?.();
  } catch {
    /* The browser may block native pickers in frames. */
  }
}
function SchedulePanel({ s, disabled, submit, detect }: PanelProps) {
  useEffect(() => {
    function focus() {
      if (location.hash === "#power/wol")
        document.getElementById("wake-on-lan")?.focus();
    }
    focus();
    window.addEventListener("hashchange", focus);
    return () => window.removeEventListener("hashchange", focus);
  }, []);
  const { t, msg, locale } = useLocale();
  const days =
    locale === "en"
      ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
      : Array.from("一二三四五六日");
  const [draft, edit, reset, dirty, base] = useField("power/auto/plan", {
    hold: s.Hold,
    enabled: s.Auto,
    plan: s.Schedule.Days ? s.Schedule : defaults,
    revision: s.PolicyRevision,
    values: Object.fromEntries(s.Links.map((l) => [l.Name, l.Enabled])),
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
      },
      summary: enabled ? t("自动关机") : t("停用自动关机"),
      feature: enabled && plan.Hosts ? "ping" : "",
    });
  if (enabled && draft.hold !== base.hold)
    changes.push({
      body: { Action: "hold", Enable: draft.hold },
      summary: draft.hold ? t("保持开机至重启") : t("恢复自动关机"),
    });
  for (const [ID, Enable] of Object.entries(draft.values)) {
    if (Enable !== base.values[ID])
      changes.push({
        body: { Action: "wol", ID, Enable },
        summary: ID + " " + (Enable ? t("开启") : t("停用")),
      });
  }
  function adjust(p: Partial<typeof defaults>) {
    edit({ ...draft, plan: { ...plan, ...p } });
  }
  return (
    <CardGrid>
      <Paper>
        <Stack>
          <Group justify="space-between">
            <label htmlFor="auto-shutdown">
              <b>
                <IconPower className="module-icon" />
                {t("自动关机")}
              </b>
            </label>
            <Group gap="xs">
              <Text size="sm" c="dimmed">
                {s.Hold
                  ? t("临时保持开机")
                  : s.Auto
                    ? msg(s.Reason) || t("等待检查")
                    : t("未启用")}
              </Text>
              <Switch
                id="auto-shutdown"
                aria-label={t("自动关机")}
                disabled={disabled}
                checked={enabled}
                onChange={() => edit({ ...draft, enabled: !enabled })}
              />
            </Group>
          </Group>
          {!s.Wake && (
            <Alert color="yellow">{t("RTC 不可用，无法启用自动关机")}</Alert>
          )}
          <fieldset className="schedule" disabled={disabled || !enabled}>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput
                type="time"
                onClick={pickTime}
                label={t("开始")}
                value={plan.From}
                onChange={(e) => adjust({ From: e.currentTarget.value })}
              />
              <TextInput
                type="time"
                onClick={pickTime}
                label={t("结束")}
                value={plan.Until}
                onChange={(e) => adjust({ Until: e.currentTarget.value })}
              />

              <PresetNumber
                kind="Shutdown"
                disabled={disabled || !enabled}
                label={t("连续空闲")}
                inputLabel={t("自定义") + " " + t("连续空闲（分钟）")}
                value={plan.Idle}
                onChange={(Idle) => adjust({ Idle })}
              />
              <PresetNumber
                kind="Interval"
                disabled={disabled || !enabled}
                label={t("检查间隔")}
                inputLabel={t("自定义") + " " + t("检查间隔（分钟）")}
                value={plan.Interval}
                onChange={(Interval) => adjust({ Interval })}
                error={
                  plan.Interval > plan.Idle
                    ? t("检查间隔不能超过连续空闲时间")
                    : undefined
                }
              />
            </SimpleGrid>

            <TextInput
              label={t("在线时保持开机")}
              placeholder={t("局域网 IPv4，空格分隔")}
              value={plan.Hosts}
              onChange={(e) => adjust({ Hosts: e.currentTarget.value })}
            />
          </fieldset>
          {s.Auto && enabled && (
            <div className="setting-line hold card-foot">
              {t("保持开机至重启")}
              <Switch
                aria-label={t("保持开机至重启")}
                disabled={disabled}
                checked={draft.hold}
                onChange={() => edit({ ...draft, hold: !draft.hold })}
              />
            </div>
          )}
        </Stack>
      </Paper>
      <Stack>
        <Paper>
          <Stack>
            <b>
              <IconClock className="module-icon" />
              {t("定时唤醒（RTC）")}
            </b>
            <fieldset className="schedule" disabled={disabled || !enabled}>
              <Stack gap="sm">
                <TextInput
                  type="time"
                  onClick={pickTime}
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
              </Stack>
              {enabled && !plan.Days && (
                <Text size="sm" c="yellow">
                  {t("请至少选择一天")}
                </Text>
              )}
            </fieldset>
            <div className="kv-row card-foot">
              <span>RTC</span>
              {!s.Wake
                ? t("不可用")
                : s.Wake === "0"
                  ? t(s.Auto ? "已启用" : "未启用")
                  : t("已占用") +
                    " (" +
                    new Date(Number(s.Wake) * 1000).toLocaleString(locale) +
                    ")"}
            </div>
            <div className="kv-row next-run">
              <span>{t("下次计划")}</span>
              {s.Auto ? s.NextWake || t("时间无效") : t("未启用")}
            </div>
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
                      plan.Idle > limits.Shutdown ||
                      plan.Interval > limits.Interval ||
                      plan.Interval > plan.Idle ||
                      plan.Interval < 1)) ||
                  (enabled &&
                    !s.Wake &&
                    changes.some((c) => c.body.Action === "auto"))
                }
                apply={() => submit(changes, reset, draft.revision)}
              />
            )}
          </Stack>
        </Paper>
        <Paper id="wake-on-lan" tabIndex={-1}>
          <Group justify="space-between">
            <b>
              <IconNetwork className="module-icon" />
              {t("网络唤醒")}
            </b>
            {!s.Ethtool && (
              <Button variant="light" disabled={disabled} onClick={detect}>
                {t("检测网络唤醒")}
              </Button>
            )}
          </Group>
          {s.Ethtool && !s.Links.length && <EmptyState />}
          {s.Links.map((l) => (
            <div className="setting-line" key={l.Name}>
              {l.Name} {l.Supported ? "" : t("不支持或无法读取")}
              <Switch
                aria-label={l.Name + " WOL"}
                disabled={disabled || !l.Supported}
                checked={draft.values[l.Name] ?? l.Enabled}
                onChange={(e) =>
                  edit({
                    ...draft,
                    values: {
                      ...draft.values,
                      [l.Name]: e.currentTarget.checked,
                    },
                  })
                }
              />
            </div>
          ))}
        </Paper>
      </Stack>
    </CardGrid>
  );
}
