import axios from 'axios';
import { AlertCircle, CheckCircle, CloudUpload, Loader2 } from 'lucide-react';
import React, { useCallback, useRef, useState } from 'react';

import Button from './ui/Button';

import { confirmMediaUpload, requestMediaUploadUrl } from '@/js/api';

interface FileUploadZoneProps {
  eventUuid: string;
  albumUuid: string;
  userId: number;
  onUploadComplete: () => void;
}

interface UploadItem {
  id: string;
  file: File;
  progress: number;
  status: 'pending' | 'uploading' | 'confirming' | 'done' | 'error' | 'rejected';
  error?: string;
}

const ACCEPTED_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'audio/mpeg',
  'video/mp4',
  'video/quicktime',
];

const ACCEPT_STRING = '.jpg,.jpeg,.png,.gif,.webp,.pdf,.mp3,.mp4,.mov';
const ACCEPTED_LABEL = 'JPG, PNG, GIF, WEBP, PDF, MP3, MP4, MOV';

// Mirrors the S3 upload policy limit on the backend.
const MAX_FILE_SIZE_MB = 100;
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
const MAX_CONCURRENT_UPLOADS = 3;

const getRejectionReason = (file: File): string | undefined => {
  if (!ACCEPTED_TYPES.includes(file.type)) return `Unsupported file type. Allowed: ${ACCEPTED_LABEL}.`;
  if (file.size > MAX_FILE_SIZE_BYTES) return `File is larger than ${MAX_FILE_SIZE_MB} MB.`;
  return undefined;
};

const STATUS_LABELS: Record<Exclude<UploadItem['status'], 'uploading'>, string> = {
  pending: 'Pending',
  confirming: 'Confirming...',
  done: 'Done',
  error: 'Failed',
  rejected: 'Not uploaded',
};

const isFailed = (item: UploadItem): boolean => item.status === 'error' || item.status === 'rejected';
const isFinished = (item: UploadItem): boolean => item.status === 'done' || isFailed(item);

let uploadIdCounter = 0;

