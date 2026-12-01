import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { definePluginApp, experimental_useSidebarThreads, useBbNavigate, useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import type { PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import type { Report, Run, StatusNotification, Task, UploadedFile, rpcContract } from "./shared";
import { movePolicy } from "./workflow";
import { AttachmentInput, StoredAttachment } from "./attachments";
import { AttentionOverlay, SidebarNotifications, useBoardPresence } from "./notifications";
import { UsageLimits } from "./usage-limits";
import { ThreadMode } from "./thread-mode";
import { ChatQuestionForm } from "./chat-question";
import { ComposerAttachmentFocus } from "./composer-attachment-focus";
import { ProjectSelector } from "./project-selector";
import type { SelectedProject } from "./project-selector";
import { taskTargets, runProject, deriveProgress } from "./project-workflow";
import { getQuestionSet } from "./questions";
import { deriveTaskAttention } from "./task-attention";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Icon } from "@/components/ui/icon";
import "./app.css";

type Priority = Task["priority"];
type Fields = Pick<Task, "title" | "description" | "criteria" | "priority">;
type NewFields = Fields & Pick<Task, "projectId" | "environmentId" | "branchName" | "baseBranch" | "mode">;
type Board = { tasks: Task[]; archives: Task[]; notifications: StatusNotification[]; projects: { id: string; name: string }[]; environments: { id: string; projectId: string; label: string }[] };
const stages = ["backlog", "analysis", "approval", "development", "testing", "review", "done", "blocked"] as const;
const fastStages = ["backlog", "development", "done", "blocked"] as const;
const columns = ["backlog", "approval", "development", "testing", "review", "done", "blocked", "archive"] as const;
const stageNames: Record<Task["stage"], string> = { backlog: "Очередь", analysis: "Анализ", approval: "Согласование", development: "Разработка", testing: "Проверка", review: "Ревью тимлида", done: "Готово", blocked: "Заблокировано" };
const priorities: Record<Priority, string> = { low: "Низкий", normal: "Обычный", high: "Высокий", urgent: "Срочный" };
const roles: Record<Run["role"], string> = { lead: "Тимлид", developer: "Разработчик", tester: "Тестировщик" };
const modeNames: Record<Task["mode"], string> = { standard: "Стандартный", fast: "Быстрая разработка" };
const fastQueueNames: Record<NonNullable<Task["fastQueue"]>["kind"], string> = { developer: "Разработка в очереди", tester: "Проверка в очереди", lead: "Ожидает просмотра результата" };
const fastQueueActions: Record<NonNullable<Task["fastQueue"]>["kind"], string> = { developer: "Разработка", tester: "Проверка", lead: "Просмотр результата" };
const runPhase = (run: Run) => run.fastCycle > 0 ? `цикл ${run.fastCycle}` : `план v${run.planVersion}`;
const runStates: Record<Run["status"], string> = { starting: "Запуск", running: "В работе", waiting: "Ожидает", finishing: "Завершает ход", reported: "Отчёт готов", stopped: "Остановлен", failed: "Ошибка" };
const verdicts: Record<Report["verdict"], string> = { pass: "Принято", changes_requested: "Нужны правки", blocked: "Заблокировано" };
const blank: NewFields = { title: "", description: "", criteria: "", priority: "normal", projectId: "", environmentId: "", branchName: "", baseBranch: "staging", mode: "standard" };
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
function dateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("ru-RU", { dateStyle: "medium", timeStyle: "short" });
}
function Field({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return <div className="awb-field"><label htmlFor={id}>{label}</label>{children}</div>;
}
function Area({ id, value, change, rows = 4, required, maxLength, placeholder }: { id: string; value: string; change: (value: string) => void; rows?: number; required?: boolean; maxLength?: number; placeholder?: string }) {
  return <textarea id={id} className="awb-textarea" value={value} onChange={(event) => change(event.target.value)} rows={rows} required={required} maxLength={maxLength} placeholder={placeholder} />;
}
function PrioritySelect({ id, value, change }: { id: string; value: Priority; change: (value: Priority) => void }) {
  return <select id={id} className="awb-select" value={value} onChange={(event) => change(event.target.value as Priority)}>{(Object.keys(priorities) as Priority[]).map((key) => <option key={key} value={key}>{priorities[key]}</option>)}</select>;
}
function ReportView({ report }: { report: Report }) {
  const sections = [["Итог", report.summary], ["Проверки", report.checks], ["Слабые места", report.weaknesses], ["Безопасность", report.security], ["Производительность", report.performance]];
  return <div className="awb-report"><span className={"awb-verdict awb-verdict-" + report.verdict}>{verdicts[report.verdict]}</span>{sections.map(([title, value]) => <section key={title}><h5>{title}</h5><p>{value}</p></section>)}</div>;
}
function PlanView({ plan, projects, collapsed, onToggle, children }: { plan: Task["plans"][number]; projects: Board["projects"]; collapsed: boolean; onToggle: () => void; children?: ReactNode }) {
  const contentId = useId();
  const heading = useRef<HTMLButtonElement>(null);
  const returnToHeading = useRef(false);
  useLayoutEffect(() => {
    if (collapsed && returnToHeading.current) {
      returnToHeading.current = false;
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
  }, [collapsed]);
  const label = `${collapsed ? "Развернуть" : "Свернуть"} план версии ${plan.version}`;
  const timestamp = plan.approvedAt ? "Утверждён " + dateTime(plan.approvedAt) : dateTime(plan.createdAt);
  return <article className={"awb-plan" + (collapsed ? " awb-plan-collapsed" : "")}>
    <button ref={heading} type="button" className="awb-plan-toggle" onClick={onToggle} aria-expanded={!collapsed} aria-controls={contentId} aria-label={label} title={label}>
      <Icon name="ChevronDown" className={"awb-plan-chevron" + (collapsed ? "" : " awb-plan-chevron-up")} />
      <strong>Версия {plan.version}</strong><span title={timestamp}>{timestamp}</span>
    </button>
    <div id={contentId} hidden={collapsed}>
      <p className="awb-prose">{plan.text}</p>
      {!!plan.excludedProjects?.length && <section className="awb-detail-section"><h4>Исключены из этого этапа</h4>{plan.excludedProjects.map(item => <p className="awb-prose" key={item.projectId}><strong>{projects.find(project => project.id === item.projectId)?.name ?? item.projectId}</strong>{" — "}{item.reason}</p>)}<p className="awb-muted">Работа и проверки этих проектов не требуются для завершения этой версии плана. Исключение не означает, что проект проверен.</p></section>}
      <div className="awb-plan-actions">{children}<Button type="button" variant="outline" className="awb-plan-collapse-bottom" onClick={() => { returnToHeading.current = true; onToggle(); }} aria-expanded={!collapsed} aria-controls={contentId} aria-label={`Свернуть план версии ${plan.version}`}><Icon name="ChevronDown" className="awb-plan-chevron awb-plan-chevron-up" /> Свернуть план</Button></div>
    </div>
  </article>;
}
function TaskCard({ task, project, open, archived = false, pending = false }: { task: Task; project: string; open: () => void; archived?: boolean; pending?: boolean }) {
  const active = task.runs.filter((run) => run.status === "running" || run.status === "starting" || run.status === "finishing").length;
  const attention = deriveTaskAttention(task);
  return <button type="button" className={"awb-card" + (attention || pending ? " awb-card-needs-attention" : "")} onClick={open} aria-label={"Открыть задачу " + task.title}>
    <span className="awb-card-top"><span className={"awb-priority awb-priority-" + task.priority}>{priorities[task.priority]}</span><span className="awb-card-id">#{task.id.slice(0, 7)}</span></span>
    <strong className="awb-card-title">{task.title}</strong><span className="awb-card-description">{task.description}</span>
    <span className={"awb-mode-badge awb-mode-" + task.mode}>{modeNames[task.mode]}</span>
    <span className="awb-card-projects">{project}</span>
    {task.analysisQueue && <span className="awb-card-queue"><b>В очереди на анализ</b><small>{task.analysisQueue.reason}</small></span>}
    {task.fastQueue && <span className="awb-card-queue"><b>{fastQueueNames[task.fastQueue.kind]}</b><small>{task.fastQueue.reason}</small></span>}
    {attention && <span className="awb-card-pending">{attention.reason}</span>}
    {pending && <span className="awb-card-pending">Агент ждёт вашего разрешения / ответа</span>}
    {task.stage === "analysis" && !archived && <span className="awb-card-stage">Анализ тимлида</span>}
    {archived && <span className="awb-card-stage">Архив · {stageNames[task.stage]}</span>}
    {task.error && !attention && <span className="awb-card-alert">Ошибка: {task.error}</span>}
    {task.manualCompletion && <span className="awb-card-manual">Закрыто пользователем</span>}
    {!!task.attachments.length && <span className="awb-card-attachments"><Icon name="Paperclip" className="size-3" /> {task.attachments.length}</span>}
    <span className="awb-card-footer"><span>{active ? active + " в работе" : task.mode === "fast" ? "Цикл " + task.fastCycle : task.plans.length ? "План v" + task.plans.at(-1)!.version : "Итерация " + task.iteration}</span></span>
  </button>;
}
function ProjectProgress({ task, projects, environments }: { task: Task; projects: Board["projects"]; environments: Board["environments"] }) {
  return <section className="awb-detail-section"><h3>Проекты <span className="awb-section-count">{taskTargets(task).length}</span></h3><div className="awb-project-progress">{taskTargets(task).map((target) => <div key={target.projectId} className="awb-project-progress-item"><div><strong>{projects.find((project) => project.id === target.projectId)?.name ?? target.projectId}</strong>{target.projectId === task.projectId && <span>Основной · общие вложения</span>}<small>{environments.find((env) => env.id === target.environmentId)?.label ?? target.environmentId}</small></div><p>{deriveProgress(task, target.projectId)}</p></div>)}</div></section>;
}
function BoardPage({ subPath }: PluginNavPanelProps) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const boardRootRef = useRef<HTMLDivElement>(null);
  useBoardPresence(boardRootRef);
  const detailDialogRef = useRef<HTMLDivElement>(null);
  const lastFocusedQuestion = useRef<{ taskId: string; key: string } | null>(null);
  const handledRoute = useRef("");
  const sidebarThreads = experimental_useSidebarThreads();
  const connection = useRealtimeConnectionState();
  const [board, setBoard] = useState<Board | null>(null);
  const requestId = useRef(0);
  const acknowledged = useRef(new Map<string, number>());
  const acknowledging = useRef(new Set<string>());
  const [attentive, setAttentive] = useState(() => typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [draft, setDraft] = useState<NewFields>(blank);
  const [createTargets, setCreateTargets] = useState<SelectedProject[]>([]);
  const [createFilesNotice, setCreateFilesNotice] = useState(false);
  const [createFiles, setCreateFiles] = useState<UploadedFile[]>([]);
  const [attachFiles, setAttachFiles] = useState<UploadedFile[]>([]);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [archivedId, setArchivedId] = useState<string | null>(null);
  const [archivedDetail, setArchivedDetail] = useState<Task | null>(null);
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [selectedMove, setSelectedMove] = useState<{ id: string; stage: Task["stage"]; target: Task["stage"] } | null>(null);
  const [detail, setDetail] = useState<Task | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editingProjects, setEditingProjects] = useState(false);
  const [editedTargets, setEditedTargets] = useState<SelectedProject[]>([]);
  const [edited, setEdited] = useState<Fields>({ title: "", description: "", criteria: "", priority: "normal" });
  const [feedback, setFeedback] = useState("");
  const [questionDrafts, setQuestionDrafts] = useState<Record<string, Record<string, string>>>({});
  const [collapsedPlans, setCollapsedPlans] = useState<Record<string, boolean>>({});
  const [branchDrafts, setBranchDrafts] = useState<Record<string, { branchName: string; baseBranch: string }>>({});
  const [modeDrafts, setModeDrafts] = useState<Record<string, Task["mode"]>>({});
  const togglePlan = (key: string, defaultCollapsed: boolean) => setCollapsedPlans((current) => ({ ...current, [key]: !(current[key] ?? defaultCollapsed) }));
  const reload = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    try {
      const next = await rpc.call("board", null);
      if (currentRequest === requestId.current) { setBoard(next); setError(null); }
    } catch (cause) {
      if (currentRequest === requestId.current) setError(errorText(cause));
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [rpc]);
  useEffect(() => { void reload(); }, [reload]);
  useRealtime("board-changed", () => { void reload(); });
  useEffect(() => { if (connection === "connected") void reload(); }, [connection, reload]);
  useEffect(() => {
    const update = () => setAttentive(document.visibilityState === "visible" && document.hasFocus());
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    update();
    return () => {
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
    };
  }, []);
  const projects = board?.projects ?? [];
  const environments = board?.environments ?? [];
  const pendingThreads = useMemo(() => new Map(sidebarThreads.threads.filter((thread) => thread.hasPendingInteraction).map((thread) => [thread.id, thread])), [sidebarThreads.threads]);
  const taskAttention = (item: Task) => item.runs.filter((run) => !!run.threadId && pendingThreads.has(run.threadId)).map((run) => ({ run, thread: pendingThreads.get(run.threadId!)! }));
  const allAttention = (board?.tasks ?? []).map((item) => ({ item, attention: deriveTaskAttention(item), pending: taskAttention(item) })).filter((row) => row.attention || row.pending.length);
  const projectNames = (item: Task) => taskTargets(item).map((target) => projects.find((project) => project.id === target.projectId)?.name ?? target.projectId).join(" · ");
  const runProjectName = (item: Task, run: Run) => projects.find((project) => project.id === runProject(item, run))?.name ?? runProject(item, run);
  const selectedBrief = board?.tasks.find((item) => item.id === selectedId) ?? null;
  const task = detail?.id === selectedId && detail.revision === selectedBrief?.revision ? detail : null;
  const archivedBrief = board?.archives.find((item) => item.id === archivedId) ?? null;
  const archivedTask = archivedDetail?.id === archivedId && archivedDetail.revision === archivedBrief?.revision ? archivedDetail : null;
  useEffect(() => {
    const routeTaskId = /^task\/([^/]+)$/.exec(subPath)?.[1];
    if (!routeTaskId) { handledRoute.current = ""; return; }
    if (!board || handledRoute.current === subPath || !board.tasks.some((item) => item.id === routeTaskId)) return;
    handledRoute.current = subPath;
    setSelectedId(routeTaskId);
    setSelectedMove(null);
    setDetail(null);
    setEditing(false);
    setEditingProjects(false);
    setFeedback("");
    setAttachFiles([]);
  }, [subPath, board]);
  useEffect(() => { detailDialogRef.current?.scrollTo({ top: 0 }); }, [selectedId]);
  useEffect(() => {
    if (!selectedId || !selectedBrief) { setDetail(null); setDetailLoading(false); return; }
    let cancelled = false;
    setDetailLoading(true);
    rpc.call("detail", { id: selectedId }).then((next) => {
      if (!cancelled) {
        setDetail(next);
        setDetailLoading(false);
        if (next.revision !== selectedBrief.revision) void reload();
      }
    }, (cause) => {
      if (!cancelled) { setError(errorText(cause)); setDetailLoading(false); }
    });
    return () => { cancelled = true; };
  }, [rpc, selectedId, selectedBrief?.revision, board, reload]);
  useEffect(() => {
    if (!archivedId || !archivedBrief) { setArchivedDetail(null); setArchivedLoading(false); return; }
    let cancelled = false;
    setArchivedLoading(true);
    rpc.call("archiveDetail", { id: archivedId }).then((next) => {
      if (!cancelled) {
        setArchivedDetail(next);
        setArchivedLoading(false);
        if (next.revision !== archivedBrief.revision) void reload();
      }
    }, (cause) => {
      if (!cancelled) { setError(errorText(cause)); setArchivedLoading(false); }
    });
    return () => { cancelled = true; };
  }, [rpc, archivedId, archivedBrief?.revision, board, reload]);
  const latest = task?.plans.at(-1);
  const canReply = !!task && (task.mode === "fast" || (["analysis", "approval", "development", "testing", "review"] as Task["stage"][]).includes(task.stage));
  const questionSet = task ? getQuestionSet(task) : null;
  const hasQuestion = !!questionSet?.items.length;
  const questionDraftKey = task && questionSet ? `${task.id}\u0000${JSON.stringify(questionSet)}` : "";
  useEffect(() => {
    if (!selectedId || lastFocusedQuestion.current?.taskId !== selectedId) lastFocusedQuestion.current = null;
    if (!hasQuestion || !canReply || !selectedId || lastFocusedQuestion.current?.key === questionDraftKey) return;
    const frame = requestAnimationFrame(() => {
      const firstAnswer = detailDialogRef.current?.querySelector<HTMLTextAreaElement>(".awb-question-item textarea");
      if (!firstAnswer || firstAnswer.disabled) return;
      firstAnswer.focus({ preventScroll: true });
      lastFocusedQuestion.current = { taskId: selectedId, key: questionDraftKey };
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedId, hasQuestion, canReply, questionDraftKey]);
  const questionAnswers = questionDrafts[questionDraftKey] ?? {};
  const answeredCount = questionSet?.items.filter((item) => !!questionAnswers[item.id]?.trim()).length ?? 0;
  const answerChars = questionSet?.items.reduce((sum, item) => sum + (questionAnswers[item.id]?.length ?? 0), 0) ?? 0;
  const allAnswered = hasQuestion && answeredCount === questionSet!.items.length;
  const branchDraftKey = task ? `${task.id}\u0000${task.branchName}\u0000${task.baseBranch}` : "";
  const branchDraft = branchDrafts[branchDraftKey] ?? { branchName: task?.branchName ?? "", baseBranch: task?.baseBranch ?? "staging" };
  const modeDraftKey = task ? `${task.id}\u0000${task.mode}` : "";
  const modeDraft = modeDrafts[modeDraftKey] ?? task?.mode ?? "standard";
  const questionAuthor = task?.questionRole === "lead" ? "тимлида" : task?.questionRole === "developer" ? "разработчика" : task?.questionRole === "tester" ? "тестировщика" : "команды";
  const canChangeBranch = !!task && (["backlog", "analysis", "approval", "blocked"] as Task["stage"][]).includes(task.stage);
  const setQuestionAnswer = (id: string, value: string) => setQuestionDrafts((current) => ({ ...current, [questionDraftKey]: { ...current[questionDraftKey], [id]: value } }));
  const moveTarget = task && selectedMove?.id === task.id && selectedMove.stage === task.stage ? selectedMove.target : null;
  const approvingMove = task?.mode !== "fast" && task?.stage === "approval" && moveTarget === "development";
  const queuedAnalysisMove = !!task?.analysisQueue && moveTarget === "analysis";
  const queuedFastMove = !!task?.fastQueue && moveTarget === "development";
  const moveDecision = task && moveTarget ? task.mode === "fast" ? {
    reason: moveTarget === task.stage ? "Этот статус уже установлен." :
      queuedFastMove ? "Запрос уже принят. Разработка начнётся автоматически." :
      moveTarget === "development" && !(["backlog", "blocked", "done"] as Task["stage"][]).includes(task.stage) ? "Разработка уже идёт или завершается." : null,
    description: moveTarget === "development" ? "Прямая команда разработчику будет запущена, когда освободится окружение." :
      moveTarget === "backlog" ? "Текущие исполнители остановятся; карточка вернётся в очередь." :
      moveTarget === "done" ? "Агенты остановятся; карточка будет закрыта вами вручную." :
      "Агенты остановятся; карточку можно будет продолжить новой командой.",
    label: moveTarget === "development" ? "Начать разработку" : moveTarget === "done" ? "Закрыть вручную" : "Переместить",
  } : approvingMove ? {
    ...movePolicy(task, moveTarget),
    reason: !latest ? "Сначала дождитесь плана тимлида." : hasQuestion ? "Сначала ответьте на вопрос тимлида." : latest.version === task.approvedVersion ? "План уже утверждён. Обновите задачу." : null,
    description: "Вы утвердите текущий план и запустите разработку.",
  } : queuedAnalysisMove ? { ...movePolicy(task, moveTarget), reason: "Запрос уже принят. Анализ начнётся автоматически." } : movePolicy(task, moveTarget) : null;
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("ru-RU");
    return (board?.tasks ?? []).filter((item) => (!projectFilter || taskTargets(item).some((target) => target.projectId === projectFilter)) && (!needle || [item.title, item.description, item.criteria, item.id].some((value) => value.toLocaleLowerCase("ru-RU").includes(needle))));
  }, [board, projectFilter, query]);
  const visibleArchived = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("ru-RU");
    return (board?.archives ?? []).filter((item) => (!projectFilter || taskTargets(item).some((target) => target.projectId === projectFilter)) && (!needle || [item.title, item.description, item.criteria, item.id].some((value) => value.toLocaleLowerCase("ru-RU").includes(needle))));
  }, [board, projectFilter, query]);
  useEffect(() => {
    if (!attentive || !board || !board.projects.length || createOpen || selectedId !== null || archivedId !== null || document.visibilityState !== "visible" || !document.hasFocus()) return;
    const shown = new Map(visible.map((item) => [item.id, item]));
    const items = board.notifications.filter((item) => {
      const card = shown.get(item.id);
      return card && card.stage === item.stage && card.revision >= item.revision
        && (acknowledged.current.get(item.id) ?? 0) < item.revision
        && !acknowledging.current.has(`${item.id}:${item.revision}`);
    });
    if (!items.length) return;
    for (const item of items) acknowledging.current.add(`${item.id}:${item.revision}`);
    void rpc.call("notificationsSeen", { items: items.map(({ id, revision }) => ({ id, revision })) }).then(() => {
      for (const item of items) acknowledged.current.set(item.id, Math.max(acknowledged.current.get(item.id) ?? 0, item.revision));
    }, () => {
      // A failed acknowledgement stays unread; a later focus or board update retries it.
    }).finally(() => {
      for (const item of items) acknowledging.current.delete(`${item.id}:${item.revision}`);
    });
  }, [rpc, board, visible, attentive, createOpen, selectedId, archivedId]);
  const act = async (call: () => Promise<unknown>, done?: () => void) => {
    if (busy || uploadBusy) return;
    setBusy(true); setError(null);
    try { await call(); done?.(); await reload(); }
    catch (cause) { await reload(); setError(errorText(cause)); }
    finally { setBusy(false); }
  };
  const openTask = (item: Task) => {
    if (busy || uploadBusy) return;
    setSelectedId(item.id); setSelectedMove(null); setDetail(null); setEditing(false); setEditingProjects(false); setFeedback(""); setAttachFiles([]);
  };
  const action = (method: "start" | "stop" | "resume" | "archive") => {
    if (!task || editingProjects || (method === "start" && (!!task.analysisQueue || !!task.fastQueue))) return;
    void act(() => rpc.call(method, { id: task.id, revision: task.revision }), method === "archive" ? () => setSelectedId(null) : undefined);
  };
  const openCreate = () => {
    if (busy || uploadBusy) return;
    const projectId = projectFilter;
    setDraft({ ...blank, projectId, environmentId: environments.find((env) => env.projectId === projectId)?.id || "" });
    setCreateTargets(projectId ? [{ projectId, environmentId: environments.find((env) => env.projectId === projectId)?.id || "" }] : []);
    setCreateFilesNotice(false);
    setCreateFiles([]);
    setCreateOpen(true);
  };
  const create = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || uploadBusy || !draft.title.trim() || !draft.description.trim() || !draft.baseBranch.trim() || !createTargets.length || createTargets.some((target) => !target.environmentId)) return;
    void act(() => rpc.call("create", { ...draft, projectId: createTargets[0].projectId, environmentId: createTargets[0].environmentId, targets: createTargets, files: createFiles }), () => { setCreateOpen(false); setCreateFiles([]); });
  };
  const changeCreateTargets = (next: SelectedProject[]) => {
    if (createTargets[0]?.projectId !== next[0]?.projectId && createFiles.length) { setCreateFiles([]); setCreateFilesNotice(true); }
    setCreateTargets(next);
    setDraft((value) => ({ ...value, projectId: next[0]?.projectId ?? "", environmentId: next[0]?.environmentId ?? "" }));
  };
  const saveTargets = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!task || !editedTargets.length || editedTargets.some((target) => !target.environmentId) || !editedTargets.some((target) => target.projectId === task.projectId)) return;
    void act(() => rpc.call("setTargets", { id: task.id, revision: task.revision, targets: editedTargets }), () => setEditingProjects(false));
  };
  const saveBranchName = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!task || !canChangeBranch || busy || uploadBusy || !branchDraft.baseBranch.trim() || (branchDraft.branchName === task.branchName && branchDraft.baseBranch === task.baseBranch)) return;
    void act(() => rpc.call("setBranchName", { id: task.id, revision: task.revision, branchName: branchDraft.branchName, baseBranch: branchDraft.baseBranch }), () => setBranchDrafts((current) => { const next = { ...current }; delete next[branchDraftKey]; return next; }));
  };
  const saveMode = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!task || busy || uploadBusy || modeDraft === task.mode) return;
    void act(() => rpc.call("setMode", { id: task.id, revision: task.revision, mode: modeDraft }), () => setModeDrafts((current) => { const next = { ...current }; delete next[modeDraftKey]; return next; }));
  };
  const requestFastTest = () => {
    if (!task || task.mode !== "fast" || task.fastTestRequested || busy || uploadBusy) return;
    void act(() => rpc.call("requestFastTest", { id: task.id, revision: task.revision }));
  };
  const attach = () => {
    if (!task || !attachFiles.length || busy || uploadBusy) return;
    const { id } = task;
    const files = [...attachFiles];
    void act(async () => {
      const latest = await rpc.call("detail", { id });
      const updated = await rpc.call("attach", { id, revision: latest.revision, files });
      setDetail(updated);
    }, () => setAttachFiles([]));
  };
  const detach = (attachmentId: string) => {
    if (!task || busy || uploadBusy) return;
    const { id } = task;
    void act(async () => {
      const latest = await rpc.call("detail", { id });
      const updated = await rpc.call("detach", { id, revision: latest.revision, attachmentId });
      setDetail(updated);
    });
  };
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!task || !edited.title.trim() || !edited.description.trim()) return;
    void act(() => rpc.call("edit", { id: task.id, revision: task.revision, ...edited }), () => setEditing(false));
  };
  const sendFeedback = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!task || !feedback.trim()) return;
    void act(() => rpc.call("feedback", { id: task.id, revision: task.revision, text: feedback.trim() }), () => setFeedback(""));
  };
  const sendQuestionAnswer = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!task || !questionSet || !allAnswered || answerChars > 12000 || !canReply || busy || uploadBusy) return;
    const answers = questionSet.items.map((item) => ({ questionId: item.id, text: questionAnswers[item.id].trim() }));
    void act(() => rpc.call("feedback", { id: task.id, revision: task.revision, answers }), () => setQuestionDrafts((current) => { const next = { ...current }; delete next[questionDraftKey]; return next; }));
  };
  const dismissQuestion = () => {
    if (!task || !hasQuestion || canReply || busy || uploadBusy) return;
    void act(() => rpc.call("dismissQuestion", { id: task.id, revision: task.revision }), () => setQuestionDrafts((current) => { const next = { ...current }; delete next[questionDraftKey]; return next; }));
  };
  const cancelAnalysis = () => {
    if ((!task?.analysisQueue && !task?.fastQueue) || busy || uploadBusy) return;
    void act(() => rpc.call("cancelAnalysis", { id: task.id, revision: task.revision }));
  };
  const changeStage = () => {
    if (!task || !moveTarget || !moveDecision || moveDecision.reason || busy || uploadBusy || editing || editingProjects || moveTarget === task.stage) return;
    if (approvingMove) {
      if (!latest || hasQuestion || latest.version === task.approvedVersion) return;
      void act(() => rpc.call("approve", { id: task.id, revision: task.revision, version: latest.version }), () => setSelectedMove(null));
      return;
    }
    void act(() => rpc.call("move", { id: task.id, revision: task.revision, stage: moveTarget }), () => setSelectedMove(null));
  };
  const restoreArchived = () => {
    if (!archivedTask || busy || uploadBusy) return;
    void act(() => rpc.call("restore", { id: archivedTask.id, revision: archivedTask.revision }), () => { setArchivedId(null); setArchivedDetail(null); });
  };
  const approvePlanButton = task?.mode === "standard" && task.stage === "approval" && latest && latest.version !== task.approvedVersion ? <Button onClick={() => void act(() => rpc.call("approve", { id: task.id, revision: task.revision, version: latest.version }))} disabled={busy || uploadBusy || hasQuestion}>Утвердить план v{latest.version}</Button> : null;
  return <div ref={boardRootRef} className="awb">
    <header className="awb-header"><div className="awb-heading"><div className="awb-heading-icon"><Icon name="Columns2" className="size-5" /></div><div><h1>Agent Workbench</h1><p>Задачи, планы и отчёты команды агентов</p></div></div><div className="awb-header-actions"><Button variant="outline" onClick={() => void reload()} disabled={loading || busy || uploadBusy}><Icon name="RotateCcw" className="size-4" /> Обновить</Button><Button onClick={openCreate} disabled={busy || uploadBusy || !projects.length}><Icon name="Plus" className="size-4" /> Новая задача</Button></div></header>
    <section className="awb-board-usage" aria-label="Остаток лимитов подписки"><span className="awb-board-usage-label">Остаток лимитов</span><UsageLimits /></section>
    <section className={"awb-attention-banner" + (allAttention.length ? "" : " awb-attention-empty")} role={allAttention.length ? "alert" : "status"} aria-label="Нужно ваше внимание"><div className="awb-attention-heading"><strong>Нужно ваше внимание</strong><span>{allAttention.length}</span></div>{allAttention.length ? <div className="awb-attention-list">{allAttention.map(({ item, attention, pending }) => <div className="awb-attention-item" key={item.id}><div className="awb-attention-copy"><b>{item.title}</b><span>{attention?.reason ?? "Агент ждёт вашего разрешения / ответа"}</span>{pending.length > 0 && attention && <small>Также ожидается запрос в треде агента</small>}</div><div className="awb-attention-actions"><Button type="button" size="sm" onClick={() => openTask(item)}>{attention?.kind === "question" ? item.mode === "fast" || (["analysis", "approval", "development", "testing", "review"] as Task["stage"][]).includes(item.stage) ? "Ответить" : "Открыть вопрос" : "Открыть"}</Button>{pending.map(({ run, thread }) => <span key={run.id} title={`${roles[run.role]} · ${thread.displayTitle}`}><Button type="button" variant="outline" size="sm" onClick={() => navigate.toThread(thread.id)}>Открыть запрос</Button></span>)}</div></div>)}</div> : <p>Сейчас нет вопросов и запросов, требующих действия.</p>}</section>
    <div className="awb-team" aria-label="Состав команды"><span className="awb-team-label">Команда</span><span className="awb-team-chip"><b>Тимлид</b> gpt-6-astra · xhigh</span><span className="awb-team-chip"><b>Разработчик + резерв</b> gpt-6-sol · high</span><span className="awb-team-chip"><b>Тестировщик + резерв</b> gpt-6-luna · max</span><span className="awb-team-note">До двух разработчиков параллельно в разных проектах; в одном checkout работа последовательная</span></div>
    <div className="awb-toolbar"><div className="awb-search"><Icon name="Search" className="size-4" /><Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск по задачам" aria-label="Поиск по задачам" /></div><select className="awb-select awb-project-filter" value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)} aria-label="Фильтр по проекту"><option value="">Все проекты</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select><span className="awb-counter">{visible.length} задач · {visibleArchived.length} в архиве</span></div>
    {error && <div className="awb-error" role="alert"><span>{error}</span><Button variant="outline" size="sm" onClick={() => void reload()} disabled={loading}>Повторить</Button></div>}
    {board === null ? <div className="awb-state" role="status">Загружаю доску…</div> : !projects.length ? <div className="awb-state">В BB пока нет проектов. Создайте проект, чтобы добавить задачу.</div> : <div className="awb-board-scroll"><div className="awb-board" aria-label="Доска задач">{columns.map((stage, index) => {
      const archived = stage === "archive";
      const tasks = archived ? visibleArchived : visible.filter((item) => stage === "approval" ? item.stage === "analysis" || item.stage === "approval" : item.stage === stage);
      const columnName = archived ? "Архив" : stageNames[stage];
      return <section key={stage} className={"awb-column awb-stage-" + stage} aria-label={columnName}><div className="awb-column-heading"><div><span className="awb-stage-index">{String(index + 1).padStart(2, "0")}</span><h2>{columnName}</h2></div><span className="awb-stage-count">{tasks.length}</span></div><div className="awb-column-list">{tasks.map((item) => <TaskCard key={item.id} task={item} archived={archived} pending={taskAttention(item).length > 0} project={projectNames(item)} open={() => { if (archived) { if (!busy && !uploadBusy) { setArchivedId(item.id); setArchivedDetail(null); } } else openTask(item); }} />)}{!tasks.length && <div className="awb-column-empty">Нет задач</div>}</div></section>;
    })}</div></div>}
    <Dialog open={createOpen} onOpenChange={(open) => { if (!busy && !uploadBusy) setCreateOpen(open); }}><DialogContent className="awb-dialog"><DialogHeader><DialogTitle>Новая задача</DialogTitle><DialogDescription>Опишите результат, который команда должна получить.</DialogDescription></DialogHeader><form className="awb-form" onSubmit={create}>
      {error && <p className="awb-form-error" role="alert">{error}</p>}
      <ProjectSelector open={createOpen} projects={projects} environments={environments} value={createTargets} onChange={changeCreateTargets} disabled={uploadBusy || busy} />
      <div className="awb-mode-control"><label><input type="checkbox" role="switch" checked={draft.mode === "fast"} onChange={(event) => setDraft((value) => ({ ...value, mode: event.target.checked ? "fast" : "standard" }))} disabled={busy || uploadBusy} /> Быстрая разработка</label><p>{draft.mode === "fast" ? "Команда сразу приступит к разработке. Проверка запускается только по вашему запросу; согласование плана не требуется." : "Тимлид подготовит план, вы согласуете его перед разработкой, затем команда проведёт проверку."}</p></div>
      <Field label="Название" id="awb-title"><Input id="awb-title" value={draft.title} onChange={(event) => setDraft((value) => ({ ...value, title: event.target.value }))} maxLength={200} required placeholder="Что нужно сделать?" /></Field>
      <div className="awb-branch-fields"><Field label="Название ветки" id="awb-branch"><Input id="awb-branch" value={draft.branchName} onChange={(event) => setDraft((value) => ({ ...value, branchName: event.target.value }))} maxLength={200} placeholder="Например: refactor-contacts" /></Field><Field label="От какой ветки" id="awb-base-branch"><Input id="awb-base-branch" value={draft.baseBranch} onChange={(event) => setDraft((value) => ({ ...value, baseBranch: event.target.value }))} maxLength={200} required placeholder="staging" /></Field></div><p className="awb-branch-hint">{draft.mode === "fast" ? "При запуске разработки" : "После согласования плана"} команда переключится на существующую рабочую ветку; если её нет, создаст её от указанной базовой ветки. Поля не создают ветку сами и не разрешают Git-публикацию.</p>
      <Field label="Описание" id="awb-description"><Area id="awb-description" value={draft.description} change={(description) => setDraft((value) => ({ ...value, description }))} maxLength={24000} required placeholder="Контекст и ожидаемое поведение" /></Field>
      <Field label="Критерии готовности" id="awb-criteria"><Area id="awb-criteria" value={draft.criteria} change={(criteria) => setDraft((value) => ({ ...value, criteria }))} rows={3} maxLength={12000} placeholder="Как понять, что задача выполнена?" /></Field>
      <Field label="Приоритет" id="awb-priority"><PrioritySelect id="awb-priority" value={draft.priority} change={(priority) => setDraft((value) => ({ ...value, priority }))} /></Field>
      <section className="awb-attachment-section"><h3>Вложения <span className="awb-section-count">{createFiles.length}/20</span></h3><p>Файлы хранятся в основном проекте. При смене основного проекта загруженные файлы удаляются из формы.</p>{createFilesNotice && <p className="awb-stage-reason" role="status">Основной проект изменён. Загруженные файлы очищены; добавьте их снова при необходимости.</p>}<AttachmentInput projectId={draft.projectId} count={createFiles.length} totalBytes={createFiles.reduce((sum, file) => sum + file.sizeBytes, 0)} disabled={busy || uploadBusy || !draft.projectId} onBusyChange={setUploadBusy} onUploaded={(file) => { setCreateFilesNotice(false); setCreateFiles((files) => [...files, file]); }} />{createFiles.length > 0 && <ul className="awb-attachment-list">{createFiles.map((file, index) => <StoredAttachment key={file.path + index} attachment={{ ...file, id: file.path, mimeType: file.mimeType ?? "", createdAt: "" }} projectId={draft.projectId} canRemove disabled={busy || uploadBusy} onRemove={() => setCreateFiles((files) => files.filter((_, at) => at !== index))} />)}</ul>}</section>
      <DialogFooter><Button type="button" variant="outline" onClick={() => setCreateOpen(false)} disabled={busy || uploadBusy}>Отмена</Button><Button type="submit" disabled={busy || uploadBusy || !draft.baseBranch.trim() || !createTargets.length || createTargets.some((target) => !target.environmentId)}>Создать задачу</Button></DialogFooter>
    </form></DialogContent></Dialog>
    <Dialog open={selectedId !== null} onOpenChange={(open) => { if (!open && !busy && !uploadBusy) { setSelectedId(null); setSelectedMove(null); setDetail(null); setEditing(false); setEditingProjects(false); if (subPath.startsWith("task/")) navigate.toPluginPanel("board"); } }}><DialogContent ref={detailDialogRef} className="awb-dialog awb-detail"><DialogHeader><div className="awb-detail-eyebrow"><span>{task && stageNames[task.stage]}</span><span>#{selectedId?.slice(0, 7)}</span></div><DialogTitle>{task?.title ?? selectedBrief?.title ?? "Задача"}</DialogTitle><DialogDescription>{task ? projectNames(task) + " · " + modeNames[task.mode] + " · " + priorities[task.priority] + " приоритет" : detailLoading ? "Загружаю подробности…" : "Не удалось загрузить подробности"}</DialogDescription></DialogHeader>
      {!task && <div className="awb-state" role="status">{detailLoading ? "Загружаю задачу…" : error || "Подробности недоступны. Обновите доску и откройте задачу снова."}</div>}
      {task && <div className="awb-detail-body">{error && <p className="awb-form-error" role="alert">{error}</p>}
      {questionSet && hasQuestion && <section className="awb-question awb-question-priority"><strong>{canReply ? questionSet.items.length === 1 ? "Нужен ваш ответ" : "Нужны ваши ответы" : questionSet.items.length === 1 ? "Сохранённый вопрос" : "Сохранённые вопросы"}</strong>{questionSet.context && <p className="awb-question-context">{questionSet.context}</p>}{canReply ? <form className="awb-feedback awb-question-answer" onSubmit={sendQuestionAnswer}>{questionSet.items.map((item, index) => { const inputId = `awb-question-answer-${index}`; const value = questionAnswers[item.id] ?? ""; return <div className="awb-question-item" key={item.id}><label htmlFor={inputId}>{index + 1}. {item.text}</label><textarea id={inputId} className="awb-textarea" value={value} onChange={(event) => setQuestionAnswer(item.id, event.target.value)} rows={3} maxLength={12000 - answerChars + value.length} placeholder="Введите ответ…" required disabled={busy || uploadBusy} /></div>; })}<p className="awb-question-count" role="status">Ответов: {answeredCount}/{questionSet.items.length} · Символов: {answerChars}/12000. Лимит общий для всех ответов.</p><Button type="submit" disabled={busy || uploadBusy || !allAnswered || answerChars > 12000}>{questionSet.items.length === 1 ? "Отправить ответ" : "Отправить ответы"}</Button></form> : <div className="awb-stale-question"><ol>{questionSet.items.map((item) => <li key={item.id}>{item.text}</li>)}</ol><p>Карточка остановлена. Можно снять устаревший вопрос без запуска команды.</p><Button type="button" onClick={dismissQuestion} disabled={busy || uploadBusy}>Вопрос больше не актуален</Button></div>}</section>}
      {hasQuestion && <p className="awb-question-author">{questionSet!.items.length === 1 ? "Вопрос" : "Вопросы"} от {questionAuthor}</p>}
      <form className="awb-mode-control awb-mode-detail" onSubmit={saveMode}><label><input type="checkbox" role="switch" checked={modeDraft === "fast"} onChange={(event) => setModeDrafts((current) => ({ ...current, [modeDraftKey]: event.target.checked ? "fast" : "standard" }))} disabled={busy || uploadBusy} /> Быстрая разработка</label><p>{modeDraft === "fast" ? "Разработчик начинает без согласования плана. Проверку запустите отдельной кнопкой, когда она понадобится." : "Тимлид подготовит план на согласование, затем команда приступит к разработке и проверке."}</p>{modeDraft !== task.mode && <p>Смена режима остановит текущих исполнителей и вернёт карточку в очередь. Для продолжения запустите работу или отправьте новую команду.</p>}<Button type="submit" variant="outline" disabled={busy || uploadBusy || modeDraft === task.mode}>Сохранить режим</Button></form>
      {task.analysisQueue && <section className="awb-analysis-queue" role="status"><h3>В очереди на анализ</h3><p>Запрос принят. Анализ начнётся автоматически, когда освободится окружение.</p><p>{task.analysisQueue.reason}</p><time>Запрошено {dateTime(task.analysisQueue.requestedAt)}</time>{task.analysisQueue.blockingTaskIds.length > 0 && <div className="awb-queue-blockers"><strong>Ожидает завершения карточек:</strong><div>{task.analysisQueue.blockingTaskIds.map((id) => { const blocker = board?.tasks.find((item) => item.id === id); return blocker ? <Button key={id} type="button" variant="outline" size="sm" onClick={() => openTask(blocker)} disabled={busy || uploadBusy}>{blocker.title}</Button> : <span key={id}>#{id.slice(0, 7)}</span>; })}</div></div>}<Button type="button" variant="outline" onClick={cancelAnalysis} disabled={busy || uploadBusy}>Отменить ожидание</Button></section>}
      {task.fastQueue && <section className="awb-analysis-queue" role="status"><h3>{fastQueueNames[task.fastQueue.kind]}</h3><p>Запрос принят. {fastQueueActions[task.fastQueue.kind]} начнётся автоматически, когда освободится окружение.</p><p>{task.fastQueue.reason}</p><time>Запрошено {dateTime(task.fastQueue.requestedAt)}</time>{task.fastQueue.command && <p className="awb-prose">Команда: {task.fastQueue.command}</p>}{task.fastQueue.blockingTaskIds.length > 0 && <div className="awb-queue-blockers"><strong>Ожидает завершения карточек:</strong><div>{task.fastQueue.blockingTaskIds.map((id) => { const blocker = board?.tasks.find((item) => item.id === id); return blocker ? <Button key={id} type="button" variant="outline" size="sm" onClick={() => openTask(blocker)} disabled={busy || uploadBusy}>{blocker.title}</Button> : <span key={id}>#{id.slice(0, 7)}</span>; })}</div></div>}<Button type="button" variant="outline" onClick={cancelAnalysis} disabled={busy || uploadBusy}>Отменить ожидание</Button></section>}
      <form className="awb-branch-form" onSubmit={saveBranchName}><div className="awb-branch-fields"><div className="awb-field"><label htmlFor="awb-detail-branch">Название ветки</label><Input id="awb-detail-branch" value={branchDraft.branchName} onChange={(event) => setBranchDrafts((current) => ({ ...current, [branchDraftKey]: { ...branchDraft, branchName: event.target.value } }))} maxLength={200} placeholder="Например: refactor-contacts" readOnly={!canChangeBranch} disabled={busy || uploadBusy} /></div><div className="awb-field"><label htmlFor="awb-detail-base-branch">От какой ветки</label><Input id="awb-detail-base-branch" value={branchDraft.baseBranch} onChange={(event) => setBranchDrafts((current) => ({ ...current, [branchDraftKey]: { ...branchDraft, baseBranch: event.target.value } }))} maxLength={200} required placeholder="staging" readOnly={!canChangeBranch} disabled={busy || uploadBusy} /></div></div>{canChangeBranch && <Button type="submit" disabled={busy || uploadBusy || !branchDraft.baseBranch.trim() || (branchDraft.branchName === task.branchName && branchDraft.baseBranch === task.baseBranch)}>Сохранить</Button>}<p className="awb-branch-hint">{task.mode === "fast" ? "При запуске разработки" : "После согласования плана"} команда переключится на существующую рабочую ветку; если её нет, создаст её от указанной базовой ветки. Поля не создают ветку сами и не разрешают Git-публикацию.{!canChangeBranch && " Остановите работу карточки перед изменением веток."}</p></form>
      {!!taskAttention(task).length && <section className="awb-attention-banner" role="alert"><strong>Требуется ваше разрешение / ответ</strong><div className="awb-attention-list">{taskAttention(task).map(({ run, thread }) => <div className="awb-attention-item" key={run.id}><span>{roles[run.role]} {run.slot > 0 ? `#${run.slot}` : ""} · {thread.displayTitle}</span><Button type="button" variant="outline" size="sm" onClick={() => navigate.toThread(thread.id)}>Открыть запрос</Button></div>)}</div></section>}
      {task.manualCompletion && <p className="awb-manual-completion">Закрыто пользователем без подтверждения итогового ревью команды. Отчёты ниже отражают только выполненные проверки.</p>}
      <section className="awb-stage-control" aria-labelledby="awb-stage-control-title"><div><h3 id="awb-stage-control-title">Изменить статус</h3><p>Текущий этап: <strong>{stageNames[task.stage]}</strong>. Выберите этап и подтвердите действие.</p></div><div className="awb-stage-control-row"><select id="awb-stage-target" className="awb-select" value={moveTarget ?? ""} onChange={(event) => setSelectedMove(event.target.value ? { id: task.id, stage: task.stage, target: event.target.value as Task["stage"] } : null)} disabled={busy || uploadBusy || editing || editingProjects} aria-label="Новый статус"><option value="">Выберите новый статус</option>{(task.mode === "fast" ? fastStages : stages).map((stage) => <option key={stage} value={stage}>{stageNames[stage]}{stage === task.stage ? " (текущий)" : ""}</option>)}</select><Button type="button" onClick={changeStage} disabled={!moveTarget || moveTarget === task.stage || !!moveDecision?.reason || busy || uploadBusy || editing || editingProjects}>{approvingMove && latest ? `Утвердить план v${latest.version} и начать разработку` : moveDecision?.label ?? "Изменить статус"}</Button></div>{moveDecision && <p className="awb-stage-description">{approvingMove && latest ? `Утверждение плана v${latest.version}. ` : ""}{moveDecision.description}</p>}{moveDecision?.reason && <p className="awb-stage-reason" role="status">{moveDecision.reason}</p>}</section>
      <div className="awb-detail-actions">
        {task.stage === "backlog" && (task.analysisQueue || task.fastQueue ? <span className="awb-queued-action">Ожидает запуска</span> : <Button onClick={() => action("start")} disabled={busy || uploadBusy || editingProjects}>{task.mode === "fast" ? "Начать разработку" : "Начать анализ"}</Button>)}
        {approvePlanButton}
        {task.mode === "fast" && (task.fastCommand || task.runs.some((run) => run.role === "developer" && run.fastCycle === task.fastCycle)) && (task.fastTestRequested ? <span className="awb-queued-action">Проверка запрошена</span> : <Button type="button" variant="outline" onClick={requestFastTest} disabled={busy || uploadBusy || editingProjects}>Запустить проверку</Button>)}
        {task.stage === "blocked" && <Button onClick={() => action("resume")} disabled={busy || uploadBusy || editingProjects}>Возобновить</Button>}
        {(["analysis", "approval", "development", "testing", "review"] as Task["stage"][]).includes(task.stage) && <Button variant="outline" onClick={() => action("stop")} disabled={busy || uploadBusy}>Остановить</Button>}
        {task.stage === "backlog" && !editing && !editingProjects && <Button variant="outline" onClick={() => { setEdited({ title: task.title, description: task.description, criteria: task.criteria, priority: task.priority }); setEditing(true); }} disabled={busy || uploadBusy}>Изменить</Button>}
        {(task.stage === "backlog" || task.stage === "blocked") && !editing && !editingProjects && <Button variant="outline" onClick={() => { setEditedTargets(taskTargets(task).map(({ projectId, environmentId }) => ({ projectId, environmentId }))); setEditingProjects(true); }} disabled={busy || uploadBusy}>Изменить проекты</Button>}
        {(task.stage === "backlog" || task.stage === "done" || task.stage === "blocked") && <Button variant="outline" onClick={() => action("archive")} disabled={busy || uploadBusy || editingProjects}>Архивировать</Button>}
      </div>
      {editingProjects && <form className="awb-form awb-project-edit" onSubmit={saveTargets}><ProjectSelector projects={projects} environments={environments} value={editedTargets} onChange={setEditedTargets} requiredProjectId={task.projectId} disabled={busy || uploadBusy} /><p>Изменение проектов отменит согласование и итоговый отчёт. История прежних планов сохранится. Карточка вернётся в очередь; затем нажмите «{task.mode === "fast" ? "Начать разработку" : "Начать анализ"}». Основной проект останется прежним, чтобы сохранить общие вложения.</p><div className="awb-form-actions"><Button type="button" variant="outline" onClick={() => setEditingProjects(false)} disabled={busy || uploadBusy}>Отмена</Button><Button type="submit" disabled={busy || uploadBusy || !editedTargets.length || editedTargets.some((target) => !target.environmentId)}>Сохранить проекты</Button></div></form>}
      <ProjectProgress task={task} projects={projects} environments={environments} />
      {editing ? <form className="awb-form awb-edit-form" onSubmit={save}><Field label="Название" id="awb-edit-title"><Input id="awb-edit-title" value={edited.title} onChange={(event) => setEdited((value) => ({ ...value, title: event.target.value }))} maxLength={200} required /></Field><Field label="Описание" id="awb-edit-description"><Area id="awb-edit-description" value={edited.description} change={(description) => setEdited((value) => ({ ...value, description }))} maxLength={24000} required /></Field><Field label="Критерии готовности" id="awb-edit-criteria"><Area id="awb-edit-criteria" value={edited.criteria} change={(criteria) => setEdited((value) => ({ ...value, criteria }))} rows={3} maxLength={12000} /></Field><Field label="Приоритет" id="awb-edit-priority"><PrioritySelect id="awb-edit-priority" value={edited.priority} change={(priority) => setEdited((value) => ({ ...value, priority }))} /></Field><div className="awb-form-actions"><Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={busy || uploadBusy}>Отмена</Button><Button type="submit" disabled={busy || uploadBusy}>Сохранить</Button></div></form> : <section className="awb-detail-section"><h3>Задача</h3><p className="awb-prose">{task.description}</p>{task.criteria && <><h4>Критерии готовности</h4><p className="awb-prose">{task.criteria}</p></>}</section>}
      <section className="awb-detail-section awb-attachment-section"><h3>Вложения <span className="awb-section-count">{task.attachments.length + attachFiles.length}/20</span></h3>
        {task.attachments.length > 0 && <ul className="awb-attachment-list">{task.attachments.map((attachment) => <StoredAttachment key={attachment.id} attachment={attachment} projectId={task.projectId} canRemove={task.stage === "backlog" || task.stage === "blocked"} disabled={busy || uploadBusy} onRemove={() => detach(attachment.id)} />)}</ul>}
        {task.stage !== "done" && <AttachmentInput projectId={task.projectId} count={task.attachments.length + attachFiles.length} totalBytes={[...task.attachments, ...attachFiles].reduce((sum, file) => sum + file.sizeBytes, 0)} disabled={busy || uploadBusy} onBusyChange={setUploadBusy} onUploaded={(file) => setAttachFiles((files) => [...files, file])} />}
        {attachFiles.length > 0 && <div className="awb-attachment-pending"><ul className="awb-attachment-list">{attachFiles.map((file, index) => <StoredAttachment key={file.path + index} attachment={{ ...file, id: file.path, mimeType: file.mimeType ?? "", createdAt: "" }} projectId={task.projectId} canRemove disabled={busy || uploadBusy} onRemove={() => setAttachFiles((files) => files.filter((_, at) => at !== index))} />)}</ul>{task.stage !== "done" && <Button type="button" onClick={attach} disabled={busy || uploadBusy}>Добавить в задачу</Button>}</div>}
        {(task.stage === "backlog" || task.stage === "blocked") && task.attachments.length > 0 && <p>Удалённый файл останется в истории тредов, куда он уже был отправлен.</p>}
        {task.stage !== "backlog" && task.stage !== "blocked" && task.stage !== "done" && <p>Добавленные файлы будут автоматически переданы команде. На согласовании это вернёт задачу к анализу.</p>}
      </section>
      {task.error && <section className="awb-question awb-question-error"><strong>Ошибка</strong><p>{task.error}</p></section>}
      {!!task.plans.length && <section className="awb-detail-section"><h3>План</h3><div className="awb-stack">{[...task.plans].reverse().map((plan) => { const key = `${task.id}:${plan.version}`; const defaultCollapsed = hasQuestion || plan.version !== latest?.version; return <PlanView key={plan.version} plan={plan} projects={projects} collapsed={collapsedPlans[key] ?? defaultCollapsed} onToggle={() => togglePlan(key, defaultCollapsed)}>{plan.version === latest?.version && approvePlanButton}</PlanView>; })}</div></section>}
      {(task.mode === "fast" || canReply) && !hasQuestion && <section className="awb-detail-section"><h3>{task.mode === "fast" ? "Команда разработчику" : task.stage === "approval" ? "Замечания к плану" : "Комментарий тимлиду"}</h3><form className="awb-feedback" onSubmit={sendFeedback}><Area id="awb-feedback" value={feedback} change={setFeedback} rows={3} maxLength={12000} placeholder={task.mode === "fast" ? "Опишите следующую задачу для разработчика" : "Напишите, что уточнить или изменить"} required /><Button type="submit" disabled={busy || uploadBusy || !feedback.trim()}>{task.mode === "fast" ? "Отправить команду" : "Отправить"}</Button></form></section>}
      {task.summary && <section className="awb-detail-section"><h3>Итоговый отчёт</h3><ReportView report={task.summary} /></section>}
      {!!task.runs.length && <details key={`agents:${task.id}`} className="awb-detail-section awb-agents-section"><summary><Icon name="ChevronDown" className="awb-agents-chevron" /><strong>Работа агентов</strong><span className="awb-section-count">Активны: {task.runs.filter(run => ["starting", "running", "finishing"].includes(run.status)).length} · Всего: {task.runs.length}</span></summary><div className="awb-stack">{[...task.runs].reverse().map((run) => <article className="awb-run" key={run.id}><div className="awb-run-heading"><div><strong>{roles[run.role]} {run.slot > 0 ? "#" + run.slot : ""} · {runProjectName(task, run)}</strong><span>{run.chatPausedAt ? "Остановлен в чате · ждёт указаний" : runStates[run.status]} · итерация {run.iteration} · {runPhase(run)}</span></div>{run.threadId && <Button type="button" variant="outline" size="sm" onClick={() => navigate.toThread(run.threadId!)}>Открыть тред <Icon name="ArrowUpRight" className="size-3.5" /></Button>}</div><p className="awb-run-scope">{run.scope}</p><time>{dateTime(run.createdAt)}</time>{run.report && <details className="awb-run-report"><summary>Отчёт агента</summary><ReportView report={run.report} /></details>}</article>)}</div></details>}
      {!!task.history.length && <details className="awb-detail-section awb-history-details"><summary>История · {task.history.length}</summary><ol className="awb-history">{[...task.history].reverse().map((entry, index) => <li key={entry.at + index}><time>{dateTime(entry.at)}</time><span>{entry.text}</span></li>)}</ol></details>}
      </div>}
    </DialogContent></Dialog>
    <Dialog open={archivedId !== null} onOpenChange={(open) => { if (!open && !busy) { setArchivedId(null); setArchivedDetail(null); } }}><DialogContent className="awb-dialog awb-detail"><DialogHeader><div className="awb-detail-eyebrow"><span>Архив</span><span>#{archivedId?.slice(0, 7)}</span></div><DialogTitle>{archivedTask?.title ?? archivedBrief?.title ?? "Архивная задача"}</DialogTitle><DialogDescription>{archivedTask ? `${projectNames(archivedTask)} · прежний статус: ${stageNames[archivedTask.stage]}` : archivedLoading ? "Загружаю архивную задачу…" : "Не удалось загрузить архивную задачу"}</DialogDescription></DialogHeader>
      {!archivedTask && <div className="awb-state" role="status">{archivedLoading ? "Загружаю задачу…" : error || "Подробности недоступны. Обновите доску и откройте задачу снова."}</div>}
      {archivedTask && <div className="awb-detail-body">
        {error && <p className="awb-form-error" role="alert">{error}</p>}
        <div className="awb-archive-actions"><Button type="button" onClick={restoreArchived} disabled={busy || uploadBusy}>Вернуть на доску</Button><p>Задача вернётся без запуска агентов. После возврата можно будет выбрать следующий этап.</p></div>
        {archivedTask.manualCompletion && <p className="awb-manual-completion">Закрыто пользователем без подтверждения итогового ревью команды. Отчёты ниже отражают только выполненные проверки.</p>}
        <ProjectProgress task={archivedTask} projects={projects} environments={environments} />
        <section className="awb-detail-section"><h3>Задача</h3><p className="awb-prose">{archivedTask.description}</p>{archivedTask.criteria && <><h4>Критерии готовности</h4><p className="awb-prose">{archivedTask.criteria}</p></>}</section>
        {!!archivedTask.attachments.length && <section className="awb-detail-section awb-attachment-section"><h3>Вложения <span className="awb-section-count">{archivedTask.attachments.length}</span></h3><ul className="awb-attachment-list">{archivedTask.attachments.map((attachment) => <StoredAttachment key={attachment.id} attachment={attachment} projectId={archivedTask.projectId} canRemove={false} disabled onRemove={() => {}} />)}</ul></section>}
        {!!archivedTask.plans.length && <section className="awb-detail-section"><h3>Планы</h3><div className="awb-stack">{[...archivedTask.plans].reverse().map((plan) => { const key = `${archivedTask.id}:${plan.version}`; return <PlanView key={plan.version} plan={plan} projects={projects} collapsed={collapsedPlans[key] ?? true} onToggle={() => togglePlan(key, true)} />; })}</div></section>}
        {archivedTask.summary && <section className="awb-detail-section"><h3>Итоговый отчёт</h3><ReportView report={archivedTask.summary} /></section>}
        {!!archivedTask.runs.length && <details key={`agents:${archivedTask.id}`} className="awb-detail-section awb-agents-section"><summary><Icon name="ChevronDown" className="awb-agents-chevron" /><strong>Работа агентов</strong><span className="awb-section-count">Активны: {archivedTask.runs.filter(run => ["starting", "running", "finishing"].includes(run.status)).length} · Всего: {archivedTask.runs.length}</span></summary><div className="awb-stack">{[...archivedTask.runs].reverse().map((run) => <article className="awb-run" key={run.id}><div className="awb-run-heading"><div><strong>{roles[run.role]} {run.slot > 0 ? "#" + run.slot : ""} · {runProjectName(archivedTask, run)}</strong><span>{run.chatPausedAt ? "Остановлен в чате · ждёт указаний" : runStates[run.status]} · итерация {run.iteration} · {runPhase(run)}</span></div>{run.threadId && <Button type="button" variant="outline" size="sm" onClick={() => navigate.toThread(run.threadId!)}>Открыть тред <Icon name="ArrowUpRight" className="size-3.5" /></Button>}</div><p className="awb-run-scope">{run.scope}</p><time>{dateTime(run.createdAt)}</time>{run.report && <details className="awb-run-report"><summary>Отчёт агента</summary><ReportView report={run.report} /></details>}</article>)}</div></details>}
        {!!archivedTask.history.length && <details className="awb-detail-section awb-history-details"><summary>История · {archivedTask.history.length}</summary><ol className="awb-history">{[...archivedTask.history].reverse().map((entry, index) => <li key={entry.at + index}><time>{dateTime(entry.at)}</time><span>{entry.text}</span></li>)}</ol></details>}
      </div>}
    </DialogContent></Dialog>
  </div>;
}
export default definePluginApp((app) => {
  app.composer.customize({ id: "attachment-focus", banners: [{ id: "attachment-focus", chrome: "bare", component: ComposerAttachmentFocus }] });
  app.slots.messageDirective({ id: "awb-question", component: ChatQuestionForm });
  app.slots.navPanel({ id: "board", title: "Agent Workbench", icon: "Columns2", path: "board", component: BoardPage, experimental_sidebarAccessory: SidebarNotifications });
  app.slots.experimental_appOverlay({ id: "attention", component: AttentionOverlay });
  app.slots.experimental_threadHeaderAction({ id: "chatgpt-limits", title: "Лимиты ChatGPT / Codex", component: UsageLimits });
  app.slots.experimental_threadHeaderAction({ id: "workbench-mode", title: "Режим карточки", component: ThreadMode });
});
