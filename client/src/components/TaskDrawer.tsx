import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { COLUMNS, PRIORITIES, type EditableFields, type Task } from '../types';
import { PRIORITY_LABEL, PriorityGlyph, relativeTime } from './bits';

type Field = keyof EditableFields;
const FIELDS: Field[] = ['title', 'status', 'priority', 'assignee', 'description'];
const FIELD_LABEL: Record<Field, string> = {
  title: 'Title',
  status: 'Status',
  priority: 'Priority',
  assignee: 'Assignee',
  description: 'Description',
};

type Props =
  | {
      mode: 'edit';
      taskId: string;
      task: Task | undefined; // undefined: deleted (possibly by someone else)
      saving: boolean;
      assignees: string[];
      onSave: (patch: Partial<EditableFields>) => void;
      onDelete: () => void;
      onClose: () => void;
    }
  | {
      mode: 'create';
      defaults: EditableFields;
      assignees: string[];
      onCreate: (fields: EditableFields) => void;
      onClose: () => void;
    };

function pick(task: Task): EditableFields {
  return {
    title: task.title,
    description: task.description,
    priority: task.priority,
    assignee: task.assignee,
    status: task.status,
  };
}

/**
 * Edits are kept as a local draft of only the fields the user touched. Fields the
 * user hasn't touched keep showing live values, so other people's changes appear
 * while the drawer is open. If someone else changes a field the user is editing,
 * the draft is kept and the field is flagged instead of being overwritten.
 */
