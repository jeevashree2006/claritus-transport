import './PageHeader.css';

/**
 * Page title row: title + subtitle on the left, actions on the right, and a dashed "road" with a small truck under it
 * (the transport theme, kept light).
 *   <PageHeader title="Transporters" subtitle="..." actions={<Button>Add</Button>} />
 */
export function PageHeader({ title, subtitle, actions, className = '' }) {
  return (
    <header className={['page-header', className].filter(Boolean).join(' ')}>
      <div className="page-header__text">
        <h1 className="page-header__title">{title}</h1>
        {subtitle && <p className="page-header__subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
      <span className="page-header__road" aria-hidden="true">
        <span className="page-header__truck truck-icon" />
      </span>
    </header>
  );
}

export default PageHeader;
