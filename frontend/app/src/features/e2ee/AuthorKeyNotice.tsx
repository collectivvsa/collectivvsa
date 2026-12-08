// The notice under a member's text when it, or their name, names a key other than the one this app
// remembers for their handle. Only the organizing team compares words and confirms the new key.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { getMemberPublicKey } from '../../api/knownKeys';
import type { Post } from '../../api/types';
import { confirmKey, keyStatus, subscribeKnownKeys } from '../../crypto/knownKeys';
import { confirmKeyForTeam, heldTeamKeys, useTeamKeys } from '../../crypto/teamKeyStore';
import { heldPublicKey } from '../../crypto/memberKeys';
import { openedPostWords, useOpenedTexts } from '../../crypto/openedTexts';
import { nameKeyChange } from '../../crypto/openedNames';
import { keyFingerprint } from '../../crypto/postBinding';
import type { InviteLanguage } from '../../crypto/inviteWords';
import { roomKeyWords } from '../../crypto/roomKeys';
import { LanguageChoice, WordList } from './RoomKeyPanel';
import { useCompareWordsInfo } from './CompareWordsInfo';

export const SECTION = 'clear-both mt-2 border-t border-border/30 pt-2 text-[12px] leading-relaxed';
export const OPENED_PART = 'mt-2 border-t border-border/30 pt-2';
export const CONFIRMED_SHOWN_MS = 10_000;

let knownVersion = 0;
subscribeKnownKeys(() => {
  knownVersion += 1;
});
const useKnownKeys = () => useSyncExternalStore(subscribeKnownKeys, () => knownVersion);

type Comparing = { step: 'loading' } | { step: 'words'; publicKey: string } | { step: 'notThisKey' };

export function AuthorKeyNotice({ initiativeId, post, mine = false }: { initiativeId: string; post: Post; mine?: boolean }) {
  useOpenedTexts();
  if (post.authorType !== 'participant' || !post.authorHandle) return null;
  const words = post.textSealed === true && post.historySealed !== true && post.type !== 'poll' && post.authorKey ? openedPostWords(post) : null;
  const textKey = words?.state === 'open' ? post.authorKey! : undefined;
  return <KeyChangeNotice initiativeId={initiativeId} handle={post.authorHandle} authorKey={textKey} name={post.authorName} mine={mine} />;
}

type KeyChangeProps = {
  initiativeId: string;
  handle: string;
  authorKey?: string;
  name?: { handle: string; sealed?: string | null; hash?: string | null } | null;
  mine?: boolean;
};

export function KeyChangeNotice(props: KeyChangeProps) {
  useKnownKeys();
  const needed = !!props.authorKey || nameKeyChange(props.name, props.handle) !== null;
  const mounted = useRef(false);
  if (needed) mounted.current = true;
  return mounted.current ? <KeyChangeNoticeBody {...props} /> : null;
}

// On the team's side: the eight words of the key the server lists for the handle, shown only if it is the
// key the text or the name names. A match is kept here, and the team's apps also sign it for the group.
function KeyChangeNoticeBody({ initiativeId, handle, authorKey, name, mine = false }: KeyChangeProps) {
  const { t, i18n } = useTranslation();
  const { authFetch, session } = useAuth();
  useKnownKeys();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const [ownFingerprint, setOwnFingerprint] = useState<string | null>(null);
  const [comparing, setComparing] = useState<Comparing | null>(null);
  const [words, setWords] = useState<string[] | null>(null);
  const [language, setLanguage] = useState<InviteLanguage>(i18n.language.startsWith('es') ? 'es' : 'en');
  const [confirmed, setConfirmed] = useState(false);
  const [forGroup, setForGroup] = useState(false);

  useEffect(() => {
    if (!mine || !subjectId) return;
    const publicKey = heldPublicKey(initiativeId, subjectId);
    if (publicKey) void keyFingerprint(publicKey).then(setOwnFingerprint);
  }, [mine, initiativeId, subjectId]);

  useEffect(() => {
    let cancelled = false;
    if (comparing?.step === 'words') void roomKeyWords(comparing.publicKey, initiativeId, language).then((w) => !cancelled && setWords(w));
    else setWords(null);
    return () => {
      cancelled = true;
    };
  }, [comparing, language, initiativeId]);

  useEffect(() => {
    if (!confirmed) return;
    const id = setTimeout(() => setConfirmed(false), CONFIRMED_SHOWN_MS);
    return () => clearTimeout(id);
  }, [confirmed]);

  const info = useCompareWordsInfo('memberKey');
  useTeamKeys();
  const onTeam = session?.role === 'organizer' || Boolean(subjectId && heldTeamKeys(initiativeId, subjectId)?.state.lead);

  if (!subjectId) return null;

  if (mine) {
    return ownFingerprint && authorKey && authorKey !== ownFingerprint
      ? <p role="note" className={`${SECTION} text-muted`}>{t('keyCheck.notMine')}</p>
      : null;
  }

  if (confirmed) return <p role="status" className={`${SECTION} text-muted`}>{t(forGroup ? 'keyCheck.confirmedForGroup' : 'keyCheck.confirmed')}</p>;
  const changedKey = authorKey && keyStatus(initiativeId, subjectId, handle, authorKey) === 'changed' ? authorKey : nameKeyChange(name, handle);
  if (!changedKey) return null;

  if (!onTeam) return <p role="note" className={`${SECTION} text-muted`}>{t('keyCheck.changedMember')}</p>;

  const compare = async () => {
    setComparing({ step: 'loading' });
    try {
      const { publicKey } = await getMemberPublicKey(authFetch, initiativeId, handle);
      setComparing((await keyFingerprint(publicKey)) === changedKey ? { step: 'words', publicKey } : { step: 'notThisKey' });
    } catch {
      setComparing({ step: 'notThisKey' });
    }
  };

  return (
    <div className={SECTION}>
      <p role="note" className="text-muted">{t('keyCheck.changed')}</p>
      {!comparing && (
        <div className="mt-1 flex justify-end">
          <Button variant="secondary" className="px-2 py-0.5 text-[12px]" onClick={() => void compare()}>{t('roomKeyCheck.compareCta')}</Button>
        </div>
      )}
      {comparing?.step === 'notThisKey' && (
        <p className={OPENED_PART}>
          {t('keyCheck.notThisKey')} {t('keyCheck.newestInstead')}
        </p>
      )}
      {comparing?.step === 'words' && (
        <div className={OPENED_PART}>
          <p>
            {t('keyCheck.wordsBody')}
            {info.trigger}
          </p>
          {info.panel}
          <WordList words={words} label={t('roomKeyCheck.wordsLabel')} />
          <LanguageChoice language={language} onChange={setLanguage} />
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <Button
              className="px-2 py-0.5 text-[12px]"
              disabled={!words}
              onClick={() => {
                confirmKey(initiativeId, subjectId, handle, changedKey);
                if (heldTeamKeys(initiativeId, subjectId)?.state.lead) {
                  void confirmKeyForTeam(authFetch, { initiativeId, subjectId }, handle, changedKey).then((done) => {
                    setForGroup(done);
                    setConfirmed(true);
                  });
                  return;
                }
                setConfirmed(true);
              }}
            >
              {t('keyCheck.match')}
            </Button>
            <Button variant="secondary" className="px-2 py-0.5 text-[12px]" onClick={() => setComparing(null)}>{t('roomKeyCheck.noMatch')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
