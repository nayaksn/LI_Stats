export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogRecord {
  level: LogLevel;
  message: string;
  timestamp: string;
  event?: string;
  [key: string]: unknown;
}

export class Logger {
  constructor(private readonly minimumLevel: LogLevel = "info") {}

  debug(message: string, fields: Record<string, unknown> = {}): void {
    this.write("debug", message, fields);
  }

  info(message: string, fields: Record<string, unknown> = {}): void {
    this.write("info", message, fields);
  }

  warn(message: string, fields: Record<string, unknown> = {}): void {
    this.write("warn", message, fields);
  }

  error(message: string, fields: Record<string, unknown> = {}): void {
    this.write("error", message, fields);
  }

  private write(level: LogLevel, message: string, fields: Record<string, unknown>): void {
    if (!this.shouldWrite(level)) {
      return;
    }

    const record: LogRecord = {
      level,
      message,
      timestamp: new Date().toISOString(),
      ...fields,
    };

    const line = JSON.stringify(record);
    if (level === "error" || level === "warn") {
      console.error(line);
      return;
    }
    console.log(line);
  }

  private shouldWrite(level: LogLevel): boolean {
    const rank: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
    return rank[level] >= rank[this.minimumLevel];
  }
}

export const logger = new Logger((process.env.LOG_LEVEL as LogLevel | undefined) ?? "info");
