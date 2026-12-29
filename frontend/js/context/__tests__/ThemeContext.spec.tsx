import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import ThemeToggle from '@/js/components/ui/ThemeToggle';
import { ThemeProvider } from '@/js/context/ThemeContext';

const mockSystemTheme = (isDark: boolean) => {
  window.matchMedia = jest.fn().mockReturnValue({
    matches: isDark,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  });
};

const renderToggle = () =>
  render(
    <ThemeProvider>
      <ThemeToggle />
    </ThemeProvider>,
  );

const pageTheme = () => document.documentElement.getAttribute('data-theme');

describe('ThemeProvider', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    mockSystemTheme(false);
  });

  test('keeps the chosen theme after a reload', () => {
    const { unmount } = renderToggle();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
    expect(pageTheme()).toBe('dark');

    unmount();
    document.documentElement.removeAttribute('data-theme');
    renderToggle();

    expect(pageTheme()).toBe('dark');
    expect(screen.getByRole('button', { name: 'Switch to light theme' })).toBeInTheDocument();
  });

  test('follows the system theme until the user chooses one', () => {
    mockSystemTheme(true);
    renderToggle();
    expect(pageTheme()).toBe('dark');
  });

  test('prefers the chosen theme over the system theme', () => {
    localStorage.setItem('mf-theme', 'light');
    mockSystemTheme(true);
    renderToggle();
    expect(pageTheme()).toBe('light');
  });
});
