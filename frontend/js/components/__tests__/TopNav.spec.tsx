import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router';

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

const refetch = jest.fn();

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
      refetch,
    });
  });

  test('renders brand and navigation links when authenticated', () => {
    renderNav();

    expect(screen.getByText('Media Flow')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'My Events' })).toHaveAttribute('href', '/events');
    expect(screen.getByRole('link', { name: 'Create Event' })).toHaveAttribute('href', '/events/new');
    expect(screen.queryByRole('link', { name: 'Login' })).not.toBeInTheDocument();
    expect(refetch).not.toHaveBeenCalled();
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

  test('loads the user when a token exists but the user is unknown', () => {
    (useAuth as jest.Mock).mockReturnValue({ user: null, isAuthenticated: false, isLoading: false, refetch });
    renderNav();

    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link', { name: 'Login' })).not.toBeInTheDocument();
  });

  test('shows Login without a token', () => {
    (getAccessToken as jest.Mock).mockReturnValue(null);
    (useAuth as jest.Mock).mockReturnValue({ user: null, isAuthenticated: false, isLoading: false, refetch });
    renderNav();

    expect(screen.getByRole('link', { name: 'Login' })).toHaveAttribute('href', '/login');
    expect(refetch).not.toHaveBeenCalled();
  });
});
