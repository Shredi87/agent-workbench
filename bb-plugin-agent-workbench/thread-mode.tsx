import { useCallback, useEffect, useRef, useState } from "react";
import { useBbNavigate, useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import type { PluginThreadHeaderActionProps } from "@get-bb/plugin-sdk/app";
import * as Popover from "@radix-ui/react-popover";
import type { Task, rpcContract } from "./shared";

const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

export function ThreadMode({ threadId, isCompactViewport }: PluginThreadHeaderActionProps) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const connection = useRealtimeConnectionState();
  const [task, setTask] = useState<Task | null>(null);
  const [draft, setDraft] = useState<Task["mode"] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recoveryError, setRecoveryError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const taskId = useRef<string | null>(null);
  const modeRef = useRef<Task["mode"] | null>(null);
  const currentThreadId = useRef(threadId);
  const loadVersion = useRef(0);
  taskId.current = task?.id ?? null;
  modeRef.current = task?.mode ?? null;
  currentThreadId.current = threadId;

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    try {
      const next = await rpc.call("threadTask", { threadId });
      if (version !== loadVersion.current || currentThreadId.current !== threadId) return;
      setTask(next);
      if (next?.mode !== modeRef.current) setDraft(null);
      setError("");
    } catch (cause) {
      if (version !== loadVersion.current || currentThreadId.current !== threadId) return;
      if (taskId.current) setError(message(cause));
    }
  }, [rpc, threadId]);
  useEffect(() => { setTask(null); setDraft(null); setError(""); }, [threadId]);
  useEffect(() => { void load(); return () => { loadVersion.current++; }; }, [load, refresh]);
  useRealtime("board-changed", (payload) => {
    if (!taskId.current || (payload && typeof payload === "object" && "id" in payload && payload.id === taskId.current)) setRefresh((value) => value + 1);
  });
  useEffect(() => { if (connection === "connected") setRefresh((value) => value + 1); }, [connection]);

  if (!task) return null;
  const selected = draft ?? task.mode;
  const save = async () => {
    if (busy || selected === task.mode) return;
    setBusy(true); setError("");
    loadVersion.current++;
    try {
      const latest = await rpc.call("threadTask", { threadId });
      if (currentThreadId.current !== threadId) return;
      if (!latest) { setTask(null); return; }
      const updated = await rpc.call("setMode", { id: latest.id, revision: latest.revision, mode: selected });
      if (currentThreadId.current === threadId) { setTask(updated); setDraft(null); }
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  };
  const start = async () => {
    if (busy || task.mode !== "fast" || task.stage !== "backlog" || task.fastQueue) return;
    setBusy(true); setError("");
    loadVersion.current++;
    try {
      const latest = await rpc.call("threadTask", { threadId });
      if (currentThreadId.current !== threadId) return;
      if (!latest) { setTask(null); return; }
      const updated = await rpc.call("start", { id: latest.id, revision: latest.revision });
      if (currentThreadId.current === threadId) setTask(updated);
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  };
  const resume = async () => {
    if (busy || task.stage !== "blocked") return;
    setBusy(true); setRecoveryError("");
    try {
      const latest = await rpc.call("threadTask", { threadId });
      if (currentThreadId.current !== threadId) return;
      if (!latest) { setTask(null); return; }
      if (latest.stage !== "blocked") { setTask(latest); return; }
      const updated = await rpc.call("resume", { id: latest.id, revision: latest.revision });
      if (currentThreadId.current !== threadId) return;
      setTask(updated);
      if (updated.stage === "blocked") setRecoveryError(updated.error ?? "Работа пока не возобновлена.");
    } catch (cause) { setRecoveryError(message(cause)); }
    finally { setBusy(false); }
  };
  const developerThreadId = task.fastCycle > 0 ? [...task.runs].reverse().find((run) => run.role === "developer" && run.fastCycle === task.fastCycle && run.threadId)?.threadId : null;

  return <>{task.stage === "blocked" && <button type="button" className="awb-thread-mode-trigger" onClick={() => void resume()} disabled={busy} title="Сверить состояние исполнителей и продолжить работу в этом чате">{busy ? "Восстанавливаю…" : "Возобновить"}</button>}{recoveryError && <span className="awb-thread-mode-error" role="alert">{recoveryError}</span>}<Popover.Root onOpenChange={(open) => { if (open) void load(); }}><Popover.Trigger asChild><button type="button" className="awb-thread-mode-trigger" aria-label={`Режим карточки: ${task.mode === "fast" ? "быстрая разработка" : "стандартный"}. Изменить режим.`}>{isCompactViewport ? task.mode === "fast" ? "Б" : "С" : task.mode === "fast" ? "Быстрая разработка" : "Стандартный режим"}</button></Popover.Trigger><Popover.Portal><Popover.Content className="awb-thread-mode-popover" sideOffset={8} collisionPadding={12} align="end"><strong>Режим карточки</strong><label><input type="checkbox" role="switch" checked={selected === "fast"} onChange={(event) => setDraft(event.target.checked ? "fast" : "standard")} disabled={busy} /> Быстрая разработка</label><p>{selected === "fast" ? "Разработчик начинает без согласования плана. Проверка запускается только по вашему запросу." : "Тимлид готовит план на согласование перед разработкой."}</p>{selected !== task.mode && <p>Смена режима остановит исполнителей и вернёт карточку в очередь. Работа возобновится после вашего запуска или новой команды.</p>}{error && <p className="awb-thread-mode-error" role="alert">{error}</p>}<button type="button" onClick={() => void save()} disabled={busy || selected === task.mode}>{busy ? "Сохраняю…" : "Сохранить режим"}</button>{task.mode === "fast" && task.stage === "backlog" && (task.fastQueue ? <p>{task.fastQueue.kind === "developer" ? "Разработка ожидает запуска" : task.fastQueue.kind === "tester" ? "Проверка ожидает запуска" : "Просмотр результата ожидает запуска"}; повторно нажимать не нужно.</p> : <button type="button" onClick={() => void start()} disabled={busy}>Начать разработку</button>)}{task.mode === "fast" && developerThreadId && <button type="button" onClick={() => navigate.toThread(developerThreadId)}>Открыть разработчика</button>}</Popover.Content></Popover.Portal></Popover.Root></>;
}
