/**
 * Paired bar chart like Zoho Books' "Income and Expense": totals with coloured keys on top,
 * then a bar pair per time slice (requirements created vs. delivered) over light grid lines.
 * activity = [{ from, requirements, delivered, ... }] from GET /api/dashboard (8 slices of the period).
 */
import './ActivityChart.css';

const SERIES = [
  { key: 'requirements', label: 'Requirements created', tone: 'info' },
  { key: 'delivered', label: 'Delivered', tone: 'success' },
];

/** Round the top of the scale up to a tidy number so the grid lines read well. */
function niceMax(value) {
  if (value <= 4) return 4;
  const rough = value / 4; // four grid steps
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((n) => n >= rough);
  return step * 4;
}

const dayOf = (from) => new Date(from).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** Month for long periods, day for weeks; for a few days, the hour (with the day where it changes). */
function sliceLabel(from, spanDays, prevFrom) {
  const d = new Date(from);
  if (spanDays > 62) return d.toLocaleDateString('en-IN', { month: 'short' });
  if (spanDays > 8) return dayOf(from);
  const newDay = !prevFrom || dayOf(prevFrom) !== dayOf(from);
  return newDay ? dayOf(from) : d.toLocaleTimeString('en-IN', { hour: 'numeric', hour12: true });
}

export default function ActivityChart({ activity = [] }) {
  const totals = SERIES.map((s) => activity.reduce((sum, b) => sum + (b[s.key] || 0), 0));
  const top = niceMax(Math.max(1, ...activity.flatMap((b) => SERIES.map((s) => b[s.key] || 0))));
  const ticks = [4, 3, 2, 1, 0].map((i) => Math.round((top * i) / 4));
  const first = activity[0] && new Date(activity[0].from).getTime();
  const last = activity.at(-1) && new Date(activity.at(-1).from).getTime();
  const spanDays = first && last ? ((last - first) / 86_400_000) * (activity.length / Math.max(activity.length - 1, 1)) : 0;

  return (
    <div className="activity-chart">
      <div className="activity-chart__totals">
        {SERIES.map((s, i) => (
          <div key={s.key} className="activity-chart__total">
            <span className="activity-chart__key">
              <span className={`activity-chart__dot activity-chart__dot--${s.tone}`} aria-hidden="true" />
              {s.label}
            </span>
            <span className="activity-chart__total-value">{totals[i]}</span>
          </div>
        ))}
      </div>

      <div
        className="activity-chart__plot"
        role="img"
        aria-label={activity
          .map((b, i) => `${sliceLabel(b.from, spanDays, activity[i - 1]?.from)}: ${b.requirements} created, ${b.delivered} delivered`)
          .join('; ')}
      >
        <div className="activity-chart__axis" aria-hidden="true">
          {ticks.map((t, i) => (
            <span key={i}>{t}</span>
          ))}
        </div>
        <div className="activity-chart__area">
          <div className="activity-chart__grid" aria-hidden="true">
            {ticks.map((_, i) => (
              <span key={i} />
            ))}
          </div>
          <div className="activity-chart__bars" aria-hidden="true">
            {activity.map((b, i) => (
              <div key={String(b.from)} className="activity-chart__slice">
                <div className="activity-chart__pair">
                  {SERIES.map((s) => (
                    <span
                      key={s.key}
                      className={`activity-chart__bar activity-chart__bar--${s.tone}`}
                      style={{ height: `${((b[s.key] || 0) / top) * 100}%` }}
                      title={`${s.label}: ${b[s.key] || 0}`}
                    />
                  ))}
                </div>
                <span className="activity-chart__label">{sliceLabel(b.from, spanDays, activity[i - 1]?.from)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
