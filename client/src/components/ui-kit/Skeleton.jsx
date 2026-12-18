import './Skeleton.css';

/**
 * Grey placeholder rows shown while a list loads (instead of a spinner), so the page does not jump when the rows arrive.
 *   <Skeleton rows={8} columns={5} label="Loading requirements" />
 */
export function Skeleton({ rows = 6, columns = 5, label = 'Loading' }) {
  return (
    <div className="skeleton" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="skeleton__table" aria-hidden="true">
        {Array.from({ length: rows }, (_, r) => (
          <div className="skeleton__row" key={r} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {Array.from({ length: columns }, (_, c) => (
              <span className="skeleton__bar" key={c} style={{ width: `${55 + ((r * 7 + c * 13) % 40)}%` }} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export default Skeleton;
