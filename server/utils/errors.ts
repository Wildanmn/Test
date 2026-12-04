import crypto from 'crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { ApiErrorCode, ApiErrorEnvelope } from '../types.ts';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      user?: import('../types.ts').AuthenticatedUser;
    }
  }
}

export class AppError extends Error {
  statusCode: number;
  code: ApiErrorCode;
  details?: unknown;

  constructor(statusCode: number, code: ApiErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingId = req.header('x-request-id');
  const reqId =
    incomingId && /^[a-zA-Z0-9_-]{8,64}$/.test(incomingId)
      ? incomingId
      : `req_${crypto.randomUUID()}`;
  req.requestId = reqId;
  res.setHeader('X-Request-Id', reqId);
  next();
}

export function buildErrorEnvelope(
  code: ApiErrorCode,
  message: string,
  requestId: string,
  details?: unknown
): ApiErrorEnvelope {
  return {
    ok: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
      requestId,
    },
    timestamp: new Date().toISOString(),
  };
}

export function sendError(res: Response, err: unknown, requestId = 'req_unknown'): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json(buildErrorEnvelope(err.code, err.message, requestId, err.details));
    return;
  }

  const isJsonSyntaxError =
    err instanceof SyntaxError &&
    typeof (err as unknown as Record<string, unknown>).status === 'number' &&
    (err as unknown as Record<string, unknown>).status === 400;

  if (isJsonSyntaxError) {
    res
      .status(400)
      .json(buildErrorEnvelope('VALIDATION_ERROR', 'Payload JSON tidak valid.', requestId));
    return;
  }

  const message =
    process.env.NODE_ENV === 'production'
      ? 'Terjadi kesalahan internal server.'
      : err instanceof Error
      ? err.message
      : 'Terjadi kesalahan internal server.';

  console.error(`[API Error][${requestId}]`, err);
  res.status(500).json(buildErrorEnvelope('INTERNAL_ERROR', message, requestId));
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function errorHandlerMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (res.headersSent) return;
  sendError(res, err, req.requestId || 'req_unknown');
}
