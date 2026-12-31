import { IconArrowRight } from "@tabler/icons-react";
import {
  SimpleGrid,
  Center,
  Button,
  Modal,
  type ModalProps,
  Loader,
  Notification,
  Transition,
  Stack,
  Text,
  Progress,
} from "@mantine/core";
import {
  useLayoutEffect,
  useRef,
  useEffect,
  useEffectEvent,
  useState,
  type ReactNode,
} from "react";
import { useLocale } from "./locale";
import { size } from "./size";

export function AppModal(
  props: Pick<
    ModalProps,
    "title" | "children" | "size" | "opened" | "onClose" | "keepMounted"
  > & { anchored?: boolean },
) {
  const { t } = useLocale();
  const last = useRef<typeof props | null>(null);
  const { opened, onClose } = props;
  useLayoutEffect(() => {
    if (opened) last.current = props;
  });
  const { anchored, title, children, size } = opened
    ? props
    : (last.current ?? props);
  return (
    <Modal
      opened={opened}
      keepMounted={props.keepMounted}
      keepMountedMode="display-none"
      onClose={onClose}
      onExitTransitionEnd={() => {
        last.current = null;
      }}
      attributes={{ content: { inert: !opened } }}
      title={title}
      size={size}
      centered={!anchored}
      yOffset={anchored ? "var(--top-offset)" : undefined}
      classNames={
        anchored
          ? { root: "anchored-modal", content: "stable-modal" }
          : undefined
      }
      closeButtonProps={{ "aria-label": t("关闭窗口") }}
    >
      {children}
    </Modal>
  );
}

export function LoadingState() {
  const { t } = useLocale();
  return (
    <Center role="status" p="xl">
      <Loader size="sm" mr="xs" />
      {t("加载中")}
    </Center>
  );
}
export function Guide({
  users = false,
  onClick,
  compact = false,
  disabled,
}: {
  users?: boolean;
  onClick: () => void;
  compact?: boolean;
  disabled?: boolean;
}) {
  const { t } = useLocale();
  return (
    <Button
      disabled={disabled}
      variant={compact ? "light" : "filled"}
      size={compact ? "xs" : "sm"}
      rightSection={<IconArrowRight size={15} />}
      onClick={onClick}
    >
      {users ? t("前往创建用户") : t("前往物理磁盘")}
    </Button>
  );
}
export function CardGrid({ children }: { children: ReactNode }) {
  return (
    <SimpleGrid className="card-grid" cols={{ base: 1, lg: 2 }} spacing="md">
      {children}
    </SimpleGrid>
  );
}
export function EmptyState({
  children,
  action,
}: {
  children?: ReactNode;
  action?: ReactNode;
}) {
  const { t } = useLocale();
  return (
    <Stack align="center" p="lg">
      <Text c="dimmed" ta="center">
        {children ?? t("暂无数据")}
      </Text>
      {action}
    </Stack>
  );
}
export function Capacity({
  extra,
  usedBytes,
  availableBytes,
}: {
  extra?: React.ReactNode;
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
      <div className="capacity-label">
        <small>
          {t("已用")} {size(usedBytes)} / {size(total)}
        </small>
        {extra}
      </div>
    </div>
  );
}
export function notify(message = "已应用", color = "green") {
  window.dispatchEvent(
    new CustomEvent("barenas:notice", { detail: { message, color } }),
  );
}
export function Notice() {
  const { msg } = useLocale();
  const [item, set] = useState({
    id: 0,
    message: "",
    color: "green",
    show: false,
  });
  const duration = useEffectEvent((message: string, color: string) =>
    color === "blue" || msg(message).length > 32 ? 5000 : 3000,
  );
  useEffect(() => {
    let timer: number,
      id = 0;
    function show(e: Event) {
      const { message, color } = (e as CustomEvent).detail;
      const key = ++id;
      set({ message, color, id: key, show: true });
      clearTimeout(timer);
      timer = window.setTimeout(
        () => set((v) => (v.id === key ? { ...v, show: false } : v)),
        duration(message, color),
      );
    }
    window.addEventListener("barenas:notice", show);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("barenas:notice", show);
    };
  }, []);
  return (
    <div className="notice" role="status">
      <Transition
        mounted={item.show}
        duration={200}
        exitDuration={160}
        transition={{
          in: { opacity: 1, transform: "translateX(0)" },
          out: { opacity: 0, transform: "translateX(16px)" },
          transitionProperty: "transform, opacity",
        }}
        onExited={() =>
          set((v) => (v.id === item.id && !v.show ? { ...v, message: "" } : v))
        }
      >
        {(style) => (
          <Notification
            style={style}
            withBorder
            role="presentation"
            color={item.color}
            withCloseButton={false}
          >
            {msg(item.message)}
          </Notification>
        )}
      </Transition>
    </div>
  );
}
