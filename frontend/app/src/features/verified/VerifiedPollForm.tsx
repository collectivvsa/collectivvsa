// The organizers' poll form in the Verified chat. The question and answers are sealed in the browser with
// the Verified chat key before they are sent, and the poll asks for no notification.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { createVerifiedPost } from '../../api/posts';
import { prependPostIfNew } from '../../api/postsCache';
import { Button, DateTimePicker, Field, TextInput } from '../../components/ui';
import type { DateTimePickerHandle } from '../../components/ui';
import { composerErrorMessage } from '../feed/composerError';
import { feedPollText, hasDuplicateOptions, TEXT_LIMITS } from '../feed/sealedComposer';
import { PollAnswersField } from '../feed/PollAnswersField';
import type { PollAnswers, Post } from '../../api/types';

const MIN_OPTIONS = 2;

export function VerifiedPollForm({ initiativeId, author, onPosted }: { initiativeId: string; author: string | null; onPosted: (post: Post) => void }) {
  const { t, i18n } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const defaultOptions = (lng?: string) => [t('organizerPolls.optionDefaultYes', { lng }), t('organizerPolls.optionDefaultNo', { lng })];
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(() => defaultOptions());
  const [seenLanguage, setSeenLanguage] = useState(i18n.language);
  if (i18n.language !== seenLanguage) {
    const old = defaultOptions(seenLanguage);
    if (options.length === old.length && options.every((o, i) => o === old[i])) setOptions(defaultOptions(i18n.language));
    setSeenLanguage(i18n.language);
  }
  const [closesAtInput, setClosesAtInput] = useState('');
  const closesAtPickerRef = useRef<DateTimePickerHandle>(null);
  const [error, setError] = useState('');
  const [answers, setAnswers] = useState<PollAnswers>('one');
  const [maxChoices, setMaxChoices] = useState(3);

  const create = useMutation({
    mutationFn: async () =>
      createVerifiedPost(authFetch, initiativeId, {
        type: 'poll',
        ...(await feedPollText(initiativeId, author, question.trim(), options.map((o) => o.trim()).filter(Boolean), 'verified')),
        closesAt: closesAtInput ? new Date(closesAtInput).toISOString() : undefined,
        ...(answers !== 'one' ? { answers, ...(answers === 'several' ? { maxChoices } : {}) } : {}),
      }),
    onSuccess: (post) => {
      prependPostIfNew(queryClient, initiativeId, post, 'verified');
      setQuestion('');
      setOptions(defaultOptions());
      setAnswers('one');
      setMaxChoices(3);
      setClosesAtInput('');
      closesAtPickerRef.current?.reset();
      setError('');
      onPosted(post);
    },
    onError: (err) => setError(composerErrorMessage(t, err, 'organizerPolls.errorGeneric')),
  });

  function submit() {
    const cleanOptions = options.map((o) => o.trim()).filter(Boolean);
    if (!question.trim() || cleanOptions.length < MIN_OPTIONS) {
      setError(t('organizerPolls.errorMissingFields'));
      return;
    }
    if (hasDuplicateOptions(cleanOptions)) {
      setError(t('organizerPolls.errorDuplicateOptions'));
      return;
    }
    if (answers === 'several' && (maxChoices < 2 || maxChoices > cleanOptions.length)) {
      setError(t('organizerPolls.errorMaxChoices'));
      return;
    }
    if (closesAtPickerRef.current?.isIncomplete()) {
      setError(t('organizerPolls.errorClosesAtIncomplete'));
      return;
    }
    if (closesAtInput && new Date(closesAtInput).getTime() <= Date.now()) {
      setError(t('organizerPolls.errorClosesAtInPast'));
      return;
    }
    create.mutate();
  }

  return (
    <div data-testid="verified-poll-form">
      <Field label={t('organizerPolls.questionLabel')} htmlFor="verified-poll-question" labelClassName="pl-4.5">
        <TextInput
          id="verified-poll-question"
          maxLength={TEXT_LIMITS.question}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={t('organizerPolls.questionPlaceholder')}
        />
      </Field>
      <fieldset className="mb-4 border-0 p-0">
        <legend className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5 pl-4.5">{t('organizerPolls.optionsLabel')}</legend>
        <div className="space-y-2 mb-2">
          {options.map((option, i) => (
            <TextInput
              key={i}
              aria-label={t('organizerPolls.optionAriaLabel', { index: i + 1 })}
              maxLength={TEXT_LIMITS.option}
              value={option}
              onChange={(e) => setOptions(options.map((o, j) => (j === i ? e.target.value : o)))}
            />
          ))}
        </div>
        <button type="button" onClick={() => setOptions([...options, ''])} className="bg-transparent border-none text-teal text-xs cursor-pointer">
          {t('organizerPolls.addOptionCta')}
        </button>
      </fieldset>
      <PollAnswersField
        idPrefix="verified-poll"
        answers={answers}
        maxChoices={maxChoices}
        optionCount={options.filter((o) => o.trim()).length}
        legendClassName="pl-4.5"
        onChange={(next) => {
          setAnswers(next.answers);
          setMaxChoices(next.maxChoices);
        }}
      />
      <DateTimePicker ref={closesAtPickerRef} idPrefix="verified-poll-closes-at" legend={t('organizerPolls.closesAtLabel')} onChange={setClosesAtInput} />
      <p className="text-muted text-[11px] mb-2">{t('organizerPolls.closesAtHint')}</p>
      <p className="text-muted text-[11px] mb-4">{t('verifiedChat.pollHint')}</p>
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
          {error}
        </div>
      )}
      <Button onClick={submit} disabled={create.isPending}>
        {create.isPending ? t('organizerPolls.submitCtaBusy') : t('organizerPolls.submitCta')}
      </Button>
    </div>
  );
}
