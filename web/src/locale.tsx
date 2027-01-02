import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { NativeSelect } from "@mantine/core";
import { en } from "./en";

type Key = keyof typeof en;
type Locale = "zh-CN" | "en";
type Preference = Locale | "auto";
const storageKey = "barenas.language";

function preference(value: string | null): Preference {
  return value === "en" || value === "zh-CN" ? value : "auto";
}
function readPreference() {
  try {
    return preference(localStorage.getItem(storageKey));
  } catch {
    return "auto" as const;
  }
}
function systemLanguage(): Locale {
  for (const value of navigator.languages.length
    ? navigator.languages
    : [navigator.language]) {
    const code = value.split("-")[0].toLowerCase();
    if (code === "zh") return "zh-CN";
    if (code === "en") return "en";
  }
  return "en";
}

// Only BareNAS messages reach this lookup. Keep paths, identifiers and native output intact.
function english(value: string): string {
  if (value.startsWith("服务状态未达到预期："))
    return english("服务状态未达到预期") + " " + value.split("：")[1];
  if (value.startsWith("组件已安装，后续操作未完成："))
    return (
      english("组件已安装，后续操作未完成") +
      " — " +
      english(value.split("：").slice(1).join("："))
    );
  if (
    value.includes("。") &&
    !Object.hasOwn(en, value) &&
    value.split("。").every((x) => Object.hasOwn(en, x))
  )
    return value.split("。").map(english).join(" ");
  if (Object.hasOwn(en, value)) return en[value as Key];
  const progress = value.match(/^([a-z0-9_-]+ — )(部署中)$/);
  if (progress) return progress[1] + english(progress[2]);
  return value
    .replace(
      /^请检查宿主 UID (\d+) 是否被占用及 users 组编号是否为 100$/,
      "Check that host UID $1 is unused and the users group ID is 100.",
    )
    .replace(/^缺少 /, "Missing ")
    .replace(/^本机策略文件已变更，请核对 /, "Local policy changed. Check ")
    .replace(/^策略恢复失败，请核对 /, "Policy restore failed. Check ")
    .replace(/^恢复休眠配置失败，请检查 /, "Standby restore failed. Check ")
    .replace(/^可用空间不足：/, "Insufficient space on ")
    .replace(
      /^无法创建目录 (.+)，请检查空间与权限$/,
      "Cannot create $1. Check space and permissions.",
    )
    .replace(
      /^容器账号 (\d+) 无法写入 (.+)，请检查目录权限$/,
      "Container user $1 cannot write to $2. Check permissions.",
    );
}
const original = (value: string) => value;
const Language = createContext<{
  locale: Locale;
  choice: Preference;
  select: (v: Preference) => void;
} | null>(null);
export function useLocale() {
  const { locale } = useContext(Language)!;
  const msg = locale === "en" ? english : original;
  const t: (key: Key) => string = msg;
  return { locale, t, msg };
}
export function LanguageProvider({ children }: { children: ReactNode }) {
  const [choice, setChoice] = useState<Preference>(readPreference);
  const [system, setSystem] = useState(systemLanguage);
  const locale = choice === "auto" ? system : choice;
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  useEffect(() => {
    const update = () => setSystem(systemLanguage());
    function sync(event: StorageEvent) {
      if (event.key === storageKey || event.key === null)
        setChoice(readPreference());
    }
    window.addEventListener("languagechange", update);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("languagechange", update);
      window.removeEventListener("storage", sync);
    };
  }, []);
  function select(value: Preference) {
    setChoice(value);
    try {
      if (value === "auto") localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, value);
    } catch {
      /* Storage blocked. Keep the tab preference. */
    }
  }
  return (
    <Language.Provider value={{ locale, choice, select }}>
      {children}
    </Language.Provider>
  );
}
export function LanguagePicker({ settings = false }: { settings?: boolean }) {
  const { choice, select } = useContext(Language)!;
  const { t } = useLocale();
  return (
    <div className={settings ? "setting-line language" : "kv-row language"}>
      <label htmlFor="language">{t("语言")}</label>
      <NativeSelect
        id="language"
        aria-label={t("语言")}
        size="sm"
        value={choice}
        onChange={(event) => select(preference(event.currentTarget.value))}
        data={[
          { value: "auto", label: t("跟随系统") },
          { value: "zh-CN", label: "简体中文" },
          { value: "en", label: "English" },
        ]}
      />
    </div>
  );
}
