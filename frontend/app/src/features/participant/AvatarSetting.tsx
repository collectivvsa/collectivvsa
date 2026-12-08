// The member's identity settings: their name, the placeholder avatar shown on their messages and badge,
// and for a co-organizer an emblem. A choice is saved only on Save.
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AvatarPicker } from '../../components/avatars';
import { DraftActions, useDraftChoice } from '../../components/DraftChoice';
import { EmblemPicker } from '../../components/EmblemPicker';
import { ParticipantBadge } from '../organizer/ParticipantBadge';
import { ParticipantUsernameSetting } from './ParticipantUsernameSetting';
import { useAuth } from '../../auth/AuthContext';
import { getSelf, updateAvatar, updateCoOrganizerEmblem } from '../../api/participants';
import { invalidateAllChannels, patchParticipantPostAvatars } from '../../api/postsCache';
import type { ParticipantSelf } from '../../api/types';
import { useMyName } from '../e2ee/useMyName';

export function AvatarSetting({ initiativeId, domain }: { initiativeId: string; domain: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const selfQuery = useQuery({ queryKey: ['participant-self'], queryFn: () => getSelf(authFetch) });

  const save = useMutation({
    mutationFn: (avatar: string) => updateAvatar(authFetch, avatar),
    onSuccess: (result) => {
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) =>
        old ? { ...old, avatar: result.avatar } : old,
      );
      const handle = selfQuery.data?.handle;
      if (handle) patchParticipantPostAvatars(queryClient, initiativeId, handle, result.avatar);
      void queryClient.invalidateQueries({ queryKey: ['members', initiativeId] });
    },
  });

  const isLead = selfQuery.data?.coOrganizerState === 'accepted';
  const currentEmblem = selfQuery.data?.emblem ?? null;
  const saveEmblem = useMutation({
    mutationFn: (emblem: string | null) => updateCoOrganizerEmblem(authFetch, emblem),
    onSuccess: (result) => {
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) =>
        old ? { ...old, emblem: result.emblem } : old,
      );
      invalidateAllChannels(queryClient, initiativeId);
      void queryClient.invalidateQueries({ queryKey: ['members', initiativeId] });
    },
  });

  const current = selfQuery.data?.avatar ?? 'cat';
  const username = useMyName(selfQuery.data, initiativeId) ?? '';

  const avatarDraft = useDraftChoice(current);
  const emblemDraft = useDraftChoice(currentEmblem);

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-[190px_1fr] sm:gap-x-4 sm:gap-y-0">
      <div className="w-[190px] justify-self-center sm:col-start-1 sm:row-start-2 sm:mt-4 sm:justify-self-start">
        <ParticipantBadge
          username={username}
          subtitle={isLead ? t('coOrganizer.roleLabel') : t('avatar.memberRole')}
          avatar={avatarDraft.value}
          emblem={isLead ? emblemDraft.value : null}
          standing={isLead ? 'coOrganizer' : 'member'}
          domain={domain}
          muted={false}
        />
      </div>

      <div className="bg-surface border-2 border-border rounded-md p-5 shadow-lg sm:col-span-2 sm:col-start-1 sm:row-start-1 sm:rounded-b-none sm:border-b-0">
        <ParticipantUsernameSetting initiativeId={initiativeId} bare />
      </div>

      <div className="min-w-0 bg-surface border-2 border-border rounded-md p-5 shadow-lg sm:col-start-2 sm:row-start-2 sm:rounded-t-none sm:border-t-0">
        <div className="font-display text-base font-semibold">{t('avatar.heading')}</div>
        <p className="text-muted text-xs mb-4">{t('avatar.body')}</p>
        <AvatarPicker value={avatarDraft.value} onSelect={avatarDraft.choose} disabled={save.isPending} />
        <DraftActions
          dirty={avatarDraft.dirty}
          pending={save.isPending}
          onSave={() => save.mutate(avatarDraft.value, { onSuccess: avatarDraft.clear })}
          onDiscard={avatarDraft.clear}
          what={t('draftChoice.avatarWhat')}
        />

        {isLead && (
          <div className="mt-5 pt-4 border-t border-border">
            <EmblemPicker
              value={emblemDraft.value}
              onChange={emblemDraft.choose}
              disabled={saveEmblem.isPending}
              hint={t('emblem.coOrganizerHint')}
            />
            <DraftActions
              dirty={emblemDraft.dirty}
              pending={saveEmblem.isPending}
              onSave={() => saveEmblem.mutate(emblemDraft.value, { onSuccess: emblemDraft.clear })}
              onDiscard={emblemDraft.clear}
              what={t('draftChoice.emblemWhat')}
            />
          </div>
        )}
      </div>
    </div>
  );
}
