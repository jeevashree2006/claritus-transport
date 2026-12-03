/**
 * Dashboard figure card in the Zoho Books "Total Receivables" style:
 * title strip, a grey line of context, the big number, a share bar, then two labelled columns.
 *
 *   <KpiCard label="Delivered" value={5} unit="trips" icon={CircleCheckBig} tone="success"
 *            meter={62} meterLabel="of booked trips" caption="Reached destination"
 *            columns={[{ label: 'Of booked', value: '62%' }, { label: 'Booked', value: 8 }]} />
 */
import './KpiCard.css';

export default function KpiCard({ label, value, unit, icon: Icon, tone = 'primary', meter, meterLabel, caption, columns = [] }) {
  const pct = meter == null ? null : Math.min(Math.max(Math.round(meter), 0), 100);

  return (
    <article className={`kpi-card kpi-card--${tone}`}>
      <header className="kpi-card__head">
        <h3 className="kpi-card__label">{label}</h3>
        {Icon && (
          <span className="kpi-card__icon" aria-hidden="true">
            <Icon size={16} strokeWidth={2.2} />
          </span>
        )}
      </header>

      <div className="kpi-card__body">
        {caption && <p className="kpi-card__caption">{caption}</p>}
        <p className="kpi-card__value">
          {value}
          {unit && <span className="kpi-card__unit">{unit}</span>}
        </p>

        {pct != null && (
          <span
            className="kpi-card__meter"
            role="meter"
            aria-label={meterLabel ? `${label}: ${pct}% ${meterLabel}` : `${label} share`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            title={meterLabel ? `${pct}% ${meterLabel}` : undefined}
          >
            <span className="kpi-card__meter-fill" style={{ width: `${pct}%` }} />
          </span>
        )}

        {columns.length > 0 && (
          <dl className="kpi-card__columns">
            {columns.map((col, i) => (
              <div key={col.label} className={`kpi-card__column${i === 0 ? ' kpi-card__column--tone' : ''}`}>
                <dt>{col.label}</dt>
                <dd>{col.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </article>
  );
}
