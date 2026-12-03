/**
 * Top transporters by booked trips in the period, as a Zoho Books style account list:
 * name and trips on the left, net payable on the right, rows split by rules.
 * items = [{ name, trips, delivered, value }] from GET /api/dashboard (at most 5).
 */
import { formatMoney } from '../utils/format';
import './TopTransporters.css';

export default function TopTransporters({ items = [] }) {
  return (
    <ol className="top-transporters">
      {items.map((t) => (
        <li key={t.name} className="top-transporters__row">
          <div className="top-transporters__main">
            <span className="top-transporters__name" title={t.name}>
              {t.name}
            </span>
            <span className="top-transporters__meta">
              {t.trips} {t.trips === 1 ? 'trip' : 'trips'} · {t.delivered} delivered
            </span>
          </div>
          <span className="top-transporters__value" title="Net payable">
            {formatMoney(t.value)}
          </span>
        </li>
      ))}
    </ol>
  );
}
