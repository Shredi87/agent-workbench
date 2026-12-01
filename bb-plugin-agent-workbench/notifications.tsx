import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { RefObject } from "react";
import { experimental_useSidebarThreads, useBbNavigate, useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import type { AttentionItem, StatusNotification, rpcContract } from "./shared";
import { attentionItemSchema } from "./shared";
import "./attention-overlay.css";

// The app-wide overlay owns one feed; the sidebar consumes the same snapshot.
let attentionSnapshot: { items: AttentionItem[]; error: boolean } = { items: [], error: false };
const attentionListeners = new Set<() => void>();
const subscribeAttention = (listener: () => void) => { attentionListeners.add(listener); return () => { attentionListeners.delete(listener); }; };
const readAttention = () => attentionSnapshot;
const publishAttention = (next: typeof attentionSnapshot) => { attentionSnapshot = next; for (const listener of attentionListeners) listener(); };
const useAttention = () => useSyncExternalStore(subscribeAttention, readAttention, readAttention);
const visibleBoards = new Set<symbol>();
const readBoardVisible = () => visibleBoards.size > 0;

// Observe our own surface rather than the host URL: BB can keep tabs mounted
// or show the board in a split pane. Dialogs over the board also suppress it.
export function useBoardPresence(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const id = Symbol("board");
    const update = (visible: boolean) => {
      const before = readBoardVisible();
      if (visible) visibleBoards.add(id); else visibleBoards.delete(id);
      if (readBoardVisible() !== before) for (const listener of attentionListeners) listener();
    };
    const rect = node.getBoundingClientRect();
    update(rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth);
    const observer = new IntersectionObserver(entries => update(entries.some(entry => entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0)));
    observer.observe(node);
    return () => { observer.disconnect(); update(false); };
  }, [ref]);
}

export function AttentionOverlay() {
  const navigate = useBbNavigate();
  const connection = useRealtimeConnectionState();
  const sidebarThreads = experimental_useSidebarThreads();
  const attention = useAttention();
  const boardVisible = useSyncExternalStore(subscribeAttention, readBoardVisible, () => false);
  const refreshRef = useRef<() => void>(() => {});
  const [collapsed, setCollapsed] = useState(false);
  const previousKeys = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    let running = false;
    let again = false;
    let currentController: AbortController | undefined;
    const refresh = () => {
      if (!active) return;
      if (running) { again = true; return; }
      running = true;
      void (async () => {
        do {
          again = false;
          const controller = new AbortController();
          currentController = controller;
          const timeout = window.setTimeout(() => controller.abort(), 15000);
          try {
            // useRpc has no cancellation API. The documented same-origin RPC
            // endpoint lets a stalled read time out without accumulating calls.
            const response = await fetch("/api/v1/plugins/agent-workbench/rpc/attention", {
              method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "null", signal: controller.signal,
            });
            if (!response.ok) throw new Error("Attention unavailable");
            const payload = await response.json();
            if (!payload.ok) throw new Error("Attention unavailable");
            const items = attentionItemSchema.array().parse(payload.result?.items);
            if (active && !again) publishAttention({ items, error: false });
          } catch {
            if (active) publishAttention({ ...readAttention(), error: true });
          } finally { window.clearTimeout(timeout); }
        } while (active && again);
        running = false;
      })();
    };
    refreshRef.current = refresh;
    refresh();
    const visibleRefresh = () => { if (document.visibilityState === "visible") refresh(); };
    // Realtime is immediate; this also recovers a missed event or reconnect.
    const timer = window.setInterval(visibleRefresh, 30000);
    window.addEventListener("focus", visibleRefresh);
    document.addEventListener("visibilitychange", visibleRefresh);
    return () => {
      active = false; currentController?.abort(); refreshRef.current = () => {};
      window.clearInterval(timer);
      window.removeEventListener("focus", visibleRefresh);
      document.removeEventListener("visibilitychange", visibleRefresh);
    };
  }, []);
  useRealtime("board-changed", () => refreshRef.current());
  useEffect(() => { if (connection === "connected") refreshRef.current(); }, [connection]);

  const pending = sidebarThreads.threads.filter(thread => thread.originPluginId === "agent-workbench" && thread.hasPendingInteraction);
  const relatedIds = new Set(attention.items.flatMap(item => item.threadIds));
  const otherPending = pending.filter(thread => !relatedIds.has(thread.id));
  const keys = [...attention.items.map(item => item.key), ...pending.map(thread => `thread:${thread.id}`)];
  const keySignature = JSON.stringify(keys.sort());
  useEffect(() => {
    const next = new Set<string>(JSON.parse(keySignature));
    if ([...next].some(key => !previousKeys.current.has(key))) setCollapsed(false);
    previousKeys.current = next;
  }, [keySignature]);
  const count = attention.items.length + otherPending.length;
  const disconnected = attention.error || connection === "reconnecting";
  if (boardVisible || (!count && !disconnected)) return null;
  const openCard = (id: string) => { setCollapsed(true); navigate.toPluginPanel("board", { subPath: `task/${id}` }); };
  const openThread = (id: string) => { setCollapsed(true); navigate.toThread(id); };
  if (collapsed) return <button type="button" className="awb-attention-pill" onClick={() => setCollapsed(false)} aria-label={`Agent Workbench: нужно ваше внимание, ${count}`}><span aria-hidden="true">!</span> Agent Workbench · {count ? `Нужно внимание: ${count}` : "Нет связи"}</button>;
  return <aside className="awb-global-attention" aria-label="Agent Workbench: нужно ваше внимание">
    <header><div><small>Agent Workbench</small><strong role="status">Нужно ваше внимание{count ? ` · ${count}` : ""}</strong></div><button type="button" onClick={() => setCollapsed(true)} aria-label="Свернуть уведомление">Свернуть</button></header>
    {disconnected && <p className="awb-attention-connection" role="status">Не удалось обновить уведомления. Статус может быть устаревшим. <button type="button" onClick={() => refreshRef.current()}>Повторить</button></p>}
    <div className="awb-global-attention-items">{attention.items.map(item => <section key={item.id}><strong>{item.title}</strong><p>{item.reason}</p><div className="awb-global-attention-actions"><button type="button" onClick={() => openCard(item.id)}>{item.kind === "question" ? "Открыть вопрос" : item.kind === "approval" ? "Открыть план" : "Открыть карточку"}</button>{pending.filter(thread => item.threadIds.includes(thread.id)).map(thread => <button type="button" key={thread.id} onClick={() => openThread(thread.id)}>Открыть запрос разрешения / ответа</button>)}</div></section>)}{otherPending.map(thread => <section key={thread.id}><strong>{thread.displayTitle}</strong><p>Агент ждёт разрешения или ответа в BB</p><button type="button" onClick={() => openThread(thread.id)}>Открыть запрос</button></section>)}</div>
    <footer>Сигнал останется, пока требуется ваше действие.</footer>
  </aside>;
}

