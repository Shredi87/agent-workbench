import { getQuestionSet } from './questions';
import type { AttentionItem, Task } from './shared';

type AttentionSource = Pick<Task, 'id' | 'title' | 'stage' | 'error' | 'question' | 'questionItems' | 'questionContext'> & Partial<Pick<Task, 'mode' | 'questionRole' | 'attentionAcknowledgedKey'>> & {
  plans?: { version: number; text: string }[];
  runs?: { threadId: string | null }[];
  latestPlanVersion?: number | null;
  threadIds?: string[];
};

const hash = (text: string): string => {
  let value = 2166136261;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return (value >>> 0).toString(36);
};

export function deriveTaskAttention(task: AttentionSource): AttentionItem | null {
  if (task.stage === 'done') return null;
  const mode = task.mode ?? 'standard';
  const questions = getQuestionSet(task);
  const passiveError = task.error === 'Остановлено пользователем' ||
    task.error === 'Восстановлено из архива. Нажмите «Возобновить», когда будете готовы.';
  let kind: AttentionItem['kind'];
  let reason: string;
  let content: unknown;
  if (questions.items.length) {
    kind = 'question';
    const author = task.questionRole === 'lead' ? 'тимлида' : task.questionRole === 'developer' ? 'разработчика' : task.questionRole === 'tester' ? 'тестировщика' : 'команды';
    reason = mode === 'standard' && task.stage === 'blocked' ? 'Снимите устаревший вопрос или возобновите работу' :
      mode === 'standard' && task.stage === 'backlog' ? 'Проверьте сохранённый вопрос' :
      questions.items.length === 1 ? `Ответьте на вопрос ${author}` : `Ответьте на вопросы ${author}`;
    content = [task.question, questions];
  } else if (task.error && !passiveError) {
    kind = 'error';
    reason = 'Проверьте ошибку карточки';
    content = task.error;
  } else if (mode === 'standard' && task.stage === 'approval') {
    kind = 'approval';
    reason = 'Согласуйте актуальный план';
    content = task.latestPlanVersion ?? task.plans?.at(-1)?.version ?? null;
  } else if (task.stage === 'blocked' && !passiveError) {
    kind = 'blocked';
    reason = 'Продолжите остановленную карточку';
    content = task.stage;
  } else {
    return null;
  }
  const key = `${task.id}:${kind}:${hash(JSON.stringify(content))}`;
  if (task.attentionAcknowledgedKey === key) return null;
  return {
    id: task.id,
    title: task.title,
    kind,
    reason,
    key,
    threadIds: [...new Set(task.threadIds ?? task.runs?.flatMap(run => run.threadId ? [run.threadId] : []) ?? [])],
  };
}
