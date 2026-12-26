import { LoadingState, notify } from "./feedback";
import type { ReactNode } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Collapse,
  Group,
  Badge,
  Modal,
  Paper,
  Stack,
  Text,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { call, queries, refreshStorage } from "./api";
import { useLocale } from "./locale";

const labels: Record<string, string> = {
  base: "基础组件",
  storage: "存储管理",
  shares: "文件共享",
  docker: "Docker",
  power: "电源管理",
};
type Status = {
  Groups: { ID: string; Packages: string[] }[];
  Installed: Record<string, boolean>;
  Features: Record<string, string[]>;
  DockerSource: boolean;
};
function strings(a: unknown): a is string[] {
  return Array.isArray(a) && a.every((x) => typeof x === "string");
}
export async function status(): Promise<Status> {
  const s: Status = await call("components");
  if (
    !Array.isArray(s?.Groups) ||
    typeof s.DockerSource !== "boolean" ||
    !s.Features ||
    !s.Groups.every(
      (g) =>
        Object.hasOwn(labels, g.ID) &&
        strings(g.Packages) &&
        g.Packages.every((p) => typeof s.Installed?.[p] === "boolean"),
    ) ||
    !Object.values(s.Features).every(strings)
  )
    throw Error("组件状态无效");
  return s;
}
function selection(s: Status, Features: string[]) {
  if (Features.some((id) => !Object.hasOwn(s.Features, id)))
    throw Error("组件状态无效");
  const Packages = [...new Set(Features.flatMap((f) => s.Features[f]))].filter(
    (p) => !s.Installed[p],
  );
  return { Features, Packages, DockerSource: s.DockerSource };
}
type Plan = ReturnType<typeof selection>;
type FileChange = {
  Path: string;
  Kind: string;
  Removed: string;
  Added: string;
};
export type Changes = { Files: FileChange[] | null; Actions: string[] | null };
export function More({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { t } = useLocale();
  return (
    <div>
      <Button
        size="compact-sm"
        variant="subtle"
        px={0}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? t("收起") : label}
      </Button>
      <Collapse expanded={open}>{children}</Collapse>
    </div>
  );
}
export function Diff({ changes }: { changes: Changes }) {
  const { msg, t } = useLocale();
  return (
    <Stack gap="xs" style={{ overflowWrap: "anywhere" }}>
      {changes.Files?.map((f) => {
        const content = (
          <>
            {[f.Removed, f.Added].map(
              (v, i) =>
                v && (
                  <Text
                    key={i}
                    component="pre"
                    size="xs"
                    c={i ? "green" : "red"}
                    style={{ whiteSpace: "pre-wrap" }}
                  >
                    {v
                      .trimEnd()
                      .split("\n")
                      .map((line) => (i ? "+ " : "− ") + line)
                      .join("\n")}
                  </Text>
                ),
            )}
          </>
        );
        const text = f.Removed + f.Added;
        return (
          <div key={f.Path}>
            <Group gap="sm" align="baseline">
              <Text size="sm" c="dimmed">
                {msg(f.Kind)}
              </Text>
              <code>{f.Path}</code>
            </Group>
            {!text ? (
              <Text size="xs" c="dimmed">
                {t("内容已隐藏")}
              </Text>
            ) : text.length > 400 || text.split("\n").length > 8 ? (
              <More label={t("查看差异")}>{content}</More>
            ) : (
              content
            )}
          </div>
        );
      })}
      {changes.Actions?.map((a) => (
        <Text key={a} size="sm">
          {a}
        </Text>
      ))}
    </Stack>
  );
}
function Packages({ plan }: { plan: Plan }) {
  const { t } = useLocale();
  return (
    <Stack gap="xs">
      <Text>{plan.Packages.join(t("、"))}</Text>
      {plan.Features.includes("docker") && !plan.DockerSource && (
        <Text size="sm" style={{ overflowWrap: "anywhere" }}>
          https://download.docker.com/linux/debian (trixie stable)
          <br />
          /etc/apt/keyrings/barenas-docker.asc
          <br />
          /etc/apt/sources.list.d/barenas-docker.sources
        </Text>
      )}
    </Stack>
  );
}

