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
  Text,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { call } from "./api";
type State = {
  Device: string;
  Revision: string;
  Installed: boolean;
  Monitor: boolean;
  Commands: Control[] | null;
  Active: boolean;
  Values: Record<string, string>;
  Delay: number;
  Charge: number;
  Runtime: number;
};
const fields = {
  Delay: "断电延时（秒）",
  Charge: "剩余电量（%）",
  Runtime: "剩余续航（秒）",
};
const controls = {
  "beeper.enable": "开启蜂鸣器",
  "beeper.disable": "关闭蜂鸣器",
  "test.battery.start.quick": "电池短测",
};
type Control = keyof typeof controls;
const actions = {
  ...controls,
  install: "安装 NUT",
  setup: "连接 USB UPS",
  apply: "设置断电保护",
  disable: "停用附加保护",
};
type Action = keyof typeof actions;
async function read(): Promise<State> {
  const v = await call("ups");
  if (
    !v?.Values ||
    (v.Commands !== null &&
      (!Array.isArray(v.Commands) ||
        !v.Commands.every(
          (k: unknown) => typeof k === "string" && Object.hasOwn(controls, k),
        ))) ||
    typeof v.Device !== "string" ||
    typeof v.Revision !== "string" ||
    ![v.Installed, v.Monitor, v.Active].every((x) => typeof x === "boolean") ||
    ![v.Delay, v.Runtime, v.Charge].every(Number.isInteger) ||
    !Object.values(v.Values).every((x) => typeof x === "string")
  )
    throw Error("UPS 状态格式错误");
  return v;
}
export default function UPS({ online }: { online: boolean }) {
  const { t, msg } = useLocale();
  const {
    data: s,
    error,
    refetch,
  } = useQuery({ queryKey: ["storage", "ups"], queryFn: read, staleTime: 0 });
  const [draft, set, modify, dirty] = useDraft<
    | {
        Action: Action;
        Device: string;
        Revision: string;
        Delay: number;
        Charge: number;
        Runtime: number;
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
  const v = s.Values;
  const status = v["ups.status"]?.split(" ") ?? [];
  const disabled = !online || busy;
  function open(Action: Action) {
    const { Device, Revision, Delay, Charge, Runtime } = s!;
    set({ Device, Revision, Delay, Charge, Runtime, Action });
    report("");
  }
  async function save() {
    pending(true);
    try {
      await call("ups", "POST", draft, true);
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
      <Paper>
        <Group justify="space-between">
          <b>{v["ups.model"] || s.Device || "NUT"}</b>
          {!s.Installed ? (
            <Button disabled={disabled} onClick={() => open("install")}>
              {t("安装 NUT")}
            </Button>
          ) : (
            <Text>
              {status.includes("OB")
                ? t("电池供电")
                : status.includes("OL")
                  ? t("市电供电")
                  : t("未连接")}
            </Text>
          )}
        </Group>
        {s.Installed &&
          Object.entries({
            "driver.name": "驱动",
            "battery.charge": "电量",
            "battery.runtime": "续航",
            "ups.load": "负载",
            "ups.beeper.status": "蜂鸣器",
            "ups.test.result": "自检结果",
          }).map(([k, label]) => (
            <div className="speed" key={k}>
              <span>{msg(label)}</span>
              {v[k]
                ? v[k] +
                  (k === "battery.runtime"
                    ? t(" 秒")
                    : k !== "battery.charge" && k !== "ups.load"
                      ? ""
                      : "%")
                : "—"}
            </div>
          ))}
        {s.Commands?.length ? (
          <Group mt="sm">
            {s.Commands.map((k) => (
              <Button
                key={k}
                variant="light"
                disabled={disabled}
                onClick={() => open(k)}
              >
                {msg(controls[k])}
              </Button>
            ))}
          </Group>
        ) : null}
      </Paper>
      {s.Installed && (
        <Paper>
          <Stack>
            <div className="speed">
              <b>{t("断电保护")}</b>
              {s.Monitor ? t("监控中") : t("NUT 未监控")}
            </div>
            {!s.Device && (
              <Button
                disabled={disabled || s.Monitor}
                onClick={() => open("setup")}
              >
                {t("连接 USB UPS")}
              </Button>
            )}
            {s.Active &&
              (Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
                <div className="speed" key={k}>
                  <span>{msg(fields[k])}</span>
                  {s[k] || t("关闭")}
                </div>
              ))}
            <Group>
              <Button
                disabled={disabled || !s.Monitor || !status.includes("OL")}
                onClick={() => open("apply")}
              >
                {t("设置断电保护")}
              </Button>
              {s.Active && (
                <Button
                  variant="light"
                  disabled={disabled}
                  onClick={() => open("disable")}
                >
                  {t("停用附加保护")}
                </Button>
              )}
            </Group>
          </Stack>
        </Paper>
      )}
      <Modal
        {...editor}
        opened={!!draft}
        title={draft && msg(actions[draft.Action])}
        onClose={cancel}
      >
        <Stack>
          {message && <Alert color="red">{msg(message)}</Alert>}
          {draft?.Action === "apply" && (
            <>
              <Text size="sm">
                {t("电池供电时，任一阈值触发关机。填 0 停用该项。")}
              </Text>
              {(Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
                <NumberInput
                  key={k}
                  label={msg(fields[k])}
                  min={0}
                  max={k === "Charge" ? 100 : 86400}
                  allowDecimal={false}
                  value={draft[k]}
                  onChange={(n) => modify({ ...draft, [k]: Number(n) })}
                />
              ))}
            </>
          )}
          {draft?.Action === "test.battery.start.quick" && (
            <Text>{t("自检期间可能短暂切换到电池供电。")}</Text>
          )}
          {draft?.Action === "setup" && (
            <Text>{t("检测一台 USB HID 设备并启用 NUT 低电量关机保护。")}</Text>
          )}
          {draft?.Action === "disable" && (
            <Text>{t("保留 NUT 原生低电量保护。")}</Text>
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
