// The header's logo, the light or the dark one to match the page.
import logoDark from './logo-dark.svg';
import logoLight from './logo-light.svg';
import type { Theme as Mode } from '../../theme/theme';

export function CollectivvsaWordmark({ mode, alt }: { mode: Mode; alt: string }) {
  return (
    <img src={mode === 'light' ? logoLight : logoDark} alt={alt} className="h-[90px] w-auto max-w-full object-contain" />
  );
}
