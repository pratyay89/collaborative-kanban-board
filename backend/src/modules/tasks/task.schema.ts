import { z } from 'zod';
import { LIMITS, PRIORITIES, STATUSES } from './task.constants.js';

const title = z
  .string()
  .trim()
  .min(1, 'Title is required')
  .max(LIMITS.title, `Title must be ${LIMITS.title} characters or fewer`);
const description = z
  .string()
  .max(LIMITS.description, `Description must be ${LIMITS.description} characters or fewer`);
const assignee = z
  .string()
  .trim()
  .max(LIMITS.assignee, `Assignee must be ${LIMITS.assignee} characters or fewer`);
const position = z.number().refine(Number.isFinite, 'Position must be a finite number');

/** POST /api/tasks. `id` is optional: clients may generate it so retries are idempotent. */
export const createTaskSchema = z.object({
  id: z.uuid('id must be a UUID').optional(),
  title,
  description: description.default(''),
  priority: z.enum(PRIORITIES).default('medium'),
  assignee: assignee.default(''),
  status: z.enum(STATUSES).default('backlog'),
  position: position.optional(),
});

/** PATCH /api/tasks/:id. Any non-empty subset of the editable fields. */
export const updateTaskSchema = z
  .object({
    title: title.optional(),
    description: description.optional(),
    priority: z.enum(PRIORITIES).optional(),
    assignee: assignee.optional(),
    status: z.enum(STATUSES).optional(),
    position: position.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field to update');

/** Route params with a task id. */
export const taskIdParamsSchema = z.object({ id: z.uuid() });

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
