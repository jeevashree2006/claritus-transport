/**
 * Dashboard figure card: icon tile, share pill, big number with its unit, filled trend chart
 * and a share meter.
 * (The UI-kit StatCard expects a period-over-period trend, which the API does not give.)
 *
 *   <KpiCard label="Delivered" value={5} unit="trips" icon={CircleCheckBig} tone="success"
 *            series={[0, 2, 0, 3]} meter={62} meterLabel="of trips" caption="62% of 8 trips" />
 */
import { Sparkline } from '../../../components/ui-kit';
import './KpiCard.css';

export default function KpiCard({ label, value, unit, icon: Icon, tone = 'primary', series, meter, meterLabel, caption }) {
  const hasSeries = Array.isArray(series) && series.length > 1;
  const pct = meter == null ? null : Math.min(Math.max(Math.round(meter), 0), 100);

  return (
    <article className={`kpi-card kpi-card--${tone}`}>
      <div className="kpi-card__head">
        {Icon && (
          <span className="kpi-card__icon" aria-hidden="true">
            <Icon size={20} strokeWidth={2.2} />
          </span>
        )}
        <h3 className="kpi-card__label">{label}</h3>
      </div>

      <div className="kpi-card__body">
        <p className="kpi-card__value">
          {value}
          {unit && <span className="kpi-card__unit">{unit}</span>}
        </p>
        {hasSeries && <Sparkline data={series} width={112} height={44} strokeWidth={2.5} className="kpi-card__spark" />}
      </div>

      {pct != null && (
        <div className="kpi-card__meter-row">
          <span
            className="kpi-card__meter"
            role="meter"
            aria-label={meterLabel ? `${label}: ${pct}% ${meterLabel}` : `${label} share`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <span className="kpi-card__meter-fill" style={{ width: `${pct}%` }} />
          </span>
          <span className="kpi-card__pill" title={meterLabel ? `${pct}% ${meterLabel}` : undefined}>
            {pct}%
          </span>
        </div>
      )}
      {caption && <p className="kpi-card__caption">{caption}</p>}
    </article>
  );
}
