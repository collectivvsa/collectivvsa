// The console's Team tab: every operator, approver and labor organizer account, with the support name and avatar members
// see, and the real name and contact email each one set for the team. It shows no member or group data.
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Card } from '../components/ui';
import { Avatar, DEFAULT_AVATAR } from '../components/avatars';
import { operatorEmblem, professionalEmblem } from '../components/emblems';
import { listTeam } from '../api/admin';
import { useAdminAuth } from './AdminAuthContext';

export function TeamTab() {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const teamQuery = useQuery({ queryKey: ['admin', 'team'], queryFn: () => listTeam(adminFetch), retry: false });
  const members = teamQuery.data ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-note-bg border border-note-fg/30 text-note-fg rounded-md px-4 py-2.5 text-[13px]">
        {t('team.note')}
      </div>

      {teamQuery.isLoading ? (
        <p className="text-muted text-sm">{t('admin.dashboard.loading')}</p>
      ) : teamQuery.isError ? (
        <p role="alert" className="text-danger-fg text-sm">
          {t('team.loadError')}
        </p>
      ) : members.length === 0 ? (
        <p className="text-muted text-sm">{t('team.empty')}</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {members.map((m) => (
            <Card key={m.adminId ?? m.displayName} className="flex items-start gap-3">
              <Avatar
                avatarKey={m.avatar || DEFAULT_AVATAR}
                size={48}
                emblem={(m.role === 'professional' ? professionalEmblem : operatorEmblem)(m.emblemColor)}
              />
              <div className="min-w-0">
                <div className="font-display text-base font-semibold truncate">{m.displayName}</div>
                {m.role !== 'operator' && (
                  <div className="mt-0.5">
                    <span className="inline-block text-[9px] font-body font-bold uppercase tracking-wide text-muted border-2 border-border rounded-sm px-1.5 py-0.5">
                      {m.role === 'professional' ? t('team.roleProfessional') : t('team.roleApprover')}
                    </span>
                    <p className="text-[12px] text-muted leading-snug mt-1">
                      {m.role === 'professional' ? t('team.roleProfessionalNote') : t('team.roleApproverNote')}
                    </p>
                  </div>
                )}
                <div className="text-[13px] text-muted truncate">{m.realName || t('team.realNameUnset')}</div>
                {m.contactEmail ? (
                  <a href={`mailto:${m.contactEmail}`} className="text-[13px] text-teal underline break-all">
                    {m.contactEmail}
                  </a>
                ) : (
                  <div className="text-[13px] text-muted italic">{t('team.emailUnset')}</div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
