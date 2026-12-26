import { useLocale } from "./locale";
import { useDraft, useDiscard } from "./draft";
import {
  Alert,
  Button,
  Group,
  Loader,
  Modal,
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
  UpdatePolicy: boolean;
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
    typeof v.NextWake !== "string" ||
    typeof v.UpdatePolicy !== "boolean"
  )
    throw Error("电源状态格式错误");
  return v;
}
export default function Power({
  online,
  viewLogs,
}: {
  online: boolean;
  viewLogs: () => void;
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
  const [draft, set, modify, dirty] = useDraft<
    | {
        Action:
          | "install"
          | "idle"
          | "wol"
          | "ethtool"
          | "auto"
          | "disable-auto"
          | "hold";
        Schedule?: typeof defaults;
        Enable?: boolean;
        Revision: string;
        ID?: string;
        Minutes?: number;
      }
    | undefined
  >(undefined);
  const [busy, pending] = useState(false),
    [message, report] = useState("");
  const { guard, prompt, editor } = useDiscard(dirty);
  function cancel() {
    if (!busy) guard(() => set(undefined));
  }
  if (!s)
    return error ? <Alert color="red">{msg(error.message)}</Alert> : <Loader />;
  const disabled = !online || busy;
  const plan = draft?.Schedule ?? defaults;
  function adjust(p: Partial<typeof defaults>) {
    if (draft) modify({ ...draft, Schedule: { ...plan, ...p } });
  }
  function schedule() {
    report("");
    set({
      Action: "auto",
      Revision: s!.AutoRevision,
      Schedule: s!.Schedule.Days ? s!.Schedule : defaults,
    });
  }
  async function save() {
    pending(true);
    try {
      await call("power", "POST", draft, true);
      set(undefined);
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
      <Tabs.Panel value="idle">
        <Stack>
          <Paper>
            <Group justify="space-between">
              <b>hd-idle</b>
              {s.Installed ? (
                <Group>
                  <Text>{s.Active ? t("运行中") : t("已停止")}</Text>
                  <Button variant="light" onClick={viewLogs}>
                    {t("查看日志")}
                  </Button>
                </Group>
              ) : (
                <Button
                  disabled={disabled}
                  onClick={() => {
                    report("");
                    set({ Action: "install", Revision: s.Revision });
                  }}
                >
                  {t("安装 hd-idle")}
                </Button>
              )}
            </Group>
          </Paper>
          {!s.Disks.length && <Text>{t("未发现可用机械盘")}</Text>}
          {s.Disks.map((d) => (
            <Paper key={d.ID}>
              <Stack>
                <Group justify="space-between">
                  <b>{d.Model || d.Name}</b>
                  <Text>{msg(d.State)}</Text>
                </Group>
                <Group justify="space-between">
                  <Text size="sm">{d.ID}</Text>
                  <Button
                    variant="light"
                    disabled={!s.Installed || disabled}
                    onClick={() => {
                      report("");
                      set({
                        Action: "idle",
                        Revision: s.Revision,
                        ID: d.ID,
                        Minutes: d.Minutes,
                      });
                    }}
                  >
                    {d.Minutes ? d.Minutes + t(" 分钟") : t("不休眠")}
                  </Button>
                </Group>
              </Stack>
            </Paper>
          ))}
        </Stack>
      </Tabs.Panel>
      <Tabs.Panel value="auto">
        <Paper>
          <Stack>
            <Group justify="space-between">
              <b>
                {s.Auto
                  ? s.Schedule.From + " – " + s.Schedule.Until
                  : t("未启用")}
              </b>
              <Button disabled={disabled || !s.Wake} onClick={schedule}>
                {t("设置自动关机")}
              </Button>
            </Group>
            {!s.Wake && (
              <Alert color="yellow">{t("RTC 不可用，无法启用自动关机")}</Alert>
            )}
            {s.UpdatePolicy && (
              <Alert color="yellow">
                {t("请重新保存自动关机计划，启用临近唤醒保护。")}
              </Alert>
            )}
            {s.Auto && (
              <>
                <Text>
                  {t("连续空闲")} {s.Schedule.Idle} {t("分钟")} ·{" "}
                  {t("检查间隔")} {s.Schedule.Interval} {t("分钟")}
                </Text>
                <Text>
                  {s.Hold ? t("临时保持开机") : msg(s.Reason) || t("等待检查")}
                </Text>
                <Group justify="space-between">
                  <Switch
                    disabled={disabled}
                    label={t("保持开机至重启")}
                    checked={s.Hold}
                    onChange={() => {
                      report("");
                      set({
                        Action: "hold",
                        Revision: s.AutoRevision,
                        Enable: !s.Hold,
                      });
                    }}
                  />
                  <Button
                    variant="light"
                    disabled={disabled}
                    onClick={() => {
                      report("");
                      set({
                        Action: "disable-auto",
                        Revision: s.AutoRevision,
                      });
                    }}
                  >
                    {t("停用自动关机")}
                  </Button>
                </Group>
              </>
            )}
          </Stack>
        </Paper>
      </Tabs.Panel>
      <Tabs.Panel value="wake">
        <Stack>
          {s.Auto && (
            <Paper>
              <Group justify="space-between">
                <Text>
                  {s.Schedule.WakeTime} · {t("周")}
                  {Array.from(s.Schedule.Days)
                    .sort()
                    .map((d) => days[Number(d) - 1])
                    .join(t("、"))}
                </Text>
                <Button variant="light" disabled={disabled} onClick={schedule}>
                  {t("修改计划")}
                </Button>
              </Group>
              <div className="speed">
                <b>{t("下次计划")}</b>
                {s.NextWake || t("时间无效")}
              </div>
            </Paper>
          )}
          <Paper>
            <div className="speed">
              <b>RTC</b>
              {!s.Wake
                ? t("不可用")
                : s.Wake === "0"
                  ? t("未设置")
                  : new Date(Number(s.Wake) * 1000).toLocaleString(locale)}
            </div>
          </Paper>
          <Paper>
            <Stack>
              <Group justify="space-between">
                <b>{t("网络唤醒")}</b>
                {!s.Ethtool && (
                  <Button
                    disabled={disabled}
                    onClick={() => {
                      report("");
                      set({ Action: "ethtool", Revision: s.Revision });
                    }}
                  >
                    {t("安装 ethtool")}
                  </Button>
                )}
              </Group>
              {s.Ethtool && !s.Links.length && (
                <Text>{t("未发现可用网卡")}</Text>
              )}
              {s.Links.map((l) => (
                <div className="speed" key={l.Name}>
                  <span>{l.Name}</span>
                  <Switch
                    label={l.Supported ? "WOL" : t("不支持或无法读取")}
                    disabled={disabled || !l.Supported}
                    checked={l.Enabled}
                    onChange={() => {
                      report("");
                      set({
                        Action: "wol",
                        Revision: s.Revision,
                        ID: l.Name,
                        Enable: !l.Enabled,
                      });
                    }}
                  />
                </div>
              ))}
            </Stack>
          </Paper>
        </Stack>
      </Tabs.Panel>
      <Modal
        {...editor}
        opened={!!draft}
        onClose={cancel}
        title={
          draft?.Action === "auto"
            ? t("设置自动关机")
            : draft?.Action === "disable-auto"
              ? t("停用自动关机")
              : draft?.Action === "hold"
                ? draft.Enable
                  ? t("保持开机至重启")
                  : t("恢复自动关机")
                : draft?.Action === "wol"
                  ? (draft.Enable ? t("开启") : t("停用")) +
                    t("网络唤醒 · ") +
                    draft.ID
                  : draft?.Action === "ethtool"
                    ? t("安装 ethtool")
                    : draft?.ID || t("安装 hd-idle")
        }
      >
        <Stack>
          {message && <Alert color="red">{msg(message)}</Alert>}
          {draft?.Action === "auto" && (
            <>
              <Group grow>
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
              </Group>
              <Group grow>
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
              </Group>
              <Switch
                label={t("做种时保持开机")}
                checked={plan.KeepSeeding}
                onChange={(e) =>
                  adjust({ KeepSeeding: e.currentTarget.checked })
                }
              />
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
              <Group gap={4}>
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
                            ? plan.Days + key
                            : plan.Days.replace(key, ""),
                        })
                      }
                    >
                      {day}
                    </Chip>
                  );
                })}
              </Group>
              <Alert color="yellow">
                {t("确认后将自动关机。请先在固件中启用 RTC 唤醒。")}
              </Alert>
            </>
          )}
          {draft?.Action === "idle" && (
            <NumberInput
              label={t("空闲时间（分钟）")}
              description={t("0 表示不休眠")}
              min={0}
              max={1440}
              allowDecimal={false}
              value={draft.Minutes}
              onChange={(n) => modify({ ...draft, Minutes: Number(n) })}
            />
          )}
          <Group justify="flex-end">
            <Button
              variant="default"
              data-autofocus
              disabled={busy}
              onClick={cancel}
            >
              {t("取消")}
            </Button>
            <Button disabled={disabled} loading={busy} onClick={save}>
              {t("确认")}
            </Button>
          </Group>
        </Stack>
      </Modal>
      {prompt}
    </Stack>
  );
}
