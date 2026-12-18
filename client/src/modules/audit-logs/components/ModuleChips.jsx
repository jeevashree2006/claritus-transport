/** Quick module filter above the table: All, Requirements, Transporters, Sign-in, Settings... */
import { moduleIcon, moduleLabel } from '../utils/auditFormat';
import { Layers } from 'lucide-react';

export default function ModuleChips({ modules, active, onPick }) {
  if (!modules.length) return null;
  const chip = (value, label, Icon) => (
    <button
      key={value || 'all'}
      type="button"
      className={`audit-chip${(active || '') === value ? ' audit-chip--active' : ''}`}
      aria-pressed={(active || '') === value}
      onClick={() => onPick(value)}
    >
      <Icon size={14} aria-hidden="true" />
      {label}
    </button>
  );
  return (
    <div className="audit-chips" role="group" aria-label="Filter by module">
      {chip('', 'All', Layers)}
      {modules.map((m) => chip(m, moduleLabel(m), moduleIcon(m)))}
    </div>
  );
}
