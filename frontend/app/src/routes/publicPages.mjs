// The pages meant for reading, with the name each shows in a browser tab and the few words a shared link shows.
export const PUBLIC_PAGES = [
  { path: '/', file: 'index.html', name: 'pageNames.home', about: 'landing.subtitle' },
  { path: '/tutorial', file: 'page-tutorial.html', name: 'pageNames.tutorial', about: 'landing.subtitle' },
  { path: '/demo', file: 'demo.html', fixed: 'CollectivvsA demo', about: 'demo.intro', sentences: 2 },
  { path: '/what-your-employer-sees', file: 'page-employer.html', name: 'pageNames.employer', about: 'employerPage.intro', sentences: 3 },
  { path: '/privacy', file: 'page-privacy.html', name: 'pageNames.privacy', about: 'privacyPage.intro', sentences: 2 },
  { path: '/legal', file: 'page-policies.html', document: 'legal.index.title', about: 'legal.index.intro' },
  { path: '/terms', file: 'page-terms.html', document: 'legal.terms.title', about: 'legal.index.blurbs.terms' },
  { path: '/privacy-policy', file: 'page-privacy-policy.html', document: 'legal.privacyPolicy.title', about: 'legal.index.blurbs.privacyPolicy' },
  { path: '/acceptable-use', file: 'page-acceptable-use.html', document: 'legal.acceptableUse.title', about: 'legal.index.blurbs.acceptableUse' },
  { path: '/community-standards', file: 'page-community-standards.html', document: 'legal.communityStandards.title', about: 'legal.index.blurbs.communityStandards' },
];

export const PLAIN_NAME = 'CollectivvsA';

export function nameOf(page, t) {
  if (page.fixed) return page.fixed;
  return page.name ? t(page.name) : t('pageNames.policy', { title: t(page.document) });
}

export function aboutOf(page, t) {
  const text = t(page.about).replace(/<\/?[a-z]+>/g, '');
  return page.sentences ? text.split(/(?<=[.!?])\s+/).slice(0, page.sentences).join(' ') : text;
}

export function publicPageAt(pathname) {
  const clean = pathname.toLowerCase().replace(/(.)\/+$/, '$1');
  return PUBLIC_PAGES.find((p) => p.path === clean);
}
