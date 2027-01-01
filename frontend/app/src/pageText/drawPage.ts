// Draws one of the public reading pages outside a browser, for the plain text its file carries. Used only
// when the website is built, never by the app.
import { createElement } from 'react';
import { prerender } from 'react-dom/static';
import { createStaticHandler, createStaticRouter, StaticRouterProvider, type StaticHandlerContext } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18next from 'i18next';
import { AuthProvider } from '../auth/AuthContext';
import { enterDemoMode, isDemo } from '../demo/flag';
import { AnchorProvider } from '../features/chat/anchorMode';
import { stepsForTrack, TUTORIAL_TRACKS } from '../features/tutorial/steps';
import { routes } from '../routes/router';
import { plainHtml } from './plainHtml';

const word = (tag: string, text: string): HTMLElement => Object.assign(document.createElement(tag), { textContent: text });

const ALL_CARDS: Readonly<Record<string, (main: Element) => void>> = {
  '/': (main) => {
    const notes = (i18next.t('landing.notes', { returnObjects: true }) as { tag: string; text: string }[]).map((note) => note.tag + note.text);
    const behind = [...main.querySelectorAll('[aria-hidden="true"]')].filter((el) => notes.includes(el.textContent ?? ''));
    if (behind.length !== notes.length - 1) throw new Error(`page text: ${behind.length} of the front page's notes found behind the first`);
    for (const note of behind) note.removeAttribute('aria-hidden');
  },
  '/tutorial': (main) => {
    const panel = main.querySelector('[role="tabpanel"]');
    if (!panel) throw new Error('page text: the tutorial has no panel to put its steps in');
    panel.replaceWith(
      ...TUTORIAL_TRACKS.flatMap((track) => [
        word('h2', i18next.t(`tutorial.tracks.${track}`)),
        word('p', i18next.t(`tutorial.trackIntro.${track}`)),
        ...stepsForTrack(track).flatMap((step) => [word('h3', i18next.t(`tutorial.steps.${step.key}.title`)), word('p', i18next.t(`tutorial.steps.${step.key}.body`))]),
      ]),
    );
  },
};

export async function drawPage(path: string): Promise<string> {
  if (path === '/demo') enterDemoMode();
  else if (isDemo()) throw new Error(`page text: ${path} must be drawn before the demo`);

  const { query, dataRoutes } = createStaticHandler(routes);
  const context = (await query(new Request(`https://collectivvsa.com${path}`))) as StaticHandlerContext;
  if (context.matches.at(-1)?.route.path === '*') throw new Error(`page text: the app has no page at ${path}`);
  const { prelude } = await prerender(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(AuthProvider, null, createElement(AnchorProvider, null, createElement(StaticRouterProvider, { router: createStaticRouter(dataRoutes, context), context, hydrate: false }))),
    ),
    { progressiveChunkSize: Number.MAX_SAFE_INTEGER },
  );
  const page = new DOMParser().parseFromString(await new Response(prelude).text(), 'text/html');
  if (page.querySelector('template, script')) throw new Error(`page text: ${path} was drawn in pieces`);
  const main = page.querySelector('main');
  if (!main) throw new Error(`page text: ${path} drew no <main>`);
  ALL_CARDS[path]?.(main);
  return plainHtml(main);
}
