// The choice between the two ways to prove a work email: sending a message with four words from the work
// address, or receiving a code there. The way that receives a code carries a warning about the employer's
// mailbox.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { WarningTip, WithWarning } from '../../components/WarningTip';

export type EmailWay = 'inbound' | 'outbound';

export function WaysChoice({
  way,
  onChange,
  name,
  legend,
}: {
  way: EmailWay;
  onChange: (way: EmailWay) => void;
  name: string;
  legend?: string;
}) {
  const { t } = useTranslation();
  const options: { value: EmailWay; label: string; hint: string; warning?: ReactNode }[] = [
    { value: 'outbound', label: t('verifyAndJoin.wayOutbound'), hint: t('verifyAndJoin.wayOutboundHint') },
    {
      value: 'inbound',
      label: t('verifyAndJoin.wayInbound'),
      hint: t('verifyAndJoin.wayInboundHint'),
      warning: <WarningTip tone="employer" heading={t('createInitiative.warnEmployerHeading')} line={t('createInitiative.warnInboundLine')} />,
    },
  ];
  return (
    <fieldset className="mb-4 flex flex-col gap-2.5">
      <legend className="sr-only">{legend ?? t('verifyAndJoin.emailMethodIntroTwoWays')}</legend>
      {options.map((o) => (
        <label
          key={o.value}
          htmlFor={`${name}-${o.value}`}
          className={`flex items-start gap-3 p-3 rounded-md cursor-pointer border-2 ${
            way === o.value ? 'border-gold shadow-[2px_2px_0_var(--color-border)]' : 'border-border shadow-[3px_3px_0_var(--color-border)]'
          }`}
        >
          <input
            id={`${name}-${o.value}`}
            type="radio"
            name={name}
            checked={way === o.value}
            onChange={() => onChange(o.value)}
            className="mt-1 accent-gold"
          />
          <span>
            <span className="block text-text text-sm font-medium">
              <WithWarning text={o.label} warning={o.warning} />
            </span>
            <span className="block text-muted text-[12px] leading-snug mt-0.5">{o.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
