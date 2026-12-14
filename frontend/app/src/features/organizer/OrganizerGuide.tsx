// The guide on the organizers' dashboards: a note per step of organizing with the app, each a shortcut to
// the part it names, and links to outside reading. A co-organizer's guide leaves out promoting
// co-organizers and closing the group.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { COUNTRY, linkFor } from '../../countries';
import { useActiveTheme } from '../../themes/store';
import { ATTACH_LAP, STACK_LAP } from './guideLayout';

export { ATTACH_LAP, ATTACH_RESERVE, STACK_LAP, STACK_RESERVE, STACK_SHIFT_LOWER, STACK_SHIFT_UPPER } from './guideLayout';

export type GuideStep =
  | 'identity'
  | 'describe'
  | 'blocklist'
  | 'flyer'
  | 'engage'
  | 'update'
  | 'poll'
  | 'documents'
  | 'coorg'
  | 'conversations'
  | 'verified'
  | 'ladder'
  | 'coverage'
  | 'test'
  | 'strike'
  | 'meeting'
  | 'union'
  | 'close';

export type GuideViewer = 'organizer' | 'lead';

const LEARN_LINKS = COUNTRY.guide.learnLinks;
const LEARN_BOOKS = COUNTRY.guide.learnBooks;
const learnUrl = linkFor;

const COLLAPSE_KEY = 'collectivvsa-guide-collapsed';
const GUIDE_COLLAPSE_AFTER_MS = 3000;

// Whether the guide is folded is kept in this device's local storage, which every sign-in and sign-out
// clears.
function persistCollapsed(next: boolean) {
  try {
    localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
  } catch {
  }
}

