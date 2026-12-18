/**
 * All requirements from the database, filtered by In progress / Closed / All.
 * `?stage=4` (used by the dashboard alerts) narrows the open requirements to one stage.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ClipboardList, Plus, RefreshCw } from 'lucide-react';
import { Alert, Button, EmptyState, PageHeader, Pagination, SearchInput, Skeleton, Table } from '../../../components/ui-kit';
import { getErrorMessage } from '../../../services/api';
import RequirementFilters, { NO_FILTERS } from '../components/RequirementFilters';
import RequirementsExportButton from '../components/RequirementsExportButton';
import StageBadge from '../components/StageBadge';
import { getStage } from '../config/stages';
import { requirementsService } from '../services/requirementsService';
import { formatDate, formatDateTime, formatNumber, formatTonnes } from '../utils/format';

const FILTERS = [
  { key: 'open', label: 'In progress' },
  { key: 'closed', label: 'Closed' },
  { key: 'all', label: 'All' },
];

const COLUMNS = [
  {
    key: 'requirementNo',
    header: 'Requirement',
    sortable: true,
    mobile: 'title',
    sortValue: (r) => r.id,
    render: (r) => (
      <>
        <span className="req-cell-strong">{r.requirementNo}</span>
        {r.salesOrderRef && <span className="req-cell-sub">SO {r.salesOrderRef}</span>}
      </>
    ),
  },
  {
    key: 'route',
    header: 'Route',
    sortable: true,
    sortValue: (r) => `${r.from.name} ${r.to.name}`,
    render: (r) => (
      <>
        {r.from.name} → {r.to.name}
        <span className="req-cell-sub">{formatNumber(r.distanceKm)} km</span>
      </>
    ),
  },
  {
    key: 'material',
    header: 'Material',
    sortable: true,
    sortValue: (r) => r.material,
    render: (r) => (
      <>
        {r.material}
        <span className="req-cell-sub">{formatTonnes(r.quantityTonnes)}</span>
      </>
    ),
  },
  { key: 'vehicle', header: 'Vehicle', sortable: true, sortValue: (r) => r.vehicleType.name, render: (r) => r.vehicleType.name },
  { key: 'loadingDate', header: 'Loading date', sortable: true, sortValue: (r) => r.loadingDate, render: (r) => formatDate(r.loadingDate) },
  { key: 'stage', header: 'Stage', sortable: true, mobile: 'badge', sortValue: (r) => r.currentStage, render: (r) => <StageBadge requirement={r} /> },
  {
    key: 'lastUpdate',
    header: 'Last update',
    sortable: true,
    mobile: 'hide',
    sortValue: (r) => r.lastUpdate?.at || '',
    render: (r) =>
      r.lastUpdate ? (
        <span className="req-cell-wrap">
          <span className="req-cell-clamp" title={r.lastUpdate.message}>
            {r.lastUpdate.message}
          </span>
          <span className="req-cell-sub">{formatDateTime(r.lastUpdate.at)}</span>
        </span>
      ) : (
        '–'
      ),
  },
];

const PAGE_SIZES = [10, 25, 50, 100];

/** What the search box looks at: number, sales order, places, material, vehicle, transporter and the last update text. */
const searchText = (r) =>
  [r.requirementNo, r.salesOrderRef, r.from?.name, r.to?.name, r.material, r.vehicleType?.name, r.transporterName, r.lastUpdate?.message].filter(Boolean).join(' ').toLowerCase();

