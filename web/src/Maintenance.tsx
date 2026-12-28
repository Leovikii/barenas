import { LoadingState, EmptyState } from "./feedback";
import { useLocale } from "./locale";
import { Alert, Badge, Paper, Table } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { call } from "./api";
type Timer = {
  Name: string;
  Enabled: string;
  Last: string;
  Next: string;
  State: string;
  Result: string;
  Finished: string;
};
async function read(): Promise<Timer[]> {
  const v = await call("maintenance");
  if (
    !Array.isArray(v) ||
    !v.every((t) =>
      ["Name", "Enabled", "Last", "Next", "State", "Result", "Finished"].every(
        (k) => typeof t?.[k] === "string",
      ),
    )
  )
    throw Error("维护状态格式错误");
  return v;
}
export default function Maintenance() {
  const { t, msg, locale } = useLocale();
  const { data, error } = useQuery({
    queryKey: ["maintenance"],
    queryFn: read,
    staleTime: 0,
  });
  function local(value: string) {
    const date = new Date(value);
    return Number.isFinite(date.getTime())
      ? date.toLocaleString(locale)
      : value;
  }
  if (!data)
    return error ? (
      <Alert color="red">{msg(error.message)}</Alert>
    ) : (
      <LoadingState />
    );
  if (!data.length) return <EmptyState />;
  return (
    <Paper>
      {error && <Alert color="red">{msg(error.message)}</Alert>}
      <Table.ScrollContainer minWidth={640}>
        <Table>
          <Table.Thead>
            <Table.Tr>
              {[
                t("任务"),
                t("状态"),
                t("上次触发"),
                t("下次计划"),
                t("执行结果"),
              ].map((k) => (
                <Table.Th key={k}>{k}</Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.map((timer) => (
              <Table.Tr key={timer.Name}>
                <Table.Td>
                  {timer.Name === "fstrim" ? "SSD TRIM" : t("XFS 检查")}
                </Table.Td>
                <Table.Td>
                  <Badge color={timer.Enabled === "enabled" ? "green" : "gray"}>
                    {timer.Enabled === "missing"
                      ? t("未安装")
                      : timer.Enabled === "enabled"
                        ? t("已启用")
                        : timer.Enabled === "disabled"
                          ? t("已禁用")
                          : timer.Enabled || t("未知")}
                  </Badge>
                </Table.Td>
                <Table.Td>{local(timer.Last) || t("暂无记录")}</Table.Td>
                <Table.Td>{local(timer.Next) || "—"}</Table.Td>
                <Table.Td>
                  {["active", "activating"].includes(timer.State) ? (
                    <Badge color="blue">{t("运行中")}</Badge>
                  ) : timer.Result === "success" ? (
                    <Badge color="green">{t("成功")}</Badge>
                  ) : timer.Result ? (
                    <Badge color="red" title={timer.Result}>
                      {t("失败")}
                    </Badge>
                  ) : (
                    <span className="stamp">{t("暂无记录")}</span>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Paper>
  );
}
