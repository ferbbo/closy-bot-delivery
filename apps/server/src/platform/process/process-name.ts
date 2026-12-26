/** The two processes that start from the same image. */
export type ProcessName = 'api' | 'worker';

/** Injection token with the name of the running process. */
export const PROCESS_NAME = Symbol('PROCESS_NAME');
