import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';

import { EventListItem, EventListParams, getMediaFileDownloadUrl, listEvents, listMediaFiles } from '@/js/api';
import { useAuth } from '@/js/context/AuthContext';
import MyEvents from '@/js/pages/MyEvents';

jest.mock('@/js/api', () => ({
  listEvents: jest.fn(),
  listMediaFiles: jest.fn(),
  getMediaFileDownloadUrl: jest.fn(),
}));

jest.mock('@/js/context/AuthContext', () => ({
  useAuth: jest.fn(),
}));

const buildEvent = (name: string, date: string, overrides: Partial<EventListItem> = {}): EventListItem => ({
  attending_count: 10,
  created_at: '2026-03-01T10:00:00Z',
  date,
  event_name: name,
  event_uuid: `uuid-${name}`,
  is_public: false,
  location: 'Kyiv',
  owner_name: 'Olena',
  time: '18:00:00',
  total_participants: 30,
  ...overrides,
});

const next = buildEvent('Launch Party', '2099-03-20');
const later = buildEvent('Summer Camp', '2099-07-01', { location: 'Lviv' });
const recent = buildEvent('Reunion', '2020-06-01');
const old = buildEvent('First Meetup', '2019-01-01');
const stranger = buildEvent('City Festival', '2099-05-05', { is_public: true });

const mockScopes = (scopes: Partial<Record<string, EventListItem[]>>) => {
  (listEvents as jest.Mock).mockImplementation(async ({ scope }: EventListParams) => ({
    data: { events: scopes[scope ?? 'all'] ?? [], pagination: { total_pages: 1 } },
  }));
};

const renderPage = () =>
  render(<RouterProvider router={createMemoryRouter([{ path: '/events', Component: MyEvents }], { initialEntries: ['/events'] })} />);

const headings = (container: HTMLElement) =>
  within(container)
    .getAllByRole('heading', { level: 3 })
    .map((node) => node.textContent);

describe('MyEvents', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (listMediaFiles as jest.Mock).mockResolvedValue({ data: { files: [] } });
    (useAuth as jest.Mock).mockReturnValue({ user: { id: 1 } });
  });

  test('shows only joined events to a guest without an account', async () => {
    (useAuth as jest.Mock).mockReturnValue({ user: { id: 2, is_anonymous_guest: true } });
    mockScopes({ all: [next] });
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Launch Party' })).toBeInTheDocument();
    expect(screen.getByText('Events you joined as a guest')).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  test('features the next event and groups the rest', async () => {
    mockScopes({ all: [old, later, recent, next], owned: [next] });
    renderPage();

    const featured = await screen.findByRole('region', { name: 'Next event' });
    expect(within(featured).getByRole('heading', { name: 'Launch Party' })).toBeInTheDocument();
    expect(within(featured).getAllByText('Owner')).toHaveLength(1);
    expect(within(featured).getByRole('link', { name: 'Open event' })).toHaveAttribute('href', '/events/uuid-Launch Party');
    expect(screen.getAllByText('Launch Party')).toHaveLength(1);

    expect(headings(screen.getByRole('region', { name: 'Upcoming' }))).toEqual(['Summer Camp']);
    expect(headings(screen.getByRole('region', { name: 'Past' }))).toEqual(['Reunion', 'First Meetup']);
  });

  test('features the latest event when all are past', async () => {
    mockScopes({ all: [old, recent] });
    renderPage();

    const featured = await screen.findByRole('region', { name: 'Latest event' });
    expect(within(featured).getByRole('heading', { name: 'Reunion' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Upcoming' })).not.toBeInTheDocument();
  });

  test('shows counts in tabs and moves between them with arrow keys', async () => {
    mockScopes({ all: [next, later], owned: [next], public: [stranger] });
    renderPage();

    const allTab = await screen.findByRole('tab', { name: 'All 2' });
    expect(screen.getByRole('tab', { name: 'My Events 1' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Joined 1' })).toBeInTheDocument();

    fireEvent.keyDown(allTab, { key: 'ArrowLeft' });
    const discoverTab = screen.getByRole('tab', { name: 'Discover 1' });
    expect(discoverTab).toHaveFocus();
    expect(discoverTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('City Festival')).toBeInTheDocument();
  });

  test('does not request photos of public events the user has not joined', async () => {
    mockScopes({ public: [stranger] });
    renderPage();

    fireEvent.click(await screen.findByRole('tab', { name: 'Discover 1' }));
    expect(await screen.findByText('City Festival')).toBeInTheDocument();
    expect(listMediaFiles).not.toHaveBeenCalled();
  });

  test('uses the latest photo as the cover', async () => {
    mockScopes({ all: [next] });
    (listMediaFiles as jest.Mock).mockResolvedValue({
      data: {
        files: [
          { file_uuid: 'video', file_type: 'video/mp4', thumbnail_url: null },
          { file_uuid: 'photo', file_type: 'image/jpeg', thumbnail_url: 'https://s3.test/thumb.jpg' },
        ],
      },
    });
    (getMediaFileDownloadUrl as jest.Mock).mockResolvedValue({ data: { download_url: 'https://s3.test/original.jpg' } });
    const { container } = renderPage();

    await waitFor(() => {
      expect(container.querySelector('img')).toHaveAttribute('src', 'https://s3.test/thumb.jpg');
    });
    expect(getMediaFileDownloadUrl).toHaveBeenCalledWith('photo');
  });

  test('searches by name and place', async () => {
    mockScopes({ all: [next, later] });
    renderPage();

    const search = await screen.findByRole('searchbox', { name: 'Search events' });
    fireEvent.change(search, { target: { value: 'lviv' } });
    expect(screen.getByText('Summer Camp')).toBeInTheDocument();
    expect(screen.queryByText('Launch Party')).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'nothing' } });
    expect(screen.getByText('No events found')).toBeInTheDocument();
  });

  test('loads every page of a long list', async () => {
    (listEvents as jest.Mock).mockImplementation(async ({ scope, page }: EventListParams) => ({
      data: {
        events: scope === 'all' ? [page === 1 ? next : later] : [],
        pagination: { total_pages: scope === 'all' ? 2 : 1 },
      },
    }));
    renderPage();

    expect(await screen.findByRole('tab', { name: 'All 2' })).toBeInTheDocument();
  });

  test('shows the empty state when there are no events', async () => {
    mockScopes({});
    renderPage();

    expect(await screen.findByText('No events yet')).toBeInTheDocument();
  });

  test('recovers from a failed load with Try again', async () => {
    (listEvents as jest.Mock).mockRejectedValue(new Error('Network Error'));
    renderPage();

    const retry = await screen.findByRole('button', { name: 'Try again' });
    mockScopes({ all: [next] });
    fireEvent.click(retry);

    expect(await screen.findByText('Launch Party')).toBeInTheDocument();
  });
});
