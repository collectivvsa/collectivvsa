// The United States: wording, date formats, currency, the union gauge's marks (30%, the support needed to
// petition the NLRB for an election, and 70% as guidance), a few starting points for reaching a union, and
// the guide's reading list.
import type { CountryDefinition } from '../types';
import en from './en.json';
import es from './es.json';

const us = {
  id: 'us',
  copy: { en, es },
  dateTags: { en: ['en-US', 'en'], es: ['es-419', 'es'] },
  currency: 'USD',
  union: {
    floor: 0.3,
    benchmark: 0.7,
    locator: { name: 'AFL-CIO: Form a Union', url: 'https://aflcio.org/formaunion' },
    byIndustry: {
      healthcare: [
        { name: 'National Nurses United', url: 'https://www.nationalnursesunited.org/' },
        { name: 'SEIU', url: 'https://www.seiu.org/' },
      ],
      education: [
        { name: 'American Federation of Teachers (AFT)', url: 'https://www.aft.org/' },
        { name: 'National Education Association (NEA)', url: 'https://www.nea.org/' },
      ],
      retail: [{ name: 'RWDSU', url: 'https://www.rwdsu.info/' }, { name: 'UFCW', url: 'https://www.ufcw.org/' }],
      food_service: [
        { name: 'UNITE HERE', url: 'https://unitehere.org/' },
        { name: 'Workers United', url: 'https://www.workersunited.org/' },
      ],
      manufacturing: [
        { name: 'United Auto Workers (UAW)', url: 'https://uaw.org/' },
        { name: 'United Steelworkers (USW)', url: 'https://www.usw.org/' },
      ],
      warehouse_logistics: [{ name: 'International Brotherhood of Teamsters', url: 'https://teamster.org/' }],
      tech: [{ name: 'CODE-CWA (Communications Workers of America)', url: 'https://code-cwa.org/' }],
      hospitality: [{ name: 'UNITE HERE', url: 'https://unitehere.org/' }],
      transportation: [
        { name: 'International Brotherhood of Teamsters', url: 'https://teamster.org/' },
        { name: 'Transport Workers Union (TWU)', url: 'https://www.twu.org/' },
      ],
      public_sector: [
        { name: 'AFSCME', url: 'https://www.afscme.org/' },
        { name: 'SEIU', url: 'https://www.seiu.org/' },
      ],
      nonprofit: [{ name: 'Nonprofit Professional Employees Union (NPEU)', url: 'https://npeu.org/' }],
      construction: [{ name: "North America's Building Trades Unions (NABTU)", url: 'https://nabtu.org/' }],
      media_arts: [
        { name: 'The NewsGuild-CWA', url: 'https://newsguild.org/' },
        { name: 'Writers Guild of America', url: 'https://www.wga.org/' },
      ],
    },
    learn: [
      { key: 'rights', url: 'https://www.nlrb.gov/about-nlrb/rights-we-protect/your-rights' },
      { key: 'campaignRights', url: 'https://www.nlrb.gov/about-nlrb/rights-we-protect/the-law/interfering-with-employee-rights-section-7-8a1' },
      { key: 'employerCampaign', url: 'https://www.epi.org/publication/bp235/' },
      { key: 'arc', url: 'https://www.nlrb.gov/about-nlrb/what-we-do/conduct-elections' },
      { key: 'cards', url: 'https://aflcio.org/formaunion' },
      { key: 'employerSees', url: 'https://www.nlrb.gov/about-nlrb/what-we-do/conduct-elections' },
      { key: 'afterHandoff', url: 'https://aflcio.org/formaunion' },
      { key: 'noStrike', url: 'https://www.nlrb.gov/about-nlrb/rights-we-protect/your-rights' },
      { key: 'timeline', url: 'https://aflcio.org/formaunion' },
    ],
  },
  guide: {
    learnLinks: [
      {
        key: 'rights',
        mark: 'scale',
        url: 'https://www.nlrb.gov/about-nlrb/rights-we-protect/our-enforcement-activity/protected-concerted-activity',
        byLanguage: { es: 'https://www.nlrb.gov/es/about-nlrb/rights-we-protect/our-enforcement-activity/protected-concerted-activity' },
      },
      { key: 'conversation', mark: 'bubble', url: 'https://labornotes.org/secrets/handouts' },
      { key: 'consult', mark: 'handshake', url: 'https://workerorganizing.org/' },
    ],
    learnBooks: [
      { key: 'noShortcuts', url: 'https://janemcalevey.com/no-shortcuts/', byLanguage: { es: 'https://versolibros.com/products/no-hay-atajos' } },
      { key: 'secrets', url: 'https://labornotes.org/secrets', byLanguage: { es: 'https://labornotes.org/secretos' } },
      { key: 'collectiveBargain', url: 'https://janemcalevey.com/book/a-collective-bargain-unions-organizing-and-the-fight-for-democracy/' },
      { key: 'uniteAndWin', url: 'https://www.haymarketbooks.org/books/2434-unite-and-win' },
    ],
  },
} as const satisfies CountryDefinition;

export default us;
