import { useLocale } from "./locale";
import { Button, Group, Text, Portal, Switch } from "@mantine/core";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useEffect,
  useState,
  type ReactNode,
} from "react";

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
export function useMark(key: string, dirty: boolean) {
  const memory = useContext(Drafts)!;
  useLayoutEffect(() => {
    memory.mark(key, dirty);
  }, [memory, key, dirty]);
}
export function PageActions({ children }: { children: ReactNode }) {
  return <Portal target="#page-actions">{children}</Portal>;
}

export function ServiceHeader({
  name,
  installed,
  running,
  failed,
  disabled,
  toggle,
}: {
  name: string;
  installed: boolean;
  running: boolean;
  failed: boolean;
  disabled: boolean;
  toggle: () => void;
}) {
  const { t } = useLocale();
  return (
    <Portal target="#service-status">
      <Switch
        aria-label={name}
        labelPosition="left"
        checked={running}
        disabled={disabled}
        onChange={toggle}
        label={
          <Text
            size="sm"
            c={failed ? "red" : running ? "var(--green)" : "dimmed"}
          >
            {!installed
              ? t("未安装")
              : failed
                ? t("异常")
                : running
                  ? t("运行中")
                  : t("已停止")}
          </Text>
        }
      />
    </Portal>
  );
}

export function ActionBar({
  reset,
  apply,
  disabled,
  busy,
  children,
}: {
  reset: () => void;
  apply?: () => void;
  disabled?: boolean;
  busy?: boolean;
  children?: ReactNode;
}) {
  const { t } = useLocale();
  return (
    <PageActions>
      <Group className="action-bar" gap="xs">
        <Text role="status" size="sm" c="dimmed" mr="auto">
          {t("有未应用的修改")}
        </Text>
        <Button variant="default" disabled={busy} onClick={reset}>
          {t("复位")}
        </Button>
        {apply && (
          <Button disabled={disabled} loading={busy} onClick={apply}>
            {t("应用")}
          </Button>
        )}
        {children}
      </Group>
    </PageActions>
  );
}
export function InlineEditor({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const { t } = useLocale();
  return (
    <section className="inline-editor" aria-label={title}>
      <Group justify="space-between" mb="xs">
        <b>{title}</b>
        <Button size="xs" variant="subtle" onClick={close}>
          {t("收起")}
        </Button>
      </Group>
      {children}
    </section>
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
    original,
  ] as const;
}

export function useUnloadWarning(dirty: boolean, sensitive = false) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    if (sensitive) window.addEventListener("barenas:leave", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("barenas:leave", warn);
    };
  }, [dirty, sensitive]);
}

export function useField<T>(id: string, current: T) {
  const [entry, set] = useMemory<{ base: T; value: T } | undefined>(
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
  useMark(id, !!entry);
  return [
    entry?.value ?? current,
    edit,
    () => set(undefined),
    !!entry,
    base,
  ] as const;
}
