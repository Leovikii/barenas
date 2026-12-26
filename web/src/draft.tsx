import { useLocale } from "./locale";
import { Button, Group, Modal } from "@mantine/core";
import { useEffect, useState } from "react";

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
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    window.addEventListener("barenas:leave", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("barenas:leave", warn);
    };
  }, [dirty]);
}

export function useDiscard(dirty: boolean) {
  const { t } = useLocale();
  const [pending, ask] = useState<() => void>();
  useUnloadWarning(dirty);
  function guard(action: () => void) {
    if (dirty) ask(() => action);
    else action();
  }
  const prompt = pending && (
    <Modal
      opened
      closeButtonProps={{ "aria-label": t("关闭窗口") }}
      centered
      title={t("放弃未保存的修改？")}
      onClose={() => ask(undefined)}
    >
      <Group justify="flex-end">
        <Button variant="default" data-autofocus onClick={() => ask(undefined)}>
          {t("继续编辑")}
        </Button>
        <Button
          color="red"
          onClick={() => {
            ask(undefined);
            pending();
          }}
        >
          {t("放弃修改")}
        </Button>
      </Group>
    </Modal>
  );
  return {
    guard,
    prompt,
    editor: {
      closeButtonProps: { "aria-label": t("关闭窗口") },
      closeOnEscape: !pending,
      trapFocus: !pending,
    },
  };
}
