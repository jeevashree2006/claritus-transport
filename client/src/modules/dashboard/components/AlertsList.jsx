/**
 * "Alerts and exceptions" list, styled like Zoho Books' "Uncategorized Transactions" strips:
 * a warning icon, the alert and its detail, and a blue "View ›" link when it can be dealt with.
 */
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronRight, Info } from 'lucide-react';
import './AlertsList.css';

export default function AlertsList({ items = [] }) {
  return (
    <ul className="alerts-list">
      {items.map((item) => {
        const Icon = item.tone === 'info' ? Info : AlertTriangle;
        return (
          <li key={item.id} className={`alerts-list__item alerts-list__item--${item.tone}`}>
            <Icon size={16} aria-hidden="true" className="alerts-list__icon" />
            <div className="alerts-list__text">
              <p className="alerts-list__title">{item.title}</p>
              <p className="alerts-list__detail">{item.detail}</p>
            </div>
            {item.to && (
              <Link to={item.to} className="alerts-list__link">
                View
                <ChevronRight size={14} aria-hidden="true" />
                <span className="sr-only"> {item.title}</span>
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}
