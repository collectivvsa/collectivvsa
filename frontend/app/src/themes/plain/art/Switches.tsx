// The plain theme's light or dark switch and language switch.
import type { LanguageSwitchProps, ThemeSwitchProps } from '../../art';
import { LINE_ART } from '../icons';
import { LineIcon } from '../LineMark';

const TRACK = 'relative block h-full w-full rounded-full border border-border bg-surface-raised';
const KNOB = 'absolute top-1/2 flex aspect-square h-[calc(100%-4px)] items-center justify-center rounded-full bg-gold text-on-gold transition-[left,transform] duration-150';

function knobAt(end: boolean) {
  return end ? { left: 'calc(100% - 2px)', transform: 'translate(-100%, -50%)' } : { left: '2px', transform: 'translate(0, -50%)' };
}

export function PlainThemeSwitch({ state }: ThemeSwitchProps) {
  return (
    <span aria-hidden="true" className={TRACK}>
      <span className={KNOB} style={knobAt(state === 'dark')}>
        <LineIcon node={state === 'dark' ? LINE_ART.moon : LINE_ART.sun} className="h-[70%] w-[70%]" />
      </span>
    </span>
  );
}

export function PlainLanguageSwitch({ state }: LanguageSwitchProps) {
  return (
    <span aria-hidden="true" className={TRACK}>
      <span className={`${KNOB} text-[10px] font-semibold`} style={knobAt(state === 'es')}>
        {state.toUpperCase()}
      </span>
    </span>
  );
}
