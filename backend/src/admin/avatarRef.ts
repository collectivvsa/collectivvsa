export function adminAvatarRefSql(alias: string): string {
  return `case when ${alias}.support_avatar = 'custom' then 'custom:' || ${alias}.id::text else ${alias}.support_avatar end`;
}

export function adminAvatarRef(supportAvatar: string | null, adminId: string | null): string | null {
  if (supportAvatar !== 'custom') return supportAvatar;
  return adminId ? `custom:${adminId}` : null;
}
