import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Breadcrumbs,
  Button,
  Checkbox,
  Group,
  Paper,
  Portal,
  Stack,
  Switch,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import {
  IconArrowUp,
  IconDatabase,
  IconFile,
  IconFolder,
  IconFolders,
} from "@tabler/icons-react";
import { call } from "./api";
import { useLocale } from "./locale";
import { useAction } from "./Components";
import {
  Capacity,
  CardGrid,
  EmptyState,
  LoadingState,
  notify,
} from "./feedback";
import { usePools, type Services, type Target } from "./spaces";
import { size } from "./size";
import { startTask, taskFailure } from "./Task";

type Folder = Target & { Dir: string };
type Entry = { Name: string; Directory: boolean; Size: number };
type Clip = { Action: "move" | "copy"; From: Folder; Names: string[] };
type Listing = {
  Targets: Target[];
  Capacity: Services["Volumes"];
  Entries: Entry[];
  Skipped: number;
};
function path(p: Folder) {
  return [p.path, p.Dir].filter(Boolean).join("/");
}
async function list(From?: Folder): Promise<Listing> {
  const v = await call(
    "files",
    "POST",
    From ? { Action: "list", From } : { Action: "roots" },
  );
  if (!Number.isSafeInteger(v?.Skipped) || v.Skipped < 0)
    throw Error("请求失败");
  if (From) {
    if (
      !Array.isArray(v.Entries) ||
      !v.Entries.every(
        (e: Entry) =>
          typeof e?.Name === "string" &&
          typeof e.Directory === "boolean" &&
          Number.isFinite(e.Size),
      )
    )
      throw Error("请求失败");
    v.Entries.sort(
      (a: Entry, b: Entry) =>
        Number(b.Directory) - Number(a.Directory) ||
        a.Name.localeCompare(b.Name),
    );
  } else if (
    !Array.isArray(v.Targets) ||
    !v.Targets.every(
      (d: Target) =>
        typeof d?.path === "string" && typeof d.source === "string",
    ) ||
    (v.Capacity != null &&
      (!Array.isArray(v.Capacity) ||
        !v.Capacity.every(
          (c: Services["Volumes"][number]) =>
            typeof c?.Path === "string" &&
            Number.isFinite(c.usedBytes) &&
            Number.isFinite(c.availableBytes),
        )))
  )
    throw Error("请求失败");
  return v;
}

