import type { Task } from './shared';

type QuestionSource = Pick<Task, 'question' | 'questionItems' | 'questionContext'>;

export function getQuestionSet(task: QuestionSource): { context: string; items: { id: string; text: string }[] } {
  if (task.questionItems.length) return { context: task.questionContext, items: task.questionItems };
  if (!task.question) return { context: '', items: [] };

  const lines = task.question.split(/\r?\n/);
  const markers: { line: number; indent: string; number: number; text: string }[] = [];
  for (let line = 0; line < lines.length; line++) {
    const match = /^(\s*)(\d+)[.)]\s+(.+)$/.exec(lines[line]);
    if (match) markers.push({ line, indent: match[1], number: Number(match[2]), text: match[3] });
  }
  const numbered = markers.length >= 2 && markers[0].number === 1 &&
    markers.every((marker, index) => marker.indent === markers[0].indent && marker.number === index + 1);
  if (!numbered) return { context: '', items: [{ id: 'legacy-1', text: task.question }] };

  return {
    context: lines.slice(0, markers[0].line).join('\n').trim(),
    items: markers.map((marker, index) => ({
      id: `legacy-${index + 1}`,
      text: [marker.text, ...lines.slice(marker.line + 1, markers[index + 1]?.line ?? lines.length)].join('\n').trim(),
    })),
  };
}

export function formatQuestionAnswers(task: QuestionSource, answers: { questionId: string; text: string }[]): string {
  const set = getQuestionSet(task);
  if (!set.items.length) throw new Error('В карточке нет ожидающих вопросов.');
  if (answers.length !== set.items.length) throw new Error('Ответьте на каждый вопрос ровно один раз.');
  const byId = new Map<string, string>();
  for (const answer of answers) {
    const text = answer.text.trim();
    if (!text || byId.has(answer.questionId) || !set.items.some(item => item.id === answer.questionId))
      throw new Error('Ответы должны соответствовать каждому текущему вопросу без повторов.');
    byId.set(answer.questionId, text);
  }
  if ([...byId.values()].reduce((length, text) => length + text.length, 0) > 12000)
    throw new Error('Общий текст ответов не должен превышать 12000 символов.');
  return [set.context && `Общий контекст вопросов: ${set.context}`,
    ...set.items.map((item, index) => `Вопрос ${index + 1} (${item.id}): ${item.text}\nОтвет: ${byId.get(item.id)}`)]
    .filter(Boolean).join('\n\n');
}
