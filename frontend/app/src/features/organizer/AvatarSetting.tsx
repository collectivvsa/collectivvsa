// In the organizer's Settings: their display name, avatar and emblem, with a preview of their badge. The
// avatar and the emblem are each sent only when their Save is pressed, and members see them on the
// organizer's badge and posts.
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AvatarPicker } from '../../components/avatars';
import { DraftActions, useDraftChoice } from '../../components/DraftChoice';
import { ParticipantBadge } from './ParticipantBadge';
import { OrganizerUsernameSetting } from './OrganizerUsernameSetting';
import { EmblemPicker } from '../../components/EmblemPicker';
import { useAuth } from '../../auth/AuthContext';
import { getInitiative, updateOrganizerAvatar, updateOrganizerEmblem } from '../../api/initiatives';
import { patchOrganizerPostAvatars } from '../../api/postsCache';
import type { InitiativeSummary, ParticipantSelf } from '../../api/types';
import { workplaceText } from '../vouch/workplace';
import { useOrganizerOwnName } from './useOrganizerOwnName';

export function AvatarSetting({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const initiativeQuery = useQuery({ queryKey: ['initiative', initiativeId], queryFn: () => getInitiative(initiativeId, authFetch) });

  const save = useMutation({
    mutationFn: (avatar: string) => updateOrganizerAvatar(authFetch, initiativeId, avatar),
    onSuccess: (result) => {
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old ? { ...old, organizerAvatar: result.avatar } : old,
      );
      patchOrganizerPostAvatars(queryClient, initiativeId, { authorAvatar: result.avatar });
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) =>
        old ? { ...old, avatar: result.avatar } : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['members', initiativeId] });
      void queryClient.invalidateQueries({ queryKey: ['initiative-data', initiativeId] });
    },
  });

  const saveEmblem = useMutation({
    mutationFn: (emblem: string | null) => updateOrganizerEmblem(authFetch, initiativeId, emblem),
    onSuccess: (result) => {
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old ? { ...old, organizerEmblem: result.organizerEmblem } : old,
      );
      patchOrganizerPostAvatars(queryClient, initiativeId, { authorEmblem: result.organizerEmblem });
      queryClient.invalidateQueries({ queryKey: ['initiative-data', initiativeId] });
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) =>
        old ? { ...old, emblem: result.organizerEmblem } : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['members', initiativeId] });
    },
  });

  const current = initiativeQuery.data?.organizerAvatar ?? 'cat';
  const currentEmblem = initiativeQuery.data?.organizerEmblem ?? null;

  const avatarDraft = useDraftChoice(current);
  const emblemDraft = useDraftChoice(currentEmblem);
  const displayName = useOrganizerOwnName(initiativeId);
  const domain = initiativeQuery.data ? workplaceText(initiativeQuery.data) : '';

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-[190px_1fr] sm:gap-x-4 sm:gap-y-0">
      <div className="w-[190px] justify-self-center sm:col-start-1 sm:row-start-2 sm:mt-4 sm:justify-self-start">
        <ParticipantBadge
          username={displayName || t('avatar.organizerNameFallback')}
          subtitle={t('avatar.organizerRole')}
          avatar={avatarDraft.value}
          emblem={emblemDraft.value}
          standing="organizer"
          domain={domain}
          muted={false}
        />
      </div>

      <div className="bg-surface border-2 border-border rounded-md p-5 shadow-lg sm:col-span-2 sm:col-start-1 sm:row-start-1 sm:rounded-b-none sm:border-b-0">
        <OrganizerUsernameSetting initiativeId={initiativeId} bare />
      </div>

      <div className="min-w-0 bg-surface border-2 border-border rounded-md p-5 shadow-lg sm:col-start-2 sm:row-start-2 sm:rounded-t-none sm:border-t-0">
        <div className="font-display text-base font-semibold">{t('avatar.heading')}</div>
        <p className="text-muted text-xs mb-4">{t('avatar.organizerBody')}</p>
        <AvatarPicker value={avatarDraft.value} onSelect={avatarDraft.choose} disabled={save.isPending} />
        <DraftActions
          dirty={avatarDraft.dirty}
          pending={save.isPending}
          onSave={() => save.mutate(avatarDraft.value, { onSuccess: avatarDraft.clear })}
          onDiscard={avatarDraft.clear}
          what={t('draftChoice.avatarWhat')}
        />

        <div className="mt-5 pt-4 border-t border-border">
          <EmblemPicker
            value={emblemDraft.value}
            onChange={emblemDraft.choose}
            disabled={saveEmblem.isPending}
            hint={t('emblem.hint')}
          />
          <DraftActions
            dirty={emblemDraft.dirty}
            pending={saveEmblem.isPending}
            onSave={() => saveEmblem.mutate(emblemDraft.value, { onSuccess: emblemDraft.clear })}
            onDiscard={emblemDraft.clear}
            what={t('draftChoice.emblemWhat')}
          />
        </div>
      </div>
    </div>
  );
}
