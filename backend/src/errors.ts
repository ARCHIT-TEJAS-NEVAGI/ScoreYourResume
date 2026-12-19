export interface ErrorDetail {
  field?: string;
  message: string;
  code?: string;
  value?: unknown;
}

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: ErrorDetail[] = [],
  ) {
    super(message);
    this.name = 'AppError';
  }

  toEnvelope() {
    return {
      success: false as const,
      error: {
        code: this.code,
        message: this.message,
        details: this.details,
      },
    };
  }
}

export const Errors = {
  invalidRequest: (message: string, details: ErrorDetail[] = []) =>
    new AppError(400, 'INVALID_REQUEST', message, details),
  unauthorized: (message = 'Authentication required.') =>
    new AppError(401, 'UNAUTHORIZED', message),
  forbidden: (code: string, message: string) =>
    new AppError(403, code, message),
  notFound: (code: string, message: string) =>
    new AppError(404, code, message),
  conflict: (code: string, message: string) =>
    new AppError(409, code, message),
  payloadTooLarge: (message: string) =>
    new AppError(413, 'FILE_TOO_LARGE', message),
  unsupportedMedia: (message: string) =>
    new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', message),
  validationFailed: (code: string, message: string, details: ErrorDetail[] = []) =>
    new AppError(422, code, message, details),
  internal: (message = 'An unexpected error occurred.') =>
    new AppError(500, 'INTERNAL_ERROR', message),
  notImplemented: (code: string, message: string) =>
    new AppError(501, code, message),
};
