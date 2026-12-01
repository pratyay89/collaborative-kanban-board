import type { Request, Response } from 'express';
import type { CreateTaskInput, UpdateTaskInput } from './task.schema.js';
import type { TaskService } from './task.service.js';

/**
 * HTTP handlers for tasks. Bodies and params were already validated by middleware;
 * the client id comes from the clientId middleware.
 */
export function createTaskController(service: TaskService) {
  return {
    async create(req: Request, res: Response) {
      const { task, created } = await service.create(req.body as CreateTaskInput, res.locals.clientId);
      res.status(created ? 201 : 200).json(task);
    },

    async update(req: Request<{ id: string }>, res: Response) {
      res.json(await service.update(req.params.id, req.body as UpdateTaskInput, res.locals.clientId));
    },

    async remove(req: Request<{ id: string }>, res: Response) {
      await service.remove(req.params.id, res.locals.clientId);
      res.status(204).end();
    },
  };
}