/** Compares two sort values: numbers as numbers, text with the locale's rules, empty values last. */
function compareValues(a, b) {
  if (a === b) return 0;
  if (a === '' || a == null) return 1;
  if (b === '' || b == null) return -1;
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

export default function RequirementList({ nav }) {
  const [params, setParams] = useSearchParams();
  const stage = getStage(Number(params.get('stage')));
  const [filter, setFilter] = useState('open');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState(null); // { key, dir } or null = newest first, as the server sends them
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [filters, setFilters] = useState(NO_FILTERS); // vehicle, transporter, loading date range (the stage is in the address: ?stage=4)

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    requirementsService
      .list(filter)
      .then((data) => !cancelled && setResult(data))
      .catch((err) => !cancelled && setError(getErrorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [filter, reloadKey]);

  const counts = result?.counts;
  const allItems = useMemo(() => result?.items || [], [result]);
  const clearStage = () => setParams({}, { replace: true });
  const chooseFilter = (key) => {
    setFilter(key);
    setPage(1);
    if (stage) clearStage();
  };
  const changeStage = (value) => {
    setPage(1);
    setParams(value ? { stage: value } : {}, { replace: true });
  };
  const changeFilters = (patch) => {
    setPage(1);
    setFilters((now) => ({ ...now, ...patch }));
  };
  const clearAllFilters = () => {
    setPage(1);
    setFilters(NO_FILTERS);
    clearStage();
  };

  // The choices in the vehicle and transporter lists come from the requirements loaded.
  const vehicleOptions = useMemo(
    () => [...new Set(allItems.map((r) => r.vehicleType?.name).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    [allItems]
  );
  const transporterOptions = useMemo(
    () => [...new Set(allItems.map((r) => r.transporterName).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [allItems]
  );

  const stageItems = useMemo(
    () =>
      allItems.filter(
        (r) =>
          (!stage || r.currentStage === stage.no) &&
          (!filters.vehicle || r.vehicleType?.name === filters.vehicle) &&
          (!filters.transporter || r.transporterName === filters.transporter) &&
          (!filters.loadingFrom || r.loadingDate >= filters.loadingFrom) &&
          (!filters.loadingTo || r.loadingDate <= filters.loadingTo)
      ),
    [allItems, stage, filters]
  );

  // Search, then sort, then cut into pages: all in the browser, the server still sends the whole list.
  const items = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const found = words.length ? stageItems.filter((r) => words.every((w) => searchText(r).includes(w))) : stageItems;
    const column = sort && COLUMNS.find((c) => c.key === sort.key);
    if (!column?.sortValue) return found;
    const sign = sort.dir === 'desc' ? -1 : 1;
    return [...found].sort((a, b) => sign * compareValues(column.sortValue(a), column.sortValue(b)));
  }, [stageItems, query, sort]);

  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(page, pages);
  const pageItems = items.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const changeQuery = (value) => {
    setQuery(value);
    setPage(1);
  };
  // Pressing a header again: ascending, then descending, then back to the server's order.
  const changeSort = (key) => {
    setPage(1);
    setSort((now) => (now?.key !== key ? { key, dir: 'asc' } : now.dir === 'asc' ? { key, dir: 'desc' } : null));
  };

  return (
    <div className="req-page">
      <PageHeader
        title="Requirements"
        subtitle="Every transport requirement, from creation to payment"
        actions={
          <Button icon={Plus} onClick={nav.toNew}>
            New requirement
          </Button>
        }
      />

      <div className="req-toolbar">
        <div className="req-filters" role="group" aria-label="Filter requirements">
          {FILTERS.map((f) => (
            <Button
              key={f.key}
              size="sm"
              variant={filter === f.key ? 'primary' : 'secondary'}
              aria-pressed={filter === f.key}
              onClick={() => chooseFilter(f.key)}
            >
              {f.label}
              {counts ? ` (${counts[f.key]})` : ''}
            </Button>
          ))}
        </div>
        {/* Filters on the right of the tabs; its fields and chips open as full rows under them. */}
        <RequirementFilters
          stage={stage}
          onStageChange={changeStage}
          filters={filters}
          onFiltersChange={changeFilters}
          onClearAll={clearAllFilters}
          vehicles={vehicleOptions}
          transporters={transporterOptions}
          stageDisabled={filter === 'closed'}
        />
      </div>

      <div className="req-toolbar req-toolbar--search">
        <div className="req-toolbar__tools">
          <SearchInput
            className="req-search"
            value={query}
            onChange={changeQuery}
            placeholder="Search number, place, material"
            label="Search requirements"
          />
          <RequirementsExportButton items={items} filter={filter} disabled={loading || Boolean(error)} />
          <Button
            variant="ghost"
            size="sm"
            icon={RefreshCw}
            onClick={() => setReloadKey((k) => k + 1)}
            aria-label="Refresh list"
            title="Refresh"
          />
        </div>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {loading && !result ? (
        <Skeleton rows={8} columns={6} label="Loading requirements" />
      ) : counts && counts.all === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="Create your first requirement"
          description="A requirement starts the flow: enquiry, quotations, rate approval, booking, trip, delivery and payment."
          action={
            <Button icon={Plus} onClick={nav.toNew}>
              New requirement
            </Button>
          }
        />
      ) : (
        <>
          <Table
            columns={COLUMNS}
            data={pageItems}
            rowKey="id"
            caption="Requirements"
            stickyHeader
            mobileCards
            sort={sort}
            onSortChange={changeSort}
            getRowHref={(r) => `/requirements?id=${encodeURIComponent(r.requirementNo)}`}
            onRowClick={(r) => nav.toDetail(r.requirementNo)}
            emptyMessage={
              query.trim() ? (
                <>
                  No requirements match “{query.trim()}”.{' '}
                  <Button variant="ghost" size="sm" onClick={() => changeQuery('')}>
                    Clear search
                  </Button>
                </>
              ) : stage || filters.vehicle || filters.transporter || filters.loadingFrom || filters.loadingTo ? (
                <>
                  No requirements match these filters.{' '}
                  <Button variant="ghost" size="sm" onClick={clearAllFilters}>
                    Clear all filters
                  </Button>
                </>
              ) : filter === 'closed' ? (
                'No closed requirements yet.'
              ) : (
                'No requirements in progress.'
              )
            }
          />
          <Pagination
            page={currentPage}
            pageSize={pageSize}
            total={items.length}
            onPageChange={setPage}
            onPageSizeChange={(n) => {
              setPageSize(n);
              setPage(1);
            }}
            pageSizes={PAGE_SIZES}
            label="Requirements pages"
          />
        </>
      )}
    </div>
  );
}
