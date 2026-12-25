import { ChevronRight } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

/** Kept while the page is open, so a closed section stays closed when another object is selected. */
const closed = new Set<string>();

interface Props {
  /** Sections with the same id open and close together. */
  readonly id: string;
  readonly title: string;
  /** Between the arrow and the title. */
  readonly lead?: ReactNode;
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
}

/** Fields under a heading that folds them away. */
export function Section({ id, title, lead, actions, children }: Props) {
  const [open, setOpen] = useState(!closed.has(id));
  const body = useId();
  const toggle = () => {
    if (open) closed.add(id);
    else closed.delete(id);
    setOpen(!open);
  };
  return (
    <section className="section">
      <header>
        <button type="button" className={`twisty ${open ? 'open' : ''}`} tabIndex={-1} aria-hidden onClick={toggle}><ChevronRight size={14} /></button>
        {lead}
        <h3><button type="button" className="section-toggle" aria-expanded={open} aria-controls={body} onClick={toggle}>{title}</button></h3>
        {actions}
      </header>
      <div id={body} className="section-body" hidden={!open}>{children}</div>
    </section>
  );
}
