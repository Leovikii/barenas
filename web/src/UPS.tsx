import { useReview } from "./Components";
import { useLocale } from "./locale";
import { useField, ActionBar } from "./draft";
import {
  Alert,
  Button,
  Group,
  Loader,
  Switch,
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
  const { msg } = useLocale();
  const {
    data: s,
    error,
    refetch,
  } = useQuery({ queryKey: ["storage", "ups"], queryFn: read, staleTime: 0 });

  const review = useReview(online);
  const [message, report] = useState("");
  if (!s)
    return error ? <Alert color="red">{msg(error.message)}</Alert> : <Loader />;
  return (
    <Settings
      key={s.Device}
      s={s}
      review={review}
      online={online}
      message={message}
      report={report}
      reload={() => refetch()}
    />
  );
}
function Settings({
  s,
  review,
  online,
  message,
  report,
  reload,
}: {
  s: State;
  review: ReturnType<typeof useReview>;
  online: boolean;
  message: string;
  report: (e: string) => void;
  reload: () => Promise<unknown>;
}) {
  const { t, msg } = useLocale();
  const [draft, edit, reset, dirty] = useField("ups", {
    Delay: s.Delay,
    Charge: s.Charge,
    Runtime: s.Runtime,
    active: s.Active,
    Revision: s.Revision,
  });
  const disabled = !online || review.busy;
  const v = s.Values,
    status = v["ups.status"]?.split(" ") ?? [];
  async function open(Action: Action) {
    const { active, ...values } = draft;
    const body = { ...values, Action, Device: s.Device };
    report("");
    try {
      await review.review(
        s.Installed ? [] : ["nut"],
        ["apply", "setup"].includes(Action) ? "ups" : "",
        body,
        async () => {
          await call("ups", "POST", body, true);
          await reload();
          if (Action === "apply" || Action === "disable") reset();
        },
        async () => {
          await reload();
        },
        Action === "apply"
          ? t("电池供电时，任一阈值触发关机。填 0 停用该项。")
          : Action === "setup"
            ? t("检测一台 USB HID 设备并启用 NUT 低电量关机保护。")
            : Action === "disable"
              ? t("保留 NUT 原生低电量保护。")
              : msg(actions[Action]),
      );
    } catch (e) {
      report((e as Error).message);
    }
  }
  return (
    <Stack>
      {review.modal}
      {message && <Alert color="red">{msg(message)}</Alert>}
      <Paper>
        <Group justify="space-between">
          <b>{v["ups.model"] || s.Device || "NUT"}</b>
          {!s.Installed ? (
            t("未安装")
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
        <div className="readings">
          {Object.entries({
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
        </div>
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

          <Switch
            label={t("附加保护")}
            checked={draft.active}
            onChange={() => edit({ ...draft, active: !draft.active })}
          />
          <div className="settings-grid">
            {(Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
              <NumberInput
                key={k}
                label={msg(fields[k])}
                min={0}
                max={k === "Charge" ? 100 : 86400}
                disabled={!draft.active}
                allowDecimal={false}
                value={draft[k]}
                onChange={(n) => edit({ ...draft, [k]: Number(n) })}
              />
            ))}
          </div>
          {dirty && (
            <ActionBar
              reset={reset}
              disabled={disabled}
              apply={() => open(draft.active ? "apply" : "disable")}
            />
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
