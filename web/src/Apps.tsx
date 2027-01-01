import { Alert, Button, Group, Badge, Paper, Stack } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import {
  IconBrandDocker,
  IconArrowRight,
  IconExternalLink,
} from "@tabler/icons-react";
import { call, queries } from "./api";
import { useLocale } from "./locale";
import type { Target } from "./spaces";
export const apps = {
  dockge: "Dockge",
  qbittorrent: "qBittorrent",
  peerbanhelper: "PeerBanHelper",
  openlist: "OpenList",
};

export const states: Record<string, string> = {
  running: "运行中",
  exited: "已退出",
  paused: "已暂停",
  restarting: "重启中",
  created: "已创建",
  removing: "移除中",
  dead: "已失效",
};

type Config = {
  Subpath: string;
  Disk: string;
  Cache: string;
  Revision: string;
  Retry?: boolean;
  RefreshZone?: boolean;
};
type Container = {
  HostPort?: string;
  App?: keyof typeof apps;
  Name: string;
  State: string;
  Ports: string;
};
export type State = {
  Installed: boolean;
  Running: boolean;
  Failed: boolean;
  ListError: boolean;
  Containers: Container[];
  Settings: Record<string, Config> | null;
  Presets: Record<string, string>;
  Targets: Target[];
  Space: Record<string, number>;
};
export async function read(presets: boolean): Promise<State> {
  const v = await call(presets ? "docker?presets" : "docker");
  if (
    !["Installed", "Running", "Failed", "ListError"].every(
      (k) => typeof v?.[k] === "boolean",
    ) ||
    !Array.isArray(v.Containers) ||
    !v.Containers.every(
      (c: Container) =>
        (c?.HostPort === undefined ||
          ((c.App === "qbittorrent" || c.App === "peerbanhelper") &&
            typeof c.HostPort === "string" &&
            /^[1-9]\d{0,4}$/.test(c.HostPort) &&
            Number(c.HostPort) <= 65535)) &&
        (c?.App === undefined ||
          (typeof c.App === "string" && Object.hasOwn(apps, c.App))) &&
        [c?.Name, c?.State, c?.Ports].every((x) => typeof x === "string"),
    ) ||
    (v.Settings != null &&
      !Object.values(v.Settings).every(
        (x: any) =>
          [x?.Retry, x?.RefreshZone].every(
            (v) => v === undefined || typeof v === "boolean",
          ) &&
          [x?.Disk, x?.Cache, x?.Revision, x?.Subpath].every(
            (s) => typeof s === "string",
          ),
      )) ||
    (presets &&
      (!v.Space ||
        !Object.values(v.Space).every(Number.isFinite) ||
        !Array.isArray(v.Targets) ||
        !v.Targets.every(
          (t: Target) =>
            typeof t?.path === "string" && typeof t.source === "string",
        ) ||
        !Object.keys(apps).every((k) =>
          ["", "conflict", "deployed", "retry"].includes(v.Presets?.[k]),
        )))
  )
    throw Error("Docker 状态格式错误");
  if (presets) queries.setQueryData(["storage", "docker", false], v);
  return v;
}

export const uiPorts: Record<string, number> = {
  dockge: 5001,
  qbittorrent: 8080,
  openlist: 5244,
  peerbanhelper: 9898,
};
export function link(c: Container) {
  if (!c.App || c.State !== "running") return;
  const host = location.hostname;
  if (c.HostPort) return "http://" + host + ":" + c.HostPort + "/";
  if (c.App === "qbittorrent" || c.App === "peerbanhelper") return;
  const ports = new Set<number>();
  for (const port of c.Ports.split(", ")) {
    const match = port.match(/^(.+):(\d+)->(\d+)\/tcp$/);
    if (!match || Number(match[3]) !== uiPorts[c.App]) continue;
    const ip = match[1];
    if (ip.startsWith("127.") || ip === "[::1]" || ip === "::1") continue;
    if (
      ip.replace(/^\[|\]$/g, "") !== host.replace(/^\[|\]$/g, "") &&
      !(ip === "0.0.0.0" && !host.includes(":")) &&
      !(
        (ip === "[::]" || ip === "::") &&
        !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)
      )
    )
      continue;
    const n = Number(match[2]);
    if (n > 0 && n <= 65535) ports.add(n);
  }
  if (ports.size === 1) return "http://" + host + ":" + [...ports][0] + "/";
}
export function Status({ c }: { c: Container }) {
  const { t, msg } = useLocale();
  return (
    <Badge
      color={
        c.State === "running" ? "green" : c.State === "dead" ? "red" : "gray"
      }
    >
      {msg(states[c.State] ?? c.State)}
      {c.State === "running" && !link(c) && " / " + t("无可用端口")}
    </Badge>
  );
}
export function AppIcon({ app }: { app: keyof typeof apps }) {
  return (
    <img
      className="app-icon"
      src={"/apps/" + app + (app === "peerbanhelper" ? ".png" : ".svg")}
      alt=""
    />
  );
}
export function Apps({ manage }: { manage: () => void }) {
  const { t } = useLocale();
  const { data, error } = useQuery({
    queryKey: ["storage", "docker", false],
    queryFn: () => read(false),
    staleTime: 5000,
    refetchInterval: (q) => (q.state.data?.Running ? 30000 : false),
  });
  if (error || data?.ListError)
    return <Alert color="yellow">{t("无法读取容器列表")}</Alert>;
  const rows =
    data?.Containers.filter((c): c is Required<Container> => !!c.App) ?? [];
  if (!rows.length) return null;
  return (
    <Paper mb="md">
      <Stack gap="sm">
        <Group justify="space-between">
          <b>
            <IconBrandDocker className="module-icon" />
            {t("应用列表")}
          </b>
          <Button
            variant="default"
            size="xs"
            rightSection={<IconArrowRight size={15} />}
            onClick={manage}
          >
            Docker
          </Button>
        </Group>
        <div className="app-grid">
          {rows.map((c) => {
            const url = link(c),
              name = apps[c.App];
            const content = (
              <Stack gap="xs" align="start">
                <b>
                  <AppIcon app={c.App} />
                  {name} {url && <IconExternalLink size={16} aria-hidden />}
                </b>
                <Status c={c} />
              </Stack>
            );
            return url ? (
              <Paper
                component="a"
                className="app-link"
                key={c.Name}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {content}
              </Paper>
            ) : (
              <Paper key={c.Name}>{content}</Paper>
            );
          })}
        </div>
      </Stack>
    </Paper>
  );
}
