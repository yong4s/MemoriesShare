import React from 'react';
import { Outlet } from 'react-router';

import TopNav from '@/js/components/TopNav';
import { AuthProvider } from '@/js/context/AuthContext';
import { ThemeProvider } from '@/js/context/ThemeContext';
import { ToastProvider } from '@/js/context/ToastContext';

const RootLayout = () => (
  <ThemeProvider>
    <AuthProvider>
      <ToastProvider>
        <div className="bg-mesh-animated min-h-screen">
          <Outlet />
        </div>
      </ToastProvider>
    </AuthProvider>
  </ThemeProvider>
);

/** Pages with the main navigation; /guest and the slideshow render without it. */
export const MainLayout = () => (
  <>
    <TopNav />
    <Outlet />
  </>
);

export default RootLayout;
