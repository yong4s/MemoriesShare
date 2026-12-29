import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { GuestLink, listGuestLinks, revokeGuestLink } from '@/js/api';
import CreateGuestLinkModal from '@/js/components/CreateGuestLinkModal';
import { quietButton, secondaryButton, sectionTitle } from '@/js/components/neutralStyles';
import { ConfirmDialog } from '@/js/components/ui';
import { extractBackendErrorMessage } from '@/js/utils';

interface GuestLinksCardProps {
  eventUuid: string;
  eventName: string;
}

const formatDay = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

const formatStatus = (link: GuestLink): string => {
  if (link.status === 'revoked') return link.revoked_at ? `Revoked ${formatDay(link.revoked_at)}` : 'Revoked';
  if (link.status === 'expired') return `Expired ${formatDay(link.expires_at)}`;
  return `${link.status === 'full' ? 'Full' : 'Active'}, expires ${formatDay(link.expires_at)}`;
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
      setErrorMessage(extractBackendErrorMessage(error, 'Guest links did not load.'));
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
      setErrorMessage(extractBackendErrorMessage(error, 'The link was not revoked. Try again.'));
    } finally {
      setIsRevoking(false);
      setLinkToRevoke(null);
    }
  };

  return (
    <section aria-labelledby="event-guest-links-title" className="mt-12">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className={sectionTitle} id="event-guest-links-title">
          Guest QR links
        </h2>
        <button className={secondaryButton} type="button" onClick={() => setShowCreateModal(true)}>
          New guest link
        </button>
      </div>
      <p className="mt-2 text-ink-muted">Guests scan the code, type a name and add photos. No account needed.</p>

      {errorMessage && (
        <p className="mt-4 text-ink" role="alert">
          {errorMessage}
        </p>
      )}
      {!isLoading && !errorMessage && links.length === 0 && <p className="mt-4 text-ink-muted">No guest links yet.</p>}

      {links.length > 0 && (
        <ul className="mt-6 space-y-4">
          {links.map((link) => {
            const label = link.label || 'Untitled link';
            return (
              <li key={link.link_uuid} className="flex min-h-12 items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-ink wrap-anywhere">{label}</p>
                  <p className="text-ink-muted">
                    {link.guests_joined} of {link.max_guests} guests joined. {formatStatus(link)}
                  </p>
                </div>
                {(link.status === 'active' || link.status === 'full') && (
                  <button
                    aria-label={`Revoke ${label}`}
                    className={`${quietButton} -mr-6`}
                    type="button"
                    onClick={() => setLinkToRevoke(link)}
                  >
                    Revoke
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {showCreateModal &&
        createPortal(
          <CreateGuestLinkModal
            eventName={eventName}
            eventUuid={eventUuid}
            onClose={() => setShowCreateModal(false)}
            onCreated={loadLinks}
          />,
          document.body,
        )}
      {linkToRevoke &&
        createPortal(
          <ConfirmDialog
            confirmLabel="Revoke"
            isLoading={isRevoking}
            message={`Revoke "${linkToRevoke.label || 'Untitled link'}"? Its QR code stops working for new guests straight away. Guests who already joined keep their access.`}
            title="Revoke Guest Link"
            variant="danger"
            onCancel={() => setLinkToRevoke(null)}
            onConfirm={handleRevoke}
          />,
          document.body,
        )}
    </section>
  );
};

export default GuestLinksCard;
