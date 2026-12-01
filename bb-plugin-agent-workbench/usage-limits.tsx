import { useEffect, useSyncExternalStore } from "react";
import { useSdk } from "@get-bb/plugin-sdk/app";
import * as Popover from "@radix-ui/react-popover";
import { Icon } from "@/components/ui/icon";

type Window = { label: string; usedPercent: number; resetsAt: string | null };
type Snapshot = { windows: Window[]; checkedAt: number | null; message: string | null; loading: boolean };
const INTERVAL = 60_000;
let snapshot: Snapshot = { windows: [], checkedAt: null, message: null, loading: false };
let lastAttempt = 0;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
const getSnapshot = () => snapshot;
const publish = (next: Snapshot) => { snapshot = next; for (const notify of listeners) notify(); };

// This is the default BB machine's account, shared across board and thread headers.
// Keep only display values in memory, never credentials or account identifiers.
function refresh(sdk: ReturnType<typeof useSdk>, force = false): Promise<void> {
  if (pending) return pending;
  if (!force && Date.now() - lastAttempt < INTERVAL) return Promise.resolve();
  lastAttempt = Date.now();
  publish({ ...snapshot, loading: true });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  pending = (async () => {
    try {
      const result = (await sdk.system.usageLimits({ providerId: "codex", signal: controller.signal })).codex;
      if (result?.status !== "ok") {
        const message = result?.status === "unauthenticated" ? "Войдите в ChatGPT в настройках Codex." : result?.status === "expired" ? "Вход в ChatGPT истёк. Авторизуйтесь повторно." : result?.status === "not_installed" ? "Codex не установлен на основной машине BB." : "Не удалось получить лимиты. Попробуйте обновить.";
        publish({ windows: [], checkedAt: null, message, loading: false });
        return;
      }
      const windows = result.windows.filter(w => Number.isFinite(w.usedPercent) && w.usedPercent >= 0 && w.usedPercent <= 100).map(w => ({ label: w.label, usedPercent: w.usedPercent, resetsAt: w.resetsAt }));
      publish({ windows, checkedAt: Date.now(), message: windows.length ? null : "ChatGPT не передал данные о лимитах.", loading: false });
    } catch {
      publish({ windows: [], checkedAt: null, message: "Лимиты временно недоступны. Попробуйте обновить.", loading: false });
    } finally {
      clearTimeout(timeout);
      pending = null;
    }
  })();
  return pending;
}

const label = (value: string) => ({ "Weekly limit": "Неделя", "5h limit": "5 часов", "5-hour limit": "5 часов", "Daily limit": "Сутки" }[value] ?? value);
const remaining = (window: Window) => (100 - window.usedPercent).toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + "%";
const resetTime = (value: string | null) => {
  if (!value || !Number.isFinite(Date.parse(value))) return "Время сброса не передано";
  return "Сброс: " + new Date(value).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
};

export function UsageLimits() {
  const sdk = useSdk();
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useEffect(() => {
    const update = () => { if (document.visibilityState === "visible") void refresh(sdk); };
    update();
    const interval = setInterval(update, INTERVAL);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    return () => { clearInterval(interval); document.removeEventListener("visibilitychange", update); window.removeEventListener("focus", update); };
  }, [sdk]);
  const expired = state.checkedAt !== null && (Date.now() - state.checkedAt > INTERVAL * 2 || state.windows.some(w => w.resetsAt && Date.parse(w.resetsAt) <= Date.now()));
  const available = state.windows.length > 0 && !expired;
  const summary = available ? state.windows.map(w => `${label(w.label)}: ${remaining(w)}`).join(" · ") : state.loading ? "Обновление…" : expired ? "Обновить лимиты" : state.message ? "Нет данных" : "Загрузка…";
  const low = available && state.windows.some(w => w.usedPercent >= 90);
  return <Popover.Root onOpenChange={open => { if (open) void refresh(sdk); }}>
    <Popover.Trigger asChild><button type="button" className={"awb-usage-trigger" + (low ? " awb-usage-low" : "")} aria-label={`Лимиты ChatGPT / Codex, осталось. ${summary}. Открыть подробности.`} title={`ChatGPT / Codex — осталось ${summary}`}><Icon name="Zap" className="awb-usage-icon" /><span>ChatGPT</span><strong>{summary}</strong>{available && <span>ост.</span>}</button></Popover.Trigger>
    <Popover.Portal><Popover.Content className="awb-usage-popover" sideOffset={8} collisionPadding={12} align="end">
      <div className="awb-usage-heading"><strong>Лимиты ChatGPT / Codex</strong><Popover.Close aria-label="Закрыть лимиты" className="awb-usage-close">×</Popover.Close></div>
      <p>Остаток для Codex на основной машине BB.</p>
      {state.windows.map((w, index) => <div className="awb-usage-window" key={w.label + index}><div><span>{label(w.label)}</span><strong>{expired ? "Ожидаем обновления" : `${remaining(w)} осталось`}</strong></div><meter min={0} max={100} value={expired ? 0 : 100 - w.usedPercent} aria-label={`Остаток: ${label(w.label)}`} hidden={expired} /><small>{resetTime(w.resetsAt)}</small></div>)}
      {state.message && <p role="status">{state.message}</p>}
      {state.checkedAt && <small>Обновлено в {new Date(state.checkedAt).toLocaleTimeString("ru-RU")}. Автообновление раз в минуту.</small>}
      <button type="button" className="awb-usage-refresh" disabled={state.loading} onClick={() => void refresh(sdk, true)}>{state.loading ? "Обновляю…" : "Обновить лимиты"}</button>
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}
