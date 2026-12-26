// Where each inbox's loaded conversations are kept in this console's memory.
import type { InboxOf } from '../api/admin';

export const inboxKey = (inbox: InboxOf): readonly [string, string] => (inbox === 'operators' ? ['admin', 'support'] : ['admin', 'professional-conversations']);
