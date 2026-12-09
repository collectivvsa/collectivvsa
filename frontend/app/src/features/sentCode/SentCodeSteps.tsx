// The send-a-code steps, for joining, for confirming a code-only membership and for creating a group:
// shows four words to put in an email, then reads the saved message on the device and sends only the part
// the server checks.
import { Fragment, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { Mark } from '../../components/marks';
import { copySecret } from '../../lib/clipboard';
import { ApiError } from '../../api/client';
import { WORD_KINDS, sentCodeNewWords, type WordKind } from '../../api/auth';
import { prepareSentMessage, type SentMessage } from './signedHeaders';
import { forgetWords, keepWords, keptWords } from './sentWordsStore';

export function wordsLanguage(language: string | undefined): 'en' | 'es' {
  return language?.toLowerCase().startsWith('es') ? 'es' : 'en';
}

const ERROR_KEYS: Record<string, string> = {
  sent_not_a_message: 'sentCode.error.notAMessage',
  sent_not_confirmed: 'sentCode.error.notConfirmed',
  sent_wrong_sender: 'sentCode.error.wrongSender',
  sent_words_missing: 'sentCode.error.wordsMissing',
  sent_too_many_list_words: 'sentCode.error.tooManyListWords',
  sent_reply_or_forward: 'sentCode.error.replyOrForward',
  sent_shared_address: 'sentCode.error.sharedAddress',
  invalid_or_expired_challenge: 'sentCode.error.expired',
  too_many_attempts: 'sentCode.error.tooManyAttempts',
  too_many_new_words: 'sentCode.error.tooManyNewWords',
};
const NEEDS_NEW_WORDS = new Set(['invalid_or_expired_challenge', 'too_many_attempts']);

type Challenge = { challengeId: string; words: string[] };

export const ORIGINAL_HELP = ['gmail', 'outlook', 'yahoo', 'icloud', 'mac', 'other'] as const;

// A help that opens on a tap, for whoever wants one: the example messages, and where each email keeps a
// message's original.
function Fold({ title, testId, children }: { title: string; testId: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-md border-2 border-border/70 bg-surface/60 has-[summary:hover]:border-gold has-[summary:focus-visible]:border-gold">
      <summary className="mark-lift flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px] font-semibold">
        <Mark name="chevronDown" className="h-3 w-auto shrink-0 group-open:hidden" />
        <Mark name="chevronUp" className="hidden h-3 w-auto shrink-0 group-open:block" />
        {title}
      </summary>
      <ul className="flex flex-col gap-2.5 px-3 pb-3 pt-1" data-testid={testId}>
        {children}
      </ul>
    </details>
  );
}

// The words are fetched only on a press. When the caller asks, they are kept in this tab across a reload,
// and forgotten once the message is confirmed or the words are spent.
export function SentCodeSteps({
  domain,
  start,
  newWords,
  confirm,
  describeError,
  onOtherWay,
  keepAs,
}: {
  domain: string;
  keepAs?: string;
  start: (kind: WordKind) => Promise<Challenge>;
  newWords?: (params: { challengeId: string; lang: 'en' | 'es'; category: WordKind; index?: number }) => Promise<{ words: string[] }>;
  confirm: (challengeId: string, message: SentMessage) => Promise<void>;
  describeError?: (code: string) => string | null;
  onOtherWay?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [kept] = useState(() => (keepAs ? keptWords(keepAs) : null));
  const [challenge, setChallenge] = useState<Challenge | null>(() => (kept ? { challengeId: kept.challengeId, words: kept.words } : null));
  const [kinds, setKinds] = useState<WordKind[]>(() => kept?.kinds ?? []);
  const [kind, setKind] = useState<WordKind>(() => kept?.kind ?? 'mixed');
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needsNew, setNeedsNew] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const say = (err: unknown, pasted = false) => {
    const code = err instanceof ApiError ? err.code : 'unknown_error';
    const key = pasted && code === 'sent_not_a_message' ? 'sentCode.error.notAPastedMessage' : ERROR_KEYS[code];
    setError(key ? t(key, { domain }) : (describeError?.(code) ?? t('verifyAndJoin.errorGeneric', { code })));
    setNeedsNew(NEEDS_NEW_WORDS.has(code));
    if (keepAs && NEEDS_NEW_WORDS.has(code)) forgetWords();
  };

  function show(next: Challenge, nextKinds: WordKind[], nextKind: WordKind) {
    setChallenge(next);
    setKinds(nextKinds);
    setCopied(null);
    if (keepAs) keepWords(keepAs, { ...next, kinds: nextKinds, kind: nextKind });
  }

  async function fetchWords() {
    setError('');
    setNeedsNew(false);
    setChanged(false);
    setBusy(true);
    try {
      const fresh = await start(kind);
      show(fresh, fresh.words.map(() => kind), kind);
    } catch (err) {
      say(err);
    } finally {
      setBusy(false);
    }
  }

  async function changeWords(index?: number) {
    if (!challenge) return;
    setError('');
    setBusy(true);
    try {
      const params = { challengeId: challenge.challengeId, lang: wordsLanguage(i18n.language), category: kind, ...(index === undefined ? {} : { index }) };
      const { words } = await (newWords ?? sentCodeNewWords)(params);
      show({ challengeId: challenge.challengeId, words }, kinds.length === words.length && index !== undefined ? kinds.map((k, i) => (i === index ? kind : k)) : words.map(() => kind), kind);
      setChanged(true);
    } catch (err) {
      say(err);
    } finally {
      setBusy(false);
    }
  }

  function chooseKind(next: WordKind) {
    setKind(next);
    if (keepAs && challenge) keepWords(keepAs, { ...challenge, kinds, kind: next });
  }

  // Copying puts the words on the clipboard, cleared after a minute if they are still there, where the
  // browser allows.
  async function copy(text: string) {
    if (await copySecret(text)) setCopied(text);
  }

  async function check(source: Blob, pasted: boolean) {
    if (!challenge) return;
    setError('');
    setBusy(true);
    try {
      const message = await prepareSentMessage(source, domain, challenge.words);
      if (!message) {
        setError(t(pasted ? 'sentCode.error.notAPastedMessage' : 'sentCode.error.notAMessage'));
        return;
      }
      await confirm(challenge.challengeId, message);
      if (keepAs) forgetWords();
    } catch (err) {
      say(err, pasted);
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  // A pasted message is checked at once and never shown: the field stays empty.
  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    if (text) void check(new Blob([text]), true);
  }
  function onPasteInput(e: React.FormEvent<HTMLTextAreaElement>) {
    const field = e.currentTarget;
    if (!/\n/.test(field.value)) return;
    const text = field.value;
    field.value = '';
    void check(new Blob([text]), true);
  }

  const ideaKind: WordKind = kinds.length > 0 && kinds.every((k) => k === kinds[0]) ? kinds[0]! : 'mixed';
  const ideas = challenge
    ? [1, 2].map((n) =>
        t(`sentCode.ideas.${ideaKind}${n}`, {
          w1: challenge.words[0],
          w2: challenge.words[1],
          w3: challenge.words[2],
          w4: challenge.words[3],
        }),
      )
    : [];

  const kindPicker = (
    <div>
      <label htmlFor="sent-code-kind" className="block text-[13px] mb-1">
        {t('sentCode.kindLabel')}
      </label>
      <select
        id="sent-code-kind"
        value={kind}
        disabled={busy}
        onChange={(e) => chooseKind(e.target.value as WordKind)}
        className="font-body bg-bg border-2 border-border text-text px-3 py-2 rounded-md text-sm outline-none focus:border-gold disabled:opacity-60"
      >
        {WORD_KINDS.map((k) => (
          <option key={k} value={k}>
            {t(`sentCode.kinds.${k}`)}
          </option>
        ))}
      </select>
      {challenge && <p className="text-muted text-[12px] leading-snug mt-1">{t('sentCode.kindHint')}</p>}
    </div>
  );

  const part = (n: number, title: string, body: React.ReactNode) => (
    <div className="flex flex-col gap-2.5">
      <h4 className="flex items-center gap-2 font-display text-[15px] font-semibold">
        <span
          aria-hidden="true"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-border bg-gold/25 text-[13px]"
        >
          {n}
        </span>
        <span className="sr-only">{`${n}. `}</span>
        {title}
      </h4>
      <div className="flex flex-col gap-2.5 pl-8">{body}</div>
    </div>
  );

  return (
    <section aria-labelledby="sent-code-heading" className="flex flex-col gap-4">
      <h3 id="sent-code-heading" className="font-display text-base font-semibold">
        {t('sentCode.heading')}
      </h3>
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 text-sm">
          {error}
        </div>
      )}
      {!challenge && !needsNew &&
        part(
          1,
          t('sentCode.codeLabel'),
          <>
            <p className="text-[13px] leading-snug">{t('sentCode.computerNote')}</p>
            {kindPicker}
            <div>
              <Button onClick={() => void fetchWords()} disabled={busy}>
                {t('sentCode.showWordsCta')}
              </Button>
              <p className="text-muted text-[12px] mt-1.5">{t('sentCode.validity')}</p>
            </div>
          </>,
        )}
      {challenge && !needsNew && (
        <>
          {part(
            1,
            t('sentCode.codeLabel'),
            <>
              {kindPicker}
              <div
                data-testid="sent-code-words"
                className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border-2 border-border bg-surface px-4 py-3"
              >
                {challenge.words.map((word, i) => (
                  <Fragment key={`${i}-${word}`}>
                    {i > 0 && ' '}
                    <span className="inline-flex items-center gap-1.5">
                      <span className="font-mono text-[20px] font-semibold tracking-wide">{word}</span>
                      <button
                        type="button"
                        onClick={() => void changeWords(i)}
                        disabled={busy}
                        title={t('sentCode.newWordLabel', { word })}
                        aria-label={t('sentCode.newWordLabel', { word })}
                        className="mark-lift border-0 bg-transparent p-0.5 cursor-pointer disabled:opacity-50 disabled:cursor-default"
                      >
                        <Mark name="refresh" className="h-4 w-auto" />
                      </button>
                    </span>
                  </Fragment>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <Button variant="secondary" onClick={() => void copy(challenge.words.join(' '))}>
                  {copied === challenge.words.join(' ') ? t('sentCode.copied') : t('sentCode.copyCta')}
                </Button>
                <Button variant="secondary" onClick={() => void changeWords()} disabled={busy}>
                  {t('sentCode.newWordsCta')}
                </Button>
                <span className="text-muted text-[12px]">{t('sentCode.validity')}</span>
              </div>
              {copied !== null && <p className="text-muted text-[12px]">{t('clipboard.clearedAfterAMinute')}</p>}
              {changed && <p className="text-muted text-[12px]">{t('sentCode.replacedNote')}</p>}
            </>,
          )}
          {part(
            2,
            t('sentCode.partSend'),
            <>
              <p className="text-[13px] leading-snug">{t('sentCode.step1', { domain })}</p>
              <p className="text-[13px] leading-snug">{t('sentCode.step2')}</p>
              <Fold title={t('sentCode.ideasToggle')} testId="sent-code-ideas">
                {ideas.map((idea) => (
                  <li key={idea} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] leading-snug">
                    <span className="italic">{idea}</span>
                    <Button variant="secondary" onClick={() => void copy(idea)}>
                      {copied === idea ? t('sentCode.copied') : t('sentCode.copyCta')}
                    </Button>
                  </li>
                ))}
              </Fold>
            </>,
          )}
          {part(
            3,
            t('sentCode.partAdd'),
            <>
              <p className="text-[13px] leading-snug" data-testid="sent-code-computer-note">{t('sentCode.computerNote')}</p>
              <p className="text-[13px] leading-snug">{t('sentCode.step3')}</p>
              <Fold title={t('sentCode.originalHelp.title')} testId="sent-code-original-help">
                {ORIGINAL_HELP.map((k) => (
                  <li key={k} className="text-[13px] leading-snug">
                    {t(`sentCode.originalHelp.${k}`)}
                  </li>
                ))}
              </Fold>
              <p className="text-[13px] leading-snug">{t('sentCode.step4')}</p>
              <div>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".eml,.txt,message/rfc822,text/plain"
                  className="sr-only"
                  id="sent-code-file"
                  tabIndex={-1}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void check(file, false);
                  }}
                />
                <Button onClick={() => fileInput.current?.click()} disabled={busy}>
                  {busy ? t('sentCode.fileCtaBusy') : t('sentCode.fileCta')}
                </Button>
              </div>
              <div>
                <label htmlFor="sent-code-paste" className="block text-[13px] mb-1">
                  {t('sentCode.pasteLabel')}
                </label>
                <textarea
                  id="sent-code-paste"
                  rows={2}
                  disabled={busy}
                  onPaste={onPaste}
                  onInput={onPasteInput}
                  className="font-body bg-bg border-2 border-border text-text w-full px-3 py-2.5 rounded-md text-sm resize-none
                    outline-none focus:border-gold focus:shadow-[2px_2px_0_var(--color-gold)] disabled:opacity-60"
                />
              </div>
            </>,
          )}
          <div className="flex flex-col gap-1 border-t-2 border-border/40 pt-3">
            <p className="text-muted text-[12px] leading-snug">{t('sentCode.privacyNote')}</p>
            <p className="text-muted text-[12px] leading-snug">{t('sentCode.logNote')}</p>
          </div>
        </>
      )}
      {needsNew && (
        <div>
          <Button onClick={() => void fetchWords()} disabled={busy}>
            {t('sentCode.startAgainCta')}
          </Button>
        </div>
      )}
      {onOtherWay && (
        <div>
          <Button variant="ghost" onClick={onOtherWay}>
            {t('sentCode.otherWay')}
          </Button>
        </div>
      )}
    </section>
  );
}
