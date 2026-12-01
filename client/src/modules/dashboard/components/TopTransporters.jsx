/**
 * Top transporters by booked trips in the period.
 * items = [{ name, trips, delivered, value }] from GET /api/dashboard (at most 5).
 */
import { formatMoney, formatMoneyShort } from '../utils/format';
import './TopTransporters.css';

export default function TopTransporters({ items = [] }) {
  const max = Math.max(...items.map((t) => t.trips), 1);

  return (
    <ol className="top-transporters">
      {items.map((t, index) => (
        <li key={t.name} className="top-transporters__row">
          <span
            className={`top-transporters__rank${index === 0 ? ' top-transporters__rank--first' : ''}`}
            aria-hidden="true"
          >
            {index + 1}
          </span>
          <div className="top-transporters__main">
            <div className="top-transporters__line">
              <span className="top-transporters__name" title={t.name}>
                {t.name}
              </span>
              <span className="top-transporters__value" title={`Net payable ${formatMoney(t.value)}`}>
                {formatMoneyShort(t.value)}
              </span>
            </div>
            <span className="top-transporters__track" aria-hidden="true">
              <span className="top-transporters__fill" style={{ width: `${(t.trips / max) * 100}%` }}>
                <span
                  className="top-transporters__fill-done"
                  style={{ width: `${t.trips ? (t.delivered / t.trips) * 100 : 0}%` }}
                />
              </span>
            </span>
            <span className="top-transporters__meta">
              {t.trips} {t.trips === 1 ? 'trip' : 'trips'} · {t.delivered} delivered
            </span>
          </div>
        </li>
      ))}
    </ol>
  );
}
