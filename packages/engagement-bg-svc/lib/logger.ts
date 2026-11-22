type LogLevel = 'silent' | 'error' | 'warn' | 'info' | 'debug';
type LogFormat = 'compact' | 'pretty' | 'json';

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  silent: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
};

const SERVICE_NAME = process.env.DD_SERVICE || 'engagement-bg-svc';

const getEnabled = (): boolean => process.env.LOG_ENABLED !== 'false';

const getLevel = (): LogLevel => {
  const raw = (process.env.LOG_LEVEL || 'info').toLowerCase();
  return raw in LEVEL_WEIGHT ? (raw as LogLevel) : 'info';
};

const getFormat = (): LogFormat => {
  const raw = (process.env.LOG_FORMAT || 'compact').toLowerCase();
  if (raw === 'pretty' || raw === 'json' || raw === 'compact') return raw;
  return 'compact';
};

const shouldLog = (level: Exclude<LogLevel, 'silent'>): boolean => {
  if (!getEnabled()) return false;
  return LEVEL_WEIGHT[level] <= LEVEL_WEIGHT[getLevel()];
};

const emit = (level: Exclude<LogLevel, 'silent'>, args: unknown[]): void => {
  if (!shouldLog(level)) return;

  const format = getFormat();
  const message = args
    .map((arg) =>
      arg instanceof Error
        ? arg.message
        : typeof arg === 'object' && arg !== null
          ? JSON.stringify(arg)
          : String(arg),
    )
    .join(' ');

  const sink =
    level === 'error'
      ? console.error
      : level === 'warn'
        ? console.warn
        : console.log;

  if (format === 'json') {
    sink(
      JSON.stringify({
        level,
        time: new Date().toISOString(),
        service: SERVICE_NAME,
        msg: message,
      }),
    );
    return;
  }

  if (format === 'pretty') {
    const time = new Date().toTimeString().slice(0, 8);
    sink(`[${time}] ${level.toUpperCase()} (${SERVICE_NAME}): ${message}`);
    return;
  }

  // compact
  sink(`${level.toUpperCase()}: ${message}`);
};

export const logger = {
  error: (...args: unknown[]) => emit('error', args),
  warn: (...args: unknown[]) => emit('warn', args),
  info: (...args: unknown[]) => emit('info', args),
  debug: (...args: unknown[]) => emit('debug', args),
};
