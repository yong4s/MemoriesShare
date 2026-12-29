import { Loader2 } from 'lucide-react';
import React from 'react';

import { Alert } from './ui';

import type { MediaExportState } from '@/js/hooks/useMediaExport';

interface ExportZipStatusProps {
  mediaExport: MediaExportState;
}

/** Progress, result and errors of a ZIP export started with useMediaExport. */
const ExportZipStatus = ({ mediaExport }: ExportZipStatusProps) => {
  const { phase, message, start, dismiss } = mediaExport;
  if (phase === 'idle' || !message) return null;

  if (phase === 'working') {
    return (
      <div className="mb-4">
        <Alert variant="info">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            {message} Large events can take a few minutes; you can keep using this page.
          </span>
        </Alert>
      </div>
    );
  }

  return (
    <div className="mb-4">
      <Alert variant={phase === 'ready' ? 'success' : 'error'} onDismiss={dismiss}>
        {message}{' '}
        <button className="font-medium underline underline-offset-2" type="button" onClick={start}>
          {phase === 'ready' ? 'Download again' : 'Try again'}
        </button>
      </Alert>
    </div>
  );
};

export default ExportZipStatus;
