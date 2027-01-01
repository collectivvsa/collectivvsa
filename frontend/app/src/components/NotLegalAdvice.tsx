// The line saying that the privacy page and the employer page are not legal advice. Fixed text only.
import { useTranslation } from 'react-i18next';

export function NotLegalAdvice() {
  const { t } = useTranslation();
  return <p className="text-muted text-[12px] mt-10 leading-snug">{t('common.notLegal')}</p>;
}
