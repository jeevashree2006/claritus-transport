import { useId } from 'react';
import './FormSection.css';

/**
 * A titled group of fields inside a long form (with a short line saying what the group is for).
 *   <FormSection title="Route" description="Where the load is picked up and delivered"> ...fields... </FormSection>
 * Screen readers announce it as a named group.
 */
export function FormSection({ title, description, children, className = '' }) {
  const id = useId();
  return (
    <section className={['form-section', className].filter(Boolean).join(' ')} role="group" aria-labelledby={`${id}-title`}>
      <header className="form-section__header">
        <h3 id={`${id}-title`} className="form-section__title">
          {title}
        </h3>
        {description && <p className="form-section__description">{description}</p>}
      </header>
      <div className="form-section__body">{children}</div>
    </section>
  );
}

export default FormSection;
