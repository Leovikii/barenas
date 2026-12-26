import { useLocale } from "./locale";
import { Alert, Loader, Paper, Stack, Text } from "@mantine/core";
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
  const { t, msg } = useLocale();
  const { data, error } = useQuery({
    queryKey: ["maintenance"],
    queryFn: read,
    staleTime: 0,
  });
  if (!data)
    return error ? <Alert color="red">{msg(error.message)}</Alert> : <Loader />;
  return (
    <Stack>
      {data.map((timer) => (
        <Paper key={timer.Name}>
          <div className="speed">
            <b>{timer.Name === "fstrim" ? "SSD TRIM" : t("XFS 检查")}</b>
            <Text>
              {timer.Enabled === "missing"
                ? t("未安装")
                : timer.Enabled === "enabled"
                  ? t("已启用")
                  : timer.Enabled === "disabled"
                    ? t("已禁用")
                    : timer.Enabled || t("未知")}
            </Text>
          </div>
          {timer.Enabled !== "missing" && (
            <>
              <div className="speed">
                <span>{t("上次触发")}</span>
                {timer.Last || t("无记录")}
              </div>
              <div className="speed">
                <span>{t("下次计划")}</span>
                {timer.Next || "—"}
              </div>
              <div className="speed">
                <span>{t("执行结果")}</span>
                {["active", "activating"].includes(timer.State)
                  ? t("运行中")
                  : timer.Result === "success"
                    ? t("成功")
                    : timer.Result || t("无记录")}
              </div>
              {timer.Finished && (
                <div className="speed">
                  <span>{t("完成时间")}</span>
                  {timer.Finished}
                </div>
              )}
            </>
          )}
        </Paper>
      ))}
    </Stack>
  );
}
