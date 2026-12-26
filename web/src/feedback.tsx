import {
  Center,
  Loader,
  Notification,
  Stack,
  Text,
  Progress,
} from "@mantine/core";
import { useEffect, useState, type ReactNode } from "react";
import { useLocale } from "./locale";
import { size } from "./size";

export function LoadingState() {
  const { t } = useLocale();
  return (
    <Center role="status" p="xl">
      <Loader size="sm" mr="xs" />
      {t("加载中")}
    </Center>
  );
}
export function EmptyState({ children }: { children?: ReactNode }) {
  const { t } = useLocale();
  return (
    <Stack align="center" p="lg">
      <Text c="dimmed" ta="center">
        {children ?? t("暂无数据")}
      </Text>
    </Stack>
  );
}
export function Capacity({
  usedBytes,
  availableBytes,
}: {
  usedBytes: number;
  availableBytes: number;
}) {
  const { t } = useLocale(),
    total = usedBytes + availableBytes;
  return (
    <div>
      <Progress
        aria-label={t("已用")}
        color="green"
        value={total ? (100 * usedBytes) / total : 0}
      />
      <small>
        {t("已用")} {size(usedBytes)} / {size(total)}
      </small>
    </div>
  );
}
export function notify(message = "已应用") {
  window.dispatchEvent(new CustomEvent("barenas:notice", { detail: message }));
}
export function Notice() {
  const { msg } = useLocale();
  const [message, set] = useState("");
  useEffect(() => {
    let timer: number;
    function show(e: Event) {
      set((e as CustomEvent<string>).detail);
      clearTimeout(timer);
      timer = window.setTimeout(() => set(""), 2800);
    }
    window.addEventListener("barenas:notice", show);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("barenas:notice", show);
    };
  }, []);
  return (
    <div className="notice" role="status">
      {message && (
        <Notification color="green" withCloseButton={false}>
          {msg(message)}
        </Notification>
      )}
    </div>
  );
}
