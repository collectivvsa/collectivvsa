// Shows a card's own texts, such as a strike's or a meeting's details: plain as they came, or sealed and
// opened on this device under the event they belong to. Only opened text is made into links.
import { useTranslation } from 'react-i18next';
import { Linkify } from '../components/Linkify';
import { openedFieldText, useOpenedTexts } from '../crypto/openedTexts';
import { NO_BINDING, type TextPurpose } from '../crypto/postText';
import { shown } from './feed/sealedPoll';
import { useVerifiedEvent } from './verified/eventChannel';
import { NotSealedLine, plainFieldWhereNoneShould, useGroupKeys } from './e2ee/PostSealNote';

export function EventDetailsText({
  text,
  sealed,
  purpose,
  place,
}: {
  text: string;
  sealed: boolean;
  purpose: 'strike-details' | 'meeting-details';
  place: string;
}) {
  return <OpenedText text={text} sealed={sealed} purpose={purpose} place={place} links />;
}

// A sealed text opens with the group key, or with the Verified chat key inside a verified-only event. One
// that does not open shows as locked or unreadable, never in its sealed form.
export function OpenedText({
  text,
  sealed,
  purpose,
  place,
  links,
  channel,
}: {
  text: string;
  sealed: boolean;
  purpose: TextPurpose;
  place: string;
  links: boolean;
  channel?: 'all' | 'verified';
}) {
  const { t } = useTranslation();
  useOpenedTexts();
  useGroupKeys();
  const inVerifiedEvent = useVerifiedEvent();
  const show = (words: string) => (links ? <Linkify text={words} /> : <>{words}</>);
  if (!sealed) {
    if (!plainFieldWhereNoneShould(text, false)) return show(text);
    return (
      <>
        {show(text)}
        <NotSealedLine testId="field-not-sealed" className="block text-muted text-[12px] mt-1" />
      </>
    );
  }
  const opened = openedFieldText(text, purpose, channel ?? (inVerifiedEvent ? 'verified' : 'all'), { ...NO_BINDING, place });
  if (opened.state === 'open' && opened.history) {
    return (
      <>
        {show(opened.text)}
        <span className="block text-muted text-[12px] mt-1" data-testid="field-history-sealed">{t('feed.historySealed')}</span>
      </>
    );
  }
  if (opened.state === 'open') return show(opened.text);
  return <span className="text-muted">{shown(opened, t)}</span>;
}
