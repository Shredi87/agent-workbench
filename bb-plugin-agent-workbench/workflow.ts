import type { Task } from './shared';
import { requiredTargets, projectReadiness } from './project-workflow';

export function movePolicy(t: Task, stage: Task['stage']) {
  const latest = t.plans.at(-1);
  const approved = !!t.approvedVersion && latest?.version === t.approvedVersion;
  const descriptions: Record<Task['stage'], string> = {
    backlog: 'Агенты остановятся. Согласование сбросится; карточку можно будет изменить и заново отправить на анализ.',
    analysis: 'Текущие поручения остановятся. Запрос на анализ сохранится; тимлид начнёт работу автоматически, когда выбранные окружения освободятся.',
    approval: 'Агенты остановятся. Последний план будет ждать вашего согласования; разработка не запустится.',
    development: 'Текущие поручения остановятся. Тимлид продолжит разработку в рамках согласованного плана.',
    testing: 'Текущие поручения остановятся. Тимлид получит запрос на независимую проверку выполненной работы.',
    review: 'Текущие поручения остановятся. Тимлид проверит результаты и ограничения; недостающие проверки потребуется завершить.',
    done: 'Агенты остановятся. Карточка будет закрыта вами вручную — это не подтверждает успешное ревью команды.',
    blocked: 'Все агенты карточки остановятся. Согласованный план и история сохранятся для продолжения.',
  };
  let reason: string | null = null;
  if (stage === t.stage) reason = 'Этот статус уже установлен.';
  else if (['development', 'testing', 'review'].includes(stage) && !approved) reason = 'Сначала получите и утвердите актуальный план.';
  else if (['development', 'testing', 'review'].includes(stage) && t.question) reason = 'Сначала ответьте на вопрос тимлида.';
  else if (stage === 'approval') reason = 'Тимлид сам передаст актуальный план на согласование. Для нового плана выберите «Анализ».';
  else if (stage === 'testing' && !requiredTargets(t).every(target => projectReadiness(t,target.projectId).developmentReady)) reason = 'Нужны завершённые успешные отчёты разработчиков по всем проектам согласованного объёма.';
  else if (stage === 'review' && !t.runs.some(r => r.role !== 'lead' && r.report && r.status === 'reported' && r.planVersion === t.approvedVersion && requiredTargets(t).some(target => target.projectId === (r.projectId || t.projectId) && target.iteration === r.iteration))) reason = 'Пока нет актуальных завершённых отчётов исполнителей для ревью.';
  else if (t.stage === 'done' && ['development','testing','review','approval'].includes(stage)) reason = 'Для возобновления закрытой карточки сначала верните её на анализ.';
  return { reason, description: descriptions[stage], label: stage === 'done' ? 'Закрыть вручную' : stage === 'analysis' ? 'Перейти к анализу' : 'Переместить' };
}
