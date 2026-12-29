import { AppModal, LoadingState, notify } from "./feedback";
import type { ReactNode } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Collapse,
  Group,
  Badge,
  Paper,
  Stack,
  Text,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { IconPackages, IconChevronDown } from "@tabler/icons-react";
import { useField, ActionBar } from "./draft";
import { useId, useEffect, useState } from "react";
import { call, queries, refreshStorage } from "./api";
import { useLocale } from "./locale";

const labels: Record<string, string> = {
  base: "基础组件",
  storage: "存储管理",
  shares: "文件共享",
  docker: "Docker",
  power: "电源管理",
};
type Installation = {
  Running: boolean;
  Group: string;
  Index: number;
  Total: number;
  Error: string;
};
function validJob(v: Installation) {
  return (
    typeof v?.Running === "boolean" &&
    typeof v.Group === "string" &&
    typeof v.Error === "string" &&
    Number.isInteger(v.Index) &&
    Number.isInteger(v.Total) &&
    v.Index >= 0 &&
    v.Total >= v.Index &&
    v.Total <= 4
  );
}
const jobKey = ["component-progress"];
export function componentEvent(e: MessageEvent) {
  let job: Installation;
  try {
    job = JSON.parse(e.data);
  } catch {
    return;
  }
  if (!validJob(job)) return;
  queries.setQueryData(jobKey, job);
  if (!job.Running)
    void queries.invalidateQueries({ queryKey: ["components"] });
}
function useInstallation() {
  const { data } = useQuery<Installation>({ queryKey: jobKey, enabled: false });
  return data;
}
function InstallProgress({ job }: { job: Installation }) {
  const { t, msg } = useLocale();
  if (!job.Running)
    return job.Error ? <Alert color="red">{msg(job.Error)}</Alert> : null;
  return (
    <Text role="status">
      {job.Index
        ? t("正在安装") +
          " " +
          msg(labels[job.Group]) +
          " (" +
          job.Index +
          "/" +
          job.Total +
          ")"
        : job.Group === "update"
          ? t("正在更新软件包索引")
          : t("组件正在安装")}
    </Text>
  );
}
type Status = {
  Installation?: Installation;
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
    (s.Installation !== undefined && !validJob(s.Installation)) ||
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
  if (s.Installation) queries.setQueryData(jobKey, s.Installation);
  return s;
}
function selection(s: Status, Features: string[]) {
  if (Features.some((id) => !Object.hasOwn(s.Features, id)))
    throw Error("组件状态无效");
  const Packages = [...new Set(Features.flatMap((f) => s.Features[f]))].filter(
    (p) => !s.Installed[p],
  );
  return { Packages, DockerSource: s.DockerSource };
}
type Plan = ReturnType<typeof selection>;
export function More({
  context,
  label,
  children,
}: {
  context: string;
  label: string;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const { t } = useLocale();
  return (
    <div>
      <Button
        size="compact-sm"
        variant="subtle"
        px={0}
        aria-expanded={open}
        aria-controls={id}
        aria-label={(open ? t("收起") : label) + " " + context}
        rightSection={
          <IconChevronDown
            aria-hidden
            size={16}
            style={{
              transition: "transform 160ms ease",
              transform: open ? "rotate(180deg)" : undefined,
            }}
          />
        }
        onClick={() => setOpen(!open)}
      >
        {open ? t("收起") : label}
      </Button>
      <Collapse id={id} expanded={open}>
        {children}
      </Collapse>
    </div>
  );
}
function Packages({ plan }: { plan: Plan }) {
  const { t } = useLocale();
  return (
    <Stack gap="xs">
      <Text>{plan.Packages.join(t("、"))}</Text>
      {plan.Packages.some(
        (p) => p.startsWith("docker-") || p === "containerd.io",
      ) &&
        !plan.DockerSource && (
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

export function useAction(online: boolean) {
  const job = useInstallation();
  const { t, msg } = useLocale();
  const [step, set] = useState<{
    summary?: ReactNode;
    success?: string;
    confirmLabel?: string;
    plan?: Plan;

    run: () => Promise<void>;
  }>();
  const [busy, pending] = useState(false),
    [error, report] = useState("");
  function back() {
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(
          ".mantine-Modal-content:not([inert]) .mantine-Modal-body :is(input,button):not(:disabled)",
        )
        ?.focus(),
    );
    set(undefined);
    report("");
  }
  async function run(
    features: string[],
    apply: () => Promise<void>,
    installed: () => void | Promise<void> = () => {},
    summary?: ReactNode,
    feedback: string | boolean = true,
    confirmLabel?: string,
  ) {
    pending(true);
    report("");
    try {
      if (features.length) {
        const current = await status();
        const plan = selection(current, features);
        if (plan.Packages.length && current.Installation?.Running)
          throw Error("组件正在安装");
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
      if (summary)
        set({
          summary,
          confirmLabel,
          run: apply,
          success: typeof feedback === "string" ? feedback : undefined,
        });
      else {
        await apply();
        if (feedback) notify();
      }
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
      notify(step.plan ? "已安装" : step.success);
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
      {step.plan && job?.Running && <InstallProgress job={job} />}

      {error && (
        <Alert color="red">
          {msg(error)} {step.plan && t("请返回核对剩余组件后重试")}
        </Alert>
      )}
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
        <Button
          disabled={!online || !!(step.plan && (error || job?.Running))}
          loading={busy}
          onClick={confirm}
        >
          {step.plan ? t("确认安装") : (step.confirmLabel ?? t("确认应用"))}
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
      anchored?: boolean;
      size: "sm" | "md" | "lg";
    },
    progress?: ReactNode,
  ) {
    return (
      <AppModal
        anchored={!step?.plan && editor?.anchored}
        size={step?.plan ? "md" : (editor?.size ?? "sm")}
        title={step?.plan ? t("安装组件") : panel ? t("确认") : editor?.title}
        opened={!!panel || !!editor}
        onClose={() => {
          if (!busy) {
            if (panel) back();
            else editor?.close();
          }
        }}
      >
        {editor?.prompt}
        <div hidden={!!panel}>{editor?.form}</div>
        {panel}
        {progress}
      </AppModal>
    );
  }
  return { run, panel, modal, busy, back };
}

export function Components({ online }: { online: boolean }) {
  const { t, msg, locale } = useLocale();
  function groupName(id: string) {
    if (locale === "en" && id === "storage") return "Storage management";
    if (locale === "en" && id === "power") return "Power management";
    return msg(labels[id]);
  }
  const {
    data: s,
    error,
    refetch,
    isFetching,
  } = useQuery({ queryKey: ["components"], queryFn: status, staleTime: 0 });
  const [selected, choose, reset] = useField<string[]>(
    "settings/general/components",
    [],
  );
  const [failure, report] = useState("");
  const { run, modal, busy: submitting } = useAction(online);
  const job = useInstallation();
  const busy = submitting || !!job?.Running;
  const features =
    s?.Groups.filter(
      (g) =>
        selected?.includes(g.ID) && g.Packages.some((p) => !s.Installed[p]),
    ).map((g) => g.ID) ?? [];
  useEffect(() => {
    if (s && !error && selected.length !== features.length) choose(features);
  }, [s, error, selected, features, choose]);
  async function install() {
    report("");
    try {
      await run(
        features,
        async () => {
          await refetch();
          reset();
        },
        reset,
      );
    } catch (e) {
      report((e as Error).message);
    }
  }
  return (
    <Paper>
      <Stack>
        <b>
          <IconPackages className="module-icon" />
          {t("系统组件")}
        </b>
        {job && !submitting && <InstallProgress job={job} />}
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
              <Group wrap="nowrap" align="flex-start" key={g.ID}>
                <Checkbox
                  mt={3}
                  id={"pkg-" + g.ID}
                  aria-label={groupName(g.ID)}
                  checked={full || selected.includes(g.ID)}
                  disabled={locked || busy}
                  onChange={(e) =>
                    choose(
                      e.currentTarget.checked
                        ? [...selected, g.ID]
                        : selected.filter((v) => v !== g.ID),
                    )
                  }
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="package-row">
                    <label htmlFor={"pkg-" + g.ID}>
                      {groupName(g.ID)}
                      {g.ID === "base" && " (" + t("必需") + ")"}
                    </label>
                    <Text size="sm" c="dimmed">
                      {!full && locked && t("请修复基础组件") + " "}
                      {full ? t("已安装") : count + " / " + g.Packages.length}
                    </Text>
                  </div>
                  <More context={groupName(g.ID)} label={t("查看软件包")}>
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
        {features.length > 0 && (
          <ActionBar
            reset={() => {
              reset();
              report("");
            }}
            disabled={!online || busy || isFetching || !!error}
            apply={install}
          />
        )}
        {modal()}
      </Stack>
    </Paper>
  );
}
