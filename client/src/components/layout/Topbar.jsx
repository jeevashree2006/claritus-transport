/**
 * Top bar: menu button (mobile), search (GlobalSearch), notifications,
 * user info and sign-out.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyRound, LogOut, Menu } from 'lucide-react';
import { Avatar, Button } from '../ui-kit';
import ChangePasswordModal from './ChangePasswordModal';
import GlobalSearch from './GlobalSearch';
import NotificationsBell from './NotificationsBell';
import { ROLE_LABELS } from '../../config/roles';
import { useAuth } from '../../context/AuthContext';
import './Topbar.css';

export default function Topbar({ onMenuClick, menuOpen }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [changingPassword, setChangingPassword] = useState(false);

  const handleSignOut = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const roleLabel = ROLE_LABELS[user?.role] || user?.role;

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

        {/* Signed-in user and sign-out in one rounded chip. */}
        <div className="topbar__user">
          <Avatar name={user?.name} className="topbar__avatar" />
          <div className="topbar__user-text">
            <span className="topbar__user-name">{user?.name}</span>
            {/* The role only when it says something the name doesn't ("Administrator" twice looks odd). */}
            {roleLabel && roleLabel.toLowerCase() !== String(user?.name || '').trim().toLowerCase() && (
              <span className="topbar__user-role">{roleLabel}</span>
            )}
          </div>
          <span className="topbar__user-divider" aria-hidden="true" />
          <button
            type="button"
            className="topbar__signout"
            onClick={() => setChangingPassword(true)}
            aria-label="Change password"
            title="Change password"
          >
            <KeyRound size={17} aria-hidden="true" />
          </button>
          <button type="button" className="topbar__signout" onClick={handleSignOut} aria-label="Sign out" title="Sign out">
            <LogOut size={17} aria-hidden="true" />
          </button>
        </div>
      </div>
      {changingPassword && <ChangePasswordModal onClose={() => setChangingPassword(false)} />}
    </header>
  );
}
