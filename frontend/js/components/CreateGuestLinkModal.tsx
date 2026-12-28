import { Check, Copy, Download, QrCode, X } from 'lucide-react';
import { toDataURL } from 'qrcode';
import React, { FormEvent, useState } from 'react';

import { Alert, Button, Input } from './ui';

import { createGuestLink, GuestLinkCreated } from '@/js/api';
import { extractBackendErrorMessage } from '@/js/utils';

interface CreateGuestLinkModalProps {
  eventUuid: string;
  eventName: string;
  onClose: () => void;
  onCreated: (link: GuestLinkCreated) => void;
}

const HOUR_MS = 60 * 60 * 1000;
const LABEL_MAX_LENGTH = 100;
const MAX_GUESTS_LIMIT = 5000;
const DEFAULT_MAX_GUESTS = 300;
const DEFAULT_EXPIRY_DAYS = 30;
const MAX_EXPIRY_DAYS = 365;
// Large enough to print; the on-screen preview is scaled down.
const QR_SIZE = 1024;

const EXPIRY_PRESETS: { days: number; label: string }[] = [
  { days: 1, label: '1 day' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '3 months' },
  { days: 365, label: '1 year' },
];

// The server rejects anything past 365 days, so the longest preset keeps an hour of clock-skew margin.
const expiryFromDays = (days: number): string =>
  new Date(Date.now() + days * 24 * HOUR_MS - (days >= MAX_EXPIRY_DAYS ? HOUR_MS : 0)).toISOString();

const qrFileName = (eventName: string, label: string): string => {
  const slug = `${eventName} ${label}`
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'event'}-guest-qr.png`;
};

const CreateGuestLinkModal = ({ eventUuid, eventName, onClose, onCreated }: CreateGuestLinkModalProps) => {
  const [label, setLabel] = useState('');
  const [expiryDays, setExpiryDays] = useState(DEFAULT_EXPIRY_DAYS);
  const [maxGuests, setMaxGuests] = useState(String(DEFAULT_MAX_GUESTS));
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [created, setCreated] = useState<GuestLinkCreated | null>(null);
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string | null>(null);
  const [isCopied, setIsCopied] = useState(false);

  const guestCap = Number(maxGuests);
  const isGuestCapValid = Number.isInteger(guestCap) && guestCap >= 1 && guestCap <= MAX_GUESTS_LIMIT;

  const onSubmit = async (formEvent: FormEvent<HTMLFormElement>) => {
    formEvent.preventDefault();
    if (!isGuestCapValid) return;
    setErrorMessage(null);
    setIsLoading(true);

    try {
      const { data } = await createGuestLink(eventUuid, {
        label: label.trim(),
        expires_at: expiryFromDays(expiryDays),
        max_guests: guestCap,
      });
      setCreated(data);
      onCreated(data);
      // The link is already shown as text if the QR image cannot be drawn.
      setQrCodeDataUrl(
        await toDataURL(data.join_url, { errorCorrectionLevel: 'M', margin: 2, width: QR_SIZE }).catch(() => null),
      );
    } catch (error) {
      setErrorMessage(extractBackendErrorMessage(error, 'Failed to create guest link.'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.join_url);
      setIsCopied(true);
    } catch {
      setErrorMessage('Copy failed. Select the link and copy it manually.');
    }
  };

  // Once the link exists it cannot be shown again, so only the explicit button closes the dialog.
  const onBackdropClick = created ? undefined : onClose;

  return (
    <div className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-ink/50 p-4 backdrop-blur-sm" onClick={onBackdropClick}>
      <div
        aria-labelledby="guest-link-title"
        aria-modal="true"
        className="animate-slide-up my-auto w-full max-w-md rounded-2xl border border-border-subtle bg-surface-1 p-6 shadow-soft-lg"
        role="dialog"
        onClick={(clickEvent) => clickEvent.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-100 text-brand-600">
              <QrCode className="h-5 w-5" />
            </div>
            <h2 className="text-lg font-semibold text-ink" id="guest-link-title">
              {created ? 'Guest link ready' : 'New guest link'}
            </h2>
          </div>
          {!created && (
            <button aria-label="Close" className="rounded-lg p-1.5 text-ink-faint transition hover:bg-surface-2 hover:text-ink" type="button" onClick={onClose}>
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {errorMessage && (
          <div className="mb-3">
            <Alert variant="error">{errorMessage}</Alert>
          </div>
        )}

        {!created && (
          <form className="space-y-4" onSubmit={onSubmit}>
            <p className="text-sm text-ink-muted">
              Guests who scan this QR code type a name and can upload photos right away, with no account.
            </p>
            <Input
              label="Label (optional)"
              maxLength={LABEL_MAX_LENGTH}
              placeholder="e.g. Table cards"
              type="text"
              value={label}
              onChange={(changeEvent) => setLabel(changeEvent.target.value)}
            />

            <fieldset>
              <legend className="mb-1.5 block text-sm font-medium text-ink">Link works for</legend>
              <div className="flex flex-wrap gap-2">
                {EXPIRY_PRESETS.map((preset) => (
                  <button
                    key={preset.days}
                    aria-pressed={expiryDays === preset.days}
                    className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
                      expiryDays === preset.days
                        ? 'border-brand-500 bg-brand-50 text-brand-700'
                        : 'border-border-subtle text-ink-muted hover:border-border-strong hover:text-ink'
                    }`}
                    type="button"
                    onClick={() => setExpiryDays(preset.days)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-ink-faint">Pick a long period for a QR code you will print.</p>
            </fieldset>

            <Input
              error={isGuestCapValid ? undefined : `Enter a number from 1 to ${MAX_GUESTS_LIMIT}.`}
              inputMode="numeric"
              label="Guest limit"
              max={MAX_GUESTS_LIMIT}
              min={1}
              required
              type="number"
              value={maxGuests}
              onChange={(changeEvent) => setMaxGuests(changeEvent.target.value)}
            />

            <div className="flex justify-end gap-3 pt-2">
              <Button disabled={isLoading} variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={!isGuestCapValid} icon={<QrCode className="h-4 w-4" />} isLoading={isLoading} type="submit">
                Create link
              </Button>
            </div>
          </form>
        )}

        {created && (
          <div className="space-y-3">
            <Alert variant="warning">
              Save this now. For security the link and QR code are shown only once and cannot be displayed again after
              you close this dialog. If you lose them, create a new link.
            </Alert>

            {qrCodeDataUrl && (
              <div className="mx-auto max-w-[16rem] overflow-hidden rounded-xl border border-border-subtle bg-white p-2">
                <img alt="Guest link QR code" className="w-full" src={qrCodeDataUrl} />
              </div>
            )}
            <div className="rounded-lg bg-surface-2 p-2">
              <p className="select-all break-all text-xs text-ink-muted">{created.join_url}</p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button icon={isCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} size="sm" onClick={handleCopy}>
                {isCopied ? 'Copied' : 'Copy link'}
              </Button>
              {qrCodeDataUrl && (
                <a
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border-subtle bg-surface-1 px-3 py-1.5 text-xs font-medium text-ink shadow-soft-sm transition-all duration-200 hover:border-border-strong hover:bg-surface-2"
                  download={qrFileName(eventName, created.label)}
                  href={qrCodeDataUrl}
                >
                  <Download className="h-3.5 w-3.5" />
                  Download QR
                </a>
              )}
            </div>

            <div className="flex justify-end border-t border-border-subtle pt-3">
              <Button variant="secondary" onClick={onClose}>
                I have saved it, close
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default CreateGuestLinkModal;
