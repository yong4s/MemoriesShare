import { X } from 'lucide-react';
import { toDataURL } from 'qrcode';
import React, { FormEvent, useEffect, useRef, useState } from 'react';

import { inviteGuest, issueEventPublicInviteLink } from '@/js/api';
import { primaryButton, secondaryButton } from '@/js/components/neutralStyles';
import { Input } from '@/js/components/ui';
import { extractBackendErrorMessage } from '@/js/utils';

const LINK_TTL_HOURS = 24;
const LINK_MAX_USES = 10_000;

interface InviteGuestModalProps {
  eventUuid: string;
  isOpen: boolean;
  onClose: () => void;
  onInvited: () => void;
}

const InviteGuestModal = ({ eventUuid, isOpen, onClose, onInvited }: InviteGuestModalProps) => {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [invite, setInvite] = useState<{ url: string; qrCode: string } | null>(null);
  const [isCreatingLink, setIsCreatingLink] = useState(false);
  const [linkMessage, setLinkMessage] = useState<string | null>(null);

  const [guestName, setGuestName] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [isInviting, setIsInviting] = useState(false);
  const [guestMessage, setGuestMessage] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (isOpen && !dialog?.open) dialog?.showModal();
    if (!isOpen && dialog?.open) dialog.close();
  }, [isOpen]);

  const createLink = async (): Promise<void> => {
    setLinkMessage(null);
    setIsCreatingLink(true);
    try {
      const response = await issueEventPublicInviteLink(eventUuid, {
        ttl_hours: LINK_TTL_HOURS,
        max_uses: LINK_MAX_USES,
      });
      const url = response.data.invite_url;
      const qrCode = await toDataURL(url, { errorCorrectionLevel: 'M', margin: 1, width: 320 });
      setInvite({ url, qrCode });
    } catch (error) {
      setLinkMessage(extractBackendErrorMessage(error, 'The link was not created. Try again.'));
    } finally {
      setIsCreatingLink(false);
    }
  };

  const copyLink = async (): Promise<void> => {
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(invite.url);
      setLinkMessage('Link copied.');
    } catch {
      setLinkMessage('Copying did not work. Select the link and copy it.');
    }
  };

  const onSubmit = async (formEvent: FormEvent<HTMLFormElement>): Promise<void> => {
    formEvent.preventDefault();
    setGuestMessage(null);
    setIsInviting(true);
    try {
      const email = guestEmail.trim();
      await inviteGuest(eventUuid, { guest_name: guestName.trim(), guest_email: email });
      setGuestMessage(`Invitation sent to ${email}.`);
      setGuestName('');
      setGuestEmail('');
      onInvited();
    } catch (error) {
      setGuestMessage(extractBackendErrorMessage(error, 'The invitation was not sent. Try again.'));
    } finally {
      setIsInviting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="invite-title"
      className="ui-neutral m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl bg-surface-1 p-0 text-base text-ink-muted shadow-soft-lg backdrop:bg-black/50"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onClose={onClose}
    >
      <div className="p-6">
        <div className="mb-6 flex items-center justify-between">
          <h2 className="text-2xl font-semibold text-ink" id="invite-title">
            Invite people
          </h2>
          <button
            aria-label="Close"
            className="focus-ring flex h-10 w-10 items-center justify-center rounded-lg text-ink transition-colors hover:bg-surface-2"
            type="button"
            onClick={onClose}
          >
            <X aria-hidden className="h-5 w-5" />
          </button>
        </div>

        <h3 className="text-xl font-semibold text-ink">Share a link</h3>
        <p className="mt-1 mb-4">Anyone with the link can join. It works for {LINK_TTL_HOURS} hours.</p>
        {invite ? (
          <div className="flex flex-col items-center gap-4 sm:flex-row">
            <img alt="Event invitation QR code" className="h-40 w-40 shrink-0 rounded-lg bg-white" src={invite.qrCode} />
            <div className="w-full min-w-0">
              <p className="mb-4 line-clamp-3 text-ink wrap-anywhere select-all">{invite.url}</p>
              <button className={secondaryButton} type="button" onClick={copyLink}>
                Copy link
              </button>
            </div>
          </div>
        ) : (
          <button className={secondaryButton} disabled={isCreatingLink} type="button" onClick={createLink}>
            {isCreatingLink ? 'Creating link...' : 'Create link and QR code'}
          </button>
        )}
        <p className="mt-2 min-h-6 text-ink" role="status">
          {linkMessage}
        </p>

        <h3 className="mt-6 text-xl font-semibold text-ink">Invite by email</h3>
        <form className="mt-4 space-y-4" onSubmit={onSubmit}>
          <Input
            required
            label="Guest name"
            minLength={2}
            type="text"
            value={guestName}
            onChange={(event) => setGuestName(event.target.value)}
          />
          <Input
            required
            label="Guest email"
            type="email"
            value={guestEmail}
            onChange={(event) => setGuestEmail(event.target.value)}
          />
          <button className={primaryButton} disabled={isInviting} type="submit">
            {isInviting ? 'Sending...' : 'Send invitation'}
          </button>
        </form>
        <p className="mt-2 min-h-6 text-ink wrap-anywhere" role="status">
          {guestMessage}
        </p>
      </div>
    </dialog>
  );
};

export default InviteGuestModal;
