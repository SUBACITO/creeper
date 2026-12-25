import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { Store } from '../application/store';

interface Choice<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly style?: 'primary' | 'danger';
}

interface DialogRequest {
  readonly title: string;
  readonly message: string;
  readonly choices: readonly Choice<string>[];
  /** Shows a text field with this label. */
  readonly input?: string;
  /** What the text field starts with. */
  readonly text?: string;
  readonly resolve: (value: string | null, text: string) => void;
}

const dialogs = new Store<{ request: DialogRequest | null }>({ request: null });

function open(request: Omit<DialogRequest, 'resolve'>): Promise<{ value: string | null; text: string }> {
  dialogs.getState().request?.resolve(null, '');
  return new Promise((done) => {
    dialogs.set({ request: { ...request, resolve: (value, text) => {
      dialogs.set({ request: null });
      done({ value, text });
    } } });
  });
}

/** Resolves to the chosen value, or null when dismissed. */
export async function ask<T extends string>(title: string, message: string, choices: readonly Choice<T>[]): Promise<T | null> {
  return (await open({ title, message, choices })).value as T | null;
}

export async function askText(title: string, message: string, label: string, confirm: string, initial = ''): Promise<string | null> {
  const { value, text } = await open({ title, message, input: label, text: initial, choices: [{ value: 'ok', label: confirm, style: 'primary' }] });
  return value === null ? null : text.trim() || null;
}

export function DialogHost() {
  const { request } = useSyncExternalStore(dialogs.subscribe, dialogs.getState);
  return request && <Dialog key={request.title + request.message} request={request} />;
}

function Dialog({ request }: { request: DialogRequest }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState(request.text ?? '');
  useEffect(() => ref.current?.showModal(), []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    request.resolve(request.choices.find((c) => c.style)?.value ?? null, text);
  };
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="dialog-title" onCancel={() => request.resolve(null, '')}>
      <form onSubmit={submit}>
        <h2 id="dialog-title">{request.title}</h2>
        <p>{request.message}</p>
        {request.input && (
          <label className="dialog-input">
            {request.input}
            <input className="input" autoFocus value={text} onChange={(e) => setText(e.target.value)} />
          </label>
        )}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={() => request.resolve(null, '')}>Cancel</button>
          {request.choices.map((choice) => (
            <button
              key={choice.value}
              type="button"
              className={`button ${choice.style ?? ''}`}
              autoFocus={!request.input && choice.style === 'primary'}
              onClick={() => request.resolve(choice.value, text)}
            >
              {choice.label}
            </button>
          ))}
        </div>
      </form>
    </dialog>
  );
}
