/**
 * Dashboard (route /dashboard, Administrator and Managing Director – view only).
 * Live figures from the Requirements records via GET /api/dashboard. No sample data.
 * Refreshes itself every minute while the page is open and visible.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Banknote,
  BarChart3,
  CircleCheckBig,
  ClipboardList,
  RefreshCw,
  ShieldCheck,
  Trophy,
  Truck,
} from 'lucide-react';
import { Alert, Badge, Button, Card, Collapsible, EmptyState, Select, Table } from '../../components/ui-kit';
import { ROLES } from '../../config/roles';
import { useAuth } from '../../context/AuthContext';
import { getErrorMessage } from '../../services/api';
import ActivityChart from './components/ActivityChart';
import AlertsList from './components/AlertsList';
import DashboardSkeleton from './components/DashboardSkeleton';
import DonutChart from './components/DonutChart';
import KpiCard from './components/KpiCard';
import SignedInBanner from './components/SignedInBanner';
import SettlementPanel from './components/SettlementPanel';
import StagePipeline from './components/StagePipeline';
import TopTransporters from './components/TopTransporters';
import { dashboardService } from './services/dashboardService';
import { share } from './utils/format';
import './DashboardPage.css';

const REFRESH_MS = 60_000;

const REQUIREMENT_COLUMNS = [
  { key: 'id', header: 'Requirement ID', render: (row) => <span className="dashboard__req-id">{row.id}</span> },
  { key: 'route', header: 'Route' },
  { key: 'transporter', header: 'Transporter' },
  { key: 'vehicle', header: 'Vehicle' },
  { key: 'stage', header: 'Stage', render: (row) => <Badge tone={row.stageTone}>{row.stage}</Badge> },
];

const formatTime = (value) =>
  value ? new Date(value).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '';

export default function DashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  // MD can view the dashboard but cannot open Requirements or Transporters.
  const canOpenRecords = user?.role === ROLES.ADMIN;

  const [period, setPeriod] = useState(''); // '' = default from Settings › Reports
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const periodRef = useRef('');

  const seq = useRef(0); // only the newest load may update the page
  const load = useCallback(async (value, { quiet = false } = {}) => {
    const mine = ++seq.current;
    if (!quiet) setLoading(true);
    try {
      const result = await dashboardService.get(value);
      if (mine !== seq.current) return;
      setData(result);
      setPeriod(result.period.value);
      periodRef.current = result.period.value;
      setError('');
    } catch (err) {
      if (mine === seq.current) setError(getErrorMessage(err, "Couldn't load the dashboard."));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load('');
  }, [load]);

  // Keep the figures current while the page is open (skipped when the tab is hidden).
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load(periodRef.current, { quiet: true });
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  // Zoho Books style: greeting, then a tab strip with the period and refresh on the right.
  const header = (
    <>
      <SignedInBanner user={user} />
      <div className="dashboard__tabs">
        <nav className="dashboard__tablist" aria-label="Dashboard views">
          <h1 className="dashboard__tab dashboard__tab--active">Dashboard</h1>
        </nav>
        {data && (
          <div className="dashboard__actions">
            <span className="dashboard__updated">Updated {formatTime(data.generatedAt)}</span>
            <Button
              variant="ghost"
              size="sm"
              icon={RefreshCw}
              onClick={() => load(period)}
              disabled={loading}
              aria-label="Refresh dashboard"
              title="Refresh"
            />
            <Select
              aria-label="Period"
              options={data.periodOptions}
              value={period}
              onChange={(event) => load(event.target.value)}
              disabled={loading}
              className="dashboard__period"
            />
          </div>
        )}
      </div>
    </>
  );

  if (!data) {
    return (
      <div className="dashboard">
        {header}
        {error ? (
          <Alert tone="danger" title="Dashboard did not load">
            {error}
          </Alert>
        ) : (
          <DashboardSkeleton />
        )}
      </div>
    );
  }

  const { kpis, tripStatus, requirementsByStage, recentRequirements, alerts } = data;
  // Added fields – fall back gracefully if an older server does not send them.
  const settlement = data.settlement;
  const topTransporters = data.topTransporters || [];
  const activity = data.activity || [];
  const periodLabel = data.period.label.toLowerCase();
  const trips = tripStatus.total;
  const periodTag = <span className="dashboard__card-period">{data.period.label}</span>;

  return (
    <div className={['dashboard', loading && 'dashboard--loading'].filter(Boolean).join(' ')} aria-busy={loading || undefined}>
      {header}
      {error && <Alert tone="danger">{error}</Alert>}

      <section className="dashboard__kpis" aria-label="Key figures">
        <KpiCard
          label="Requirements"
          value={kpis.requirements}
          icon={ClipboardList}
          tone="primary"
          meter={share(trips, kpis.requirements)}
          meterLabel="of requirements have a vehicle booked"
          caption={`Created ${periodLabel}`}
          columns={[
            { label: 'Booked', value: trips },
            { label: 'Closed', value: kpis.closed },
          ]}
        />
        <KpiCard
          label="In transit"
          value={kpis.inTransit}
          unit={kpis.inTransit === 1 ? 'trip' : 'trips'}
          icon={Truck}
          tone="warning"
          meter={share(kpis.inTransit, trips)}
          meterLabel="of booked trips"
          caption={trips ? 'On the road now' : 'No trips booked yet'}
          columns={[
            { label: 'Of booked', value: `${share(kpis.inTransit, trips)}%` },
            { label: 'Booked trips', value: trips },
          ]}
        />
        <KpiCard
          label="Delivered"
          value={kpis.delivered}
          unit={kpis.delivered === 1 ? 'trip' : 'trips'}
          icon={CircleCheckBig}
          tone="success"
          meter={share(kpis.delivered, trips)}
          meterLabel="of booked trips"
          caption={trips ? 'Reached destination' : 'No trips booked yet'}
          columns={[
            { label: 'Of booked', value: `${share(kpis.delivered, trips)}%` },
            { label: 'Booked trips', value: trips },
          ]}
        />
        <KpiCard
          label="Delayed"
          value={kpis.delayed}
          unit={kpis.delayed === 1 ? 'trip' : 'trips'}
          icon={AlertTriangle}
          tone="danger"
          meter={share(kpis.delayed, trips)}
          meterLabel="of booked trips"
          caption={kpis.delayed ? 'Running late' : 'All vehicles on time'}
          columns={[
            { label: 'Of booked', value: `${share(kpis.delayed, trips)}%` },
            { label: 'Booked trips', value: trips },
          ]}
        />
      </section>

      {/* Overview first: what needs attention and where the requirements are. The rest opens from the drop sections. */}
      <div className="dashboard__row dashboard__row--single">
        <Card title="Alerts and exceptions" icon={AlertTriangle}>
          {alerts.length > 0 ? (
            <AlertsList items={canOpenRecords ? alerts : alerts.map(({ to: _to, ...rest }) => rest)} />
          ) : (
            <div className="dashboard__all-clear">
              <span className="dashboard__all-clear-icon" aria-hidden="true">
                <ShieldCheck size={24} />
              </span>
              <p className="dashboard__all-clear-title">All clear</p>
              <p className="dashboard__all-clear-text">Nothing needs attention right now.</p>
            </div>
          )}
        </Card>
      </div>

      <div className="dashboard__drops">
        <Collapsible title="Requirements by stage" icon={ClipboardList} summary={`${requirementsByStage.reduce((n, x) => n + (x.count || 0), 0)} requirements`}>
          <StagePipeline items={requirementsByStage} />
        </Collapsible>

        <Collapsible title="Requirements and trips" icon={BarChart3} summary={`${kpis.requirements} created, ${trips} trips ${periodLabel}`}>
          <div className="dashboard__row">
            <Card title="Requirements and deliveries" action={periodTag}>
              <ActivityChart activity={activity} />
            </Card>
            <Card title="Trip status" action={periodTag}>
              {trips > 0 ? (
                <DonutChart segments={tripStatus.segments} total={trips} totalLabel="Trips" />
              ) : (
                <EmptyState icon={Truck} title="No trips booked" description={`No vehicle has been booked for requirements created ${periodLabel}.`} />
              )}
            </Card>
          </div>
        </Collapsible>

        <Collapsible title="Settlement and top transporters" icon={Banknote} summary={`${topTransporters.length} transporters`}>
          <div className="dashboard__row">
            {settlement && (
              <Card title="Settlement" action={periodTag}>
                {settlement.trips > 0 ? (
                  <SettlementPanel settlement={settlement} />
                ) : (
                  <EmptyState icon={Banknote} title="No approved rates" description={`No rate has been approved for requirements created ${periodLabel}.`} />
                )}
              </Card>
            )}
            <Card title="Top transporters" action={periodTag}>
              {topTransporters.length > 0 ? (
                <TopTransporters items={topTransporters} />
              ) : (
                <EmptyState icon={Trophy} title="No trips yet" description={`Transporters appear here once a vehicle is booked ${periodLabel}.`} />
              )}
            </Card>
          </div>
        </Collapsible>

        <Collapsible title="Recent requirements" icon={ClipboardList} summary={`${recentRequirements.length} shown`}>
          <div className="dashboard__recent-link">
            {canOpenRecords && <Link to="/requirements">View all requirements</Link>}
          </div>
        <>
          <Table
            columns={REQUIREMENT_COLUMNS}
            data={recentRequirements}
            caption="Recent requirements"
            emptyMessage={`No requirements created ${periodLabel}.`}
            onRowClick={canOpenRecords ? (row) => navigate(`/requirements?id=${encodeURIComponent(row.id)}`) : undefined}
          />
        </>
        </Collapsible>
      </div>

      <p className="dashboard__note">
        Cards, trip status, settlement, top transporters, stages and recent requirements cover requirements created{' '}
        {periodLabel}; card trend lines show them by creation date. Alerts cover
        every open requirement. A vehicle counts as delayed when it is not loaded {data.lateAfterMinutes} minutes after
        its expected reporting time (Settings › Trips & Follow-up).
      </p>
    </div>
  );
}