export function SidebarNotifications() {
  const rpc = useRpc<typeof rpcContract>();
  const connection = useRealtimeConnectionState();
  const sidebarThreads = experimental_useSidebarThreads();
  const attention = useAttention();
  const [items, setItems] = useState<StatusNotification[]>([]);
  const refreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    let active = true;
    let loading = false;
    let pending = false;
    const refresh = () => {
      if (loading) { pending = true; return; }
      loading = true;
      void (async () => {
        do {
          pending = false;
          try {
            const result = await rpc.call("notifications", null);
            if (active && !pending) setItems(result.items);
          } catch {
            // Keep the last confirmed count until the next event or reconnect.
          }
        } while (active && pending);
        loading = false;
      })();
    };
    refreshRef.current = refresh;
    refresh();
    return () => { active = false; refreshRef.current = () => {}; };
  }, [rpc]);

  useRealtime("board-notifications-changed", () => refreshRef.current());
  useEffect(() => { if (connection === "connected") refreshRef.current(); }, [connection]);

  const count = new Set(items.map((item) => item.id)).size;
  const relatedIds = new Set(attention.items.flatMap(item => item.threadIds));
  const pendingCount = attention.items.length + sidebarThreads.threads.filter((thread) => thread.originPluginId === "agent-workbench" && thread.hasPendingInteraction && !relatedIds.has(thread.id)).length;
  if (pendingCount) {
    const label = `Нужно ваше внимание: ${pendingCount}`;
    return <span className="awb-sidebar-attention" role="status" aria-label={label} title={label}>! {pendingCount > 99 ? "99+" : pendingCount}</span>;
  }
  if (attention.error) return <span className="awb-sidebar-attention" role="status" title="Не удалось обновить запросы внимания">!</span>;
  if (!count) return null;
  const label = count === 1 ? "1 задача со сменой статуса" : `${count} задач со сменой статуса`;
  return <span className={count === 1 ? "awb-sidebar-dot" : "awb-sidebar-badge"} role="status" aria-label={label} title={label}>{count > 1 ? count > 99 ? "99+" : count : null}</span>;
}
