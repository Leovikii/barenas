import { Button, Group, Stack, Text } from "@mantine/core";
import { call } from "./api";
import { startTask, taskFailure } from "./Task";
import { useLocale } from "./locale";
import type { Target } from "./spaces";

export function Permissions({
  target,
  online,
  close,
  subpath = "",
  submitted = close,
}: {
  target: Target;
  online: boolean;
  close: () => void;
  subpath?: string;
  submitted?: () => void;
}) {
  const { t } = useLocale();
  const path = target.path + (subpath ? "/" + subpath : "");
  return (
    <Stack>
      <Text style={{ overflowWrap: "anywhere" }}>
        {t("将 {path} 下目录和文件的属组统一为 users 并设为组可读写。").replace(
          "{path}",
          () => path,
        )}
      </Text>
      <Group justify="end">
        <Button data-autofocus variant="default" onClick={close}>
          {t("取消")}
        </Button>
        <Button
          disabled={!online}
          onClick={() => {
            submitted();
            startTask("permissions", path);
            void call(
              "storage/permissions",
              "POST",
              { ...target, Subpath: subpath },
              true,
            ).catch(taskFailure);
          }}
        >
          {t("统一权限")}
        </Button>
      </Group>
    </Stack>
  );
}
