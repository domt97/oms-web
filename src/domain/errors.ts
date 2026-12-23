export interface AppErrorInfo {
  /** Machine-readable reason of an OMS answer (`ErrorResponse.code`), e.g. AUTH_UNAVAILABLE. */
  code?: string;
  /** From the `Retry-After` header. */
  retryAfterSeconds?: number;
  /** A write whose result is not known: it may have been done. */
  outcomeUnknown?: boolean;
  /** Start of the request id, to find a 5xx in the logs. */
  requestId?: string;
}

/** A failure the UI can show. Adapters translate transport errors into this. */
export class AppError extends Error {
  readonly status: number;
  readonly details: string[];
  readonly code?: string;
  readonly retryAfterSeconds?: number;
  readonly outcomeUnknown: boolean;
  readonly requestId?: string;

  constructor(status: number, message: string, details: string[] = [], info: AppErrorInfo = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.details = details;
    this.code = info.code;
    this.retryAfterSeconds = info.retryAfterSeconds;
    this.outcomeUnknown = info.outcomeUnknown ?? false;
    this.requestId = info.requestId;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }

  get isUnavailable(): boolean {
    return this.status === 0 || this.status >= 502;
  }
}

export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  return new AppError(0, e instanceof Error ? e.message : String(e));
}
