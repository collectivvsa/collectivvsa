// Turns an operator's stored support avatar into the reference the apps display: the chosen avatar's
// key, or for an uploaded picture, a reference built from the operator's account ID.

export function adminAvatarRefSql(alias: string): string {
  return `case when ${alias}.support_avatar = 'custom' then 'custom:' || ${alias}.id::text else ${alias}.support_avatar end`;
}

export function adminAvatarRef(supportAvatar: string | null, adminId: string | null): string | null {
  if (supportAvatar !== 'custom') return supportAvatar;
  return adminId ? `custom:${adminId}` : null;
}
