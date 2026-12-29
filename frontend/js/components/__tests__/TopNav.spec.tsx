import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router';

import { authLogout } from '@/js/api';
import TopNav from '@/js/components/TopNav';
import { useAuth } from '@/js/context/AuthContext';
import { getAccessToken } from '@/js/utils';

jest.mock('@/js/api', () => ({
  authLogout: jest.fn(),
}));

jest.mock('@/js/context/AuthContext', () => ({
  useAuth: jest.fn(),
}));

jest.mock('@/js/utils', () => ({
  clearAuthTokens: jest.fn(),
  getAccessToken: jest.fn(),
  getRefreshToken: jest.fn(),
}));

const renderNav = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <TopNav />
    </MemoryRouter>,
  );

describe('TopNav', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getAccessToken as jest.Mock).mockReturnValue('token');
    (useAuth as jest.Mock).mockReturnValue({
      user: { id: 1, email: 'test@test.com', display_name: 'Test User' },
      isAuthenticated: true,
      isLoading: false,
    });
  });

  test('renders brand and navigation links when authenticated', () => {
    renderNav();

    expect(screen.getByText('Media Flow')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'My Events' })).toHaveAttribute('href', '/events');
    expect(screen.getByRole('link', { name: 'Create Event' })).toHaveAttribute('href', '/events/new');
    expect(screen.queryByRole('link', { name: 'Login' })).not.toBeInTheDocument();
  });

  test('keeps Settings and Logout inside the avatar menu', () => {
    renderNav();
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();

    const avatar = screen.getByRole('button', { name: 'Account menu, Test User' });
    fireEvent.click(avatar);

    expect(avatar).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Test User')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
    expect(screen.getByRole('button', { name: 'Logout' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
    expect(avatar).toHaveFocus();
  });

  test('limits the menu for a guest without an account and warns before leaving', () => {
    (useAuth as jest.Mock).mockReturnValue({
      user: { id: 2, email: null, display_name: 'Taras', is_anonymous_guest: true },
      isAuthenticated: true,
      isLoading: false,
    });
    renderNav();
    expect(screen.queryByRole('link', { name: 'Create Event' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Account menu, Taras' }));
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Logout' }));
    expect(screen.getByText('Leave guest session?')).toBeInTheDocument();
    expect(authLogout).not.toHaveBeenCalled();
  });

  test('hides Login while a stored session is loading', () => {
    (useAuth as jest.Mock).mockReturnValue({ user: null, isAuthenticated: false, isLoading: true });
    renderNav();
    expect(screen.queryByRole('link', { name: 'Login' })).not.toBeInTheDocument();
  });

  test('shows Login without a token', () => {
    (getAccessToken as jest.Mock).mockReturnValue(null);
    (useAuth as jest.Mock).mockReturnValue({ user: null, isAuthenticated: false, isLoading: false });
    renderNav();

    expect(screen.getByRole('link', { name: 'Login' })).toHaveAttribute('href', '/login');
  });
});
