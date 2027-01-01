import { More } from "./Components";
import { useQuery } from "@tanstack/react-query";
import { ActionIcon, Group, Stack, Text, Badge, Alert } from "@mantine/core";
import { IconCopy } from "@tabler/icons-react";
import { call } from "./api";
import { useLocale } from "./locale";
import { notify } from "./feedback";

type Link = {
  Name: string;
  Connected: boolean;
  Speed: number;
  Addresses: string[];
};
async function read(): Promise<Link[]> {
  const rows = await call("interfaces");
  if (
    !Array.isArray(rows) ||
    !rows.every(
      (r: Link) =>
        typeof r?.Name === "string" &&
        typeof r.Connected === "boolean" &&
        Number.isSafeInteger(r.Speed) &&
        Array.isArray(r.Addresses) &&
        r.Addresses.every((a) => typeof a === "string"),
    )
  )
    throw Error("无法读取网络接口");
  return rows;
}
async function copy(ip: string) {
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(ip);
    else {
      const el = document.createElement("textarea");
      const trigger = document.activeElement;
      el.value = ip;
      el.style.position = "fixed";
      el.style.opacity = "0";
      document.body.append(el);
      try {
        el.select();
        if (!document.execCommand("copy")) throw Error();
      } finally {
        el.remove();
        if (trigger instanceof HTMLElement)
          trigger.focus({ preventScroll: true });
      }
    }
    notify("IP 已复制");
  } catch {
    notify("请手动复制", "yellow");
  }
}
export default function Interfaces() {
  const { t } = useLocale();
  const { data, error } = useQuery({
    queryKey: ["interfaces"],
    queryFn: read,
    staleTime: 0,
    refetchInterval: 60000,
  });
  if (error) return <Alert color="yellow">{t("无法读取网络接口")}</Alert>;
  if (!data?.length) return null;
  return (
    <div className="network-links">
      <Stack gap="xs">
        <b>{t("网络接口")}</b>
        {data.map((d) => {
          const v4 = d.Addresses.filter((a) => !a.includes(":")),
            v6 = d.Addresses.filter((a) => a.includes(":"));
          const visible = v6.length <= 1 ? v6 : v6.slice(0, v4.length ? 0 : 1);
          const rest = v6.slice(visible.length);
          const address = (a: string) => (
            <Group gap="xs" wrap="nowrap" key={a}>
              <Text
                ff="monospace"
                size="sm"
                style={{ overflowWrap: "anywhere" }}
              >
                {a}
              </Text>
              <ActionIcon
                size="sm"
                variant="subtle"
                aria-label={t("复制 IP 地址") + " " + a}
                onClick={() => copy(a.split("/")[0])}
              >
                <IconCopy size={16} />
              </ActionIcon>
            </Group>
          );
          return (
            <div key={d.Name} className="interface-row">
              <Group gap="xs">
                <b>{d.Name}</b>
                <Badge color={d.Connected ? "green" : "gray"}>
                  {d.Connected ? t("已连接") : t("未连接")}
                </Badge>
              </Group>
              {d.Addresses.length > 0 && (
                <div>
                  {[...v4, ...visible].map(address)}
                  {rest.length > 0 && (
                    <More
                      context={d.Name}
                      label={t("查看 IPv6（{n} 个）").replace(
                        "{n}",
                        String(rest.length),
                      )}
                      expandedLabel={t("收起 IPv6（{n} 个）").replace(
                        "{n}",
                        String(rest.length),
                      )}
                    >
                      {rest.map(address)}
                    </More>
                  )}
                </div>
              )}
              {d.Connected && (
                <Text size="sm">
                  {t("协商速率")}{" "}
                  {d.Speed > 0
                    ? d.Speed >= 1000
                      ? d.Speed / 1000 + " Gbps"
                      : d.Speed + " Mbps"
                    : "—"}
                </Text>
              )}
            </div>
          );
        })}
      </Stack>
    </div>
  );
}
