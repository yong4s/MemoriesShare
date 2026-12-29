import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toDataURL } from 'qrcode';
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';

import {
  getEventDetails,
  getMediaFileDownloadUrl,
  getMyRsvp,
  inviteGuest,
  issueEventPublicInviteLink,
  listEventAlbums,
  listEventParticipants,
  listGuestLinks,
  listMediaFiles,
  removeEventParticipant,
  requestMediaExport,
  revokeGuestLink,
  updateMyRsvp,
} from '@/js/api';
import EventDetails from '@/js/pages/EventDetails';

jest.mock('@/js/api', () => ({
  getEventDetails: jest.fn(),
  getMyRsvp: jest.fn(),
  issueEventPublicInviteLink: jest.fn(),
  listEventAlbums: jest.fn(),
  listEventParticipants: jest.fn(),
  listMediaFiles: jest.fn(),
  getMediaFileDownloadUrl: jest.fn(),
  inviteGuest: jest.fn(),
  updateMyRsvp: jest.fn(),
  listGuestLinks: jest.fn(),
  revokeGuestLink: jest.fn(),
  removeEventParticipant: jest.fn(),
  requestMediaExport: jest.fn(),
}));

jest.mock('@/js/context/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 1,
      email: 'owner@example.com',
      display_name: 'Owner',
    },
    isAuthenticated: true,
    isLoading: false,
    refetch: jest.fn(),
  }),
}));

jest.mock('qrcode', () => ({
  toDataURL: jest.fn().mockResolvedValue('data:image/png;base64,test-qr'),
}));

const EVENT_UUID = '2f8f4c13-c8e9-4d8a-bb9f-2c93007f0ad0';

const event = {
  address: '',
  all_day: false,
  attending_count: 3,
  created_at: '2026-03-01T10:00:00Z',
  date: '2026-03-20',
  description: 'Bring good shoes',
  event_name: 'Launch Party',
  event_uuid: EVENT_UUID,
  is_public: true,
  location: 'Kyiv',
  maybe_count: 1,
  not_attending_count: 0,
  owner_id: 1,
  owner_email: 'owner@example.com',
  owner_name: 'Olena',
  pending_count: 2,
  time: '18:00:00',
  total_participants: 5,
  updated_at: '2026-03-01T10:00:00Z',
};

const buildFile = (index: number, type = 'image/jpeg') => ({
  file_uuid: `file-${index}`,
  file_name: `file-${index}`,
  file_type: type,
  file_size: 1,
  s3_key: '',
  album_uuid: index % 2 ? 'album-1' : 'album-2',
  created_at: '2026-03-01T10:00:00Z',
  thumbnail_url: type.startsWith('image/') ? `https://s3.test/${index}.jpg` : null,
});

const album = { album_uuid: 'album-1', event_name: 'Launch Party', name: 'Ceremony', description: '', is_public: false, created_at: '' };

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={[`/events/${EVENT_UUID}`]}>
      <Routes>
        <Route element={<EventDetails />} path="/events/:eventUuid" />
      </Routes>
    </MemoryRouter>,
  );

