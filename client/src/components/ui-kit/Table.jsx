import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import './Table.css';

/**
 * Data table. Scrolls sideways on small screens instead of breaking the page.
 *
 *   <Table
 *     columns={[{ key: 'id', header: 'ID' }, { key: 'stage', header: 'Stage', render: (row) => <Badge>..</Badge>, align: 'right' }]}
 *     data={rows}
 *     onRowClick={(row) => navigate(...)}
 *   />
 *
 * Optional features (nothing changes unless you pass them):
 *   sort / onSortChange   with column.sortable: headers become sort buttons. sort = { key, dir: 'asc' | 'desc' } or null;
 *                         onSortChange(key) is called when a header is pressed (the page decides the order).
 *   stickyHeader          the header row stays visible while the rows scroll.
 *   getRowHref            (row) => url. The first cell becomes a real link (open in a new tab, screen readers say "link");
 *                         a plain click still calls onRowClick, so the page navigates without a reload.
 *   mobileCards           on phones each row becomes a card. column.mobile says where a cell goes:
 *                         'title' (top left), 'badge' (top right), 'meta' (label: value lines, default) or 'hide'.
 */
export function Table({
  columns = [],
  data = [],
  onRowClick,
  emptyMessage = 'No records to show.',
  rowKey = 'id',
  caption,
  className = '',
  sort = null,
  onSortChange,
  stickyHeader = false,
  mobileCards = false,
  getRowHref,
}) {
  const clickable = typeof onRowClick === 'function';
  const linked = clickable && typeof getRowHref === 'function';

  const handleKeyDown = (event, row) => {
    // Keys pressed on a link, button or input inside the row do their own thing.
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onRowClick(row);
    }
  };

  // A plain click on the row link navigates in the page; ctrl/cmd/shift/middle click keep the browser's own behaviour.
  const handleLinkClick = (event, row) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onRowClick(row);
  };

  const wrapClasses = ['table-wrap', stickyHeader && 'table-wrap--sticky', mobileCards && 'table-wrap--cards', className];
  const aria = mobileCards ? { table: 'table', group: 'rowgroup', row: 'row', head: 'columnheader', cell: 'cell' } : {};

  return (
    <div className={wrapClasses.filter(Boolean).join(' ')}>
      <table className={['table', mobileCards && 'table--cards'].filter(Boolean).join(' ')} role={aria.table}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead role={aria.group}>
          <tr role={aria.row}>
            {columns.map((column) => {
              const sortable = column.sortable && typeof onSortChange === 'function';
              const active = sortable && sort?.key === column.key;
              const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
              return (
                <th
                  key={column.key}
                  scope="col"
                  role={aria.head}
                  className={`table__cell--${column.align || 'left'}`}
                  aria-sort={sortable ? (active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}
                >
                  {sortable ? (
                    <button
                      type="button"
                      className={['table__sort', active && 'table__sort--active'].filter(Boolean).join(' ')}
                      onClick={() => onSortChange(column.key)}
                    >
                      {column.header}
                      <Icon size={13} aria-hidden="true" />
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody role={aria.group}>
          {data.length === 0 ? (
            <tr role={aria.row}>
              <td colSpan={columns.length || 1} className="table__empty" role={aria.cell}>
                {emptyMessage}
              </td>
            </tr>
          ) : (
            data.map((row, index) => (
              <tr
                key={row[rowKey] ?? index}
                role={aria.row}
                className={clickable ? 'table__row--clickable' : undefined}
                onClick={clickable ? (event) => !(linked && event.target.closest('a')) && onRowClick(row) : undefined}
                onKeyDown={clickable && !linked ? (event) => handleKeyDown(event, row) : undefined}
                tabIndex={clickable && !linked ? 0 : undefined}
              >
                {columns.map((column, columnIndex) => {
                  const content = column.render ? column.render(row) : row[column.key];
                  return (
                    <td
                      key={column.key}
                      role={aria.cell}
                      data-label={typeof column.header === 'string' ? column.header : undefined}
                      className={[`table__cell--${column.align || 'left'}`, mobileCards && `table__cell--m-${column.mobile || 'meta'}`]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      {linked && columnIndex === 0 ? (
                        <a className="table__link" href={getRowHref(row)} onClick={(event) => handleLinkClick(event, row)}>
                          {content}
                        </a>
                      ) : (
                        content
                      )}
                    </td>
                  );
                })}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export default Table;
