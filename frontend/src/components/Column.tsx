import { Draggable, Droppable } from '@hello-pangea/dnd';
import { memo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { Task } from '../types';
import { TaskCard } from './TaskCard';

type Props = {
  id: string;
  title: string;
  tasks: Task[];
  total: number;
  filtered: boolean;
  query: string;
  pendingIds: ReadonlySet<string>;
  flashing: ReadonlySet<string>;
  onOpen: (id: string) => void;
  onQuickAdd: (status: string, title: string) => void;
};

export const Column = memo(function Column({
  id,
  title,
  tasks,
  total,
  filtered,
  query,
  pendingIds,
  flashing,
  onOpen,
  onQuickAdd,
}: Props) {
  const headingId = `column-${id}`;
  return (
    <section className={`column column--${id}`} aria-labelledby={headingId}>
      <header className="column__head">
        <h2 id={headingId}>{title}</h2>
        <span
          className="column__count"
          aria-label={filtered ? `${tasks.length} of ${total} tasks shown` : `${total} tasks`}
        >
          {filtered ? `${tasks.length}/${total}` : total}
        </span>
      </header>
      <Droppable droppableId={id}>
        {(provided, snapshot) => (
          <div className={`column__body${snapshot.isDraggingOver ? ' is-over' : ''}`}>
            <ol ref={provided.innerRef} {...provided.droppableProps} className="column__list">
              {tasks.map((task, index) => (
                <Draggable key={task.id} draggableId={task.id} index={index}>
                  {(drag, dragSnapshot) => (
                    <li
                      ref={drag.innerRef}
                      {...drag.draggableProps}
                      {...drag.dragHandleProps}
                      className="column__item"
                      data-task-id={task.id}
                      aria-label={`${task.title}. Press space to move, enter to open.`}
                      onClick={() => onOpen(task.id)}
                      onKeyDown={(e: KeyboardEvent<HTMLLIElement>) => {
                        if (e.key === 'Enter' && !e.defaultPrevented && !dragSnapshot.isDragging) onOpen(task.id);
                      }}
                    >
                      <TaskCard
                        task={task}
                        query={query}
                        saving={pendingIds.has(task.id)}
                        flashing={flashing.has(task.id)}
                        dragging={dragSnapshot.isDragging}
                      />
                    </li>
                  )}
                </Draggable>
              ))}
              {provided.placeholder}
            </ol>
            {tasks.length === 0 && !snapshot.isDraggingOver && (
              <p className="column__empty">
                {filtered && total > 0 ? 'No tasks match the filters' : 'Drop a task here'}
              </p>
            )}
          </div>
        )}
      </Droppable>
      <QuickAdd columnTitle={title} onAdd={(t) => onQuickAdd(id, t)} />
    </section>
  );
});

function QuickAdd({ columnTitle, onAdd }: { columnTitle: string; onAdd: (title: string) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  if (!open) {
    return (
      <button type="button" className="quick-add__open" onClick={() => setOpen(true)}>
        <span aria-hidden="true">+</span> Add task
      </button>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const title = value.trim();
    if (!title) return;
    onAdd(title);
    setValue('');
    inputRef.current?.focus();
  };

  return (
    <form className="quick-add" onSubmit={submit}>
      <input
        ref={inputRef}
        autoFocus
        value={value}
        maxLength={200}
        placeholder="Task title"
        aria-label={`New task title in ${columnTitle}`}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setValue('');
            setOpen(false);
          }
        }}
        onBlur={() => {
          if (!value.trim()) setOpen(false);
        }}
      />
      <div className="quick-add__actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={!value.trim()}>
          Add
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
