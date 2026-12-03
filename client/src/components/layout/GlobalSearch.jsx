/**
 * Top-bar search: finds requirements (number, sales order, route, material, vehicle, transporter) and
 * transporters (name, code, city, contact, phone) and opens the one you pick.
 * Lists are loaded once on first use and refreshed after a minute; only pages the
 * signed-in user can open are searched.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClipboardList, Search, Truck } from 'lucide-react';
import { MENU } from '../../config/menu';
import { useAuth } from '../../context/AuthContext';
import { requirementsService } from '../../modules/requirements/services/requirementsService';
import { transportersService } from '../../modules/transporters/services/transportersService';

const MAX_PER_GROUP = 6;
const REFRESH_MS = 60_000;

const canOpen = (role, key) => MENU.some((m) => m.key === key && (!m.roles || m.roles.includes(role)));
const norm = (v) => String(v ?? '').toLowerCase();
const digits = (v) => String(v ?? '').replace(/\D/g, '');

function matches(fields, phones, q, qDigits) {
  if (fields.some((f) => norm(f).includes(q))) return true;
  return qDigits.length >= 3 && phones.some((p) => digits(p).includes(qDigits));
}

export default function GlobalSearch() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [data, setData] = useState({ requirements: [], transporters: [] });
  const [status, setStatus] = useState('idle'); // idle | loading | ready | error
  const [mobileOpen, setMobileOpen] = useState(false);
  const loadedAt = useRef(0);
  const boxRef = useRef(null);
  const inputRef = useRef(null);

  const allowReq = canOpen(user?.role, 'requirements');
  const allowTr = canOpen(user?.role, 'transporters');

  const load = async () => {
    if (Date.now() - loadedAt.current < REFRESH_MS || status === 'loading') return;
    setStatus('loading');
    const [req, tr] = await Promise.allSettled([
      allowReq ? requirementsService.list('all') : Promise.resolve({ items: [] }),
      allowTr ? transportersService.list({ status: 'all' }) : Promise.resolve({ items: [] }),
    ]);
    const ok = req.status === 'fulfilled' || tr.status === 'fulfilled';
    setData({
      requirements: req.status === 'fulfilled' ? req.value?.items || [] : [],
      transporters: tr.status === 'fulfilled' ? tr.value?.items || [] : [],
    });
    setStatus(ok ? 'ready' : 'error');
    if (ok) loadedAt.current = Date.now();
  };

  const results = useMemo(() => {
    const q = norm(query.trim());
    if (!q) return [];
    const qDigits = digits(q);
    const reqs = data.requirements
      .filter((r) =>
        matches(
          [
            r.requirementNo,
            r.salesOrderRef,
            r.from?.name,
            r.to?.name,
            `${r.from?.name} ${r.to?.name}`,
            r.material,
            r.vehicleNo, // null until booked
            r.transporterName, // null until a rate is approved
          ],
          [],
          q,
          qDigits
        )
      )
      .slice(0, MAX_PER_GROUP)
      .map((r) => ({
        key: `r-${r.id}`,
        type: 'requirement',
        title: r.requirementNo,
        sub: [
          `${r.from?.name} → ${r.to?.name}`,
          r.material,
          r.salesOrderRef && `SO ${r.salesOrderRef}`,
          r.transporterName,
          r.vehicleNo,
        ]
          .filter(Boolean)
          .join(' · '),
        to: `/requirements?id=${encodeURIComponent(r.requirementNo)}`,
      }));
    const trs = data.transporters
      .filter((t) => matches([t.name, t.code, t.city, t.contactPerson], [t.mobile, t.whatsapp], q, qDigits))
      .slice(0, MAX_PER_GROUP)
      .map((t) => ({
        key: `t-${t.id}`,
        type: 'transporter',
        title: t.name,
        sub: [t.code, t.city, t.contactPerson].filter(Boolean).join(' · '),
        to: `/transporters?id=${encodeURIComponent(t.code)}`,
      }));
    return [...reqs, ...trs];
  }, [query, data]);

  useEffect(() => setActive(0), [query]);

  // Close when clicking outside the search box.
  useEffect(() => {
    const onDown = (e) => {
      if (e.target.closest?.('.topbar__search-toggle')) return; // the phone toggle handles itself
      if (boxRef.current && !boxRef.current.contains(e.target)) {
        setOpen(false);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const go = (item) => {
    if (!item) return;
    navigate(item.to);
    setOpen(false);
    setMobileOpen(false);
    setQuery('');
  };

  const showPanel = open && query.trim().length > 0;

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // Only open what the user can see in the open results panel.
      if (showPanel) go(results[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setMobileOpen(false);
    }
  };

  if (!allowReq && !allowTr) return null;

  const groups
 = [
    { type: 'requirement', label: 'Requirements', icon: ClipboardList },
    { type: 'transporter', label: 'Transporters', icon: Truck },
  ];

  return (
    <>
    {/* Phones: the box is hidden behind this icon and opens as a full-width bar. */}
    <button
      type="button"
      className="topbar__search-toggle"
      aria-label="Search"
      aria-expanded={mobileOpen}
      onClick={() => {
        setMobileOpen((v) => !v);
        setTimeout(() => inputRef.current?.focus(), 0);
      }}
    >
      <Search size={20} aria-hidden="true" />
    </button>
    <div className={`topbar__search${mobileOpen ? ' is-open' : ''}`} role="search" ref={boxRef}>
      <Search size={16} aria-hidden="true" className="topbar__search-icon" />
      <input
        ref={inputRef}
        type="search"
        className="topbar__search-input"
        placeholder="Search requirements, trips, transporters"
        aria-label="Search"
        role="combobox"
        aria-expanded={showPanel}
        aria-controls="global-search-results"
        aria-autocomplete="list"
        aria-activedescendant={showPanel && results[active] ? `gs-${results[active].key}` : undefined}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          load();
        }}
        onFocus={() => {
          load();
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
      />

      {showPanel && (
        <div className="topbar__search-panel" id="global-search-results" role="listbox" aria-label="Search results">
          {status === 'loading' && results.length === 0 && <div className="topbar__search-empty">Searching…</div>}
          {status === 'error' && <div className="topbar__search-empty">Search isn’t available right now. Try again.</div>}
          {status === 'ready' && results.length === 0 && (
            <div className="topbar__search-empty">No requirements or transporters match “{query.trim()}”.</div>
          )}
          {groups.map(({ type, label, icon: Icon }) => {
            const items = results.filter((r) => r.type === type);
            if (!items.length) return null;
            return (
              <div key={type} className="topbar__search-group" role="group" aria-label={label}>
                <div className="topbar__search-group-label">{label}</div>
                {items.map((item) => {
                  const index = results.indexOf(item);
                  return (
                    <div
                      key={item.key}
                      id={`gs-${item.key}`}
                      role="option"
                      aria-selected={index === active}
                      className={`topbar__search-item${index === active ? ' is-active' : ''}`}
                      onMouseEnter={() => setActive(index)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        go(item);
                      }}
                    >
                      <Icon size={16} aria-hidden="true" className="topbar__search-item-icon" />
                      <span className="topbar__search-item-text">
                        <span className="topbar__search-item-title">{item.title}</span>
                        <span className="topbar__search-item-sub">{item.sub}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
    </>
  );
}
