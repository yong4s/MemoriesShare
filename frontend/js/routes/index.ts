import { createBrowserRouter } from 'react-router';

import AlbumDetail from '@/js/pages/AlbumDetail';
import AlbumList from '@/js/pages/AlbumList';
import CreateEvent from '@/js/pages/CreateEvent';
import EventDetails from '@/js/pages/EventDetails';
import GuestJoin from '@/js/pages/GuestJoin';
import Home from '@/js/pages/Home';
import JoinByInvite from '@/js/pages/JoinByInvite';
import Login from '@/js/pages/Login';
import MyEvents from '@/js/pages/MyEvents';
import Settings from '@/js/pages/Settings';
import Slideshow from '@/js/pages/Slideshow';
import { GuestRoute, ProtectedRoute, RegisteredRoute } from '@/js/routes/guards';
import RootLayout, { MainLayout } from '@/js/routes/RootLayout';

const router = createBrowserRouter([
  {
    Component: RootLayout,
    children: [
      {
        Component: MainLayout,
        children: [
          { index: true, Component: Home },
          {
            Component: GuestRoute,
            children: [{ path: 'login', Component: Login }],
          },
          {
            Component: ProtectedRoute,
            children: [
              { path: 'events', Component: MyEvents },
              { path: 'events/:eventUuid', Component: EventDetails },
              { path: 'events/:eventUuid/albums', Component: AlbumList },
              { path: 'events/:eventUuid/albums/:albumUuid', Component: AlbumDetail },
              { path: 'join', Component: JoinByInvite },
              {
                Component: RegisteredRoute,
                children: [
                  { path: 'events/new', Component: CreateEvent },
                  { path: 'settings', Component: Settings },
                ],
              },
            ],
          },
        ],
      },
      // Without the main navigation.
      { path: 'guest', Component: GuestJoin },
      {
        Component: ProtectedRoute,
        children: [{ path: 'events/:eventUuid/slideshow', Component: Slideshow }],
      },
    ],
  },
]);

export default router;
