import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import type { PluginMessageDirectiveProps } from "@get-bb/plugin-sdk/app";
import type { ChatQuestion, rpcContract } from "./shared";
import "./chat-question.css";

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function QuestionForm({ threadId, token }: { threadId: string; token: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const connection = useRealtimeConnectionState();
  const prefix = useId();
  const [form, setForm] = useState<ChatQuestion | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const version = useRef(0);
  const submitting = useRef(false);
  const current = useRef<ChatQuestion | null>(null);
  current.current = form;

  const load = useCallback(async () => {
    const request = ++version.current;
    try {
      const next = await rpc.call("chatQuestion", { threadId, token });
      if (request !== version.current) return;
      setForm(next); setLoaded(true); setLoadError("");
    } catch (error) {
      if (request === version.current) { setLoaded(true); setLoadError(errorText(error)); }
    }
  }, [rpc, threadId, token]);
  useEffect(() => { void load(); return () => { version.current++; }; }, [load]);
  useRealtime("board-changed", (payload) => {
    if (current.current?.closed) return;
    if (!current.current || (payload && typeof payload === "object" && "id" in payload && payload.id === current.current.taskId)) void load();
  });
  useEffect(() => { if (connection === "connected" && !current.current?.closed) void load(); }, [connection, load]);
  useEffect(() => {
    if (form?.closed) return;
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [form?.closed, load]);

  const chars = Object.values(answers).reduce((sum, text) => sum + text.length, 0);
  const complete = !!form?.items.length && form.items.every(item => answers[item.id]?.trim());
  const submit = async () => {
    if (!form || !complete || chars > 12000 || submitting.current || !form.canReply || sent) return;
    submitting.current = true; setBusy(true); setSubmitError("");
    try {
      const latest = await rpc.call("chatQuestion", { threadId, token });
      if (!latest?.canReply) { setForm(latest); setSubmitError("Этот вопрос уже закрыт, заменён или работа остановлена. Ответ не отправлен."); return; }
      const result = await rpc.call("feedback", {
        id: latest.taskId, revision: latest.revision, chatQuestion: { threadId, token },
        answers: latest.items.map(item => ({ questionId: item.id, text: answers[item.id] ?? "" })),
      });
      setSent(true);
      if (result.error) setSubmitError(`Ответ сохранён, но продолжение работы остановлено: ${result.error}`);
      await load();
    } catch (error) { setSubmitError(errorText(error)); await load(); }
    finally { submitting.current = false; setBusy(false); }
  };

  return <section className="awb-chat-question" aria-label="Вопросы команды">
    {loadError && <p role="alert">Не удалось обновить вопросы: {loadError} <button type="button" onClick={() => void load()}>Повторить</button></p>}
    {!loaded && <p role="status">Загружаю вопросы…</p>}
    {loaded && !form && !loadError && <p role="status">Этот запрос уже закрыт или недоступен.</p>}
    {form && <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      {form.context && <p className="awb-chat-question-context">{form.context}</p>}
      {form.items.map((item, index) => <div className="awb-chat-question-item" key={item.id}>
        <label htmlFor={`${prefix}-${index}`}>{index + 1}. {item.text}</label>
        {!form.closed && !sent ? <textarea id={`${prefix}-${index}`} rows={3} placeholder="Ваш ответ…" value={answers[item.id] ?? ""} maxLength={12000 - chars + (answers[item.id]?.length ?? 0)} disabled={busy || !form.canReply} required onChange={event => setAnswers(value => ({ ...value, [item.id]: event.target.value }))} /> : answers[item.id] && <p className="awb-chat-question-answer">{answers[item.id]}</p>}
      </div>)}
      {sent ? <p role="status">Ответы сохранены.</p> : form.closed ? <p role="status">Вопрос закрыт или заменён.</p> : !form.canReply ? <p role="status">Работа по этому вопросу остановлена.</p> : <><small>{chars}/12000 символов</small><button type="submit" disabled={busy || !complete || chars > 12000 || !!loadError}>{busy ? "Отправляю…" : form.items.length === 1 ? "Отправить ответ" : "Отправить ответы"}</button></>}
    </form>}
    {submitError && <p role="alert">{submitError}</p>}
  </section>;
}

export function ChatQuestionForm({ attributes, message }: PluginMessageDirectiveProps) {
  const token = attributes.token ?? "";
  if (!/^[a-f0-9]{64}$/.test(token)) return <p>Не удалось открыть форму вопроса: неверная ссылка.</p>;
  return <QuestionForm key={`${message.threadId}:${token}`} threadId={message.threadId} token={token} />;
}
