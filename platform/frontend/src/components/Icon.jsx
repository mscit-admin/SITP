// Line icons of one weight, 16 px. They stand beside a text or a label, so they say nothing themselves.
const P = {
  projects: 'M2.5 4.5a1 1 0 0 1 1-1h3l1.5 1.5h4.5a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z', tasks: 'M5.5 8l1.7 1.7L10.7 6.3M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z',
  chat: 'M2.5 4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.5V11H3.5a1 1 0 0 1-1-1zM5.5 6h5M5.5 8.3h3', bell: 'M4 7a4 4 0 0 1 8 0c0 3 1.5 4 1.5 4h-11S4 10 4 7zM6.7 13.3a1.5 1.5 0 0 0 2.6 0',
  admin: 'M2.5 5h7M12.5 5h1M2.5 11h1M6.5 11h7M11 3.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM5 9.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z',
  overview: 'M3 3h4v5H3zM9 3h4v3H9zM9 8h4v5H9zM3 10h4v3H3z', structure: 'M6 2.5h4v3H6zM2.5 10.5h4v3h-4zM9.5 10.5h4v3h-4zM8 5.5V8M4.5 10.5V8h7v2.5', board: 'M2.5 3h3v10h-3zM6.5 3h3v7h-3zM10.5 3h3v5h-3z',
  gantt: 'M2.5 4h6M5 8h6M8 12h5.5', schedule: 'M3.5 3.5h9a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM2.5 6.5h11M5.5 2v3M10.5 2v3', members: 'M6 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM2 13.5c0-2.3 1.8-3.5 4-3.5s4 1.2 4 3.5M10.5 3.3a2.3 2.3 0 0 1 0 4.4M11.8 10.3c1.4.4 2.2 1.5 2.2 3.2',
  audit: 'M8 13.5a5.5 5.5 0 1 0-5.3-4M2.5 6v3.5H6M8 5v3.2l2 1.3', settings: 'M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 2v1.6M8 12.4V14M2 8h1.6M12.4 8H14M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M3.8 12.2l1.1-1.1M11.1 4.9l1.1-1.1',
  users: 'M8 8a2.7 2.7 0 1 0 0-5.4A2.7 2.7 0 0 0 8 8zM3 13.5c0-2.5 2.2-3.7 5-3.7s5 1.2 5 3.7', permissions: 'M10.5 7.5a3 3 0 1 0-2.8-2L2.5 10.7v2.8h2.8v-1.7H7v-1.7l1.5-1.5a3 3 0 0 0 2-1.1zM11 4.7v.01', branding: 'M8 2.5a5.5 5.5 0 0 0 0 11c1.2 0 1.5-.8 1.2-1.6-.4-1 .3-1.9 1.3-1.9h1.2a1.8 1.8 0 0 0 1.8-1.9C13.3 4.9 11 2.5 8 2.5zM5.3 8v.01M6.5 5.5v.01M9.7 5.5v.01',
  announcements: 'M3 6.5v3h2l5 3v-9l-5 3zM12.5 6.3a2.5 2.5 0 0 1 0 3.4', calendar: 'M3.5 3.5h9a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM2.5 6.5h11M5.5 2v3M10.5 2v3M6 10l1.3 1.3L10 8.7', security: 'M8 2l5 1.8v3.7c0 3-2 5.3-5 6.5-3-1.2-5-3.5-5-6.5V3.8zM6 8l1.5 1.5L10.2 6.7',
  sessions: 'M2.5 4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1zM6 13.5h4M8 10.5v3', system: 'M2 8.5h2.5L6 4l3 8.5 1.8-4H14', search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.3 10.3l3.2 3.2', menu: 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11', side: 'M3.5 3h9a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM6.3 3v10',
  backups: 'M8 6.5c3 0 5-.8 5-2s-2-2-5-2-5 .8-5 2 2 2 5 2zM3 4.5v7c0 1.2 2 2 5 2s5-.8 5-2v-7M3 8c0 1.2 2 2 5 2s5-.8 5-2',
  email: 'M3.5 3.5h9a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM2.8 4.5L8 8.7l5.2-4.2',
  back: 'M9.5 4L5.5 8l4 4',
};
export default function Icon({ name, size = 16 }) {
  return <svg className={'icon i-' + name} viewBox="0 0 16 16" width={size} height={size} aria-hidden="true"><path d={P[name]} /></svg>;
}
