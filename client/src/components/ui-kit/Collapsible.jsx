import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import './Collapsible.css';

/**
 * A section that opens from a header button (a "drop button"): the page shows the overview first and the
 * details sit inside, opened only when wanted.
 *
 *   <Collapsible title="History" icon={History} summary="12 events" defaultOpen={false}> ...details... </Collapsible>
 *
 * Keyboard: Enter / Space on the header. Screen readers: the header is a button with aria-expanded and
 * aria-controls; the content is a labelled region.
 * `summary` is the short text shown at the right of the header while closed (e.g. a count).
 */
export function Collapsible({ title, icon: Icon, summary, defaultOpen = false, children, className = '' }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className={['collapsible', open && 'collapsible--open', className].filter(Boolean).join(' ')}>
      <h3 className="collapsible__heading">
        <button
          type="button"
          className="collapsible__button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          id={`${id}-head`}
          onClick={() => setOpen((v) => !v)}
        >
          {Icon && <Icon size={18} aria-hidden="true" className="collapsible__icon" />}
          <span className="collapsible__title">{title}</span>
          {summary && !open && <span className="collapsible__summary">{summary}</span>}
          <ChevronDown size={18} aria-hidden="true" className="collapsible__chevron" />
        </button>
      </h3>
      {open && (
        <div id={`${id}-body`} role="region" aria-labelledby={`${id}-head`} className="collapsible__body">
          {children}
        </div>
      )}
    </section>
  );
}

export default Collapsible;
