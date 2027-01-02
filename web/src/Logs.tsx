import { LoadingState, EmptyState, notify } from "./feedback";
import { useLocale } from "./locale";
import {
  Alert,
  Group,
  Paper,
  Select,
  Stack,
  Switch,
  TextInput,
  Button,
} from "@mantine/core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { call } from "./api";
const sources = {
  barenas: "BareNAS",
  system: "系统",
  idle: "硬盘休眠",
  maintenance: "磁盘维护",
  samba: "文件共享",
  docker: "Docker",
  ups: "UPS",
  auto: "定时开关机",
};
export default function Logs({
  loading,
  revision,
  initialSource = "barenas",
}: {
  loading: (busy: boolean) => void;
  revision: number;
  initialSource?: keyof typeof sources;
}) {
  const { t, msg } = useLocale();
  const [source, select] = useState<string>(initialSource),
    [follow, toggle] = useState(false),
    [lines, set] = useState<string[]>([]),
    [error, report] = useState("");
  const [pending, wait] = useState(true),
    [keyword, filter] = useState("");
  useLayoutEffect(() => select(initialSource), [initialSource]);
  const visible = keyword
    ? lines.filter((l) => l.toLowerCase().includes(keyword.toLowerCase()))
    : lines;
  const [cursor, setCursor] = useState("");
  const [older, setOlder] = useState(false);
  const request = useRef<AbortController | null>(null);
  async function earlier() {
    const signal = request.current!.signal;
    const el = view.current;
    setOlder(true);
    try {
      const v = await call(
        "logs?source=" +
          encodeURIComponent(source) +
          "&cursor=" +
          encodeURIComponent(cursor),
        "GET",
        undefined,
        false,
        signal,
      );
      if (signal.aborted) return;
      if (
        v?.Error ||
        !Array.isArray(v?.Lines) ||
        !v.Lines.every((l: unknown) => typeof l === "string") ||
        typeof v.Cursor !== "string" ||
        v.Cursor === cursor
      )
        throw Error(v?.Error || "日志格式错误");
      const height = el?.scrollHeight ?? 0;
      set((old) => [...v.Lines, ...old]);
      setCursor(v.Cursor);
      report("");
      requestAnimationFrame(() => {
        if (el && !signal.aborted) el.scrollTop += el.scrollHeight - height;
      });
    } catch (e) {
      if (!signal.aborted) report((e as Error).message);
    } finally {
      if (!signal.aborted) setOlder(false);
    }
  }
  const view = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    setCursor("");
    setOlder(false);
    let valid = true;
    wait(true);
    loading(true);
    function done() {
      wait(false);
      loading(false);
    }
    set([]);
    report("");
    const path = "logs?source=" + encodeURIComponent(source);
    function update(v: { Error: string; Cursor?: string; Lines: string[] }) {
      if (!valid) return;
      done();
      if (
        v?.Error ||
        !Array.isArray(v?.Lines) ||
        !v.Lines.every((x) => typeof x === "string")
      ) {
        report((typeof v?.Error === "string" && v.Error) || "日志格式错误");
        return;
      }
      report("");
      if (!follow && typeof v.Cursor === "string") setCursor(v.Cursor);
      if (v.Lines.length) set((old) => [...old, ...v.Lines].slice(-300));
    }
    if (!follow) {
      call(path, "GET", undefined, false, controller.signal)
        .then(update)
        .catch((e) => {
          if (valid) {
            done();
            report(e.message);
          }
        });
      return () => {
        valid = false;
        controller.abort();
        loading(false);
      };
    }
    const stream = new EventSource("/api/v1/" + path + "&follow=1");
    stream.onopen = () => {
      done();
      report("");
    };
    stream.onmessage = (e) => {
      try {
        update(JSON.parse(e.data));
      } catch {
        report("日志格式错误");
      }
    };
    stream.onerror = () => {
      done();
      report("日志连接中断");
    };
    return () => {
      valid = false;
      loading(false);
      stream.close();
    };
  }, [source, follow, revision, loading]);
  useEffect(() => {
    if (follow && view.current)
      view.current.scrollTop = view.current.scrollHeight;
  }, [lines, follow, keyword]);
  return (
    <Stack>
      <Group justify="space-between">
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
        <Switch
          label={t("实时跟随")}
          checked={follow}
          onChange={() => toggle(!follow)}
        />
      </Group>
      <Group gap="xs">
        <TextInput
          flex={1}
          miw={120}
          aria-label={t("筛选日志")}
          placeholder={t("筛选日志")}
          value={keyword}
          onChange={(e) => filter(e.currentTarget.value)}
        />
        <Button
          variant="default"
          disabled={!visible.length}
          onClick={async () => {
            try {
              if (navigator.clipboard)
                await navigator.clipboard.writeText(visible.join("\n"));
              else {
                const selection = window.getSelection()!;
                selection.selectAllChildren(view.current!);
                if (!document.execCommand("copy")) throw Error();
                selection.removeAllRanges();
              }
              notify("已复制");
            } catch {
              notify("请手动复制", "yellow");
            }
          }}
        >
          {t("复制")}
        </Button>
        <Button
          variant="default"
          disabled={!lines.length}
          onClick={() => {
            request.current?.abort();
            setOlder(false);
            setCursor("");
            set([]);
          }}
        >
          {t("清空视图")}
        </Button>
      </Group>
      {cursor && !follow && (
        <Button variant="subtle" loading={older} onClick={earlier}>
          {t("加载更早记录")}
        </Button>
      )}
      {error && <Alert color="red">{msg(error)}</Alert>}
      <Paper>
        {pending ? (
          <LoadingState />
        ) : visible.length ? (
          <pre
            ref={view}
            aria-label={t("日志记录")}
            tabIndex={0}
            style={{
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
              fontSize: 13,
              lineHeight: 1.7,
              height: "max(220px,calc(100dvh - 330px))",
              overflowY: "auto",
              margin: 0,
            }}
          >
            {visible.join("\n")}
          </pre>
        ) : (
          !error && <EmptyState>{t("暂无记录")}</EmptyState>
        )}
      </Paper>
    </Stack>
  );
}
