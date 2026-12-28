import { useQuery } from "@tanstack/react-query";
import { call } from "./api";
import { useLocale } from "./locale";
import { size } from "./size";

export type Pool = {
  target: string;
  members: string[];
  policy: string;
  minimum: number;
  revision: string;
  mounted: boolean;
};

export function usePools() {
  return useQuery<Pool[]>({
    queryKey: ["storage", "pools"],
    staleTime: 0,
    queryFn: async () => {
      const rows = await call("storage/pools");
      if (
        !Array.isArray(rows) ||
        !rows.every(
          (p) =>
            typeof p?.target === "string" &&
            typeof p.policy === "string" &&
            Number.isInteger(p.minimum) &&
            typeof p.revision === "string" &&
            typeof p.mounted === "boolean" &&
            Array.isArray(p.members) &&
            p.members.every((m: unknown) => typeof m === "string"),
        )
      )
        throw Error("存储池配置无效");
      return rows;
    },
  });
}
export type Services = {
  Samba: boolean;
  Docker: boolean;
  Power: boolean;
  Volumes: { Path: string; availableBytes: number; usedBytes: number }[];
  Failed: string[];
  UPS: string;
  Charge: string;
};
async function readServices(): Promise<Services> {
  const v = await call("services");
  if (
    !Array.isArray(v?.Volumes) ||
    !v.Volumes.every(
      (d: Services["Volumes"][number]) =>
        typeof d.Path === "string" &&
        Number.isFinite(d.availableBytes) &&
        Number.isFinite(d.usedBytes),
    ) ||
    !Array.isArray(v.Failed) ||
    !v.Failed.every((u: unknown) => typeof u === "string") ||
    typeof v.Samba !== "boolean" ||
    typeof v.Docker !== "boolean" ||
    typeof v.Power !== "boolean" ||
    typeof v.UPS !== "string" ||
    typeof v.Charge !== "string"
  )
    throw Error("服务状态格式错误");
  return v;
}

export function useServices(live = false) {
  return useQuery({
    queryKey: ["storage", "services"],
    queryFn: readServices,
    staleTime: live ? 0 : 30000,
    refetchInterval: live ? 60000 : false,
  });
}
export function memberPaths(pools: Pool[]) {
  return new Set(pools.flatMap((p) => p.members));
}

export type Target = { path: string; source: string };
export function useLocations(
  targets: Target[],
  space?: Record<string, number>,
) {
  const { t } = useLocale();
  const { data: pools } = usePools();
  const members = memberPaths(pools ?? []);
  const merged = targets.filter((x) => !x.source.startsWith("UUID="));
  const disks = targets.filter((x) => x.source.startsWith("UUID="));
  const single = disks.filter((x) => !members.has(x.path));
  const choices = [...merged, ...single];
  function available(path: string) {
    const bytes = space?.[path];
    return bytes === undefined ? "" : " — " + size(bytes) + t(" 可用");
  }
  function group(label: string, rows: Target[]) {
    return {
      group: label,
      items: rows.map(({ path }) => ({
        value: path,
        label: path + available(path),
      })),
    };
  }
  const paths = [
    group(t("合并"), merged),
    group(t("独立"), single),
    group(
      t("合并成员"),
      disks.filter((x) => members.has(x.path)),
    ),
  ].filter((g) => g.items.length);
  return {
    paths,
    available,
    only: pools && choices.length === 1 ? choices[0] : undefined,
  };
}
