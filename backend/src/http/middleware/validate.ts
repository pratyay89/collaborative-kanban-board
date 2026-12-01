import type { RequestHandler } from 'express';
import type { z } from 'zod';
import { HttpError } from '../../utils/http-error.js';

function issuesOf(error: z.ZodError) {
  return error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}

/** Validates req.body and replaces it with the parsed value (trimmed strings, defaults applied). */
export function validateBody(schema: z.ZodType): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) {
      const issues = issuesOf(result.error);
      throw HttpError.badRequest(issues[0]?.message ?? 'Invalid request body', issues);
    }
    req.body = result.data;
    next();
  };
}

/** Validates route params. `onError` picks the error to throw (400 by default). */
export function validateParams(schema: z.ZodType, onError?: (issues: ReturnType<typeof issuesOf>) => HttpError): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.params);
    if (!result.success) {
      const issues = issuesOf(result.error);
      throw onError ? onError(issues) : HttpError.badRequest(issues[0]?.message ?? 'Invalid parameters', issues);
    }
    next();
  };
}