const FileUploadZone = ({ eventUuid, albumUuid, userId, onUploadComplete }: FileUploadZoneProps) => {
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const queueRef = useRef<UploadItem[]>([]);
  const activeCountRef = useRef(0);

  const updateUpload = useCallback((id: string, patch: Partial<UploadItem>) => {
    setUploads((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const uploadFile = useCallback(
    async (item: UploadItem) => {
      try {
        updateUpload(item.id, { status: 'uploading', progress: 0 });

        const presignedResponse = await requestMediaUploadUrl({
          event_uuid: eventUuid,
          album_uuid: albumUuid,
          file_name: item.file.name,
          content_type: item.file.type || 'application/octet-stream',
        });

        const { url, fields, s3_key, file_uuid } = presignedResponse.data;

        const formData = new FormData();
        Object.entries(fields).forEach(([key, value]) => {
          formData.append(key, value);
        });
        // S3 requires the file field to be appended last.
        formData.append('file', item.file);

        await axios.post(url, formData, {
          onUploadProgress: (progressEvent) => {
            const percent = progressEvent.total ? Math.round((progressEvent.loaded / progressEvent.total) * 100) : 0;
            updateUpload(item.id, { progress: percent });
          },
        });

        updateUpload(item.id, { status: 'confirming', progress: 100 });

        await confirmMediaUpload({
          event_uuid: eventUuid,
          album_uuid: albumUuid,
          s3_key,
          file_type: item.file.type || 'application/octet-stream',
          file_name: item.file.name,
          user_id: userId,
          file_uuid,
        });

        updateUpload(item.id, { status: 'done' });
        onUploadComplete();
      } catch (error) {
        const message = axios.isAxiosError(error) ? error.response?.data?.error || error.message : 'Upload failed';
        updateUpload(item.id, { status: 'error', error: message });
      }
    },
    [eventUuid, albumUuid, userId, updateUpload, onUploadComplete],
  );

  const processQueue = useCallback(() => {
    const startNext = () => {
      while (activeCountRef.current < MAX_CONCURRENT_UPLOADS && queueRef.current.length > 0) {
        const item = queueRef.current.shift()!;
        activeCountRef.current += 1;
        // uploadFile handles its own errors and never rejects.
        uploadFile(item).finally(() => {
          activeCountRef.current -= 1;
          startNext();
        });
      }
    };
    startNext();
  }, [uploadFile]);

  const handleFiles = useCallback(
    (files: FileList | File[]) => {
      const newItems: UploadItem[] = Array.from(files).map((file) => {
        const rejection = getRejectionReason(file);
        return {
          id: `upload-${++uploadIdCounter}`,
          file,
          progress: 0,
          status: rejection ? ('rejected' as const) : ('pending' as const),
          error: rejection,
        };
      });

      setUploads((prev) => [...prev, ...newItems]);
      queueRef.current.push(...newItems.filter((item) => item.status === 'pending'));
      processQueue();
    },
    [processQueue],
  );

  const handleDrop = useCallback(
    (dropEvent: React.DragEvent) => {
      dropEvent.preventDefault();
      setIsDragOver(false);
      handleFiles(dropEvent.dataTransfer.files);
    },
    [handleFiles],
  );

  const handleInputChange = useCallback(
    (inputEvent: React.ChangeEvent<HTMLInputElement>) => {
      if (inputEvent.target.files) {
        handleFiles(inputEvent.target.files);
        inputEvent.target.value = '';
      }
    },
    [handleFiles],
  );

  const clearCompleted = () => {
    setUploads((prev) => prev.filter((item) => !isFinished(item)));
  };

  const hasFinished = uploads.some(isFinished);

  const statusIcon = (item: UploadItem) => {
    if (item.status === 'done') return <CheckCircle className="h-4 w-4 text-emerald-500" />;
    if (isFailed(item)) return <AlertCircle className="h-4 w-4 text-red-500" />;
    if (item.status === 'uploading' || item.status === 'confirming') return <Loader2 className="h-4 w-4 animate-spin text-brand-500" />;
    return null;
  };

  return (
    <div className="space-y-3">
      <div
        className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 transition-all duration-200 ${isDragOver ? 'border-brand-500 bg-brand-50' : 'border-border-strong hover:border-brand-400'}`}
        onDragOver={(dragEvent) => {
          dragEvent.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={handleDrop}
      >
        <CloudUpload className={`mb-3 h-10 w-10 ${isDragOver ? 'text-brand-500' : 'text-ink-faint'}`} />
        <p className="mb-2 text-sm text-ink-muted">Drag and drop files here, or</p>
        <Button size="sm" variant="secondary" onClick={() => inputRef.current?.click()}>
          Browse Files
        </Button>
        <p className="mt-2 text-xs text-ink-faint">{ACCEPTED_LABEL} · up to {MAX_FILE_SIZE_MB} MB each</p>
        <input ref={inputRef} className="hidden" type="file" multiple accept={ACCEPT_STRING} onChange={handleInputChange} />
      </div>

      {uploads.length > 0 && (
        <div className="space-y-2">
          {uploads.map((item) => (
            <div key={item.id} className="rounded-lg border border-border-subtle bg-surface-1 px-3 py-2.5">
              <div className="flex items-center justify-between text-sm">
                <span className="truncate text-ink">{item.file.name}</span>
                <span className="ml-2 flex shrink-0 items-center gap-1.5 text-xs font-medium">
                  {statusIcon(item)}
                  <span className={item.status === 'done' ? 'text-emerald-600' : isFailed(item) ? 'text-red-600' : 'text-ink-muted'}>
                    {item.status === 'uploading' ? `${item.progress}%` : STATUS_LABELS[item.status]}
                  </span>
                </span>
              </div>
              {(item.status === 'uploading' || item.status === 'confirming') && (
                <div className="mt-1.5 h-1.5 rounded-full bg-surface-3">
                  <div className="h-1.5 rounded-full bg-brand-600 transition-all duration-300" style={{ width: `${item.progress}%` }} />
                </div>
              )}
              {isFailed(item) && item.error && (
                <p className="mt-1 text-xs text-red-500">{item.error}</p>
              )}
            </div>
          ))}
          {hasFinished && (
            <button className="text-xs text-ink-muted hover:text-ink transition-colors" type="button" onClick={clearCompleted}>
              Clear completed
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default FileUploadZone;
