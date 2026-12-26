import { useLocale } from "./locale";
import { Button, Group, Text, Portal } from "@mantine/core";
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
  disabled,
  toggle,
}: {
  name: string;
  installed: boolean;
  running: boolean;
  disabled: boolean;
  toggle: () => void;
}) {
  const { t } = useLocale();
  return (
    <Group justify="space-between" gap="xs">
      <Group gap="sm">
        <b>{name}</b>
        <Text size="sm" c={running ? "var(--green)" : "dimmed"}>
          ● {!installed ? t("未安装") : running ? t("运行中") : t("已停止")}
        </Text>
      </Group>
      <Button size="xs" variant="default" disabled={disabled} onClick={toggle}>
        {running ? t("停止服务") : t("启动服务")}
      </Button>
    </Group>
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

export function useDiscard(dirty: boolean) {
  const { t } = useLocale();
  const [pending, ask] = useState<() => void>();
  useUnloadWarning(dirty, true);
  function guard(action: () => void) {
    if (dirty) ask(() => action);
    else action();
  }
  const prompt = dirty && pending && (
    <Group gap="xs">
      <Text role="status" size="sm" c="dimmed">
        {t("有未应用的修改")}
      </Text>
      {pending && (
        <>
          <Button size="xs" variant="default" onClick={() => ask(undefined)}>
            {t("继续编辑")}
          </Button>
          <Button
            size="xs"
            color="red"
            onClick={() => {
              ask(undefined);
              pending();
            }}
          >
            {t("放弃修改")}
          </Button>
        </>
      )}
    </Group>
  );
  useEffect(() => {
    if (!dirty) ask(undefined);
  }, [dirty]);
  return {
    guard,
    prompt,
    editor: {
      closeButtonProps: { "aria-label": t("关闭窗口") },
      closeOnClickOutside: !dirty,
    },
  };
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
