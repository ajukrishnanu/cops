import * as winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';

const { combine, timestamp, json, errors, colorize, printf } = winston.format;

// One JSON object per line: CloudWatch Logs Insights can filter by any field.
export const jsonFormat = combine(errors({ stack: true }), timestamp(), json());

// Human-friendly output for local development.
export const consoleFormat = combine(
  errors({ stack: true }),
  colorize(),
  timestamp({ format: 'HH:mm:ss.SSS' }),
  printf((info) => {
    const { timestamp: ts, level, message, context, service, stack, ...rest } = info;
    void service;
    const ctx = typeof context === 'string' ? `[${context}] ` : '';
    const extra = Object.keys(rest).length ? ` ${JSON.stringify(rest)}` : '';
    const trace = typeof stack === 'string' ? `\n${stack}` : '';
    return `${String(ts)} ${level} ${ctx}${String(message)}${extra}${trace}`;
  }),
);

export interface WinstonSettings {
  level: string;
  json: boolean;
  toFile: boolean;
  service: string;
}

export function buildWinstonOptions(settings: WinstonSettings): winston.LoggerOptions {
  const transports: winston.transport[] = [
    new winston.transports.Console({
      format: settings.json ? jsonFormat : consoleFormat,
    }),
  ];

  // Containers log to stdout (collected by Docker / CloudWatch). Files are for local runs only:
  // the ECS task has a read-only root filesystem.
  if (settings.toFile) {
    transports.push(
      new DailyRotateFile({
        dirname: 'logs',
        filename: `${settings.service}-%DATE%.log`,
        datePattern: 'YYYY-MM-DD',
        zippedArchive: true,
        maxSize: '20m',
        maxFiles: '14d',
        format: jsonFormat,
      }),
    );
  }

  return {
    level: settings.level,
    defaultMeta: { service: settings.service },
    transports,
    exitOnError: false,
  };
}
