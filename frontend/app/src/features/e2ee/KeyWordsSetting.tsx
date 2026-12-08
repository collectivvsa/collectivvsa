// Shows, in Settings, the eight words of the member's own key, worked out on this device from the key it
// holds.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { heldPublicKey } from '../../crypto/memberKeys';
import type { InviteLanguage } from '../../crypto/inviteWords';
import { roomKeyWords } from '../../crypto/roomKeys';
import { LanguageChoice, WordList } from './RoomKeyPanel';

export function KeyWordsSetting({ initiativeId }: { initiativeId: string }) {
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const [language, setLanguage] = useState<InviteLanguage>(i18n.language.startsWith('es') ? 'es' : 'en');
  const [words, setWords] = useState<string[] | null>(null);

  useEffect(() => {
    if (!subjectId) return;
    let cancelled = false;
    let tries = 0;
    const look = () => {
      const publicKey = heldPublicKey(initiativeId, subjectId);
      if (publicKey) void roomKeyWords(publicKey, initiativeId, language).then((w) => !cancelled && setWords(w));
      else if ((tries += 1) < 20) setTimeout(look, 500);
    };
    look();
    return () => {
      cancelled = true;
    };
  }, [initiativeId, subjectId, language]);

  if (!words) return null;
  return (
    <Card>
      <div className="font-display text-[15px] font-semibold mb-2">{t('keyCheck.settingsHeading')}</div>
      <p className="text-[13px] leading-relaxed text-muted">{t('keyCheck.settingsBody')}</p>
      <WordList words={words} label={t('keyCheck.settingsHeading')} />
      <LanguageChoice language={language} onChange={setLanguage} />
    </Card>
  );
}
