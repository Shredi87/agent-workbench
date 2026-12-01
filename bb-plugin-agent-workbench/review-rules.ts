import { currentWorkers, runProject } from './project-workflow';
import type { Run, Task } from './shared';

export const reviewRules = `Запрещены цикличные ревью. Если после двух исправлений ревью снова возвращает ту же проблему или участок работы, останови цикл до третьей попытки. Не назначай очередное исправление или повторную проверку и не продолжай самостоятельно без прямого решения пользователя.
Считай попытки по смыслу проблемы и полной истории поручений и отчётов, включая прежних исполнителей. Новая формулировка, версия плана, ветка или итерация не обнуляют счёт. Независимые дефекты одного файла не объединяй только из-за пути. При недостатке данных не выдумывай причины неудач: явно скажи, что пока неизвестно.
Подготовь подробный отчёт простым русским языком: 1) где и в чём загвоздка; 2) первая попытка — что изменили, что ожидали, что получили и почему не помогло; 3) то же для второй попытки; 4) чем грозит проблема, включая безопасность, производительность и регрессии, если применимо; 5) варианты устранения, ограничения и риски каждого; 6) рекомендуемый вариант и конкретное решение, которое нужно от пользователя.
Разработчик или тестировщик при обнаружении повтора прекращает новые изменения/проверки по этой проблеме, сохраняет честный awb_report с verdict=blocked и подробным объяснением, затем заканчивает ход. Тимлид не выдаёт следующего поручения по кругу. После получения отчётов уже запущенных исполнителей размещает подробный отчёт в context инструмента awb_question, а в questions — отдельный понятный вопрос о выборе дальнейшего действия, и заканчивает ход. Так ожидание решения видно на доске и под вопросом доступен ответ. Если отчёт длиннее поля, сохранить полный текст вне репозитория и дать ссылку с содержательным изложением причины, обеих попыток, рисков и вариантов в карточке. Нельзя прятать проблему только во внешнем файле или чате.
До прямого решения пользователя цикл не возобновлять. Уточнение не является разрешением на третью попытку. Если выбранный вариант меняет план, сначала снова предъявить актуальный план на согласование. Сохранять историю попыток; не обходить остановку сменой исполнителя или новой карточкой.`;
export const standardReviewRules = `В стандартном режиме сначала собери полную проверку согласованного объёма по каждому проекту. Собери все блокирующие замечания в один список. На карточку разрешён один общий возврат: поручай каждый затронутый проект одному разработчику, все исправления назначь до начала перепроверок. Перепроверяй только замечания, исправления, новые материалы и затронутые зависимости. Замечания вне согласованного объёма запиши отдельно.
После перепроверок передай результат пользователю через awb_finish. При оставшихся или новых блокирующих замечаниях укажи verdict=blocked, что исправлено, что осталось и почему. Дальнейшую работу пользователь может разрешить кнопкой «Возобновить» после этого отчёта. Информационное сообщение и смена слота не открывают новый круг.`;

const initialTest = 'Проверь весь согласованный объём своего проекта, критерии, затронутые интеграции, регрессии, безопасность и производительность. Собери все обнаруженные блокирующие замечания в один отчёт.';
const focusedTest = 'Прочитай предыдущие отчёты через awb_read. По каждому замечанию укажи результат проверки. Проверь исправления, непосредственно затронутые сценарии и изменения материалов с прошлого отчёта. Остальные результаты первой проверки сохрани. Новые проблемы явно отрази в отчёте.';
const handoff = 'Автоматический возврат исчерпан. Заверши назначенные перепроверки и передай пользователю результат через awb_finish. При блокирующих замечаниях укажи verdict=blocked.';

// Runs are appended under the card lock. Replaying them also covers cards saved before this limit existed.
export function standardReviewAssignment(task: Task, projectId: string, role: 'tester' | 'developer', slot: number) {
  const reviewed = new Map<string, Run>();
  const repairs = new Set<string>();
  const rechecks = new Map<string, Run>();
  for (const [index, run] of task.runs.entries()) {
    if (run.planVersion !== task.approvedVersion || run.role === 'lead') continue;
    if (run.status === 'failed' || run.status === 'stopped') continue;
    const project = runProject(task, run);
    if (index >= (task.reviewResumeFrom ?? 0) && reviewed.has(project)) {
      if (run.role === 'developer') repairs.add(project);
      else if (repairs.size) rechecks.set(project, run);
    }
    if (run.role === 'tester' && run.status === 'reported' && run.report) reviewed.set(project, run);
  }
  const previous = reviewed.get(projectId);
  if (role === 'tester') {
    if (previous && repairs.size && task.runs.some(run => run.role === 'developer' && repairs.has(runProject(task, run)) &&
        run.planVersion === task.approvedVersion && ['starting', 'running', 'waiting', 'finishing'].includes(run.status))) {
      return { instruction: focusedTest, reason: 'Дождись завершения уже назначенных исправлений, чтобы перепроверить их одним пакетом.' };
    }
    const lastCheck = repairs.size ? rechecks.get(projectId) : previous;
    const assignedTester = currentWorkers(task, projectId).find(run => run.role === 'tester' && run.slot === slot);
    // Both existing tester slots must be able to refresh reports after a user changes attachments.
    const staleSlot = assignedTester?.status === 'reported' && assignedTester.materialVersion !== task.materialVersion;
    // Another project may finish its initial implementation after this project's first review.
    const newDependencyWork = previous && !repairs.size && task.runs.slice(task.runs.indexOf(previous) + 1).some(
      run => run.planVersion === task.approvedVersion && run.role === 'developer' && run.status === 'reported' && run.report?.verdict === 'pass'
    );
    const reason = lastCheck?.materialVersion === task.materialVersion && !staleSlot && !newDependencyWork
      ? 'Проверка уже назначена или принята. Используй её результат. ' + (repairs.size ? handoff : 'При блокирующих замечаниях собери их для общего исправления.')
      : undefined;
    return { instruction: previous ? focusedTest : initialTest, reason };
  }
  if (!previous) return { instruction: '', reason: undefined };
  if (repairs.has(projectId) || rechecks.size) return { instruction: '', reason: handoff };
  return { instruction: 'Исправь одним пакетом все относящиеся к своему проекту блокирующие замечания. Сверь исходные отчёты через awb_read и укажи результат по каждому пункту.', reason: undefined };
}

