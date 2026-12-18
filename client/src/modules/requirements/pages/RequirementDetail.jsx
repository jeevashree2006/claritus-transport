/**
 * One requirement: details, 8-stage progress, the next step and its history.
 * Stage forms (Enquiry, Quotations, ...) are added here step by step.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bot,
  CheckCheck,
  ClipboardList,
  FileText,
  LayoutList,
  ListChecks,
  ShieldCheck,
} from 'lucide-react';
import { Alert, Button, Card, Collapsible, EmptyState, Loader, Modal } from '../../../components/ui-kit';
import { getErrorMessage } from '../../../services/api';
import DeliveryDocuments from '../../agent/DeliveryDocuments';
import TransporterCheck from '../../agent/TransporterCheck';
import useVetting from '../../agent/useVetting';
import CancelRequirement from '../components/CancelRequirement';
import DetailGrid from '../components/DetailGrid';
import DoneSoFar from '../components/DoneSoFar';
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
  { key: 'ai-agent', label: 'AI agent', icon: Bot },
  { key: 'transporter-check', label: 'Transporter check', icon: ShieldCheck },
  { key: 'sales-order', label: 'Sales order', icon: FileText },
];
const TAB_KEYS = new Set(TABS.map((t) => t.key));

// The AI agent tab is only for the POD at Delivery (7); the transporter check only at Rate approval (4).
// (The agent still works in the background on the other steps; its replies fill the step forms.)
const agentActive = (r) => r.status === 'open' && r.currentStage === 7;
const checkActive = (r) => r.status === 'open' && r.currentStage === 4; // Rate approval only

function TransporterCheckTab({ requirement }) {
  const active = checkActive(requirement);
  const vetting = useVetting(requirement.requirementNo, { enabled: active });
  if (!active || (vetting && !vetting.candidates.length)) {
    return (
      <Card>
        <EmptyState
          icon={ShieldCheck}
          title="Nothing to check right now"
          description={
            active
              ? 'The transporter check appears here as soon as quotes arrive.'
              : 'The transporter check compares quoting transporters at the Quotations and Rate approval steps.'
          }
        />
      </Card>
    );
  }
  return <TransporterCheck vetting={vetting} />;
}

export default function RequirementDetail({ requirementRef, nav }) {
  // The open tab lives in the URL (?id=REQ-0049&tab=sales-order), so a refresh or shared link keeps it.
  const [params, setParams] = useSearchParams();
  const wanted = TAB_KEYS.has(params.get('tab')) ? params.get('tab') : 'overview';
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
  const [showDetails, setShowDetails] = useState(false); // "View requirement details" popup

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

  // The AI agent moves a requirement on by itself: Enquiry -> Quotations when the enquiry is sent,
  // Quotations -> Rate approval when every transporter has answered, and Booking -> Trip follow-up when the
  // transporter's vehicle details are in and booked. Watch for that, so the page follows
  // without a reload. Only a change of step replaces the data, so nothing being typed is lost.
  const watchedStage = requirement && requirement.status === 'open' ? requirement.currentStage : null;
  useEffect(() => {
    if (watchedStage !== 2 && watchedStage !== 3 && watchedStage !== 5) return undefined;
    let cancelled = false;
    const timer = setInterval(() => {
      if (document.hidden) return;
      requirementsService
        .get(requirementRef)
        .then((fresh) => {
          if (!cancelled && fresh.currentStage !== watchedStage) handleSaved(fresh);
        })
        .catch(() => {}); // a missed check is retried in a few seconds
    }, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [watchedStage, requirementRef, handleSaved]);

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
  // Only tabs with something to show at this step: AI agent while it works, Transporter check at
  // Rate approval, Sales order once booked. A link to a hidden tab opens the Overview.
  const shownTabs = TABS.filter(
    (t) =>
      t.key === 'overview' ||
      (t.key === 'ai-agent' && agentActive(r)) ||
      (t.key === 'transporter-check' && checkActive(r)) ||
      (t.key === 'sales-order' && Boolean(r.booking))
  );
  const tab = shownTabs.some((t) => t.key === wanted) ? wanted : 'overview';

  return (
    <div className="req-page req-page--detail">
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
          <Button variant="secondary" size="sm" icon={ClipboardList} onClick={() => setShowDetails(true)}>
            View requirement details
          </Button>
          <CancelRequirement
            requirement={r}
            onCancelled={(updated, message) => {
              setRequirement(updated);
              setSaved({ text: message, stage: updated.currentStage });
            }}
          />
        </div>
      </header>

      {showDetails && (
        <Modal title="Requirement details" onClose={() => setShowDetails(false)}>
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
        </Modal>
      )}

      <StageStepper currentStage={r.currentStage} status={r.status} />

      {/* Only Overview? No tab bar needed (saves space so the step form shows without scrolling). */}
      {shownTabs.length > 1 && (
      <nav className="req-tabs" role="tablist" aria-label="Requirement views">
        {shownTabs.map((t) => {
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
              {t.key === 'ai-agent' && agentActive(r) && <span className="req-tab__dot" aria-label="working" />}
              {t.key === 'transporter-check' && checkActive(r) && <span className="req-tab__dot" aria-label="to review" />}
            </button>
          );
        })}
      </nav>
      )}

      {saved && saved.stage === r.currentStage && <Alert tone="success">{saved.text}</Alert>}

      {tab === 'ai-agent' ? (
        agentActive(r) ? (
          <Card title="AI agent: delivery document (POD)" icon={Bot}>
            <DeliveryDocuments requirementNo={r.requirementNo} />
          </Card>
        ) : (
          <Card>
            <EmptyState icon={Bot} title="Nothing here at this step" description="The AI agent tab is used for the POD at Delivery (Step 7)." />
          </Card>
        )
      ) : tab === 'transporter-check' ? (
        <TransporterCheckTab requirement={r} />
      ) : tab === 'sales-order' ? (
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

        </div>

        <div className="req-stack">
          <RoutePlate from={r.from.name} to={r.to.name} distanceKm={r.distanceKm} />
          <Collapsible title="Done so far" icon={CheckCheck} summary={`${Math.max(r.currentStage - 1, 0)} of 8 steps`}>
            <DoneSoFar requirement={r} />
          </Collapsible>
        </div>
      </div>
      )}
    </div>
  );
}
