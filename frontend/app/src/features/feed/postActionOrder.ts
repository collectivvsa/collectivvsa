// The fixed order of a post's menu actions: edit, write, mute, report, delete. Visual only.
export const POST_ACTION_ORDER = {
  edit: 'order-1',
  write: 'order-2',
  mute: 'order-3',
  report: 'order-4',
  delete: 'order-5',
  error: 'order-6',
} as const;

export type PostAction = keyof typeof POST_ACTION_ORDER;
