import { useLocale } from "./locale";
import {
  Alert,
  Group,
  Paper,
  Select,
  Stack,
  Switch,
  Text,
} from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { call } from "./api";
const sources = {
  system: "系统",
  barenas: "BareNAS",
  samba: "文件共享",
  docker: "Docker",
  ups: "UPS",
  idle: "休眠与关机",
  maintenance: "磁盘维护",
};
export default function Logs({
  revision,
  project,
  initialSource = "barenas",
}: {
  revision: number;
  project?: string;
  initialSource?: keyof typeof sources;
}) {
  const { t, msg } = useLocale();
  const [source, select] = useState<string>(initialSource),
    [follow, toggle] = useState(false),
    [lines, set] = useState<string[]>([]),
    [error, report] = useState("");
  const view = useRef<HTMLPreElement>(null);
  useEffect(() => {
    let valid = true;
    set([]);
    report("");
    const path = project
      ? "logs?project=" + encodeURIComponent(project)
      : "logs?source=" + encodeURIComponent(source);
    function update(v: { Error: string; Lines: string[] }) {
      if (!valid) return;
      if (
        v?.Error ||
        !Array.isArray(v?.Lines) ||
        !v.Lines.every((x) => typeof x === "string")
      ) {
        report((typeof v?.Error === "string" && v.Error) || "日志格式错误");
        return;
      }
      report("");
      if (v.Lines.length) set((old) => [...old, ...v.Lines].slice(-300));
    }
    if (!follow) {
      call(path)
        .then(update)
        .catch((e) => {
          if (valid) report(e.message);
        });
      return () => {
        valid = false;
      };
    }
    const stream = new EventSource("/api/v1/" + path + "&follow=1");
    stream.onopen = () => {
      set([]);
      report("");
    };
    stream.onmessage = (e) => update(JSON.parse(e.data));
    stream.onerror = () => report("日志连接中断");
    return () => {
      valid = false;
      stream.close();
    };
  }, [source, follow, revision, project]);
  useEffect(() => {
    if (follow && view.current)
      view.current.scrollTop = view.current.scrollHeight;
  }, [lines, follow]);
  return (
    <Stack>
      <Group justify="space-between">
        {!project && (
          <Select
            aria-label={t("日志来源")}
            value={source}
            data={Object.entries(sources).map(([value, label]) => ({
              value,
              label: msg(label),
            }))}
            allowDeselect={false}
            onChange={(v) => {
              if (v) select(v);
            }}
          />
        )}
        <Switch
          label={t("实时跟随")}
          checked={follow}
          onChange={() => toggle(!follow)}
        />
      </Group>
      {error && <Alert color="red">{msg(error)}</Alert>}
      <Paper>
        {lines.length ? (
          <pre
            ref={view}
            aria-label={t("日志记录")}
            tabIndex={0}
            style={{
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
              fontSize: 13,
              lineHeight: 1.7,
              maxHeight: "60vh",
              overflowY: "auto",
              margin: 0,
            }}
          >
            {lines.join("\n")}
          </pre>
        ) : (
          <Text c="dimmed">{t("暂无记录")}</Text>
        )}
      </Paper>
    </Stack>
  );
}
