import { IconBattery, IconVolume } from "@tabler/icons-react";
import { LoadingState } from "./feedback";
import { useAction } from "./Components";
import { useLocale } from "./locale";
import { useField, ActionBar } from "./draft";
import {
  Switch,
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
import { useEffect, useState } from "react";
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
  Delay: "断电时长（秒）",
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
    <>
      {error && <Alert color="red">{msg(error.message)}</Alert>}
      <Settings
        key={s.Device}
        s={s}
        review={review}
        online={online}
        message={message}
        report={report}
        reload={() => refetch()}
      />
    </>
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
  const active = keys.filter((k) => s[k] > 0);
  const combined = active.length > 1;
  const [draft, edit, reset, dirty] = useField("power/ups", {
    mode: combined ? "" : s.Active ? (active[0] ?? "native") : "native",
    value: s.Active && active.length === 1 ? s[active[0]] : 0,
    Revision: s.Revision,
    Device: s.Device,
  });
  useEffect(() => {
    if (dirty && draft.Device !== s.Device) reset();
  }, [dirty, draft.Device, s.Device]);
  const [touched, setTouched] = useState(false);
  const key = keys.find((k) => k === draft.mode);
  const unavailable = (k: Key) =>
    k !== "Delay" &&
    !/^\d+(\.\d+)?$/.test(
      s.Values[k === "Charge" ? "battery.charge" : "battery.runtime"] ?? "",
    );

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
  const beeper = v["ups.beeper.status"];
  const toggle =
    ["enabled", "disabled", "muted"].includes(beeper) &&
    s.Commands?.includes("beeper.enable") &&
    s.Commands.includes("beeper.disable");
  const buttons = s.Commands?.filter(
    (k) => !toggle || !k.startsWith("beeper."),
  );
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
        Action === "test.battery.start.quick"
          ? t("将短暂切换至电池供电执行快速自检")
          : undefined,
        true,
        t("开始自检"),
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
              {toggle && k === "ups.beeper.status" ? (
                <Switch
                  aria-label={msg(label)}
                  checked={beeper === "enabled"}
                  disabled={disabled}
                  onChange={(e) =>
                    open(
                      e.currentTarget.checked
                        ? "beeper.enable"
                        : "beeper.disable",
                    )
                  }
                />
              ) : (
                reading(k, v[k])
              )}
            </div>
          ))}
        </div>
        {buttons?.length ? (
          <Group mt="sm" justify="end">
            {buttons.map((k) => (
              <Button
                key={k}
                variant="subtle"
                leftSection={
                  k.startsWith("beeper.") ? (
                    <IconVolume size={15} />
                  ) : (
                    <IconBattery size={15} />
                  )
                }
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
              {s.Monitor ? t("监控中") : t("监控未就绪")}
            </Badge>
          </div>
          {(!s.Device || !s.Monitor) && (
            <>
              <Text size="sm">{t("启用 NUT 低电量关机")}</Text>{" "}
              <Button disabled={disabled} onClick={() => open("setup")}>
                {s.Device ? t("恢复监控") : t("连接 USB UPS")}
              </Button>
            </>
          )}

          {s.Device && s.Monitor && (
            <>
              <Text size="sm" c="dimmed">
                {t("低电量告警始终触发关机")}
              </Text>
              {!draft.mode && (
                <Alert color="yellow">{t("配置不受支持，请重新选择")}</Alert>
              )}
              {(!status.includes("OL") || status.includes("OB")) && (
                <Alert color="yellow">{t("市电异常，暂时无法应用")}</Alert>
              )}
              <Select
                label={t("关机条件")}
                allowDeselect={false}
                value={draft.mode || null}
                placeholder={t("请选择")}
                disabled={disabled}
                data={[
                  { value: "native", label: t("UPS 低电量告警") },
                  ...keys.map((k) => ({
                    value: k,
                    label: msg(
                      {
                        Delay: "断电时长",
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
                  setTouched(false);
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
                  onBlur={() => setTouched(true)}
                  error={touched && !draft.value ? t("请输入数值") : undefined}
                  onChange={(n) => {
                    setTouched(true);
                    edit({ ...draft, value: Number(n) });
                  }}
                />
              )}
            </>
          )}
          {dirty && s.Monitor && s.Device && (
            <ActionBar
              reset={reset}
              disabled={
                disabled ||
                !draft.mode ||
                !status.includes("OL") ||
                status.includes("OB") ||
                (!!key && (!draft.value || unavailable(key)))
              }
              apply={() => open(key ? "apply" : "disable")}
            />
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
