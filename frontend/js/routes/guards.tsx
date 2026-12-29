import { Navigate, Outlet, useLocation } from 'react-router';

import { LoadingSpinner } from '@/js/components/ui';
import { useAuth } from '@/js/context/AuthContext';
import { getAccessToken } from '@/js/utils';

const isAuthenticated = (): boolean => Boolean(getAccessToken());

export const GuestRoute = () => {
  if (isAuthenticated()) {
    return <Navigate replace to="/events" />;
  }

  return <Outlet />;
};

export const ProtectedRoute = () => {
  const location = useLocation();

  if (!isAuthenticated()) {
    const next = encodeURIComponent(`${location.pathname}${location.search}${location.hash}`);
    return <Navigate replace to={`/login?next=${next}`} />;
  }

  return <Outlet />;
};

/** Pages the backend refuses to anonymous guests (event creation, account settings). */
export const RegisteredRoute = () => {
  const { user, isLoading } = useAuth();

  if (isLoading) return <LoadingSpinner />;
  if (user?.is_anonymous_guest) return <Navigate replace to="/events" />;

  return <Outlet />;
};
