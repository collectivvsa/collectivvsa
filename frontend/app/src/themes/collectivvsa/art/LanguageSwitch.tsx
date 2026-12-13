// The switch between English and Spanish, as one control.
import type { LanguageSwitchProps } from '../../art';

const TRACK = 'M 40.0,122.0 L 40.7,116.3 L 42.9,111.0 L 46.4,106.4 L 51.0,102.9 L 56.3,100.7 L 62.0,100.0 L 258.0,100.0 L 263.7,100.7 L 269.0,102.9 L 273.6,106.4 L 277.1,111.0 L 279.3,116.3 L 280.0,122.0 L 280.0,198.0 L 279.3,203.7 L 277.1,209.0 L 273.6,213.6 L 269.0,217.1 L 263.7,219.3 L 258.0,220.0 L 62.0,220.0 L 56.3,219.3 L 51.0,217.1 L 46.4,213.6 L 42.9,209.0 L 40.7,203.7 L 40.0,198.0 Z';
const KNOB_EN = 'M 56.0,138.0 L 56.7,132.3 L 58.9,127.0 L 62.4,122.4 L 67.0,118.9 L 72.3,116.7 L 78.0,116.0 L 168.0,116.0 L 173.7,116.7 L 179.0,118.9 L 183.6,122.4 L 187.1,127.0 L 189.3,132.3 L 190.0,138.0 L 190.0,182.0 L 189.3,187.7 L 187.1,193.0 L 183.6,197.6 L 179.0,201.1 L 173.7,203.3 L 168.0,204.0 L 78.0,204.0 L 72.3,203.3 L 67.0,201.1 L 62.4,197.6 L 58.9,193.0 L 56.7,187.7 L 56.0,182.0 Z';
const KNOB_ES = 'M 130.0,138.0 L 130.7,132.3 L 132.9,127.0 L 136.4,122.4 L 141.0,118.9 L 146.3,116.7 L 152.0,116.0 L 242.0,116.0 L 247.7,116.7 L 253.0,118.9 L 257.6,122.4 L 261.1,127.0 L 263.3,132.3 L 264.0,138.0 L 264.0,182.0 L 263.3,187.7 L 261.1,193.0 L 257.6,197.6 L 253.0,201.1 L 247.7,203.3 L 242.0,204.0 L 152.0,204.0 L 146.3,203.3 L 141.0,201.1 L 136.4,197.6 L 132.9,193.0 L 130.7,187.7 L 130.0,182.0 Z';
const LETTER_EN_LEFT = 'M 70.5,153.0 L 70.5,167.0 L 70.5,174.0 L 70.5,188.0 L 84.5,188.0 L 118.5,188.0 L 118.5,174.0 L 84.5,174.0 L 84.5,167.0 L 110.8,167.0 L 110.8,153.0 L 84.5,153.0 L 84.5,146.0 L 118.5,146.0 L 118.5,132.0 L 84.5,132.0 L 70.5,132.0 L 70.5,146.0 Z';
const LETTER_EN_RIGHT = 'M 127.5,188.0 L 141.5,188.0 L 141.5,155.1 L 161.5,188.0 L 175.5,188.0 L 175.5,132.0 L 161.5,132.0 L 161.5,164.9 L 141.5,132.0 L 127.5,132.0 Z';
const LETTER_ES_LEFT = 'M 144.5,153.0 L 144.5,167.0 L 144.5,174.0 L 144.5,188.0 L 158.5,188.0 L 192.5,188.0 L 192.5,174.0 L 158.5,174.0 L 158.5,167.0 L 184.8,167.0 L 184.8,153.0 L 158.5,153.0 L 158.5,146.0 L 192.5,146.0 L 192.5,132.0 L 158.5,132.0 L 144.5,132.0 L 144.5,146.0 Z';
const LETTER_ES_RIGHT = 'M 201.5,153.0 L 201.5,167.0 L 215.5,167.0 L 235.5,167.0 L 235.5,174.0 L 201.5,174.0 L 201.5,188.0 L 235.5,188.0 L 249.5,188.0 L 249.5,174.0 L 249.5,167.0 L 249.5,153.0 L 235.5,153.0 L 215.5,153.0 L 215.5,146.0 L 249.5,146.0 L 249.5,132.0 L 215.5,132.0 L 201.5,132.0 L 201.5,146.0 Z';

const KNOB = { en: KNOB_EN, es: KNOB_ES } as const;
const LETTERS = {
  en: [LETTER_EN_LEFT, LETTER_EN_RIGHT],
  es: [LETTER_ES_LEFT, LETTER_ES_RIGHT],
} as const;

const VIEW_BOX = '37.0 97.0 254.0 140.0';

const SHADOW_X = 8;
const SHADOW_Y = 14;
const STROKE = 6;

const TRACK_FILL = 'var(--mark-accent)';
const LANGUAGE_COLOUR = { en: '#1E3F55', es: '#5C1A13' } as const;
const CREAM = '#EFE7D8';

export function LanguageSwitch({ state, mode }: LanguageSwitchProps) {
  const knobFill = mode === 'light' ? CREAM : LANGUAGE_COLOUR[state];
  const letterFill = mode === 'light' ? LANGUAGE_COLOUR[state] : CREAM;
  return (
    <svg viewBox={VIEW_BOX} className="h-full w-full" fill="none" aria-hidden="true">
      <g transform={`translate(${SHADOW_X},${SHADOW_Y})`} fill="var(--color-border)">
        <path d={TRACK} />
        <path d={KNOB[state]} />
        {LETTERS[state].map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <g stroke="var(--color-border)" strokeWidth={STROKE} strokeLinejoin="round">
        <path d={TRACK} fill={TRACK_FILL} />
        <path d={KNOB[state]} fill={knobFill} />
      </g>
      {LETTERS[state].map((d) => (
        <path key={d} d={d} fill={letterFill} />
      ))}
    </svg>
  );
}
