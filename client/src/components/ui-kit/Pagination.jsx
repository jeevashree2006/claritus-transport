import { ChevronLeft, ChevronRight } from 'lucide-react';
import './Pagination.css';

/** Page numbers to show: the first, the last and the pages next to the current one, with "gaps" between. */
function pageWindow(page, pages) {
  const wanted = new Set([1, pages, page - 1, page, page + 1]);
  const list = [...wanted].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);
  const out = [];
  list.forEach((p, i) => {
    if (i > 0 && p - list[i - 1] > 1) out.push(`gap-${p}`);
    out.push(p);
  });
  return out;
}

/**
 * "Showing 1-25 of 465", page buttons and a rows-per-page choice. The page owns page and pageSize.
 *   <Pagination page={page} pageSize={25} total={465} onPageChange={setPage} onPageSizeChange={...} />
 * Renders nothing when there are no rows.
 */
export function Pagination({ page, pageSize, total, onPageChange, onPageSizeChange, pageSizes = [10, 25, 50, 100], label = 'Pagination' }) {
  if (!total) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const from = (current - 1) * pageSize + 1;
  const to = Math.min(total, current * pageSize);

  return (
    <div className="pagination">
      <p className="pagination__summary" role="status" aria-live="polite">
        Showing {from}–{to} of {total}
      </p>

      {pages > 1 && (
        <nav className="pagination__nav" aria-label={label}>
          <button type="button" className="pagination__btn" onClick={() => onPageChange(current - 1)} disabled={current === 1} aria-label="Previous page">
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          {pageWindow(current, pages).map((p) =>
            typeof p === 'string' ? (
              <span key={p} className="pagination__gap" aria-hidden="true">
                …
              </span>
            ) : (
              <button
                key={p}
                type="button"
                className={['pagination__btn', p === current && 'pagination__btn--current'].filter(Boolean).join(' ')}
                aria-current={p === current ? 'page' : undefined}
                aria-label={`Page ${p}`}
                onClick={() => onPageChange(p)}
              >
                {p}
              </button>
            )
          )}
          <button type="button" className="pagination__btn" onClick={() => onPageChange(current + 1)} disabled={current === pages} aria-label="Next page">
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </nav>
      )}

      {onPageSizeChange && (
        <label className="pagination__size">
          Rows per page
          <select value={pageSize} onChange={(event) => onPageSizeChange(Number(event.target.value))}>
            {pageSizes.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

export default Pagination;
