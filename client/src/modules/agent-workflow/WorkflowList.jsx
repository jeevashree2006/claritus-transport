/**
 * Every requirement with a one-line view of the AI agent's work. Click a row for its workflow.
 */
import { useEffect, useMemo, useState } from 'react';
import { Bot, RefreshCw, Search } from 'lucide-react';
import { Alert, Badge, Button, EmptyState, Loader, PageHeader, Table } from '../../components/ui-kit';
import { getErrorMessage } from '../../services/api';
import { formatDate, formatDateTime, formatMoney, formatTonnes } from '../requirements/utils/format';
import { agentWorkflowService } from './agentWorkflowService';

const FILTERS = [
  { key: 'open', label: 'In progress' },
  { key: 'closed', label: 'Closed' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'all', label: 'All' },
];

const AGENT_TONE = { enquiry_sent: 'success', manual: 'neutral', skipped: 'neutral', no_transporter: 'warning', failed: 'danger' };

const COLUMNS = [
  {
    key: 'requirementNo',
    header: 'Requirement',
    render: (r) => (
      <>
        <span className="aw-strong">{r.requirementNo}</span>
        <span className="aw-sub">Loading {formatDate(r.loadingDate)}</span>
      </>
    ),
  },
  {
    key: 'route',
    header: 'Route',
    render: (r) => (
      <>
        {r.route}
        <span className="aw-sub">
          {r.material}, {formatTonnes(r.quantityTonnes)} · {r.vehicle}
        </span>
      </>
    ),
  },
  {
    key: 'stage',
    header: 'Step',
    render: (r) => (
      <Badge tone={r.status === 'open' ? 'info' : r.status === 'cancelled' ? 'neutral' : 'success'}>
        {r.status === 'open' ? `${r.stage}. ${r.stageLabel}` : r.status === 'cancelled' ? `Cancelled at ${r.stage}. ${r.stageLabel}` : 'Closed'}
      </Badge>
    ),
  },
  {
    key: 'agent',
    header: 'AI agent',
    render: (r) => (r.agent ? <Badge tone={AGENT_TONE[r.agent.status] || 'neutral'}>{r.agent.label}</Badge> : <Badge>Waiting</Badge>),
  },
  {
    key: 'replies',
    header: 'Replies',
    render: (r) => (r.asked ? `${r.replied} of ${r.asked}` : '–'),
  },
  {
    key: 'rate',
    header: 'Rate',
    render: (r) =>
      r.approved ? (
        <>
          <span className="aw-strong">{formatMoney(r.approved.rate)}</span>
          <span className="aw-sub">{r.approved.transporter}</span>
        </>
      ) : r.lowestQuote ? (
        <>
          {formatMoney(r.lowestQuote)}
          <span className="aw-sub">lowest quote</span>
        </>
      ) : (
        '–'
      ),
  },
  {
    key: 'messages',
    header: 'WhatsApp',
    render: (r) =>
      r.messages ? (
        <>
          {r.messages} message{r.messages === 1 ? '' : 's'}
          {r.failedMessages > 0 ? (
            <span className="aw-sub aw-danger">{r.failedMessages} not delivered</span>
          ) : (
            <span className="aw-sub">{formatDateTime(r.lastMessageAt)}</span>
          )}
        </>
      ) : (
        '–'
      ),
  },
];

export default function WorkflowList({ nav }) {
  const [filter, setFilter] = useState('open');
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    agentWorkflowService
      .list(filter)
      .then((data) => !cancelled && setResult(data))
      .catch((err) => !cancelled && setError(getErrorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [filter, reloadKey]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = result?.items || [];
    if (!q) return all;
    return all.filter((r) =>
      [r.requirementNo, r.route, r.material, r.vehicle, r.approved?.transporter].some((v) => String(v || '').toLowerCase().includes(q))
    );
  }, [result, query]);
  const counts = result?.counts;

  return (
    <div className="aw-page">
      <PageHeader
        title="Agent workflow"
        subtitle="Every requirement and what the AI agent did for it. Open one to see each step, who was asked and every WhatsApp message."
      />

      <div className="aw-toolbar">
        <div className="aw-filters" role="group" aria-label="Filter requirements">
          {FILTERS.map((f) => (
            <Button
              key={f.key}
              size="sm"
              variant={filter === f.key ? 'primary' : 'secondary'}
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
              {counts ? ` (${counts[f.key]})` : ''}
            </Button>
          ))}
        </div>
        <label className="aw-search">
          <Search size={16} aria-hidden="true" />
          <input
            id="aw-search"
            type="search"
            placeholder="Search REQ, route, transporter"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search requirements"
          />
        </label>
        <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => setReloadKey((k) => k + 1)} aria-label="Refresh list" title="Refresh" />
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {loading && !result ? (
        <Loader showLabel label="Loading requirements" />
      ) : counts && counts.all === 0 ? (
        <EmptyState icon={Bot} title="No requirements yet" description="When a requirement is created, the AI agent's work on it shows here." />
      ) : (
        <Table
          columns={COLUMNS}
          data={items}
          rowKey="requirementNo"
          caption="Requirements and their agent workflow"
          onRowClick={(r) => nav.toDetail(r.requirementNo)}
          emptyMessage={query ? 'No requirement matches your search.' : 'No requirements here.'}
        />
      )}
    </div>
  );
}