export default function Browse({ online }: { online: boolean }) {
  const { t, msg } = useLocale();
  const [folder, go] = useState<Folder>();
  const [selected, select] = useState<string[]>([]);
  const [clip, setClip] = useState<Clip>();
  const [modal, show] = useState<"mkdir" | "transfer">();
  const [name, setName] = useState("");
  const [replace, setReplace] = useState(false);
  const [error, report] = useState("");
  const [busy, setBusy] = useState(false);
  const review = useAction(online);
  const { data: pools = [] } = usePools();
  const {
    data,
    error: failure,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ["storage", "files", folder],
    queryFn: () => list(folder),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const parts = folder?.Dir.split("/").filter(Boolean) ?? [];
  const move = clip?.Action === "move";
  const paste = t(move ? "移动到此处" : "复制到此处");
  const disabled =
    isFetching || !online || busy || review.busy || !data || !!failure;
  function visit(next?: Folder) {
    go(next);
    select([]);
    report("");
  }
  function reset() {
    setClip(undefined);
    select([]);
    show(undefined);
    report("");
  }
  function members(p: string) {
    return pools.find((x) => x.target === p)?.members ?? [p];
  }
  function overlap(p: string) {
    return (
      !!clip &&
      p !== clip.From.path &&
      members(p).some((m) => members(clip.From.path).includes(m))
    );
  }
  const invalid =
    !folder ||
    !clip ||
    overlap(folder.path) ||
    path(folder) === path(clip.From) ||
    clip.Names.some(
      (n) =>
        (path(folder) + "/").startsWith(path(clip.From) + "/" + n + "/") ||
        (path(clip.From) + "/").startsWith(path(folder) + "/" + n + "/"),
    );
  const badName =
    !name.trim() ||
    name.trim() !== name ||
    [".", "..", "lost+found"].includes(name) ||
    /[\\/%\p{Cc}]/u.test(name) ||
    new TextEncoder().encode(name).length > 255;
  async function prepare() {
    if (!clip || invalid) return;
    report("");
    setReplace(false);
    const confirm = async () => show("transfer");
    try {
      await review.run(
        clip.Action === "copy" || clip.From.path !== folder?.path
          ? ["transfer"]
          : [],
        confirm,
        confirm,
        undefined,
        false,
      );
    } catch (e) {
      report((e as Error).message);
    }
  }
  async function create() {
    if (badName || disabled) return;
    setBusy(true);
    try {
      await call(
        "files",
        "POST",
        { Action: "mkdir", From: folder, Names: [name] },
        true,
      );
      show(undefined);
      notify("已创建");
      await refetch();
    } catch (e) {
      report((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function submit() {
    if (!clip || invalid || disabled) return;
    startTask(clip.Action);
    reset();
    void call(
      "files",
      "POST",
      { ...clip, To: folder, Replace: replace },
      true,
    ).catch(taskFailure);
  }
  const chosen = new Set(selected);
  const active = selected.length > 0;
  return (
    <Stack className="browse">
      <Group justify="space-between" gap="xs">
        <Group gap="xs" wrap="nowrap" className="file-path">
          {folder && (
            <ActionIcon
              variant="subtle"
              aria-label={t("返回上一级")}
              onClick={() =>
                visit(
                  parts.length
                    ? { ...folder, Dir: parts.slice(0, -1).join("/") }
                    : undefined,
                )
              }
            >
              <IconArrowUp size={18} />
            </ActionIcon>
          )}
          {folder ? (
            <Breadcrumbs>
              <Anchor component="button" onClick={() => visit()}>
                {t("存储空间")}
              </Anchor>
              {[folder.path.slice(5), ...parts].map((part, i) =>
                i === parts.length ? (
                  <b key={i}>{part}</b>
                ) : (
                  <Anchor
                    key={i}
                    component="button"
                    onClick={() =>
                      visit({ ...folder, Dir: parts.slice(0, i).join("/") })
                    }
                  >
                    {part}
                  </Anchor>
                ),
              )}
            </Breadcrumbs>
          ) : (
            <b>{t("存储空间")}</b>
          )}
        </Group>
        <Group gap="xs" className="file-tools">
          {folder && (
            <>
              <Button
                size="compact-sm"
                variant="light"
                disabled={disabled}
                onClick={() => {
                  setName("");
                  report("");
                  show("mkdir");
                }}
              >
                {t("新建文件夹")}
              </Button>
              {!clip &&
                (["copy", "move"] as const).map((Action) => (
                  <Button
                    key={Action}
                    size="compact-sm"
                    variant={active ? "filled" : "light"}
                    disabled={disabled || !active}
                    onClick={() =>
                      setClip({ Action, From: folder, Names: selected })
                    }
                  >
                    {t(Action === "move" ? "移动" : "复制")}
                    {active && " (" + selected.length + ")"}
                  </Button>
                ))}
            </>
          )}
        </Group>
      </Group>
      {(failure || (error && !modal)) && (
        <Alert color="red">{msg(failure?.message || error)}</Alert>
      )}
      {!data ? (
        !failure && <LoadingState />
      ) : !folder ? (
        <>
          {!data.Targets.length && (
            <EmptyState>{t("请先挂载数据卷")}</EmptyState>
          )}
          <CardGrid>
            {data.Targets.map((d) => {
              const pool = pools.some((p) => p.target === d.path);
              const Icon = pool ? IconFolders : IconDatabase;
              const cap = data.Capacity?.find((v) => v.Path === d.path);
              return (
                <Paper
                  component="button"
                  className="volume-button"
                  key={d.path}
                  disabled={overlap(d.path)}
                  onClick={() => visit({ ...d, Dir: "" })}
                >
                  <Group justify="space-between" mb="sm">
                    <Group gap="xs">
                      <Icon className="module-icon" />
                      <b>{d.path.slice(5)}</b>
                    </Group>
                    <Badge variant="light">
                      {t(
                        pool
                          ? "合并"
                          : pools.some((p) => p.members.includes(d.path))
                            ? "合并成员"
                            : "独立",
                      )}
                    </Badge>
                  </Group>
                  {cap ? (
                    <Capacity
                      {...cap}
                      extra={
                        <small>
                          {size(cap.availableBytes)}
                          {t(" 可用")}
                        </small>
                      }
                    />
                  ) : (
                    <Text size="sm" c="dimmed">
                      {t("暂无容量缓存")}
                    </Text>
                  )}
                </Paper>
              );
            })}
          </CardGrid>
        </>
      ) : (
        <Paper>
          {data.Skipped > 0 && (
            <Text size="sm" c="yellow">
              {t("已跳过不支持的项目")} {data.Skipped}
            </Text>
          )}
          {!data.Entries.length ? (
            <EmptyState>{t("空文件夹")}</EmptyState>
          ) : (
            <>
              {!clip && (
                <Checkbox
                  label={t("全选")}
                  mb="xs"
                  checked={selected.length === data.Entries.length}
                  indeterminate={
                    active && selected.length < data.Entries.length
                  }
                  onChange={(e) =>
                    select(
                      e.currentTarget.checked
                        ? data.Entries.map((x) => x.Name)
                        : [],
                    )
                  }
                />
              )}
              {data.Entries.map(({ Name, Directory, Size }) => (
                <Group
                  key={Name}
                  className="file-row"
                  wrap="nowrap"
                  gap="sm"
                  opacity={clip && !Directory ? 0.45 : 1}
                >
                  {!clip && (
                    <Checkbox
                      aria-label={Name}
                      checked={chosen.has(Name)}
                      onChange={(e) =>
                        select(
                          e.currentTarget.checked
                            ? [...selected, Name]
                            : selected.filter((n) => n !== Name),
                        )
                      }
                    />
                  )}
                  {Directory ? (
                    <UnstyledButton
                      className="file-link"
                      onClick={() =>
                        visit({ ...folder, Dir: [...parts, Name].join("/") })
                      }
                    >
                      <IconFolder size={20} />
                      <span>{Name}</span>
                    </UnstyledButton>
                  ) : (
                    <>
                      <IconFile size={20} />
                      <span>{Name}</span>
                      <Text
                        ml="auto"
                        size="sm"
                        c="dimmed"
                        style={{ whiteSpace: "nowrap" }}
                      >
                        {size(Size)}
                      </Text>
                    </>
                  )}
                </Group>
              ))}
            </>
          )}
        </Paper>
      )}
      {clip && (
        <Portal target="#policy-actions">
          <Group className="action-bar" gap="xs">
            <Text mr="auto" size="sm" role="status">
              {t(move ? "准备移动" : "准备复制")} ({clip.Names.length})
            </Text>
            <Button variant="default" disabled={review.busy} onClick={reset}>
              {t("取消")}
            </Button>
            <Button
              disabled={disabled || invalid}
              onClick={() => void prepare()}
            >
              {paste}
            </Button>
          </Group>
        </Portal>
      )}
      {review.modal(
        modal
          ? {
              title:
                modal === "mkdir"
                  ? t("新建文件夹")
                  : t(move ? "确认移动" : "确认复制"),
              size: "md",
              close: () => {
                show(undefined);
                report("");
              },
              form: (
                <Stack style={{ overflowWrap: "anywhere" }}>
                  {modal === "mkdir" ? (
                    <TextInput
                      data-autofocus
                      label={t("文件夹名称")}
                      value={name}
                      onChange={(e) => setName(e.currentTarget.value)}
                      error={!!name && badName && t("文件夹名称无效")}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing)
                          void create();
                      }}
                    />
                  ) : (
                    clip &&
                    folder && (
                      <>
                        <Text>
                          {t("来源")}　{path(clip.From)}
                        </Text>
                        <Text>
                          {t("目标")}　{path(folder)}
                        </Text>
                        <Text
                          size="sm"
                          c="dimmed"
                          mah="22dvh"
                          style={{ overflowY: "auto", whiteSpace: "pre-wrap" }}
                        >
                          {clip.Names.join("\n")}
                        </Text>
                        <Switch
                          label={t("覆盖同名文件")}
                          checked={replace}
                          onChange={(e) => setReplace(e.currentTarget.checked)}
                          description={t(
                            replace
                              ? "合并文件夹，替换同名文件，保留目标独有文件"
                              : "合并文件夹，跳过同名文件",
                          )}
                        />
                        {move && (
                          <Text size="sm">
                            {t(
                              "跳过的文件留在来源。取消不会撤回已移动的文件。",
                            )}
                          </Text>
                        )}
                      </>
                    )
                  )}
                  {error && <Alert color="red">{msg(error)}</Alert>}
                  <Group justify="end">
                    <Button
                      variant="default"
                      data-autofocus={modal === "transfer" || undefined}
                      disabled={busy}
                      onClick={() => {
                        show(undefined);
                        report("");
                      }}
                    >
                      {t("取消")}
                    </Button>
                    <Button
                      color={
                        modal === "transfer" && replace ? "red" : undefined
                      }
                      disabled={
                        disabled || (modal === "mkdir" ? badName : invalid)
                      }
                      onClick={modal === "mkdir" ? () => void create() : submit}
                    >
                      {modal === "mkdir"
                        ? t("新建文件夹")
                        : t(move ? "确认移动" : "确认复制")}
                    </Button>
                  </Group>
                </Stack>
              ),
            }
          : undefined,
      )}
    </Stack>
  );
}
