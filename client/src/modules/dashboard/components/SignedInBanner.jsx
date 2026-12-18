/**
 * Greeting above the dashboard tabs, like Zoho Books' home: "Hello, <name>" with the role and today's date.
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

export default function SignedInBanner({ user }) {
  if (!user) return null;
  const info = ROLE_INFO[user.role] || { icon: UserRound, tone: 'other', text: '' };
  const Icon = info.icon;
  const roleLabel = ROLE_LABELS[user.role] || user.role;
  const firstName = String(user.name || user.username || '').split(' ')[0];
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <section className={`signed-in signed-in--${info.tone}`} aria-label="Signed-in user">
      <span className="signed-in__icon" aria-hidden="true">
        <Icon size={22} strokeWidth={2} />
      </span>
      <div className="signed-in__text">
        <h2 className="signed-in__hello">Hello, {firstName}</h2>
        <p className="signed-in__role">
          <span className="signed-in__badge">
            <Icon size={12} strokeWidth={2.5} aria-hidden="true" />
            {roleLabel}
          </span>
        </p>
      </div>
      <p className="signed-in__date">
        <CalendarDays size={15} aria-hidden="true" />
        {today}
      </p>
    </section>
  );
}
