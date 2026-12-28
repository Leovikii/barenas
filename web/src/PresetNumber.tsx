import { NumberInput, Select } from "@mantine/core";
import { useState } from "react";
import { useLocale } from "./locale";

const options = {
  Delay: [60, 180, 300, 600],
  Charge: [15, 20, 30, 50],
  Runtime: [180, 300, 600, 900],
  Idle: [10, 20, 30, 60],
};
type Kind = keyof typeof options;
export const limits = { Delay: 86400, Charge: 100, Runtime: 86400, Idle: 1440 };
export function PresetNumber({
  kind,
  label,
  inputLabel,
  value,
  disabled,
  onChange,
}: {
  kind: Kind;
  label: string;
  inputLabel: string;
  value: number;
  disabled: boolean;
  onChange: (n: number) => void;
}) {
  const { t } = useLocale();
  const [custom, setCustom] = useState(false);
  const preset = options[kind];
  const manual = custom || !preset.includes(value);
  const max = limits[kind];
  return (
    <>
      <Select
        label={label}
        disabled={disabled}
        allowDeselect={false}
        value={manual ? "custom" : String(value)}
        data={[
          ...preset.map((n) => ({
            value: String(n),
            label:
              kind === "Charge"
                ? n + "%"
                : (kind === "Idle" ? n : n / 60) + t(" 分钟"),
          })),
          { value: "custom", label: t("自定义") },
        ]}
        onChange={(v) => {
          if (!v) return;
          setCustom(v === "custom");
          if (v !== "custom") onChange(Number(v));
        }}
      />
      {manual && (
        <NumberInput
          label={inputLabel}
          hideControls
          allowDecimal={false}
          allowNegative={false}
          clampBehavior="none"
          min={1}
          max={max}
          disabled={disabled}
          value={Number.isFinite(value) ? value : ""}
          error={
            !Number.isInteger(value) || value < 1 || value > max
              ? t("请输入数值") + " (1–" + max + ")"
              : undefined
          }
          onChange={(v) => {
            setCustom(true);
            onChange(v === "" ? NaN : Number(v));
          }}
        />
      )}
    </>
  );
}