export function TaskDrawer(props: Props) {
  const { mode, assignees, onClose } = props;
  const task = mode === 'edit' ? props.task : undefined;
  const source: EditableFields | undefined = mode === 'edit' ? (task ? pick(task) : undefined) : props.defaults;

  const [draft, setDraft] = useState<Partial<EditableFields>>({});
  // Value each field had (on the server) when the user started editing it.
  const [base, setBase] = useState<Partial<EditableFields>>({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const formId = useId();

  const value = <K extends Field>(k: K): EditableFields[K] =>
    (draft[k] as EditableFields[K] | undefined) ?? (source ? source[k] : ('' as EditableFields[K]));

  const dirty = source ? FIELDS.filter((k) => draft[k] !== undefined && draft[k] !== source[k]) : [];
  const conflicts =
    mode === 'edit' && source ? dirty.filter((k) => base[k] !== undefined && base[k] !== source[k]) : [];
  const titleError = value('title').trim() === '' ? 'Add a title' : null;

  const setField = <K extends Field>(k: K, v: EditableFields[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    if (source) setBase((b) => (k in b ? b : { ...b, [k]: source[k] }));
    setConfirmDiscard(false);
  };

  const keepTheirs = (k: Field) => {
    setDraft((d) => {
      const next = { ...d };
      delete next[k];
      return next;
    });
    setBase((b) => {
      const next = { ...b };
      delete next[k];
      return next;
    });
  };

  const requestClose = () => {
    if (dirty.length > 0 && source) setConfirmDiscard(true);
    else onClose();
  };

  useEffect(() => {
    if (mode === 'create') titleRef.current?.focus();
    else panelRef.current?.focus();
  }, [mode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!source) return;
    if (titleError) {
      setShowErrors(true);
      titleRef.current?.focus();
      return;
    }
    if (props.mode === 'create') {
      const fields = { ...source, ...draft };
      props.onCreate({ ...fields, title: fields.title.trim(), assignee: fields.assignee.trim() });
      return;
    }
    if (dirty.length === 0) return;
    const patch: Partial<EditableFields> = {};
    for (const k of dirty) (patch as Record<Field, unknown>)[k] = draft[k];
    if (patch.title !== undefined) patch.title = patch.title.trim();
    if (patch.assignee !== undefined) patch.assignee = patch.assignee.trim();
    props.onSave(patch);
    setDraft({});
    setBase({});
    setShowErrors(false);
  };

  const listId = `${formId}-assignees`;
  const heading = mode === 'create' ? 'New task' : 'Task details';

  return (
    <div className="drawer-layer">
      <div className="drawer-backdrop" onClick={requestClose} aria-hidden="true" />
      <div
        ref={panelRef}
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${formId}-heading`}
        tabIndex={-1}
      >
        <header className="drawer__head">
          <h2 id={`${formId}-heading`}>{heading}</h2>
          {mode === 'edit' && task && <span className="drawer__meta">Updated {relativeTime(task.updatedAt)}</span>}
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="Close">
            <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        {!source ? (
          <div className="drawer__gone">
            <p>This task was deleted by someone else, or the link is out of date.</p>
            <button type="button" className="btn btn--primary" onClick={onClose}>
              Back to the board
            </button>
          </div>
        ) : (
          <form
            id={formId}
            className="drawer__form"
            onSubmit={submit}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(e);
            }}
          >
            {conflicts.length > 0 && (
              <div className="notice notice--warn" role="status">
                Someone else changed {conflicts.map((k) => FIELD_LABEL[k].toLowerCase()).join(' and ')} while you were
                editing. Saving will replace their version.
              </div>
            )}

            <div className="field">
              <label htmlFor={`${formId}-title`}>Title</label>
              <input
                id={`${formId}-title`}
                ref={titleRef}
                className="field__title"
                value={value('title')}
                maxLength={200}
                aria-invalid={showErrors && !!titleError}
                onChange={(e) => setField('title', e.target.value)}
              />
              {showErrors && titleError && <p className="field__error">{titleError}</p>}
              <Conflict field="title" conflicts={conflicts} onKeepTheirs={keepTheirs} theirs={source.title} />
            </div>

            <div className="field-row">
              <div className="field">
                <label htmlFor={`${formId}-status`}>Status</label>
                <select
                  id={`${formId}-status`}
                  value={value('status')}
                  onChange={(e) => setField('status', e.target.value)}
                >
                  {COLUMNS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
                <Conflict
                  field="status"
                  conflicts={conflicts}
                  onKeepTheirs={keepTheirs}
                  theirs={COLUMNS.find((c) => c.id === source.status)?.title ?? source.status}
                />
              </div>
              <div className="field">
                <label htmlFor={`${formId}-assignee`}>Assignee</label>
                <input
                  id={`${formId}-assignee`}
                  list={listId}
                  value={value('assignee')}
                  maxLength={80}
                  placeholder="Unassigned"
                  onChange={(e) => setField('assignee', e.target.value)}
                />
                <datalist id={listId}>
                  {assignees.map((a) => (
                    <option key={a} value={a} />
                  ))}
                </datalist>
                <Conflict
                  field="assignee"
                  conflicts={conflicts}
                  onKeepTheirs={keepTheirs}
                  theirs={source.assignee || 'Unassigned'}
                />
              </div>
            </div>

            <fieldset className="field">
              <legend>Priority</legend>
              <div className="segmented">
                {PRIORITIES.map((p) => (
                  <label key={p} className="segmented__option">
                    <input
                      type="radio"
                      name={`${formId}-priority`}
                      value={p}
                      checked={value('priority') === p}
                      onChange={() => setField('priority', p)}
                    />
                    <span>
                      <PriorityGlyph priority={p} />
                      {PRIORITY_LABEL[p]}
                    </span>
                  </label>
                ))}
              </div>
              <Conflict
                field="priority"
                conflicts={conflicts}
                onKeepTheirs={keepTheirs}
                theirs={PRIORITY_LABEL[source.priority]}
              />
            </fieldset>

            <div className="field field--grow">
              <label htmlFor={`${formId}-description`}>Description</label>
              <textarea
                id={`${formId}-description`}
                value={value('description')}
                maxLength={5000}
                rows={8}
                placeholder="Add details, links or acceptance criteria"
                onChange={(e) => setField('description', e.target.value)}
              />
              <Conflict field="description" conflicts={conflicts} onKeepTheirs={keepTheirs} />
            </div>
          </form>
        )}

        {source && (
          <footer className="drawer__foot">
            {confirmDiscard ? (
              <div className="confirm" role="alert">
                <span>Discard unsaved changes?</span>
                <button type="button" className="btn btn--danger btn--sm" onClick={onClose}>
                  Discard
                </button>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirmDiscard(false)}>
                  Keep editing
                </button>
              </div>
            ) : (
              <>
                {props.mode === 'edit' &&
                  (confirmDelete ? (
                    <div className="confirm">
                      <button type="button" className="btn btn--danger btn--sm" onClick={props.onDelete}>
                        Delete task
                      </button>
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirmDelete(false)}>
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--ghost btn--danger-text"
                      onClick={() => setConfirmDelete(true)}
                    >
                      Delete
                    </button>
                  ))}
                <span className="drawer__spacer" />
                {props.mode === 'edit' && props.saving && dirty.length === 0 && (
                  <span className="drawer__status">Saving…</span>
                )}
                <button type="button" className="btn btn--ghost" onClick={requestClose}>
                  {props.mode === 'edit' && dirty.length === 0 ? 'Close' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  form={formId}
                  className="btn btn--primary"
                  disabled={props.mode === 'edit' && dirty.length === 0}
                >
                  {props.mode === 'create' ? 'Create task' : 'Save changes'}
                </button>
              </>
            )}
          </footer>
        )}
      </div>
    </div>
  );
}

function Conflict({
  field,
  conflicts,
  theirs,
  onKeepTheirs,
}: {
  field: Field;
  conflicts: Field[];
  theirs?: string;
  onKeepTheirs: (field: Field) => void;
}) {
  if (!conflicts.includes(field)) return null;
  return (
    <p className="field__conflict">
      {theirs === undefined ? (
        'Someone else also changed this.'
      ) : (
        <>
          Changed by someone else to <strong>{theirs}</strong>.
        </>
      )}{' '}
      <button type="button" className="link-btn" onClick={() => onKeepTheirs(field)}>
        Use their version
      </button>
    </p>
  );
}
