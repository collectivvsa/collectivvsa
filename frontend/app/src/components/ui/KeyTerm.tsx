// Glossary words that open a short explanation when tapped: why the app destroys a group's keys at
// closing, what the identity fingerprint is, and what end-to-end encrypted means.
import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Tip } from './Tip';

export function KeyTerm({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Tip
      trigger={children}
      triggerClassName="cursor-help underline decoration-dotted underline-offset-2 bg-transparent border-0 p-0"
      triggerStyle={{ font: 'inherit', color: 'inherit' }}
      heading={t('glossary.cryptoKey.title')}
      lines={t('glossary.cryptoKey.points', { returnObjects: true }) as string[]}
    />
  );
}

export function FingerprintTerm({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Tip
      trigger={children}
      triggerClassName="cursor-help underline decoration-dotted underline-offset-2 bg-transparent border-0 p-0"
      triggerStyle={{ font: 'inherit', color: 'inherit' }}
      heading={t('glossary.fingerprint.title')}
      lines={t('glossary.fingerprint.points', { returnObjects: true }) as string[]}
    />
  );
}

export function E2eeTerm({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Tip
      trigger={children}
      triggerClassName="cursor-help underline decoration-dotted underline-offset-2 bg-transparent border-0 p-0"
      triggerStyle={{ font: 'inherit', color: 'inherit' }}
      heading={t('glossary.e2ee.title')}
      lines={t('glossary.e2ee.points', { returnObjects: true }) as string[]}
    />
  );
}

export function withGlossary(text: string): ReactNode {
  const parts = text.split(/(<k>.*?<\/k>|<f>.*?<\/f>|<e>.*?<\/e>)/g);
  if (parts.length === 1) return text;
  return parts.map((part, i) => {
    const key = /^<k>([\s\S]*)<\/k>$/.exec(part);
    if (key) return <KeyTerm key={i}>{key[1]}</KeyTerm>;
    const fingerprint = /^<f>([\s\S]*)<\/f>$/.exec(part);
    if (fingerprint) return <FingerprintTerm key={i}>{fingerprint[1]}</FingerprintTerm>;
    const e2ee = /^<e>([\s\S]*)<\/e>$/.exec(part);
    if (e2ee) return <E2eeTerm key={i}>{e2ee[1]}</E2eeTerm>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}
