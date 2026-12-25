/**
 * "Test call" on the Reminder calls settings: phones one number with a made-up load, to hear the voice before any
 * transporter is called. Shown only when a calling company is connected.
 */
import { useState } from 'react';
import { PhoneCall } from 'lucide-react';
import { Alert, Button, Card, Input, Select } from '../../../components/ui-kit';
import { getErrorMessage } from '../../../services/api';
import { callsService } from '../../agent/callsService';

const LANGUAGES = [
  { value: 'ta', label: 'Tamil' },
  { value: 'te', label: 'Telugu' },
  { value: 'en', label: 'English' },
];

export default function TestCallCard() {
  const [mobile, setMobile] = useState('');
  const [lang, setLang] = useState('ta');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const call = async (e) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      setNotice({ tone: 'success', text: await callsService.testCall(mobile, lang) });
    } catch (err) {
      setNotice({ tone: 'danger', text: getErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Test call" icon={PhoneCall} className="settings-notice">
      <p className="settings-test-call__help">Really calls this number and reads out a made-up load. No transporter is contacted.</p>
      <form onSubmit={call} className="settings-test-call">
        <Input label="Your mobile number" type="tel" inputMode="numeric" value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="98765 43210" required />
        <Select label="Language" options={LANGUAGES} value={lang} onChange={(e) => setLang(e.target.value)} />
        <Button type="submit" icon={PhoneCall} loading={busy}>
          Call now
        </Button>
      </form>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
    </Card>
  );
}
