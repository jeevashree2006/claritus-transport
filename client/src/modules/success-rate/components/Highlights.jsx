/**
 * Top of the Success rate page: the top performer in a spotlight card, plus the fastest
 * reply and the best reply rate. Same period and records as the table below.
 */
import { Award, Crown, Timer, Truck, Zap } from 'lucide-react';
import { formatHours, formatPercent } from '../utils/format';

function Stat({ label, value }) {
  return (
    <div className="sr-spot__stat">
      <span className="sr-spot__stat-value">{value}</span>
      <span className="sr-spot__stat-label">{label}</span>
    </div>
  );
}

function Mini({ icon: Icon, tone, title, row, value, note, onOpen }) {
  const Tag = row && onOpen ? 'button' : 'div';
  return (
    <Tag
      type={Tag === 'button' ? 'button' : undefined}
      className={`sr-mini sr-mini--${tone}`}
      onClick={row && onOpen ? () => onOpen(row) : undefined}
    >
      <span className="sr-mini__icon" aria-hidden="true">
        <Icon size={18} />
      </span>
      <span className="sr-mini__body">
        <span className="sr-mini__title">{title}</span>
        {row ? (
          <>
            <span className="sr-mini__name">{row.name}</span>
            <span className="sr-mini__value">
              {value} <span className="sr-mini__note">{note}</span>
            </span>
          </>
        ) : (
          <span className="sr-mini__note">Not enough records in this period</span>
        )}
      </span>
    </Tag>
  );
}

export default function Highlights({ highlights, onOpen }) {
  const { top, fastest, replies } = highlights;
  return (
    <section className="sr-highlights" aria-label="Highlights">
      {top ? (
        <div className="sr-spot">
          <div className="sr-spot__badge">
            <Crown size={16} aria-hidden="true" /> Top performer
          </div>
          <div className="sr-spot__main">
            <span className="sr-spot__medal" aria-hidden="true">
              <Award size={34} />
            </span>
            <div className="sr-spot__who">
              <span className="sr-spot__name">{top.name}</span>
              {top.city && <span className="sr-spot__city">{top.city}</span>}
            </div>
            {onOpen && (
              <button type="button" className="sr-spot__open" onClick={() => onOpen(top)}>
                View profile
              </button>
            )}
          </div>
          <div className="sr-spot__stats">
            <Stat label="Trips won" value={top.tripsWon} />
            <Stat label="Reply rate" value={formatPercent(top.replyRate)} />
            <Stat label="Avg. reply time" value={formatHours(top.avgReplyHours)} />
            <Stat label="Reported late" value={top.reportingDue ? `${top.lateReporting} of ${top.reportingDue}` : '–'} />
            <Stat label="Damage claims" value={top.delivered ? `${top.damageClaims} of ${top.delivered}` : '–'} />
          </div>
        </div>
      ) : (
        <div className="sr-spot sr-spot--empty">
          <Truck size={22} aria-hidden="true" />
          <span>No trips won in this period yet, so there is no top performer.</span>
        </div>
      )}
      <div className="sr-minis">
        <Mini
          icon={Zap}
          tone="info"
          title="Fastest reply"
          row={fastest}
          value={fastest && formatHours(fastest.avgReplyHours)}
          note="average"
          onOpen={onOpen}
        />
        <Mini
          icon={Timer}
          tone="success"
          title="Best reply rate"
          row={replies}
          value={replies && formatPercent(replies.replyRate)}
          note={replies ? `of ${replies.enquiries} enquiries` : ''}
          onOpen={onOpen}
        />
      </div>
    </section>
  );
}