export function OrganizerGuide({
  onNavigate,
  hasExistingUnion = false,
  blocklistAvailable = true,
  codeOnlyJoins = false,
  startOpen = false,
  bringIntoView = false,
  viewer = 'organizer',
}: {
  onNavigate: (step: GuideStep) => void;
  startOpen?: boolean;
  bringIntoView?: boolean;
  viewer?: GuideViewer;
  hasExistingUnion?: boolean;
  blocklistAvailable?: boolean;
  codeOnlyJoins?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { art } = useActiveTheme();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const isMainOrganizer = viewer === 'organizer';
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem(COLLAPSE_KEY);
      return stored === null ? !startOpen : stored === '1';
    } catch {
      return true;
    }
  });
  const panelRef = useRef<HTMLDivElement>(null);
  const bottomBeforeCollapse = useRef<number | null>(null);
  function toggle() {
    setCollapsed((prev) => {
      persistCollapsed(!prev);
      return !prev;
    });
  }

  function expand() {
    persistCollapsed(false);
    setCollapsed(false);
  }

  function handleNavigate(step: GuideStep) {
    onNavigate(step);
  }

  useEffect(() => {
    if (!bringIntoView || collapsed) return;
    const frame = requestAnimationFrame(() => {
      try {
        panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (collapsed) return;
    const el = panelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let seen = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) seen = true;
        if (!entries[0].isIntersecting && seen) {
          timer = setTimeout(() => {
            if (document.body.style.position === 'fixed') return;
            bottomBeforeCollapse.current = el.getBoundingClientRect().bottom;
            persistCollapsed(true);
            setCollapsed(true);
          }, GUIDE_COLLAPSE_AFTER_MS);
        } else if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
      },
      { threshold: 0 },
    );
    io.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      io.disconnect();
    };
  }, [collapsed]);

  useLayoutEffect(() => {
    const before = bottomBeforeCollapse.current;
    bottomBeforeCollapse.current = null;
    const el = panelRef.current;
    if (!collapsed || before === null || !el) return;
    const moved = el.getBoundingClientRect().bottom - before;
    if (moved !== 0) window.scrollBy(0, moved);
  }, [collapsed]);

  return (
    <art.GuideBoard boardRef={panelRef} collapsed={collapsed} onExpand={expand}>
        <art.GuideTitle
          collapsed={collapsed}
          onToggle={toggle}
          heading={t('organizerGuide.heading')}
          expandLabel={t('organizerGuide.expand')}
          collapseLabel={t('organizerGuide.collapse')}
          chevron={<Mark name={collapsed ? 'chevronDown' : 'chevronUp'} className="h-3.5 w-auto" fill="var(--guide-sketch)" />}
        />

        {!collapsed && (
          <div className="mt-4">
            <section className="mb-5" data-testid="guide-learn">
              <art.GuideFrame seed={5} label={t('organizerGuide.learnLabel')}>
                <div className="mt-4">
                  <art.GuideIntro>{t('organizerGuide.learnIntro')}</art.GuideIntro>
                </div>
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  {LEARN_LINKS.map((l, i) => {
                    const note = (
                      <art.GuideLearnNote
                        key={l.key}
                        seed={501 + i * 16}
                        tilt={i % 2 ? 1.1 : -1.1}
                        title={t(`organizerGuide.learn.${l.key}.title`)}
                        mark={l.mark}
                        href={learnUrl(l, language)}
                      >
                        <span className="block text-[12px] leading-snug text-pretty opacity-90">{t(`organizerGuide.learn.${l.key}.body`)}</span>
                        <span className="mt-1.5 block font-mono text-[10px] uppercase tracking-wide opacity-70">{t(`organizerGuide.learn.${l.key}.source`)}</span>
                      </art.GuideLearnNote>
                    );
                    const loneLast = LEARN_LINKS.length % 2 === 1 && i === LEARN_LINKS.length - 1;
                    return loneLast ? (
                      <div key={l.key} data-testid="guide-learn-lone" className="md:col-span-2 md:ml-[12%] md:w-[calc(50%-0.625rem)]">
                        {note}
                      </div>
                    ) : (
                      note
                    );
                  })}
                </div>
                <div className="mt-5">
                  <art.GuideLearnNote seed={557} tilt={-0.4} title={t('organizerGuide.learn.books.title')} mark="book">
                    <span className="block text-[12px] leading-snug opacity-90">{t('organizerGuide.learn.books.intro')}</span>
                    <ul className="mt-2 flex flex-col gap-2">
                      {LEARN_BOOKS.map((b) => (
                        <li key={b.key} className="text-[12px] leading-snug">
                          <a
                            href={learnUrl(b, language)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-bold underline decoration-1 underline-offset-2 hover:decoration-2"
                          >
                            {t(`organizerGuide.learn.books.${b.key}.title`)}
                          </a>
                          <span className="opacity-80">, {t(`organizerGuide.learn.books.${b.key}.byline`)}</span>
                          <span className="block text-pretty opacity-90">{t(`organizerGuide.learn.books.${b.key}.body`)}</span>
                        </li>
                      ))}
                    </ul>
                  </art.GuideLearnNote>
                </div>
                <div className="mt-5">
                  <art.GuideLearnNote seed={589} tilt={0.3}>
                    <span className="block text-[11px] leading-snug text-pretty">{t('organizerGuide.learnDisclaimer')}</span>
                  </art.GuideLearnNote>
                </div>
              </art.GuideFrame>
            </section>

            <art.GuideIntro>{t('organizerGuide.intro')}</art.GuideIntro>

            <art.GuideFrame seed={11} label={t('organizerGuide.setupLabel')}>
              <div className="mx-auto w-full sm:max-w-md">
                <art.GuideNote
                  step="1a"
                  accent="teal"
                  title={t('organizerGuide.identityTitle')}
                  body={t('organizerGuide.identityBody')}
                  onClick={() => handleNavigate('identity')}
                />
              </div>
              <art.GuideFlow />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <art.GuideNote step="1b" accent="teal" title={t('organizerGuide.describeTitle')} body={t('organizerGuide.describeBody')} onClick={() => handleNavigate('describe')} />
                <art.GuideNote
                  step="1c"
                  accent="teal"
                  title={t('organizerGuide.blocklistTitle')}
                  body={
                    !blocklistAvailable
                      ? t('organizerGuide.blocklistDisabledNote')
                      : codeOnlyJoins
                        ? t('organizerGuide.blocklistBodyCodeAlone')
                        : t('organizerGuide.blocklistBody')
                  }
                  disabled={!blocklistAvailable}
                  onClick={() => handleNavigate('blocklist')}
                />
                <art.GuideNote step="1d" accent="teal" title={t('organizerGuide.coverageTitle')} body={t('organizerGuide.coverageBody')} onClick={() => handleNavigate('coverage')} />
              </div>
            </art.GuideFrame>

            <art.GuideFlow />

            <art.GuideFrame seed={37} label={t('organizerGuide.gatheringLabel')}>
              <div className="mx-auto w-full sm:max-w-md">
                <art.GuideNote step="2" accent="gold" title={t('organizerGuide.flyerTitle')} body={t('organizerGuide.flyerBody')} onClick={() => handleNavigate('flyer')} />
              </div>
              <art.GuideFlow />
              <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2 flex flex-col">
                  <art.GuideNote
                    emphasis
                    attached
                    step="3a"
                    accent="gold"
                    title={t('organizerGuide.engageTitle')}
                    body={
                      !isMainOrganizer ? t('organizerGuide.engageBodyLead') : t('organizerGuide.engageBody')
                    }
                    onClick={() => handleNavigate('engage')}
                  />
                  <div className={`relative z-10 ${ATTACH_LAP} mx-6 grid grid-cols-1 items-start sm:grid-cols-2 sm:gap-x-2`}>
                    <div className="flex flex-col">
                      <div className="-translate-x-[5px]">
                        <art.GuideNote
                          sub
                          attached
                          step="3a-i"
                          accent="goldSub"
                          title={t('organizerGuide.updateTitle')}
                          body={t('organizerGuide.updateBody')}
                          onClick={() => handleNavigate('update')}
                        />
                      </div>
                      <div className={`relative z-10 ${ATTACH_LAP} translate-x-[5px]`}>
                        <art.GuideNote
                          sub
                          attachedStacked
                          step="3a-ii"
                          accent="goldSub"
                          title={t('organizerGuide.pollTitle')}
                          body={t('organizerGuide.pollBody')}
                          onClick={() => handleNavigate('poll')}
                        />
                      </div>
                    </div>
                    <div className={`relative z-10 ${STACK_LAP} flex flex-col`}>
                      <div className="-translate-x-[5px]">
                        <art.GuideNote
                          sub
                          attached
                          step="3a-iii"
                          accent="goldSub"
                          title={t('organizerGuide.conversationsTitle')}
                          body={t('organizerGuide.conversationsBody')}
                          onClick={() => handleNavigate('conversations')}
                        />
                      </div>
                      <div className={`relative z-10 ${ATTACH_LAP} translate-x-[5px]`}>
                        <art.GuideNote
                          sub
                          step="3a-iv"
                          accent="goldSub"
                          title={t('organizerGuide.verifiedTitle')}
                          body={t('organizerGuide.verifiedBody')}
                          onClick={() => handleNavigate('verified')}
                        />
                      </div>
                    </div>
                  </div>
                </div>
                <div className="flex flex-col">
                  {isMainOrganizer ? (
                    <div className="flex flex-col">
                      <art.GuideNote
                        attached
                        step="3b"
                        accent="gold"
                        title={t('organizerGuide.coorgTitle')}
                        body={t('organizerGuide.coorgBody')}
                        onClick={() => handleNavigate('coorg')}
                      />
                      <div className={`relative z-10 ${ATTACH_LAP} mx-6`}>
                        <art.GuideNote sub step="3b-i" accent="goldSub" title={t('organizerGuide.ladderTitle')} body={t('organizerGuide.ladderBody')} onClick={() => handleNavigate('ladder')} />
                      </div>
                    </div>
                  ) : (
                    <art.GuideNote step="3b" accent="gold" title={t('organizerGuide.ladderTitle')} body={t('organizerGuide.ladderBody')} onClick={() => handleNavigate('ladder')} />
                  )}
                  <div className="mt-6">
                    <art.GuideNote step="3c" accent="gold" title={t('organizerGuide.documentsTitle')} body={t('organizerGuide.documentsBody')} onClick={() => handleNavigate('documents')} />
                  </div>
                </div>
              </div>
            </art.GuideFrame>

            <art.GuideFlow caption={t('organizerGuide.strikeArrow')} />
            <div className="flex flex-col">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <art.GuideNote
                  emphasis
                  attached
                  step="4a"
                  accent="red"
                  title={t('organizerGuide.strikeTitle')}
                  body={t('organizerGuide.strikeBody')}
                  onClick={() => handleNavigate('strike')}
                />
                <art.GuideNote
                  emphasis
                  attached
                  step="4b"
                  accent="red"
                  title={t('organizerGuide.unionTitle')}
                  body={hasExistingUnion ? t('organizerGuide.unionDisabledNote') : t('organizerGuide.unionBody')}
                  disabled={hasExistingUnion}
                  onClick={() => handleNavigate('union')}
                />
              </div>
              <div className={`relative z-10 ${ATTACH_LAP} mx-6 flex flex-col sm:mx-auto sm:w-1/2 sm:min-w-[340px]`}>
                <div className="-translate-x-[5px]">
                  <art.GuideNote
                    sub
                    attached
                    bridge
                    step="4a-ii"
                    accent="redSub"
                    title={t('organizerGuide.testTitle')}
                    body={t('organizerGuide.testBody')}
                    onClick={() => handleNavigate('test')}
                  />
                </div>
                <div className={`relative z-10 ${ATTACH_LAP} translate-x-[5px]`}>
                  <art.GuideNote
                    sub
                    step="4a-i"
                    accent="redSub"
                    title={t('organizerGuide.meetingTitle')}
                    body={t('organizerGuide.meetingBody')}
                    onClick={() => handleNavigate('meeting')}
                  />
                </div>
              </div>
            </div>

            {isMainOrganizer && (
              <>
                <art.GuideFlow caption={t('organizerGuide.closeArrow')} />
                <div className="mx-auto max-w-md">
                  <art.GuideNote step="5" accent="red" title={t('organizerGuide.closeTitle')} body={t('organizerGuide.closeBody')} onClick={() => handleNavigate('close')} />
                </div>
              </>
            )}
          </div>
        )}
    </art.GuideBoard>
  );
}
