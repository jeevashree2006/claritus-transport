/**
 * Top bar: menu button (mobile), search (GlobalSearch), notifications,
 * user info and sign-out.
 */
import { useNavigate } from 'react-router-dom';
import { LogOut, Menu } from 'lucide-react';
import { Avatar, Button } from '../ui-kit';
import GlobalSearch from './GlobalSearch';
import NotificationsBell from './NotificationsBell';
import { ROLE_LABELS } from '../../config/roles';
import { useAuth } from '../../context/AuthContext';
import './Topbar.css';

export default function Topbar({ onMenuClick, menuOpen }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <header className="topbar">
      <Button
        variant="ghost"
        icon={Menu}
        onClick={onMenuClick}
        aria-label="Open menu"
        aria-controls="app-sidebar"
        aria-expanded={menuOpen}
        className="topbar__menu"
      />

      <GlobalSearch />

      <div className="topbar__spacer" />

      <div className="topbar__actions">
        <NotificationsBell />

        <div className="topbar__user">
          <Avatar name={user?.name} />
          <div className="topbar__user-text">
            <span className="topbar__user-name">{user?.name}</span>
            <span className="topbar__user-role">{ROLE_LABELS[user?.role] || user?.role}</span>
          </div>
        </div>

        <Button variant="ghost" icon={LogOut} onClick={handleSignOut} aria-label="Sign out" title="Sign out" />
      </div>
    </header>
  );
}