export function useReview(online: boolean) {
  const { t, msg } = useLocale();
  const [step, set] = useState<{
    summary?: ReactNode;
    plan?: Plan;
    changes?: Changes[];
    run: () => Promise<void>;
  }>();
  const [busy, pending] = useState(false),
    [error, report] = useState("");
  function back() {
    set(undefined);
    report("");
  }
  async function review(
    features: string[],
    module: string,
    body: unknown,
    apply: () => Promise<void>,
    installed: () => void | Promise<void> = () => {},
    summary?: ReactNode,
  ) {
    pending(true);
    report("");
    try {
      if (features.length) {
        const plan = selection(await status(), features);
        if (plan.Packages.length) {
          set({
            plan,
            run: async () => {
              try {
                await call("components", "POST", plan, true);
              } finally {
                await refreshStorage();
                await queries.invalidateQueries({ queryKey: ["components"] });
              }
              await installed();
            },
          });
          return;
        }
      }
      if (!module) {
        if (summary) set({ summary, run: apply });
        else await apply();
        return;
      }
      const requests = Array.isArray(body) ? body : [body];
      const changes = await Promise.all(
        requests.map(async (request) => {
          const changes: Changes = await call(
            "preview/" + module,
            "POST",
            request,
          );
          if (
            !changes ||
            !(changes.Actions === null || strings(changes.Actions)) ||
            !(
              changes.Files === null ||
              (Array.isArray(changes.Files) &&
                changes.Files.every((f) =>
                  [f.Path, f.Kind, f.Removed, f.Added].every(
                    (v) => typeof v === "string",
                  ),
                ))
            )
          )
            throw Error("预览失败");
          return changes;
        }),
      );
      set({ changes, summary, run: apply });
    } finally {
      pending(false);
    }
  }
  async function confirm() {
    if (!step || busy || !online) return;
    pending(true);
    report("");
    try {
      await step.run();
      notify(step.plan ? "已安装" : "已应用");
      back();
    } catch (e) {
      report((e as Error).message);
    } finally {
      pending(false);
    }
  }
  const panel = step && (
    <Stack>
      {step.summary}
      {step.plan && <Packages plan={step.plan} />}
      {step.changes?.map((change, i) => (
        <Diff key={i} changes={change} />
      ))}
      {error && <Alert color="red">{msg(error)}</Alert>}
      <Group justify="end">
        <Button
          data-autofocus
          autoFocus
          variant="default"
          disabled={busy}
          onClick={back}
        >
          {t("返回")}
        </Button>
        <Button disabled={!online} loading={busy} onClick={confirm}>
          {step.plan ? t("确认安装") : t("确认应用")}
        </Button>
      </Group>
    </Stack>
  );
  function modal(
    editor?: {
      title: string;
      close: () => void;
      form: ReactNode;
      prompt?: ReactNode;
    },
    progress?: ReactNode,
  ) {
    return (
      <Modal
        title={panel ? t("变更预览") : editor?.title}
        opened={!!panel || !!editor}
        onClose={() => {
          if (!busy) {
            if (panel) back();
            else editor?.close();
          }
        }}
        closeButtonProps={{ "aria-label": t("关闭窗口") }}
      >
        {editor?.prompt}
        <div hidden={!!panel}>{editor?.form}</div>
        {panel}
        {panel && progress}
      </Modal>
    );
  }
  return { review, panel, modal, busy, back };
}

export function Components({ online }: { online: boolean }) {
  const { t, msg } = useLocale();
  const {
    data: s,
    error,
    refetch,
    isFetching,
  } = useQuery({ queryKey: ["components"], queryFn: status, staleTime: 0 });
  const [selected, choose] = useState<string[] | null>(null);
  const [failure, report] = useState("");
  const { review, modal, busy } = useReview(online);
  const features =
    s?.Groups.filter(
      (g) =>
        selected?.includes(g.ID) && g.Packages.some((p) => !s.Installed[p]),
    ).map((g) => g.ID) ?? [];
  return (
    <Paper mt="md">
      <Stack>
        <b>{t("系统组件")}</b>
        {error ? (
          <Alert color="red">{msg(error.message)}</Alert>
        ) : !s ? (
          <LoadingState />
        ) : (
          s.Groups.map((g) => {
            const count = g.Packages.filter((p) => s.Installed[p]).length;
            const full = count === g.Packages.length,
              locked = g.ID === "base" || full;
            return (
              <Group wrap="nowrap" key={g.ID}>
                {selected && (
                  <Checkbox
                    aria-label={msg(labels[g.ID])}
                    checked={locked || selected.includes(g.ID)}
                    disabled={locked || busy}
                    onChange={(e) =>
                      choose(
                        e.currentTarget.checked
                          ? [...selected, g.ID]
                          : selected.filter((v) => v !== g.ID),
                      )
                    }
                  />
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="package-row">
                    <span>
                      {msg(labels[g.ID])}
                      {g.ID === "base" && " (" + t("必需") + ")"}
                    </span>
                    <Text size="sm" c="dimmed">
                      {full ? t("已安装") : count + " / " + g.Packages.length}
                    </Text>
                  </div>
                  <More label={t("查看软件包")}>
                    {g.Packages.map((p) => (
                      <div className="kv-row" key={p}>
                        <span>{p}</span>
                        <Badge color={s.Installed[p] ? "green" : "gray"}>
                          {s.Installed[p] ? t("已安装") : t("未安装")}
                        </Badge>
                      </div>
                    ))}
                  </More>
                </div>
              </Group>
            );
          })
        )}
        {failure && <Alert color="red">{msg(failure)}</Alert>}
        <Group justify="end">
          {selected && (
            <Button
              variant="default"
              disabled={busy}
              onClick={() => {
                choose(null);
                report("");
              }}
            >
              {t("取消")}
            </Button>
          )}
          <Button
            disabled={
              !!error ||
              !s ||
              isFetching ||
              !online ||
              busy ||
              (selected !== null && !features.length)
            }
            onClick={async () => {
              if (!selected) {
                choose(Object.keys(labels).filter((id) => id !== "base"));
                return;
              }
              report("");
              try {
                await review(
                  features,
                  "",
                  null,
                  async () => {
                    await refetch();
                    choose(null);
                  },
                  () => choose(null),
                );
              } catch (e) {
                report((e as Error).message);
              }
            }}
          >
            {selected ? t("预览") : t("安装组件")}
          </Button>
        </Group>
        {modal()}
      </Stack>
    </Paper>
  );
}
