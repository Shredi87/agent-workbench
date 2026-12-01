import type { Task, Run, TaskTarget } from './shared';

export const taskTargets = (task: Task): TaskTarget[] => task.targets.length ? task.targets : [{ projectId: task.projectId, environmentId: task.environmentId, iteration: task.iteration }];
export const approvedExclusions = (task: Task) => {
  const plan = task.plans.at(-1);
  return task.mode !== 'fast' && plan?.approvedAt && plan.version === task.approvedVersion ? plan.excludedProjects ?? [] : [];
};
export const requiredTargets = (task: Task) => taskTargets(task).filter(target => !approvedExclusions(task).some(item => item.projectId === target.projectId));
export const validatePlanExclusions = (task:Task, items:{projectId:string;reason:string}[]) => {
  const targets=taskTargets(task);
  if(new Set(items.map(item=>item.projectId)).size!==items.length || items.some(item=>!targets.some(target=>target.projectId===item.projectId))) throw new Error('Исключения должны относиться к выбранным проектам без повторов.');
  if(items.length>=targets.length)throw new Error('Нельзя исключить все проекты: для отмены всей задачи используйте остановку или архив.');
};
export const runProject = (task: Task, run: Run) => run.projectId || task.projectId;
export const currentWorkers = (task: Task, projectId: string): Run[] => {
  const target = taskTargets(task).find(item => item.projectId === projectId);
  if (!target || !task.approvedVersion) return [];
  const latest = new Map<string, Run>();
  for (const run of task.runs) {
    if (run.role !== 'lead' && runProject(task, run) === projectId && run.planVersion === task.approvedVersion && run.iteration === target.iteration) latest.set(`${run.role}:${run.slot}`, run);
  }
  return [...latest.values()];
};
export const projectReadiness = (task: Task, projectId: string) => {
  const workers = currentWorkers(task, projectId);
  const developers = workers.filter(run => run.role === 'developer');
  const testers = workers.filter(run => run.role === 'tester');
  const passed = (run: Run) => run.status === 'reported' && run.report?.verdict === 'pass';
  const developmentReady = developers.length > 0 && developers.every(passed);
  const complete = developmentReady && testers.length > 0 && testers.every(run => passed(run) && run.materialVersion === task.materialVersion);
  return { developmentReady, complete };
};
export function deriveProgress(task: Task, projectId: string): string {
  if(task.mode==='fast'){
    if(task.stage==='done')return task.manualCompletion?'Закрыто пользователем':'Готово';
    if(task.fastQueue)return task.fastQueue.kind==='lead'?'Ожидает ревью':task.fastQueue.kind==='tester'?'Ожидает проверки':'Ожидает разработчика';
    if(task.stage==='blocked')return 'Остановлено';
    if(task.stage==='development')return 'Быстрая разработка';
    if(task.stage==='testing')return 'Проверка по запросу';
    if(task.stage==='review')return 'Пассивное ревью';
    return 'В очереди';
  }
  const exclusion = approvedExclusions(task).find(item => item.projectId === projectId);
  if (exclusion) return `Исключён из плана v${task.approvedVersion}: ${exclusion.reason}`;
  if (task.stage === 'done') return task.manualCompletion ? 'Закрыто пользователем' : 'Готово';
  if (task.stage === 'backlog') return task.analysisQueue ? 'Ожидает запуска анализа' : 'В очереди';
  if (task.stage === 'blocked') return 'Остановлено';
  if (task.stage === 'analysis') return 'Анализ тимлида';
  if (!task.approvedVersion || task.stage === 'approval') return 'Ожидает согласования';
  const workers = currentWorkers(task, projectId);
  const running = (run: Run) => ['starting', 'running', 'finishing', 'waiting'].includes(run.status);
  if (workers.some(run => run.role === 'developer' && running(run))) return 'Разработка';
  if (workers.some(run => run.role === 'tester' && running(run))) return 'Проверка';
  if (workers.some(run => run.report && run.report.verdict !== 'pass')) return 'Нужны исправления';
  const readiness = projectReadiness(task, projectId);
  if (readiness.complete) return 'Проверен · ожидает общего ревью';
  if (readiness.developmentReady) return 'Ожидает проверки';
  return 'Ожидает разработки';
}
