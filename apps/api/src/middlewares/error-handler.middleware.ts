import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { AppError } from '../services/errors.js';

export function errorHandler(
  error: FastifyError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  if (error instanceof AppError) {
    void reply.code(error.statusCode).send({
      error: {
        code: error.code,
        message: error.message,
      },
    });
    return;
  }

  if (error instanceof ZodError) {
    const message = error.issues
      .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
      .join('; ');
    void reply.code(400).send({
      error: {
        code: 'VALIDATION_ERROR',
        message,
      },
    });
    return;
  }

  const fastifyError = error as FastifyError;
  if (fastifyError.statusCode === 429) {
    void reply.code(429).send({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests. Please slow down.',
      },
    });
    return;
  }

  if (
    typeof fastifyError.statusCode === 'number' &&
    fastifyError.statusCode >= 400 &&
    fastifyError.statusCode < 500
  ) {
    void reply.code(fastifyError.statusCode).send({
      error: {
        code: fastifyError.code || 'BAD_REQUEST',
        message: fastifyError.message,
      },
    });
    return;
  }

  request.log.error({ err: error }, 'Unhandled server error');
  void reply.code(500).send({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred',
    },
  });
}
