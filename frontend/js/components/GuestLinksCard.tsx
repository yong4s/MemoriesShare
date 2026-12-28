import { Plus, QrCode } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';

import CreateGuestLinkModal from './CreateGuestLinkModal';
import { Badge, Button, Card, ConfirmDialog } from './ui';

import { GuestLink, GuestLinkStatus, listGuestLinks, revokeGuestLink } from '@/js/api';
import { extractBackendErrorMessage } from '@/js/utils';

interface GuestLinksCardProps {
  eventUuid: string;
  eventName: string;
}

type StatusBadgeVariant = 'accepted' | 'declined' | 'pending' | 'maybe';

const STATUS_BADGES: Record<GuestLinkStatus, { variant: StatusBadgeVariant; label: string }> = {
  active: { variant: 'accepted', label: 'Active' },
  revoked: { variant: 'declined', label: 'Revoked' },
  expired: { variant: 'pending', label: 'Expired' },
  full: { variant: 'maybe', label: 'Full' },
};

const formatDay = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

const formatValidity = (link: GuestLink): string => {
  if (link.status === 'revoked' && link.revoked_at) return `Revoked ${formatDay(link.revoked_at)}`;
  return `${link.status === 'expired' ? 'Expired' : 'Expires'} ${formatDay(link.expires_at)}`;
};

const GuestLinksCard = ({ eventUuid, eventName }: GuestLinksCardProps) => {
  const [links, setLinks] = useState<GuestLink[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [linkToRevoke, setLinkToRevoke] = useState<GuestLink | null>(null);
  const [isRevoking, setIsRevoking] = useState(false);

  const loadLinks = useCallback(async () => {
    try {
      const { data } = await listGuestLinks(eventUuid);
      setLinks(data.guest_links ?? []);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(extractBackendErrorMessage(error, 'Failed to load guest links.'));
    } finally {
      setIsLoading(false);
    }
  }, [eventUuid]);

  useEffect(() => {
    loadLinks();
  }, [loadLinks]);

  const handleRevoke = async () => {
    if (!linkToRevoke) return;
    setIsRevoking(true);
    try {
      await revokeGuestLink(eventUuid, linkToRevoke.link_uuid);
      await loadLinks();
    } catch (error) {
      setErrorMessage(extractBackendErrorMessage(error, 'Failed to revoke guest link.'));
    } finally {
      setIsRevoking(false);
      setLinkToRevoke(null);
    }
  };

  return (
    <Card padding="lg">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <QrCode className="h-5 w-5 text-brand-500" />
          <h3 className="text-lg font-semibold text-ink">Guest QR Links</h3>
        </div>
        <Button icon={<Plus className="h-3.5 w-3.5" />} size="sm" onClick={() => setShowCreateModal(true)}>
          New
        </Button>
      </div>
      <p className="mb-3 text-sm text-ink-muted">Guests scan, type a name and upload photos. No account needed.</p>

      {isLoading && <p className="text-sm text-ink-muted">Loading guest links...</p>}
      {errorMessage && <p className="mb-2 text-sm text-crimson-700">{errorMessage}</p>}
      {!isLoading && !errorMessage && links.length === 0 && <p className="text-sm text-ink-muted">No guest links yet.</p>}

      {links.length > 0 && (
        <ul className="divide-y divide-border-subtle">
          {links.map((link) => {
            const badge = STATUS_BADGES[link.status] ?? STATUS_BADGES.expired;
            const canRevoke = link.status === 'active' || link.status === 'full';
            return (
              <li key={link.link_uuid} className="py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="min-w-0 truncate text-sm font-medium text-ink">{link.label || 'Untitled link'}</p>
                  <Badge variant={badge.variant}>{badge.label}</Badge>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className="text-xs text-ink-faint">
                    {link.guests_joined} of {link.max_guests} guests joined · {formatValidity(link)}
                  </p>
                  {canRevoke && (
                    <button
                      className="shrink-0 text-xs font-medium text-crimson-700 transition-colors hover:underline"
                      type="button"
                      onClick={() => setLinkToRevoke(link)}
                    >
                      Revoke
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {showCreateModal && (
        <CreateGuestLinkModal
          eventName={eventName}
          eventUuid={eventUuid}
          onClose={() => setShowCreateModal(false)}
          onCreated={loadLinks}
        />
      )}
      {linkToRevoke && (
        <ConfirmDialog
          confirmLabel="Revoke"
          isLoading={isRevoking}
          message={`Revoke "${linkToRevoke.label || 'Untitled link'}"? Its QR code stops working for new guests straight away. Guests who already joined keep their access.`}
          title="Revoke Guest Link"
          variant="danger"
          onCancel={() => setLinkToRevoke(null)}
          onConfirm={handleRevoke}
        />
      )}
    </Card>
  );
};

export default GuestLinksCard;
