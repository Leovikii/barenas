import { LoadingState } from "./feedback";
import { useAction } from "./Components";
import { useLocale } from "./locale";
import { useField, ActionBar } from "./draft";
import {
  Alert,
  Button,
  Group,
  Badge,
  Select,
  Text,
  NumberInput,
  Paper,
  Stack,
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
type Action = Control | "setup" | "apply" | "disable";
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

  const review = useAction(online);
  const [message, report] = useState("");
  if (!s)
    return error ? (
      <Alert color="red">{msg(error.message)}</Alert>
    ) : (
      <LoadingState />
    );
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
  review: ReturnType<typeof useAction>;
  online: boolean;
  message: string;
  report: (e: string) => void;
  reload: () => Promise<unknown>;
}) {
  const { t, msg } = useLocale();
  type Key = keyof typeof fields;
  const keys = Object.keys(fields) as Key[];
  const active = keys.filter((k) => s.Active && s[k] > 0);
  const combined = active.length > 1;
  const [draft, edit, reset, dirty] = useField("ups", {
    mode: combined ? "combined" : (active[0] ?? "native"),
    value: active.length === 1 ? s[active[0]] : 0,
    Revision: s.Revision,
    Device: s.Device,
  });
  const key = keys.find((k) => k === draft.mode);
  const unavailable = (k: Key) =>
    k !== "Delay" &&
    !/^\d+(\.\d+)?$/.test(
      s.Values[k === "Charge" ? "battery.charge" : "battery.runtime"] ?? "",
    );
  const summary = active.map((k) => msg(fields[k]) + " " + s[k]).join(t("、"));
  function reading(key: string, value: string) {
    if (!value) return "—";
    if (key === "battery.runtime" && Number.isFinite(Number(value)))
      return +(Number(value) / 60).toFixed(1) + t(" 分钟");
    if (key === "ups.load" || key === "battery.charge") return value + "%";
    if (key === "ups.beeper.status" || key === "ups.test.result") {
      const states: Record<string, string> = {
        enabled: "已启用",
        disabled: "已禁用",
        muted: "已静音",
        passed: "成功",
        "done and passed": "成功",
        failed: "失败",
        "in progress": "进行中",
        "no test initiated": "未自检",
        "test in progress": "进行中",
      };
      const state = value.toLowerCase();
      if (Object.hasOwn(states, state)) return msg(states[state]);
    }
    return value;
  }
  const disabled = !online || review.busy;
  const v = s.Values,
    status = v["ups.status"]?.split(" ") ?? [];
  async function open(Action: Action) {
    const body =
      Action === "apply" || Action === "disable"
        ? {
            Action,
            Device: draft.Device,
            Revision: draft.Revision,
            ...(key ? { [key]: draft.value } : {}),
          }
        : { Action, Device: s.Device, Revision: s.Revision };
    report("");
    try {
      await review.run(
        s.Installed ? [] : ["nut"],
        async () => {
          await call("ups", "POST", body, true);
          await reload();
          if (Action === "apply" || Action === "disable") reset();
        },
        async () => {
          await reload();
        },
        Action === "test.battery.start.quick" ? (
          msg(controls[Action])
        ) : combined && (Action === "apply" || Action === "disable") ? (
          <Stack>
            <Text>{t("将替换现有组合条件")}</Text>
            {active
              .filter((k) => k !== key)
              .map((k) => (
                <Text key={k}>
                  {t("停用")} {msg(fields[k])} {s[k]}
                </Text>
              ))}
          </Stack>
        ) : undefined,
      );
    } catch (e) {
      report((e as Error).message);
    }
  }
  return (
    <Stack>
      {review.modal()}
      {message && <Alert color="red">{msg(message)}</Alert>}
      <Paper>
        <Group justify="space-between">
          <b>{v["ups.model"] || s.Device || "NUT"}</b>
          <Badge
            color={
              status.includes("OB")
                ? "yellow"
                : status.includes("OL")
                  ? "green"
                  : "gray"
            }
          >
            {!s.Installed
              ? t("未安装")
              : status.includes("OB")
                ? t("电池供电")
                : status.includes("OL")
                  ? t("市电供电")
                  : t("未连接")}
          </Badge>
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
            <div className="kv-row" key={k}>
              <span>{msg(label)}</span>
              {reading(k, v[k])}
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
          <div className="card-head">
            <b>{t("断电保护")}</b>
            <Badge color={s.Monitor ? "green" : "gray"}>
              {s.Monitor ? t("监控中") : t("NUT 未监控")}
            </Badge>
          </div>
          {!s.Device && (
            <>
              <Text size="sm">{t("启用 NUT 低电量关机")}</Text>{" "}
              <Button
                disabled={disabled || s.Monitor}
                onClick={() => open("setup")}
              >
                {t("连接 USB UPS")}
              </Button>
            </>
          )}

          {s.Device && (
            <>
              {combined && (
                <Alert color="yellow" title={t("任一满足即关机")}>
                  {summary}
                </Alert>
              )}
              <Select
                label={t("附加关机条件")}
                allowDeselect={false}
                value={draft.mode}
                disabled={disabled}
                data={[
                  ...(combined
                    ? [{ value: "combined", label: t("现有组合条件") }]
                    : []),
                  { value: "native", label: t("仅使用 NUT 保护") },
                  ...keys.map((k) => ({
                    value: k,
                    label: msg(
                      {
                        Delay: "断电持续时间",
                        Charge: "剩余电量",
                        Runtime: "剩余续航",
                      }[k],
                    ),
                    disabled: unavailable(k),
                  })),
                ]}
                onChange={(mode) => {
                  if (!mode) return;
                  const field = keys.find((k) => k === mode);
                  edit({ ...draft, mode, value: field ? s[field] : 0 });
                }}
              />
              {keys.some(unavailable) && (
                <Text size="sm">{t("缺少读数的条件不可用")}</Text>
              )}
              {key && (
                <NumberInput
                  key={key}
                  label={msg(fields[key])}
                  min={1}
                  max={key === "Charge" ? 100 : 86400}
                  step={key === "Charge" ? 10 : 60}
                  allowNegative={false}
                  allowDecimal={false}
                  disabled={disabled || unavailable(key)}
                  value={draft.value || ""}
                  onChange={(n) => edit({ ...draft, value: Number(n) })}
                />
              )}
            </>
          )}
          {dirty && (
            <ActionBar
              reset={reset}
              disabled={
                disabled ||
                !s.Device ||
                draft.mode === "combined" ||
                (!!key &&
                  (!draft.value ||
                    unavailable(key) ||
                    !s.Monitor ||
                    !status.includes("OL") ||
                    status.includes("OB")))
              }
              apply={() => open(key ? "apply" : "disable")}
            />
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
