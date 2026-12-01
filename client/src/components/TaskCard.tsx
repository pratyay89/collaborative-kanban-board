import { memo } from 'react';
import type { Task } from '../types';
import { Avatar, Highlight, PriorityGlyph } from './bits';

type Props = {
  task: Task;
  query: string;
  saving: boolean;
  flashing: boolean;
  dragging: boolean;
};

export const TaskCard = memo(function TaskCard({ task, query, saving, flashing, dragging }: Props) {
  const classes = ['card', `card--${task.priority}`];
  if (dragging) classes.push('is-dragging');
  if (flashing) classes.push('is-remote');
  if (saving) classes.push('is-saving');
  const firstLine = task.description.split('\n').find((l) => l.trim()) ?? '';
  return (
    <article className={classes.join(' ')} aria-busy={saving || undefined}>
      <h3 className="card__title">
        <Highlight text={task.title} query={query} />
      </h3>
      {firstLine && <p className="card__desc">{firstLine}</p>}
      <div className="card__meta">
        <PriorityGlyph priority={task.priority} />
        <span className="card__assignee">{task.assignee || 'Unassigned'}</span>
        <Avatar name={task.assignee} />
      </div>
      {flashing && <span className="card__badge">Updated by someone else</span>}
      {saving && <span className="card__saving" aria-label="Saving" />}
    </article>
  );
});
