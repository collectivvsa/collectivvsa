// The console's three chats and who reads each: the operators' own, the labor organizers' own, and
// the one they share.
import type { Pool } from 'pg';
import { adminAvatarRef } from './avatarRef.js';
import { toAdminRole, type AdminRole } from './repository.js';

export type ChatRoom = 'operators' | 'professionals' | 'shared';

export const ROOM_ROLES: Readonly<Record<ChatRoom, readonly AdminRole[]>> = {
  operators: ['operator'],
  professionals: ['professional'],
  shared: ['operator', 'professional'],
};

export interface RoomPerson {
  adminId: string;
  displayName: string;
  avatar: string | null;
  emblemColor: string | null;
  role: AdminRole;
}

// Who reads a chat, for its @ picker: the name, avatar and kind of account each shows there. Never a real
// name or an email address, which stay on the operators' Team tab.
export async function peopleInRoom(pool: Pool, room: ChatRoom): Promise<RoomPerson[]> {
  const { rows } = await pool.query<{
    id: string;
    username: string;
    support_display_name: string | null;
    support_avatar: string | null;
    support_emblem_color: string | null;
    role: string;
  }>(
    `select id, username, support_display_name, support_avatar, support_emblem_color, role
       from admin_accounts
      where revoked_at is null and role = any($1::text[]) and ($2 or support_display_name is not null)
      order by coalesce(support_display_name, username) asc, username asc`,
    [[...ROOM_ROLES[room]], room !== 'shared'],
  );
  return rows.map((r) => ({
    adminId: r.id,
    displayName: r.support_display_name ?? r.username,
    avatar: adminAvatarRef(r.support_avatar, r.id),
    emblemColor: r.support_emblem_color,
    role: toAdminRole(r.role),
  }));
}
