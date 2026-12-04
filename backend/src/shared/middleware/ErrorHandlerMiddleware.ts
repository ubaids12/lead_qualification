import { Prisma } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors/AppError';

export interface ErrorResponseBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export class ErrorHandlerMiddleware {
  public handle = (
    err: unknown,
    req: Request,
    res: Response<ErrorResponseBody>,
    _next: NextFunction,
  ): void => {
    if (err instanceof AppError) {
      console.warn(
        `[ErrorHandler] ${req.method} ${req.originalUrl} -> ${err.statusCode} ${err.code}: ${err.message}`,
      );
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
      });
      return;
    }

    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      console.warn(
        `[ErrorHandler] ${req.method} ${req.originalUrl} -> Prisma ${err.code}: ${err.message}`,
      );
      if (err.code === 'P2002') {
        res.status(409).json({
          error: {
            code: 'CONFLICT',
            message: 'A record with the same unique identifier already exists.',
          },
        });
        return;
      }

      if (err.code === 'P2025') {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'The requested record was not found.',
          },
        });
        return;
      }

      if (err.code === 'P2003') {
        res.status(400).json({
          error: {
            code: 'INVALID_REFERENCE',
            message: 'Referenced record does not exist.',
          },
        });
        return;
      }
    }

    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({
        error: {
          code: 'INVALID_JSON',
          message: 'Malformed JSON request body.',
        },
      });
      return;
    }

    const safeError =
      err instanceof Error
        ? { name: err.name, message: err.message, stack: err.stack }
        : { message: String(err) };
    console.error('[UnhandledError]', safeError);
    res.status(500).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred.',
      },
    });
  };
}
