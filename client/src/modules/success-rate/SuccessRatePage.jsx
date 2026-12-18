/**
 * Success rate (route /success-rate, Administrator and Managing Director – view only).
 * Shows transporter participation: reply behaviour and trip records per transporter, from real
 * records, with the period's top performer, fastest reply and best reply rate highlighted at the top.
 * It never rejects or blocks a transporter.
 * The period opens with the Settings value "Reports › Default date filter".
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Truck } from 'lucide-react';
import { Alert, Button, Card, Loader, PageHeader, Select } from '../../components/ui-kit';
import { ROLES } from '../../config/roles';
import { useAuth } from '../../context/AuthContext';
import { getErrorMessage } from '../../services/api';
import ParticipationTable from './components/ParticipationTable';
import { successRateService } from './services/successRateService';
import Highlights from './components/Highlights';
import { pickHighlights } from './utils/highlights';
import './SuccessRatePage.css';

export default function SuccessRatePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.role === ROLES.ADMIN;

  const [period, setPeriod] = useState(''); // '' = server default from Settings
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (value) => {
    setLoading(true);
    setError('');
    try {
      const data = await successRateService.report(value);
      setReport(data);
      setPeriod(data.period.value);
    } catch (err) {
      setError(getErrorMessage(err, "Couldn't load the success rate."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load('');
  }, [load]);

  const header = (
    <PageHeader
      title="Success rate"
      subtitle="How each transporter replies to enquiries and performs on trips – from real records only"
      actions={
        report && (
          <Select
            aria-label="Period"
            options={report.periodOptions}
            value={period}
            onChange={(e) => load(e.target.value)}
            disabled={loading}
            className="sr-period"
          />
        )
      }
    />
  );

  if (error && !report) {
    return (
      <>
        {header}
        <Alert tone="danger" title="Success rate did not load">
          {error}
        </Alert>
        <div className="sr-retry">
          <Button variant="secondary" onClick={() => load(period)}>
            Try again
          </Button>
        </div>
      </>
    );
  }

  if (!report) {
    return (
      <>
        {header}
        <Loader label="Loading success rate" showLabel />
      </>
    );
  }

  const { transporters } = report;
  const highlights = pickHighlights(transporters);
  const openProfile = isAdmin ? (row) => navigate(`/transporters?id=${encodeURIComponent(row.code)}`) : undefined;

  return (
    <div className={['sr', loading && 'sr--loading'].filter(Boolean).join(' ')} aria-busy={loading || undefined}>
      {header}
      {error && <Alert tone="danger">{error}</Alert>}

      <Highlights highlights={highlights} onOpen={openProfile} />

      <Card title="Transporter participation" icon={Truck} bodyClassName="sr-card-body--table">
        <ParticipationTable transporters={transporters} topCode={highlights.top?.code} onOpen={openProfile} />
      </Card>
    </div>
  );
}
