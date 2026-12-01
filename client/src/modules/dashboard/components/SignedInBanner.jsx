/**
 * Welcome card under the dashboard title: who is signed in, their role and what it can do here.
 *
 *   <SignedInBanner user={user} />   // user from useAuth(): { name, role }
 */
import { Briefcase, CalendarDays, ShieldCheck, UserRound } from 'lucide-react';
import { ROLE_LABELS, ROLES } from '../../../config/roles';
import './SignedInBanner.css';

const ROLE_INFO = {
  [ROLES.ADMIN]: {
    icon: ShieldCheck,
    tone: 'admin',
    text: 'Full access: create requirements, approve rates, manage transporters and settings.',
  },
  [ROLES.MD]: {
    icon: Briefcase,
    tone: 'md',
    text: 'Overview access: dashboard, agent workflow and reports. Requirements and transporters are managed by the administrator.',
  },
};

function greeting(date = new Date()) {
  const h = date.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function SignedInBanner({ user }) {
  if (!user) return null;
  const info = ROLE_INFO[user.role] || { icon: UserRound, tone: 'other', text: '' };
  const Icon = info.icon;
  const roleLabel = ROLE_LABELS[user.role] || user.role;
  const firstName = String(user.name || user.username || '').split(' ')[0];
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <section className={`signed-in signed-in--${info.tone}`} aria-label="Signed-in user">
      <Icon className="signed-in__watermark" aria-hidden="true" />
      <span className="signed-in__icon" aria-hidden="true">
        <Icon size={30} strokeWidth={2.2} />
      </span>
      <div className="signed-in__text">
        <span className="signed-in__badge">{roleLabel} logged in</span>
        <h2 className="signed-in__hello">
          {greeting()}, {firstName}
        </h2>
        {info.text && <p className="signed-in__role">{info.text}</p>}
      </div>
      <p className="signed-in__date">
        <CalendarDays size={16} aria-hidden="true" />
        {today}
      </p>
    </section>
  );
}