describe('EventDetails', () => {
  beforeAll(() => {
    // jsdom implements neither of these.
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
      this.open = false;
    };
    window.scrollTo = jest.fn();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (getEventDetails as jest.Mock).mockResolvedValue({ data: event });
    (getMyRsvp as jest.Mock).mockRejectedValue({ response: { status: 404 } });
    (listEventAlbums as jest.Mock).mockResolvedValue({ data: [album] });
    (listMediaFiles as jest.Mock).mockResolvedValue({ data: { files: [] } });
    (getMediaFileDownloadUrl as jest.Mock).mockResolvedValue({ data: { download_url: 'https://s3.test/original' } });
    (listEventParticipants as jest.Mock).mockResolvedValue({
      data: { participants: [{ id: 1, role: 'OWNER', rsvp_status: 'accepted', guest_name: '', user_name: 'Olena', created_at: '' }], count: 1 },
    });
    (listGuestLinks as jest.Mock).mockResolvedValue({ data: { guest_links: [], count: 0 } });
    (toDataURL as jest.Mock).mockResolvedValue('data:image/png;base64,test-qr');
    (issueEventPublicInviteLink as jest.Mock).mockResolvedValue({
      data: { invite_url: 'https://frontend.example.com/join?token=signed-token-value' },
    });
    Object.assign(navigator, { clipboard: { writeText: jest.fn().mockResolvedValue(undefined) } });
  });

  test('creates an invite link with a QR code', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Invite' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create link and QR code' }));

    await waitFor(() => {
      expect(issueEventPublicInviteLink).toHaveBeenCalledWith(EVENT_UUID, { max_uses: 10_000, ttl_hours: 24 });
    });
    expect(toDataURL).toHaveBeenCalledWith('https://frontend.example.com/join?token=signed-token-value', {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 320,
    });
    expect(await screen.findByAltText('Event invitation QR code')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByText('Link copied.')).toBeInTheDocument();
  });

  test('invites a guest by email', async () => {
    (inviteGuest as jest.Mock).mockResolvedValue({ data: {} });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Invite' }));
    fireEvent.change(screen.getByLabelText('Guest name'), { target: { value: 'Taras' } });
    fireEvent.change(screen.getByLabelText('Guest email'), { target: { value: 'taras@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));

    expect(await screen.findByText('Invitation sent to taras@example.com.')).toBeInTheDocument();
    expect(inviteGuest).toHaveBeenCalledWith(EVENT_UUID, { guest_name: 'Taras', guest_email: 'taras@example.com' });
  });

  test('supports nested event payload shape', async () => {
    (getEventDetails as jest.Mock).mockResolvedValue({ data: { event: { ...event, event_name: 'Nested Event' } } });
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Nested Event' })).toBeInTheDocument();
  });

  test('shows recent media first, reveals the rest and opens a video', async () => {
    (listMediaFiles as jest.Mock).mockResolvedValue({
      data: { files: [buildFile(0, 'video/mp4'), ...Array.from({ length: 14 }, (_, index) => buildFile(index + 1))] },
    });
    renderPage();

    const media = await screen.findByRole('region', { name: /Photos and videos/ });
    await waitFor(() => expect(within(media).getAllByRole('button', { name: /^Open / })).toHaveLength(12));
    expect(listMediaFiles).toHaveBeenCalledTimes(1);

    fireEvent.click(within(media).getByRole('button', { name: 'Show all 15' }));
    expect(within(media).getAllByRole('button', { name: /^Open / })).toHaveLength(15);

    const videoTile = within(media).getByRole('button', { name: 'Open video file-0' });
    fireEvent.click(videoTile);
    const lightbox = await screen.findByRole('dialog', { name: 'file-0' });
    await waitFor(() => expect(lightbox.querySelector('video')).toHaveAttribute('src', 'https://s3.test/original'));

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'file-0' })).not.toBeInTheDocument();
    expect(videoTile).toHaveFocus();

    expect(within(screen.getByRole('region', { name: /Albums/ })).getByText('7 files')).toBeInTheDocument();
  });

  test('lets a guest answer but not manage', async () => {
    (getEventDetails as jest.Mock).mockResolvedValue({ data: { ...event, owner_id: 7 } });
    (getMyRsvp as jest.Mock).mockResolvedValue({ data: { id: 2, role: 'GUEST', rsvp_status: 'pending' } });
    (updateMyRsvp as jest.Mock).mockResolvedValue({ data: { id: 2, role: 'GUEST', rsvp_status: 'maybe' } });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Maybe' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Maybe' })).toHaveAttribute('aria-pressed', 'true'));
    expect(updateMyRsvp).toHaveBeenCalledWith(EVENT_UUID, { rsvp_status: 'maybe' });

    expect(screen.queryByRole('button', { name: 'Invite' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Event actions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create album' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Guest QR links' })).not.toBeInTheDocument();
    expect(listGuestLinks).not.toHaveBeenCalled();
  });

  test('lets a moderator remove guests but not the owner or moderators', async () => {
    (getEventDetails as jest.Mock).mockResolvedValue({ data: { ...event, owner_id: 7 } });
    (getMyRsvp as jest.Mock).mockResolvedValue({ data: { id: 2, role: 'MODERATOR', rsvp_status: 'accepted' } });
    (removeEventParticipant as jest.Mock).mockResolvedValue({});
    const person = (id: number, role: string, user_name: string) => ({ id, role, user_name, guest_name: '', rsvp_status: 'accepted', created_at: '' });
    (listEventParticipants as jest.Mock).mockResolvedValue({
      data: { participants: [person(1, 'OWNER', 'Olena'), person(2, 'MODERATOR', 'Maria'), person(3, 'GUEST', 'Taras')], count: 3 },
    });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Remove Taras' }));
    expect(screen.queryByRole('button', { name: 'Remove Olena' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Maria' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText('Taras')).not.toBeInTheDocument());
    expect(removeEventParticipant).toHaveBeenCalledWith(EVENT_UUID, 3);
    expect(getEventDetails).toHaveBeenCalledTimes(2);
  });

  test('links to the slideshow and requests a ZIP', async () => {
    (listMediaFiles as jest.Mock).mockResolvedValue({ data: { files: [buildFile(1)] } });
    (requestMediaExport as jest.Mock).mockResolvedValue({ data: { export_uuid: 'export-1', status: 'failed', error_code: 'empty' } });
    renderPage();

    expect(await screen.findByRole('link', { name: 'Slideshow' })).toHaveAttribute('href', `/events/${EVENT_UUID}/slideshow`);
    fireEvent.click(await screen.findByRole('button', { name: 'Download ZIP' }));
    expect(await screen.findByText(/There were no files left to pack/)).toBeInTheDocument();
    expect(requestMediaExport).toHaveBeenCalledWith({ event_uuid: EVENT_UUID, album_uuid: undefined });
  });

  test('revokes a guest link', async () => {
    const link = { link_uuid: 'link-1', label: 'Table cards', expires_at: '2099-01-01T00:00:00Z', max_guests: 300, guests_joined: 4, revoked_at: null, status: 'active' };
    (listGuestLinks as jest.Mock)
      .mockResolvedValueOnce({ data: { guest_links: [link], count: 1 } })
      .mockResolvedValue({ data: { guest_links: [{ ...link, status: 'revoked', revoked_at: '2026-12-30T12:00:00Z' }], count: 1 } });
    (revokeGuestLink as jest.Mock).mockResolvedValue({});
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Revoke Table cards' }));
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    expect(await screen.findByText(/Revoked Dec 30, 2026/)).toBeInTheDocument();
    expect(revokeGuestLink).toHaveBeenCalledWith(EVENT_UUID, 'link-1');
  });

  test('lets a moderator edit but not delete', async () => {
    (getEventDetails as jest.Mock).mockResolvedValue({ data: { ...event, owner_id: 7 } });
    (getMyRsvp as jest.Mock).mockResolvedValue({ data: { id: 2, role: 'MODERATOR', rsvp_status: 'accepted' } });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Event actions' }));
    expect(screen.getByRole('button', { name: 'Edit event' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete event' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create album' })).not.toBeInTheDocument();
  });

  test('does not request photos or people for someone who has not joined', async () => {
    (getEventDetails as jest.Mock).mockResolvedValue({ data: { ...event, owner_id: 7 } });
    (listEventAlbums as jest.Mock).mockRejectedValue({ response: { status: 403 } });
    renderPage();

    expect(await screen.findByText('Only participants can see photos and videos of this event.')).toBeInTheDocument();
    expect(listMediaFiles).not.toHaveBeenCalled();
    expect(listEventParticipants).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: 'Will you come?' })).not.toBeInTheDocument();
  });

  test('recovers from a failed load', async () => {
    (getEventDetails as jest.Mock).mockRejectedValueOnce(new Error('Network Error'));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Launch Party' })).toBeInTheDocument();
  });
});
