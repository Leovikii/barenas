import { useTasks } from "./Task";
import { PresetNumber, limits } from "./PresetNumber";
import { IconShield, IconBattery, IconVolume } from "@tabler/icons-react";
import { CardGrid, LoadingState } from "./feedback";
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
    isFetching,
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
        online={online && !error}
        checking={isFetching}
        message={message}
        report={report}
        reload={() => refetch()}
      />
    </>
  );
}
function Settings({
  s,
  checking,
  review,
  online,
  message,
  report,
  reload,
}: {
  s: State;
  checking: boolean;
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

  const [resetId, setResetId] = useState(0);
  const key = keys.find((k) => k === draft.mode);
  const unavailable = (k: Key) =>
    k !== "Delay" &&
    !/^\d+(\.\d+)?$/.test(
      s.Values[k === "Charge" ? "battery.charge" : "battery.runtime"] ?? "",
    );

  const all = useTasks();
  const task = all.find(
    (x) =>
      x.Running &&
      (x.Kind === "battery" ||
        x.Kind === "ups" ||
        (x.Kind === "components" && x.Action === "ups")),
  );
  const uncertain = all.findLast((x) => x.Kind === "battery")?.Unconfirmed;
  const testing =
    task?.Kind === "battery" ||
    /in progress/i.test(s.Values["ups.test.result"] ?? "") ||
    s.Values["ups.status"]?.split(" ").includes("CAL");
  const disabled = !online || review.busy || !!task || testing;
  const v = s.Values,
    status = v["ups.status"]?.split(" ") ?? [];
  const beeper = v["ups.beeper.status"];
  const toggle =
    ["enabled", "disabled", "muted"].includes(beeper) &&
    s.Commands?.includes("beeper.enable") &&
    s.Commands.includes("beeper.disable");
  const test = v["ups.test.result"] || "no test initiated";
  const results: Record<string, [string, string]> = {
    passed: ["成功", "green"],
    "done and passed": ["成功", "green"],
    failed: ["失败", "red"],
    "in progress": ["进行中", "blue"],
    "test in progress": ["进行中", "blue"],
    "no test initiated": ["未自检", "gray"],
  };
  const result = Object.hasOwn(results, test.toLowerCase())
    ? results[test.toLowerCase()]
    : undefined;
  const beepers: Record<string, string> = {
    enabled: "已启用",
    disabled: "已禁用",
    muted: "已静音",
  };
  function command(k: Control) {
    return (
      (s.Commands?.includes(k) ||
        (testing && k === "test.battery.start.quick")) && (
        <Button
          variant="subtle"
          leftSection={
            k.startsWith("beeper.") ? (
              <IconVolume size={15} />
            ) : (
              <IconBattery size={15} />
            )
          }
          disabled={
            disabled ||
            (k === "test.battery.start.quick" &&
              !!uncertain &&
              (checking || !s.Values["ups.test.result"]))
          }
          onClick={() => open(k)}
        >
          {msg(controls[k])}
        </Button>
      )
    );
  }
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
          const result = await call("ups", "POST", body, true);
          if (!result?.ID) await reload();
          if (Action === "apply" || Action === "disable") reset();
        },
        async () => {
          await reload();
        },
        Action === "test.battery.start.quick"
          ? t("将短暂切换至电池供电执行快速自检")
          : undefined,
        Action !== "setup" && Action !== "test.battery.start.quick",
        t("开始自检"),
        Action === "setup" ? "ups" : undefined,
      );
    } catch (e) {
      report((e as Error).message);
    }
  }
  return (
    <Stack>
      {review.modal()}
      {message && <Alert color="red">{msg(message)}</Alert>}
      <CardGrid>
        <Paper>
          <Group justify="space-between">
            <Group gap="xs">
              <b>
                <IconBattery className="module-icon" />
                {v["ups.model"] || s.Device || "NUT"}
              </b>
              <Text c="dimmed" size="sm">
                {v["driver.name"]}
              </Text>
            </Group>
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
          <div className="ups-metrics">
            {Object.entries({
              "battery.charge": "电量",
              "battery.runtime": "续航",
              "ups.load": "负载",
            }).map(([k, label]) => {
              const value = v[k],
                runtime = k === "battery.runtime";
              return (
                <div key={k}>
                  <Text c="dimmed" size="sm">
                    {msg(label)}
                  </Text>
                  <strong>
                    {value && Number.isFinite(Number(value)) ? (
                      <>
                        {runtime ? +(Number(value) / 60).toFixed(1) : value}
                        <span>{runtime ? t(" 分钟") : "%"}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </strong>
                </div>
              );
            })}
          </div>
          <Group className="card-foot" justify="space-between" gap="xs" mb="sm">
            <Group gap="xs">
              {t("蜂鸣器")}
              {!toggle && (
                <Text size="sm" c="dimmed">
                  {Object.hasOwn(beepers, beeper)
                    ? msg(beepers[beeper])
                    : beeper || "—"}
                </Text>
              )}
            </Group>
            {toggle ? (
              <Switch
                aria-label={t("蜂鸣器")}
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
              <Group gap="xs">
                {command("beeper.enable")}
                {command("beeper.disable")}
              </Group>
            )}
          </Group>
          <Group justify="space-between" gap="xs">
            <Group gap="xs">
              {t("自检结果")}
              <Badge
                color={
                  testing
                    ? "blue"
                    : uncertain
                      ? "yellow"
                      : (result?.[1] ?? "gray")
                }
              >
                {testing
                  ? t("自检中")
                  : uncertain
                    ? t("结果未确认")
                    : result
                      ? msg(result[0])
                      : test}
              </Badge>
            </Group>
            {command("test.battery.start.quick")}
          </Group>
        </Paper>
        <Paper>
          <Stack>
            <div className="card-head">
              <b>
                <IconShield className="module-icon" />
                {t("断电保护")}
              </b>
              <Badge color={s.Monitor ? "green" : "gray"}>
                {task && task.Kind !== "battery"
                  ? task.Action === "restore"
                    ? t("正在恢复监控")
                    : t("连接中")
                  : s.Monitor
                    ? t("监控中")
                    : t("监控未就绪")}
              </Badge>
            </div>
            {(!s.Device || !s.Monitor) && (
              <>
                <Text size="sm">{t("启用 NUT 低电量关机")}</Text>{" "}
                <Button
                  className="ups-policy"
                  disabled={disabled}
                  onClick={() => open("setup")}
                >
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
                  className="ups-policy"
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

                    edit({
                      ...draft,
                      mode,
                      value: field
                        ? s[field] || (field === "Charge" ? 20 : 300)
                        : 0,
                    });
                  }}
                />
                {keys.some(unavailable) && (
                  <Text size="sm">{t("缺少读数的条件不可用")}</Text>
                )}
                {key && (
                  <PresetNumber
                    key={key + s.Revision + ":" + resetId}
                    kind={key}
                    label={t("阈值")}
                    inputLabel={msg(fields[key])}
                    disabled={disabled || unavailable(key)}
                    value={draft.value}
                    onChange={(value) => edit({ ...draft, value })}
                  />
                )}
              </>
            )}
            {dirty && s.Monitor && s.Device && (
              <ActionBar
                reset={() => {
                  reset();
                  setResetId((id) => id + 1);
                }}
                disabled={
                  disabled ||
                  !draft.mode ||
                  !status.includes("OL") ||
                  status.includes("OB") ||
                  (!!key &&
                    (!Number.isInteger(draft.value) ||
                      draft.value < 1 ||
                      draft.value > limits[key] ||
                      unavailable(key)))
                }
                apply={() => open(key ? "apply" : "disable")}
              />
            )}
          </Stack>
        </Paper>
      </CardGrid>
    </Stack>
  );
}
