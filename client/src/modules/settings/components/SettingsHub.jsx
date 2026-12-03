/**
 * "All Settings" landing page: a search box and panels of category cards, each a list of links.
 * Links to a settings section open its editor; other links open that page of the app.
 * The search matches link names, keywords and - for settings sections - every setting's label,
 * so typing "time zone" finds General.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Search, SlidersHorizontal, X } from 'lucide-react';
import { SETTINGS_HUB } from '../config/settingsHub';

const normalize = (text) => String(text || '').toLowerCase();

/** Resolves the hub config against the server sections: [{ ...panel, cards: [{ ...card, links: [...] }] }] */
function buildPanels(sections) {
  const byKey = new Map(sections.map((s) => [s.key, s]));
  return SETTINGS_HUB.map((panel) => ({
    ...panel,
    cards: panel.cards
      .map((card) => ({
        ...card,
        links: card.links
          .map((link) => {
            if (!link.section) return { ...link, key: link.path, haystack: normalize(`${link.label} ${link.keywords}`) };
            const section = byKey.get(link.section);
            if (!section) return null;
            return {
              key: `section:${section.key}`,
              label: section.title,
              to: `/settings?tab=${encodeURIComponent(section.key)}`,
              sectionKey: section.key,
              haystack: normalize(
                [section.title, section.description, ...section.settings.map((s) => `${s.label} ${s.help || ''}`)].join(' '),
              ),
            };
          })
          .filter(Boolean),
      }))
      .filter((card) => card.links.length > 0),
  })).filter((panel) => panel.cards.length > 0);
}

/** Server sections no hub card mentions still get a card, so nothing is unreachable. */
function otherSectionsCard(sections) {
  const listed = new Set(SETTINGS_HUB.flatMap((p) => p.cards.flatMap((c) => c.links.map((l) => l.section).filter(Boolean))));
  const rest = sections.filter((s) => !listed.has(s.key));
  if (rest.length === 0) return null;
  return {
    key: 'other',
    title: 'More settings',
    icon: SlidersHorizontal,
    tone: 'neutral',
    links: rest.map((s) => ({
      key: `section:${s.key}`,
      label: s.title,
      to: `/settings?tab=${encodeURIComponent(s.key)}`,
      sectionKey: s.key,
      haystack: normalize([s.title, s.description, ...s.settings.map((x) => x.label)].join(' ')),
    })),
  };
}

export default function SettingsHub({ sections, dirtyKeys, orgName }) {
  const [query, setQuery] = useState('');

  const panels = useMemo(() => {
    const built = buildPanels(sections);
    const other = otherSectionsCard(sections);
    if (other) built[0] = { ...built[0], cards: [...built[0].cards, other] };
    return built;
  }, [sections]);

  const q = normalize(query.trim());
  const visible = q
    ? panels
        .map((p) => ({
          ...p,
          cards: p.cards
            .map((c) => ({ ...c, links: c.links.filter((l) => l.haystack.includes(q) || normalize(c.title).includes(q)) }))
            .filter((c) => c.links.length > 0),
        }))
        .filter((p) => p.cards.length > 0)
    : panels;

  return (
    <div className="settings-hub">
      <header className="settings-hub__top">
        <div className="settings-hub__heading">
          <span className="settings-hub__badge" aria-hidden="true">
            <SlidersHorizontal size={22} />
          </span>
          <div>
            <h1 className="settings-hub__title">All Settings</h1>
            {orgName && <p className="settings-hub__org">{orgName}</p>}
          </div>
        </div>

        <div className="settings-hub__search">
          <Search size={16} aria-hidden="true" className="settings-hub__search-icon" />
          <input
            type="search"
            className="settings-hub__search-input"
            placeholder="Search settings"
            aria-label="Search settings"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="settings-hub__search-clear" aria-label="Clear search" onClick={() => setQuery('')}>
              <X size={14} />
            </button>
          )}
        </div>
      </header>

      {visible.length === 0 && (
        <p className="settings-hub__empty">
          Nothing matches “{query.trim()}”. Try a different word, such as <em>time zone</em> or <em>WhatsApp</em>.
        </p>
      )}

      {visible.map((panel) => (
        <section key={panel.key} className="settings-hub__panel" aria-labelledby={`hub-${panel.key}`}>
          <h2 id={`hub-${panel.key}`} className="settings-hub__panel-title">
            {panel.title}
          </h2>
          <div className="settings-hub__grid">
            {panel.cards.map((card) => {
              const Icon = card.icon;
              return (
                <div key={card.key} className={`settings-hub__card settings-hub__card--${card.tone}`}>
                  <h3 className="settings-hub__card-title">
                    <Icon size={18} aria-hidden="true" className="settings-hub__card-icon" />
                    {card.title}
                  </h3>
                  <ul className="settings-hub__links">
                    {card.links.map((link) => (
                      <li key={link.key}>
                        <Link to={link.to || link.path} className="settings-hub__link">
                          <span>{link.label}</span>
                          {link.sectionKey && dirtyKeys.has(link.sectionKey) && (
                            <span className="settings-hub__dot" role="img" aria-label="Unsaved changes" />
                          )}
                          <ChevronRight size={16} aria-hidden="true" className="settings-hub__chevron" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
