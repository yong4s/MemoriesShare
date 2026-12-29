import { Camera } from 'lucide-react';
import React, { useState } from 'react';
import { NavLink } from 'react-router';

import { authLogout } from '@/js/api';
import AvatarMenu from '@/js/components/AvatarMenu';
import ConfirmDialog from '@/js/components/ui/ConfirmDialog';
import ThemeToggle from '@/js/components/ui/ThemeToggle';
import { useAuth } from '@/js/context/AuthContext';
import { clearAuthTokens, getAccessToken, getRefreshToken } from '@/js/utils';

const navLinkClass = ({ isActive }: { isActive: boolean }): string =>
  [
    'focus-ring h-10 items-center rounded-lg px-4 text-base font-medium transition-colors hover:text-ink',
    isActive ? 'text-ink' : 'text-ink-muted',
  ].join(' ');

const TopNav = () => {
  const { user, isAuthenticated } = useAuth();
  const [showGuestLogoutDialog, setShowGuestLogoutDialog] = useState(false);
  const hasToken = Boolean(getAccessToken());
  // Anonymous guests cannot create events or edit an account, and cannot sign back in.
  const isGuest = Boolean(user?.is_anonymous_guest);

  const onLogout = async () => {
    const refreshToken = getRefreshToken();
    try {
      if (refreshToken) await authLogout(refreshToken);
    } catch {
      // Backend logout can fail for expired/invalid refresh token.
    } finally {
      clearAuthTokens();
      window.location.href = '/login';
    }
  };

  return (
    <header className="ui-neutral site-nav sticky top-0 z-50 mb-6 bg-surface">
      <nav aria-label="Primary" className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4">
        <div className="flex items-center gap-2 sm:gap-4">
          <NavLink
            aria-label="Media Flow"
            className="focus-ring flex items-center gap-2 rounded-lg text-base font-semibold text-ink"
            to="/"
          >
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-ink text-ink-inverse">
              <Camera aria-hidden className="h-5 w-5" />
            </span>
            <span className="hidden sm:inline">Media Flow</span>
          </NavLink>

          {isAuthenticated && (
            <NavLink className={(state) => `hidden sm:flex ${navLinkClass(state)}`} to="/events">
              My Events
            </NavLink>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isAuthenticated && !isGuest && (
            <NavLink
              className="focus-ring inline-flex h-10 items-center rounded-xl bg-ink px-4 text-base font-medium whitespace-nowrap text-ink-inverse transition-opacity hover:opacity-85"
              to="/events/new"
            >
              Create Event
            </NavLink>
          )}
          <ThemeToggle className="h-10! w-10!" />
          {isAuthenticated && (
            <AvatarMenu
              isGuest={isGuest}
              name={user?.display_name || user?.email || '?'}
              onLogout={isGuest ? () => setShowGuestLogoutDialog(true) : onLogout}
            />
          )}
          {!isAuthenticated && !hasToken && (
            <NavLink className={(state) => `flex ${navLinkClass(state)}`} to="/login">
              Login
            </NavLink>
          )}
        </div>
      </nav>
      {showGuestLogoutDialog && (
        <ConfirmDialog
          confirmLabel="Leave"
          message="You joined without an account, so you cannot sign back in. To return you would scan the event QR code again and join as a new guest."
          title="Leave guest session?"
          onCancel={() => setShowGuestLogoutDialog(false)}
          onConfirm={onLogout}
        />
      )}
    </header>
  );
};

export default TopNav;
