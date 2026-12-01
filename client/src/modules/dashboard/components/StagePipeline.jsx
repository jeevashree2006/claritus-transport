/**
 * Requirements by stage as a pipeline: a distribution bar, then a tile per stage.
 * items = [{ no, stage, count }] – stages 2-8 (open), then { no: '✓', stage: 'Closed' }.
 */
import { share } from '../utils/format';
import './StagePipeline.css';

const isClosed = (item) => item.stage === 'Closed';

export default function StagePipeline({ items = [] }) {
  const total = items.reduce((s, item) => s + item.count, 0);
  const openItems = items.filter((item) => !isClosed(item));
  const open = openItems.reduce((s, item) => s + item.count, 0);
  const max = Math.max(...items.map((item) => item.count), 1);

  // Later stages are drawn stronger, so the bar reads early (left) to late (right).
  const strength = (item) =>
    isClosed(item) ? 1 : 0.35 + (0.65 * (openItems.indexOf(item) + 1)) / Math.max(openItems.length, 1);

  return (
    <div className="pipeline">
      <div className="pipeline__summary">
        <span>
          <strong>{open}</strong> open
        </span>
        <span>
          <strong>{total - open}</strong> closed
        </span>
      </div>

      {total > 0 && (
        <div className="pipeline__bar" aria-hidden="true">
          {items
            .filter((item) => item.count > 0)
            .map((item) => (
              <span
                key={item.stage}
                className={`pipeline__segment${isClosed(item) ? ' pipeline__segment--closed' : ''}`}
                style={{ flexGrow: item.count, opacity: strength(item) }}
                title={`${item.stage}: ${item.count}`}
              />
            ))}
        </div>
      )}

      <ol className="pipeline__steps">
        {items.map((item) => {
          const classes = [
            'pipeline__step',
            item.count > 0 && 'pipeline__step--active',
            isClosed(item) && 'pipeline__step--closed',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <li key={item.stage} className={classes}>
              <span className="pipeline__no" aria-hidden="true">
                {item.no}
              </span>
              <span className="pipeline__label" title={item.stage}>
                {item.stage}
              </span>
              <span className="pipeline__count">
                {item.count}
                <span className="sr-only"> requirements</span>
              </span>
              <span className="pipeline__share">{share(item.count, total)}%</span>
              <span className="pipeline__track" aria-hidden="true">
                <span className="pipeline__fill" style={{ width: `${(item.count / max) * 100}%` }} />
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
