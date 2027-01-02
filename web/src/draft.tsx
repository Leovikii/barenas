import { useLocale } from "./locale";
import {
  Alert,
  Loader,
  Badge,
  Button,
  Group,
  Text,
  Portal,
  Switch,
} from "@mantine/core";
import { createContext, useContext, useEffect, useState } from "react";

export function useWorkspace() {
  const [values] = useState(() => new Map<string, unknown>());
  const [marks, set] = useState<string[]>([]);
  const [memory] = useState(() => ({
    values,
    mark: (id: string, on: boolean) =>
      set((old) =>
        old.includes(id) === on
          ? old
          : on
            ? [...old, id]
            : old.filter((v) => v !== id),
      ),
  }));
  useUnloadWarning(marks.length > 0);
  return {
    memory,
    marked: (prefix: string) =>
      marks.some((id) => id === prefix || id.startsWith(prefix + "/")),
  };
}
export const Drafts = createContext<
  ReturnType<typeof useWorkspace>["memory"] | null
>(null);
export function useMemory<T>(key: string, initial: T) {
  const memory = useContext(Drafts)!;
  const [value, change] = useState<T>(() =>
    memory.values.has(key) ? (memory.values.get(key) as T) : initial,
  );
  function set(value: T) {
    if (value === undefined) memory.values.delete(key);
    else memory.values.set(key, value);
    change(value);
  }
  return [value, set] as const;
}

export function ServiceSwitch({
  busyAction,
  inline,
  name,
  installed,
  running,
  failed,
  disabled,
  toggle,
}: {
  busyAction?: string;
  inline?: boolean;
  name: string;
  installed: boolean;
  running: boolean;
  failed: boolean;
  disabled: boolean;
  toggle: () => void;
}) {
  const { t } = useLocale();
  const badge = busyAction ? (
    <Group gap={4} role="status">
      <Loader size="xs" />
      {busyAction === "enable" ? t("正在启动") : t("正在停止")}
    </Group>
  ) : (
    <Badge color={failed ? "red" : running ? "green" : "gray"}>
      {!installed
        ? t("未安装")
        : failed
          ? t("异常")
          : running
            ? t("运行中")
            : t("已停止")}
    </Badge>
  );
  const control = (
    <Switch
      aria-label={name}
      labelPosition="left"
      checked={running}
      disabled={disabled || !!busyAction}
      onChange={toggle}
      label={inline ? undefined : badge}
    />
  );
  return inline ? (
    <>
      <Group gap="xs">
        <b>{name}</b>
        {badge}
      </Group>
      {control}
    </>
  ) : (
    <Portal target="#service-status">{control}</Portal>
  );
}

export function ActionBar({
  reset,
  apply,
  disabled,
}: {
  reset: () => void;
  apply: () => void;
  disabled?: boolean;
}) {
  const { t } = useLocale();
  return (
    <Portal target="#policy-actions">
      <Group className="action-bar" gap="xs">
        <Text role="status" size="sm" c="dimmed" mr="auto">
          {t("有未应用的修改")}
        </Text>
        <Button variant="default" onClick={reset}>
          {t("复位")}
        </Button>
        <Button disabled={disabled} onClick={apply}>
          {t("应用")}
        </Button>
      </Group>
    </Portal>
  );
}
export function useDraft<T>(initial: T) {
  const [original, reset] = useState(initial);
  const [draft, edit] = useState(initial);
  function begin(value: T) {
    reset(value);
    edit(value);
  }
  return [
    draft,
    begin,
    edit,
    original !== draft && JSON.stringify(original) !== JSON.stringify(draft),
  ] as const;
}

export function useUnloadWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}
export function requestLeave(detail: () => void) {
  return window.dispatchEvent(
    new CustomEvent("barenas:leave", { cancelable: true, detail }),
  );
}

export function useLeavePrompt(dirty: boolean, close: () => void) {
  const { t } = useLocale();
  const [leave, set] = useState<() => void>();
  useUnloadWarning(dirty);
  useEffect(() => {
    if (!dirty) {
      set(undefined);
      return;
    }
    function warn(e: Event) {
      e.preventDefault();
      set(() => (e as CustomEvent<() => void>).detail);
    }
    window.addEventListener("barenas:leave", warn);
    return () => window.removeEventListener("barenas:leave", warn);
  }, [dirty]);
  return (
    leave && (
      <Alert color="yellow">
        {t("有未应用的修改")}
        <Group mt="xs">
          <Button variant="default" onClick={() => set(undefined)}>
            {t("返回")}
          </Button>
          <Button
            color="red"
            onClick={() => {
              close();
              leave();
            }}
          >
            {t("放弃修改并离开")}
          </Button>
        </Group>
      </Alert>
    )
  );
}

export function useField<T>(id: string, current: T) {
  const memory = useContext(Drafts)!;
  const [entry, save] = useMemory<{ base: T; value: T } | undefined>(
    id,
    undefined,
  );
  const base = entry?.base ?? current;
  const edit = (value: T) =>
    set(
      JSON.stringify(value) === JSON.stringify(base)
        ? undefined
        : { base, value },
    );
  function set(next: typeof entry) {
    save(next);
    memory.mark(id, next !== undefined);
  }
  return [
    entry?.value ?? current,
    edit,
    () => set(undefined),
    !!entry,
    base,
  ] as const;
}
