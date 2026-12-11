// The operator console's Settings tab, also used by approver accounts: language and look, the support
// identity members see, the real name and contact email shown to other operators, and, for operators
// only, their own notification emails.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Field, TextInput } from '../components/ui';
import { Avatar, AvatarPicker, DEFAULT_AVATAR } from '../components/avatars';
import { SelfBadge } from '../components/SelfBadge';
import { LanguageSetting } from '../components/LanguageSetting';
import { AppearanceSetting } from '../components/AppearanceSetting';
import { ThemeSetting } from '../components/ThemeSetting';
import {
  Emblem,
  OPERATOR_EMBLEM_COLORS,
  formatOperatorEmblem,
  formatOperatorEmblemColors,
  operatorEmblemColors,
  type OperatorEmblemColor,
} from '../components/emblems';
import {
  getAdminProfile,
  previewSupportAvatar,
  saveSupportAvatar,
  updateAdminProfile,
  type SupportAvatarTile,
} from '../api/admin';
import { useAdminAuth } from './AdminAuthContext';
import { NotificationSettingsCard } from './NotificationSettingsCard';

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('read_failed'));
    reader.readAsDataURL(file);
  });
}

// The support name, avatar and emblem colours shown to members above an operator's replies and beside
// their team chat messages. An uploaded picture is sent to make coloured tiles, and saving sends it again
// with the chosen colour.
function IdentityCard({ forApprover = false }: { forApprover?: boolean }) {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [avatarDraft, setAvatarDraft] = useState<string | null>(null);
  const [emblemDraft, setEmblemDraft] = useState<OperatorEmblemColor | null>(null);
  const [emblemSecondaryDraft, setEmblemSecondaryDraft] = useState<OperatorEmblemColor | null>(null);
  const [avatarStamp, setAvatarStamp] = useState<number | null>(null);
  const [modeDraft, setModeDraft] = useState<'set' | 'upload' | null>(null);
  const [saved, setSaved] = useState(false);
  const [uploadBase64, setUploadBase64] = useState<string | null>(null);
  const [tiles, setTiles] = useState<SupportAvatarTile[] | null>(null);
  const [uploadColor, setUploadColor] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const profileQuery = useQuery({
    queryKey: ['admin', 'profile'],
    queryFn: () => getAdminProfile(adminFetch),
    retry: false,
  });
  const stored = profileQuery.data;
  const name = nameDraft ?? stored?.supportDisplayName ?? '';
  const avatar = avatarDraft ?? stored?.supportAvatar ?? DEFAULT_AVATAR;
  const storedColors = operatorEmblemColors(stored?.supportEmblemColor);
  const emblemColor = emblemDraft ?? storedColors.primary;
  const emblemSecondary = emblemSecondaryDraft ?? storedColors.secondary;
  const emblemColumn = formatOperatorEmblemColors(emblemColor, emblemSecondary);
  const mode = modeDraft ?? (stored?.supportAvatar?.startsWith('custom') ? 'upload' : 'set');
  const setName = setNameDraft;
  const setAvatar = setAvatarDraft;
  const setMode = setModeDraft;

  const preview = useMutation({
    mutationFn: (base64: string) => previewSupportAvatar(adminFetch, base64),
    onSuccess: (res, base64) => {
      setUploadBase64(base64);
      setTiles(res.tiles);
      setUploadColor(res.tiles[0]?.color ?? null);
      setUploadError('');
    },
    onError: () => setUploadError(t('support.admin.avatarUploadError')),
  });

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setSaved(false);
    try {
      preview.mutate(await fileToBase64(file));
    } catch {
      setUploadError(t('support.admin.avatarUploadError'));
    }
  };

  const save = useMutation({
    mutationFn: async () => {
      if (mode === 'upload') {
        if (!hasNewUpload) {
          return updateAdminProfile(adminFetch, {
            supportDisplayName: name.trim() || null,
            supportEmblemColor: emblemColumn,
          });
        }
        await saveSupportAvatar(adminFetch, uploadBase64!, uploadColor!);
        return updateAdminProfile(adminFetch, {
          supportDisplayName: name.trim() || null,
          supportAvatar: 'custom',
          supportEmblemColor: emblemColumn,
        });
      }
      return updateAdminProfile(adminFetch, {
        supportDisplayName: name.trim() || null,
        supportAvatar: avatar,
        supportEmblemColor: emblemColumn,
      });
    },
    onSuccess: (profile) => {
      queryClient.setQueryData(['admin', 'profile'], profile);
      setNameDraft(null);
      setAvatarDraft(null);
      setEmblemDraft(null);
      setEmblemSecondaryDraft(null);
      setModeDraft(null);
      setAvatarStamp(Date.now());
      void queryClient.invalidateQueries({ queryKey: ['admin', 'support'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'operator-chat'] });
      setSaved(true);
    },
  });

  const hasNewUpload = Boolean(uploadBase64 && uploadColor);
  const keepsExistingCustom = (stored?.supportAvatar ?? '').startsWith('custom');
  const canSave = mode === 'set' || hasNewUpload || keepsExistingCustom;

  return (
    <Card>
      <h2 className="font-display text-lg font-semibold mb-1">{t('support.admin.identityHeading')}</h2>
      <p className="text-muted text-[13px] mb-3">
        {t(forApprover ? 'support.admin.identityIntroApprover' : 'support.admin.identityIntro')}
      </p>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <Field label={t('support.admin.displayNameLabel')} htmlFor="support-display-name">
          <TextInput
            id="support-display-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setSaved(false);
            }}
            maxLength={60}
            placeholder={t('support.admin.displayNamePlaceholder')}
          />
        </Field>

        <div>
          <div className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">
            {t('support.admin.avatarLabel')}
          </div>
          <div className="inline-flex rounded-sm border border-border overflow-hidden mb-3">
            {(['set', 'upload'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => {
                  setMode(m);
                  setSaved(false);
                }}
                className={`text-[12px] px-3 py-1 ${mode === m ? 'bg-gold/15 text-text' : 'text-muted hover:bg-surface'}`}
              >
                {t(m === 'set' ? 'support.admin.avatarModeSet' : 'support.admin.avatarModeUpload')}
              </button>
            ))}
          </div>

          {mode === 'set' ? (
            <AvatarPicker
              value={avatar.startsWith('custom') ? DEFAULT_AVATAR : avatar}
              onSelect={(key) => {
                setAvatar(key);
                setSaved(false);
              }}
              disabled={save.isPending}
            />
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-muted text-[13px]">{t('support.admin.avatarUploadHint')}</p>
              <div className="flex items-center gap-3">
                {avatar.startsWith('custom') && !tiles && <Avatar avatarKey={avatar} size={56} cacheBust={avatarStamp ?? undefined} />}
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void onFile(e.target.files?.[0])}
                />
                <Button variant="secondary" onClick={() => fileInput.current?.click()} disabled={preview.isPending || save.isPending}>
                  {preview.isPending ? t('support.admin.avatarUploading') : t('support.admin.avatarUploadCta')}
                </Button>
              </div>
              {uploadError && <p className="text-danger-fg text-[13px]">{uploadError}</p>}
              {tiles && (
                <div>
                  <div className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">
                    {t('support.admin.avatarColorLabel')}
                  </div>
                  <div role="radiogroup" aria-label={t('support.admin.avatarColorLabel')} className="flex flex-wrap gap-1.5">
                    {tiles.map((tile) => (
                      <button
                        key={tile.color}
                        type="button"
                        role="radio"
                        aria-checked={uploadColor === tile.color}
                        aria-label={tile.color}
                        onClick={() => {
                          setUploadColor(tile.color);
                          setSaved(false);
                        }}
                        className={`rounded-md p-0.5 border-2 ${uploadColor === tile.color ? 'border-gold' : 'border-transparent hover:border-border'}`}
                      >
                        <img src={tile.dataUri} width={40} height={40} alt="" aria-hidden="true" style={{ width: 40, height: 40 }} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div>
          <div className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">
            {t('support.admin.emblemColorLabel')}
          </div>
          <p className="text-muted text-[13px] mb-2">{t('support.admin.emblemNote')}</p>
          <div
            role="radiogroup"
            aria-label={t('support.admin.emblemColorLabel')}
            className="flex flex-wrap gap-1.5"
          >
            {OPERATOR_EMBLEM_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-checked={emblemColor === color}
                aria-label={t(`emblem.colors.${color}`)}
                title={t(`emblem.colors.${color}`)}
                onClick={() => {
                  setEmblemDraft(color);
                  setSaved(false);
                }}
                className={`grid h-11 w-11 shrink-0 place-items-center rounded-md border-2 cursor-pointer ${
                  emblemColor === color ? 'border-gold bg-gold/10' : 'border-transparent hover:border-border'
                }`}
              >
                <Emblem emblem={formatOperatorEmblem(color, emblemSecondary)} size={28} />
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">
            {t('support.admin.emblemSecondaryColorLabel')}
          </div>
          <p className="text-muted text-[13px] mb-2">{t('support.admin.emblemSecondaryNote')}</p>
          <div
            role="radiogroup"
            aria-label={t('support.admin.emblemSecondaryColorLabel')}
            className="flex flex-wrap gap-1.5"
          >
            {OPERATOR_EMBLEM_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-checked={emblemSecondary === color}
                aria-label={t(`emblem.colors.${color}`)}
                title={t(`emblem.colors.${color}`)}
                onClick={() => {
                  setEmblemSecondaryDraft(color);
                  setSaved(false);
                }}
                className={`grid h-11 w-11 shrink-0 place-items-center rounded-md border-2 cursor-pointer ${
                  emblemSecondary === color ? 'border-gold bg-gold/10' : 'border-transparent hover:border-border'
                }`}
              >
                <Emblem emblem={formatOperatorEmblem(emblemColor, color)} size={28} />
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button onClick={() => save.mutate()} disabled={save.isPending || !canSave}>
            {save.isPending ? t('support.admin.savingIdentity') : t('support.admin.saveIdentity')}
          </Button>
          {saved && <span className="text-muted text-sm">{t('support.admin.savedIdentity')}</span>}
        </div>
      </div>

      <div className="w-full max-w-[320px] self-center sm:shrink-0 sm:self-auto">
        <SelfBadge
          username={name.trim() || null}
          handle={stored?.username ?? null}
          avatar={avatar}
          domain="CollectivvsA"
          standing="operator"
          emblem={formatOperatorEmblem(emblemColor, emblemSecondary)}
          cacheBust={avatarStamp ?? undefined}
        />
      </div>
      </div>
    </Card>
  );
}

// The real name and contact email shown only to other operators on the Team tab. Saving sends only these
// two fields.
function TeamContactCard() {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();
  const [realNameDraft, setRealNameDraft] = useState<string | null>(null);
  const [contactEmailDraft, setContactEmailDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const profileQuery = useQuery({
    queryKey: ['admin', 'profile'],
    queryFn: () => getAdminProfile(adminFetch),
    retry: false,
  });
  const realName = realNameDraft ?? profileQuery.data?.realName ?? '';
  const contactEmail = contactEmailDraft ?? profileQuery.data?.contactEmail ?? '';
  const setRealName = setRealNameDraft;
  const setContactEmail = setContactEmailDraft;

  const save = useMutation({
    mutationFn: () => updateAdminProfile(adminFetch, { realName: realName.trim() || null, contactEmail: contactEmail.trim() || null }),
    onSuccess: (profile) => {
      queryClient.setQueryData(['admin', 'profile'], profile);
      setRealNameDraft(null);
      setContactEmailDraft(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'team'] });
      setSaved(true);
    },
  });

  return (
    <Card>
      <h2 className="font-display text-lg font-semibold mb-1">{t('team.contactHeading')}</h2>
      <p className="text-muted text-[13px] mb-3">{t('team.contactIntro')}</p>
      <div className="flex flex-col gap-3">
        <Field label={t('team.realNameLabel')} htmlFor="team-real-name">
          <TextInput
            id="team-real-name"
            value={realName}
            onChange={(e) => {
              setRealName(e.target.value);
              setSaved(false);
            }}
            maxLength={120}
            placeholder={t('team.realNamePlaceholder')}
          />
        </Field>
        <Field label={t('team.contactEmailLabel')} htmlFor="team-contact-email">
          <TextInput
            id="team-contact-email"
            type="email"
            value={contactEmail}
            onChange={(e) => {
              setContactEmail(e.target.value);
              setSaved(false);
            }}
            maxLength={200}
            placeholder={t('team.contactEmailPlaceholder')}
          />
        </Field>
        <div className="flex items-center gap-3">
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? t('team.saving') : t('team.save')}
          </Button>
          {saved && <span className="text-muted text-sm">{t('support.admin.savedIdentity')}</span>}
          {save.isError && <span className="text-danger-fg text-sm">{t('team.saveError')}</span>}
        </div>
      </div>
    </Card>
  );
}

export function OperatorSettings({ forApprover = false }: { forApprover?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <LanguageSetting body={t(forApprover ? 'language.consoleBody' : 'language.consoleBodyNotify')} />
      <IdentityCard forApprover={forApprover} />
      <TeamContactCard />
      {!forApprover && <NotificationSettingsCard />}
      <AppearanceSetting />
      <ThemeSetting />
    </div>
  );
}
