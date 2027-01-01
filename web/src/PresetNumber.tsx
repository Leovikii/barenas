import { ActionIcon, Group, NumberInput, Select, Text } from "@mantine/core";
import { IconChevronDown } from "@tabler/icons-react";
import { useState } from "react";
import { useLocale } from "./locale";

const options = {
  Delay: [60, 180, 300, 600],
  Charge: [15, 20, 30, 50],
  Runtime: [180, 300, 600, 900],
  Shutdown: [15, 30, 60, 120],
  Interval: [1, 5, 10, 15],
  Minimum: [4, 10, 50, 100],
  Idle: [10, 20, 30, 60],
};
type Kind = keyof typeof options;
export const limits = {
  Shutdown: 1440,
  Interval: 60,
  Minimum: 1048576,
  Delay: 86400,
  Charge: 100,
  Runtime: 86400,
  Idle: 1440,
};
export function PresetNumber({
  kind,
  label,
  inputLabel,
  value,
  disabled,
  error,
  onChange,
}: {
  kind: Kind;
  label: string;
  inputLabel: string;
  value: number;
  disabled: boolean;
  error?: string;
  onChange: (n: number) => void;
}) {
  const { t } = useLocale();
  const [custom, setCustom] = useState(false);
  const preset = options[kind];
  const [choosing, choose] = useState(false);
  const manual = custom || !preset.includes(value);
  const min = kind === "Minimum" ? 0 : kind === "Shutdown" ? 5 : 1;
  const max = limits[kind];
  const unit =
    kind === "Minimum"
      ? "GiB"
      : kind === "Charge"
        ? "%"
        : kind === "Delay" || kind === "Runtime"
          ? t("秒")
          : t("分钟");
  if (manual && !choosing)
    return (
      <NumberInput
        label={label}
        aria-label={inputLabel}
        hideControls
        autoFocus={custom}
        rightSectionWidth={74}
        rightSectionPointerEvents="all"
        rightSection={
          <Group
            gap={4}
            align="center"
            justify="end"
            w="100%"
            pr={4}
            wrap="nowrap"
          >
            <Text size="xs" c="dimmed">
              {unit}
            </Text>
            <ActionIcon
              aria-label={t("选择预设")}
              variant="subtle"
              c="dimmed"
              disabled={disabled}
              onClick={() => choose(true)}
            >
              <IconChevronDown size={15} />
            </ActionIcon>
          </Group>
        }
        allowDecimal={false}
        allowNegative={false}
        clampBehavior="none"
        min={min}
        max={max}
        disabled={disabled}
        value={Number.isFinite(value) ? value : ""}
        error={
          disabled
            ? undefined
            : !Number.isInteger(value) || value < min || value > max
              ? t("请输入数值") + " (" + min + "–" + max + ")"
              : error
        }
        onChange={(v) => {
          setCustom(true);
          onChange(v === "" ? NaN : Number(v));
        }}
      />
    );
  return (
    <Select
      autoFocus={choosing}
      defaultDropdownOpened={choosing}
      onDropdownClose={() => choose(false)}
      error={!manual && !disabled ? error : undefined}
      label={label}
      disabled={disabled}
      allowDeselect={false}
      value={manual ? "custom" : String(value)}
      data={[
        ...preset.map((n) => ({
          value: String(n),
          label:
            kind === "Minimum"
              ? n + " GiB"
              : kind === "Charge"
                ? n + "%"
                : (["Idle", "Shutdown", "Interval"].includes(kind)
                    ? n
                    : n / 60) + t(" 分钟"),
        })),
        { value: "custom", label: t("自定义") },
      ]}
      onChange={(v) => {
        if (!v) return;
        choose(false);
        setCustom(v === "custom");
        if (v !== "custom") onChange(Number(v));
      }}
    />
  );
}
