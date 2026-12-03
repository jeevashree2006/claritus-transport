/**
 * Left-hand list of settings sections shown next to the open section, with a way back to
 * "All Settings". A dot marks a section with unsaved changes.
 */
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

export default function SettingsNav({ sections, activeKey, dirtyKeys }) {
  return (
    <nav className="settings-nav" aria-label="Settings sections">
      <Link to="/settings" className="settings-nav__back">
        <ArrowLeft size={16} aria-hidden="true" />
        All Settings
      </Link>
      <ul className="settings-nav__list">
        {sections.map((section) => {
          const active = section.key === activeKey;
          return (
            <li key={section.key}>
              <Link
                to={`/settings?tab=${encodeURIComponent(section.key)}`}
                replace
                aria-current={active ? 'page' : undefined}
                className={['settings-nav__item', active && 'settings-nav__item--active'].filter(Boolean).join(' ')}
              >
                {section.title}
                {dirtyKeys.has(section.key) && <span className="settings-hub__dot" role="img" aria-label="Unsaved changes" />}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
