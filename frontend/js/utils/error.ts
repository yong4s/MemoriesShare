import { AxiosError } from 'axios';

export const extractBackendErrorMessage = (error: unknown, fallbackMessage: string): string => {
  if (!(error instanceof AxiosError)) {
    return fallbackMessage;
  }

  const payload = error.response?.data as
    | { detail?: string; message?: string }
    | Record<string, string[] | string>
    | undefined;

  if (!payload) {
    return fallbackMessage;
  }

  if ('message' in payload && typeof payload.message === 'string') {
    return payload.message;
  }
  if ('detail' in payload && typeof payload.detail === 'string') {
    return payload.detail;
  }

  const firstFieldError = Object.values(payload).find((value) => Array.isArray(value) || typeof value === 'string');
  if (Array.isArray(firstFieldError) && firstFieldError.length > 0) {
    return String(firstFieldError[0]);
  }
  if (typeof firstFieldError === 'string') {
    return firstFieldError;
  }

  return fallbackMessage;
};

/** error_code, HTTP status and retry delay of a failed API call. */
export const extractApiError = (
  error: unknown,
): { code: string | undefined; status: number | undefined; retryAfterSeconds: number | undefined } => {
  if (!(error instanceof AxiosError)) {
    return { code: undefined, status: undefined, retryAfterSeconds: undefined };
  }
  const payload = error.response?.data as { error_code?: unknown; retry_after_seconds?: unknown } | undefined;
  const headers = error.response?.headers as Record<string, unknown> | undefined;
  const retryAfter = Number(payload?.retry_after_seconds ?? headers?.['retry-after']);
  return {
    code: typeof payload?.error_code === 'string' ? payload.error_code : undefined,
    status: error.response?.status,
    retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter) : undefined,
  };
};

export const formatWait = (seconds: number | undefined): string => {
  if (!seconds) return 'a moment';
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
};
