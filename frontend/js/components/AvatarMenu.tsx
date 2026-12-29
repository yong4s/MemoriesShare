import React from 'react';
import { NavLink } from 'react-router';

import DropdownMenu from '@/js/components/DropdownMenu';
import { menuItem } from '@/js/components/neutralStyles';

interface AvatarMenuProps {
  name: string;
  onLogout: () => void;
}

const AvatarMenu = ({ name, onLogout }: AvatarMenuProps) => (
  <DropdownMenu
    buttonClassName="flex h-10 w-10 items-center justify-center rounded-full bg-surface-3 text-base font-semibold text-ink transition-colors hover:bg-border-strong"
    buttonContent={name[0].toUpperCase()}
    label={`Account menu, ${name}`}
  >
    {(close) => (
      <>
        <p className="truncate px-4 py-2 text-base text-ink-muted" title={name}>
          {name}
        </p>
        <NavLink end className={`${menuItem} sm:hidden`} to="/events" onClick={close}>
          My Events
        </NavLink>
        <NavLink className={menuItem} to="/settings" onClick={close}>
          Settings
        </NavLink>
        <button className={menuItem} type="button" onClick={onLogout}>
          Logout
        </button>
      </>
    )}
  </DropdownMenu>
);

export default AvatarMenu;
