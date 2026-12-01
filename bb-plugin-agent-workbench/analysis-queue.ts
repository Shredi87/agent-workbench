export class EnvironmentBusyError extends Error {
  constructor(readonly blockingTaskIds: string[]) {
    super(`Ожидает освобождения окружения: ${blockingTaskIds.join(', ')}`);
    this.name = 'EnvironmentBusyError';
  }
}
