import { QueryClient, type QueryFilters } from "@tanstack/react-query";

export const queries = new QueryClient({
  defaultOptions: {
    // Browser connectivity can be false while the NAS is reachable on the LAN.
    queries: {
      networkMode: "always",
      retry: false,
      staleTime: Infinity,
      refetchOnWindowFocus: false,
    },
  },
});
const storageSnapshots: QueryFilters = {
  queryKey: ["storage"],
  predicate: (q) => q.queryKey[1] !== "health",
};
export function syncStorage() {
  // Replace even the first read and let callers await its replacement.
  void queries.cancelQueries(storageSnapshots, { silent: true });
  return refreshStorage();
}
export function refreshStorage() {
  return queries.invalidateQueries(storageSnapshots, { cancelRefetch: false });
}

export type Snapshot = {
  sampledAt: string;
  hostname: string;
  os: string;
  version: string;
  uptimeSeconds: number;
  cpuPercent: number | null;
  cpuTempC: number | null;
  memory: { usedBytes: number; totalBytes: number } | null;
  root: { usedBytes: number; availableBytes: number } | null;
  network: { rxBytesPerSecond: number; txBytesPerSecond: number } | null;
  unavailable: Record<string, string>;
};
export class Failure extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly blocks: { code: string; name: string; path: string }[] = [],
    readonly applied = 0,
  ) {
    super(message);
  }
}
export async function call(
  path: string,
  method = "GET",
  body?: unknown,
  active = false,
  signal?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(
    path === "storage/permissions"
      ? 86500000
      : (path === "components" || path === "update/apply") && method === "POST"
        ? 880000
        : path.startsWith("docker") && method === "POST"
          ? 330000
          : path.startsWith("storage") ||
              path === "shares" ||
              path === "power" ||
              path === "ups" ||
              path.startsWith("docker")
            ? 240000
            : 15000,
  );
  const res = await fetch("/api/v1/" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(method === "POST" ? { Prefer: "respond-async" } : {}),
      ...(active ? { "X-BareNAS-Active": "1" } : {}),
    },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (res.status === 204) return;
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null)
    throw new Failure(
      res.status,
      typeof data?.error === "string" && data.error ? data.error : "请求失败",
      Array.isArray(data?.blocks)
        ? data.blocks.filter((b: Record<string, unknown>) =>
            [b?.code, b?.name, b?.path].every((x) => typeof x === "string"),
          )
        : [],
      Number.isSafeInteger(data?.applied) && data.applied > 0
        ? data.applied
        : 0,
    );
  return data;
}
export function snapshot(x: Snapshot): Snapshot {
  if (
    !x ||
    typeof x.hostname !== "string" ||
    typeof x.version !== "string" ||
    typeof x.os !== "string" ||
    !Number.isFinite(Date.parse(x.sampledAt)) ||
    !Number.isFinite(x.uptimeSeconds) ||
    ![x.cpuPercent, x.cpuTempC].every(
      (v) => v === null || Number.isFinite(v),
    ) ||
    (x.memory !== null &&
      ![x.memory?.totalBytes, x.memory?.usedBytes].every(Number.isFinite)) ||
    (x.root !== null &&
      ![x.root?.availableBytes, x.root?.usedBytes].every(Number.isFinite)) ||
    (x.network !== null &&
      ![x.network?.rxBytesPerSecond, x.network?.txBytesPerSecond].every(
        Number.isFinite,
      ))
  )
    throw Error("采样格式错误");
  return x;
}

export function validPassword(value: string) {
  return /^[!-~]{8,}$/.test(value);
}
