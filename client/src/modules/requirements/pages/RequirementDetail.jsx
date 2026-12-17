/**
 * One requirement: details, 8-stage progress, the next step and its history.
 * Stage forms (Enquiry, Quotations, ...) are added here step by step.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCheck, ClipboardList, FileText, History, LayoutList, ListChecks } from 'lucide-react';
import { Alert, Button, Card, EmptyState, Loader } from '../../../components/ui-kit';
import { getErrorMessage } from '../../../services/api';
import AgentPanel from '../../agent/AgentPanel';
import CancelRequirement from '../components/CancelRequirement';
import DetailGrid from '../components/DetailGrid';
import DoneSoFar from '../components/DoneSoFar';
import HistoryList from '../components/HistoryList';
import RoutePlate from '../components/RoutePlate';
import SalesOrderCard from '../components/SalesOrderCard';
import StageBadge from '../components/StageBadge';
import StageStepper from '../components/StageStepper';
import StageAction from '../components/stages/StageAction';
import { getStage } from '../config/stages';
import { requirementsService } from '../services/requirementsService';
import { formatDate, formatDateTime, formatTonnes } from '../utils/format';

const TABS = [
  { key: 'overview', label: 'Overview', icon: LayoutList },
  { key: 'sales-order', label: 'Sales order', icon: FileText },
];

export default function RequirementDetail({ requirementRef, nav }) {
  // The open tab lives in the URL (?id=REQ-0049&tab=sales-order), so a refresh or shared link keeps it.
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'sales-order' ? 'sales-order' : 'overview';
  const openTab = (key) => {
    const next = new URLSearchParams(params);
    if (key === 'overview') next.delete('tab');
    else next.set('tab', key);
    setParams(next, { replace: true });
  };
  const [requirement, setRequirement] = useState(null);
  const [error, setError] = useState('');
  // { text, stage }: shown only while the requirement is still at the stage it was saved at.
  const [saved, setSaved] = useState(null);

  // A stage form saved: show the fresh data from the server and a confirmation.
  const handleSaved = useCallback((updated) => {
    setRequirement(updated);
    setSaved({ text: updated.history[0]?.message || 'Saved.', stage: updated.currentStage });
  }, []);

  useEffect(() => {
    let cancelled = false;
    // Opening another requirement: don't show the previous one or its message meanwhile.
    setRequirement(null);
    setError('');
    setSaved(null);
    requirementsService
      .get(requirementRef)
      .then((data) => !cancelled && setRequirement(data))
      .catch((err) => !cancelled && setError(getErrorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [requirementRef]);

  const back = (
    <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={nav.toList} className="req-back">
      All requirements
    </Button>
  );

  if (error) {
    return (
      <div className="req-page">
        {back}
        <Alert tone="danger" title="Couldn’t open this requirement">
          {error}
        </Alert>
      </div>
    );
  }

  if (!requirement) {
    return (
      <div className="req-page">
        {back}
        <Loader showLabel label="Loading requirement" />
      </div>
    );
  }

  const r = requirement;
  const nextStage = getStage(r.currentStage);

  return (
    <div className="req-page">
      {back}

      <header className="req-detail-head">
        <div>
          <h1 className="req-detail-title">
            {r.requirementNo}: {r.from.name} to {r.to.name}
          </h1>
          <p className="req-detail-sub">
            Created {formatDateTime(r.createdAt)} by {r.createdBy}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <StageBadge requirement={r} />
          <CancelRequirement
            requirement={r}
            onCancelled={(updated, message) => {
              setRequirement(updated);
              setSaved({ text: message, stage: updated.currentStage });
            }}
          />
        </div>
      </header>

      <StageStepper currentStage={r.currentStage} status={r.status} />

      <nav className="req-tabs" role="tablist" aria-label="Requirement views">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active}
              className={`req-tab${active ? ' req-tab--active' : ''}`}
              onClick={() => openTab(t.key)}
            >
              <Icon size={16} aria-hidden="true" />
              {t.label}
              {t.key === 'sales-order' && r.booking && <span className="req-tab__dot" aria-label="ready" />}
            </button>
          );
        })}
      </nav>

      {saved && saved.stage === r.currentStage && <Alert tone="success">{saved.text}</Alert>}

      {tab === 'sales-order' ? (
        r.booking ? (
          <SalesOrderCard requirement={r} />
        ) : (
          <Card>
            <EmptyState
              icon={FileText}
              title="No sales order yet"
              description="The sales order is created as soon as a vehicle is booked (Step 5: Booking)."
            />
          </Card>
        )
      ) : (
      <div className="req-two-col">
        <div className="req-stack">
          {/* At the Quotations step only the quotation form is shown (AI agent card hidden). */}
          {r.currentStage !== 3 && (
            <AgentPanel requirement={r} onSaved={handleSaved} onChanged={setRequirement} />
          )}
          <Card
            title={
              r.status === 'open' && nextStage
                ? `Step ${nextStage.no} of 8: ${nextStage.label}`
                : r.status === 'cancelled'
                  ? 'Requirement cancelled'
                  : 'Trip closed'
            }
            icon={ListChecks}
          >
            <StageAction requirement={r} onSaved={handleSaved} onChanged={setRequirement} />

          </Card>

          <Card title="Requirement details" icon={ClipboardList}>
            <DetailGrid
              items={[
                { label: 'Material', value: r.material },
                { label: 'Quantity', value: formatTonnes(r.quantityTonnes) },
                { label: 'Vehicle type', value: `${r.vehicleType.name} (${r.vehicleType.capacityTonnes} t)` },
                { label: 'Loading date', value: formatDate(r.loadingDate) },
                { label: 'Expected delivery', value: formatDate(r.deliveryDate) },
                // When the vehicle actually reached the destination (trip follow-up milestone).
                ...(r.milestones?.reached ? [{ label: 'Delivered on', value: formatDateTime(r.milestones.reached.at) }] : []),
                { label: 'Sales order', value: r.salesOrderRef },
                { label: 'Coordinator', value: r.coordinator },
              ]}
            />
          </Card>
        </div>

        <div className="req-stack">
          <RoutePlate from={r.from.name} to={r.to.name} distanceKm={r.distanceKm} />
          <Card title="Done so far" icon={CheckCheck}>
            <DoneSoFar requirement={r} />
          </Card>
          <Card title="History" icon={History}>
            <HistoryList items={r.history} />
          </Card>
        </div>
      </div>
      )}
    </div>
  );
}
