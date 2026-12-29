import React, { useState } from 'react';
import { Link } from 'react-router';

import type { AlbumListItem, MediaFileItem } from '@/js/api';
import type { EventCoverState } from '@/js/hooks/useEventCover';

import EventCover from '@/js/components/EventCover';
import { quietButton, secondaryButton, sectionTitle } from '@/js/components/neutralStyles';

const INITIAL_COUNT = 6;

interface AlbumTileProps {
  album: AlbumListItem;
  eventUuid: string;
  /** Files of this album; `null` while loading, `undefined` when unavailable. */
  files: MediaFileItem[] | null | undefined;
}

const AlbumTile = ({ album, eventUuid, files }: AlbumTileProps) => {
  const [isBroken, setIsBroken] = useState(false);

  const latest = files?.find((file) => file.file_type.startsWith('image/') && file.thumbnail_url);
  let cover: EventCoverState = null;
  if (files === null) cover = undefined;
  else if (latest?.thumbnail_url && !isBroken) {
    cover = { fileUuid: latest.file_uuid, thumbnailUrl: latest.thumbnail_url, fetchedAt: 0 };
  }

  let note = album.is_public ? 'Public album' : null;
  if (files) note = `${files.length} ${files.length === 1 ? 'file' : 'files'}`;

  const hasCaption = cover !== null || Boolean(note);

  const title = (
    <h3 className="line-clamp-2 text-xl leading-7 font-semibold wrap-anywhere">
      <Link
        className="focus-ring-overlay after:absolute after:inset-0 after:rounded-2xl"
        title={album.name}
        to={`/events/${eventUuid}/albums/${album.album_uuid}`}
      >
        {album.name}
      </Link>
    </h3>
  );

  return (
    <article className="group relative flex min-w-0 flex-col rounded-2xl bg-surface-1 text-ink-muted shadow-soft-sm transition-shadow duration-200 hover:shadow-soft-md">
      <EventCover
        className={`aspect-3/2 shrink-0 ${hasCaption ? 'rounded-t-2xl' : 'rounded-2xl'}`}
        cover={cover}
        eventUuid={album.album_uuid}
        imageClassName="transition-transform duration-300 group-hover:scale-[1.02]"
        onError={() => setIsBroken(true)}
      >
        <div className="p-4">{title}</div>
      </EventCover>
      {hasCaption && (
        <div className="p-4">
          {cover !== null && <div className="mb-1 text-ink">{title}</div>}
          {note && <p>{note}</p>}
        </div>
      )}
    </article>
  );
};

interface EventAlbumsProps {
  albums: AlbumListItem[];
  eventUuid: string;
  files: MediaFileItem[] | null | undefined;
  canModify: boolean;
  onCreate: () => void;
}

const EventAlbums = ({ albums, eventUuid, files, canModify, onCreate }: EventAlbumsProps) => (
  <section aria-labelledby="event-albums-title" className="mt-12">
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <h2 className={sectionTitle} id="event-albums-title">
        Albums {albums.length > 0 && <span className="font-normal text-ink-muted">{albums.length}</span>}
      </h2>
      {canModify && (
        <button className={secondaryButton} type="button" onClick={onCreate}>
          Create album
        </button>
      )}
    </div>

    {albums.length === 0 ? (
      <p className="text-ink-muted">
        {canModify ? 'Create an album to add photos and videos.' : 'No albums yet.'}
      </p>
    ) : (
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {albums.slice(0, INITIAL_COUNT).map((album) => (
          <AlbumTile
            key={album.album_uuid}
            album={album}
            eventUuid={eventUuid}
            files={files && files.filter((file) => file.album_uuid === album.album_uuid)}
          />
        ))}
      </div>
    )}

    {albums.length > INITIAL_COUNT && (
      <div className="mt-6 text-center">
        <Link className={quietButton} to={`/events/${eventUuid}/albums`}>
          View all {albums.length} albums
        </Link>
      </div>
    )}
  </section>
);

export default EventAlbums;
