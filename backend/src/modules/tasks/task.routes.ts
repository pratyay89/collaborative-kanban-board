import { Router } from 'express';
import { validateBody, validateParams } from '../../http/middleware/validate.js';
import { HttpError } from '../../utils/http-error.js';
import { createTaskController } from './task.controller.js';
import { createTaskSchema, taskIdParamsSchema, updateTaskSchema } from './task.schema.js';
import { TASK_GONE, type TaskService } from './task.service.js';

/** POST /tasks, PATCH /tasks/:id, DELETE /tasks/:id */
export function createTaskRouter(service: TaskService): Router {
  const controller = createTaskController(service);
  // A malformed id can't exist, so it's reported like a deleted task.
  const taskId = validateParams(taskIdParamsSchema, () => HttpError.notFound(TASK_GONE));

  const router = Router();
  router.post('/tasks', validateBody(createTaskSchema), controller.create);
  router.patch('/tasks/:id', taskId, validateBody(updateTaskSchema), controller.update);
  router.delete('/tasks/:id', taskId, controller.remove);
  return router;
}
