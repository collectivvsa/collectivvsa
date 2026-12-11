// Timers that wait while the page is hidden: a check due then is made once, when the page is shown again.
import { useEffect, useState } from 'react';

const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

export function setVisibleInterval(fn: () => void, ms: number): () => void {
  let missed = false;
  const id = setInterval(() => {
    if (hidden()) {
      missed = true;
      return;
    }
    fn();
  }, ms);
  const onShown = () => {
    if (!hidden() && missed) {
      missed = false;
      fn();
    }
  };
  document.addEventListener('visibilitychange', onShown);
  return () => {
    clearInterval(id);
    document.removeEventListener('visibilitychange', onShown);
  };
}

export function setVisibleTimeout(fn: () => void, ms: number): () => void {
  let done = false;
  const fire = () => {
    if (done) return;
    if (hidden()) {
      document.addEventListener('visibilitychange', onShown);
      return;
    }
    done = true;
    fn();
  };
  const onShown = () => {
    if (!hidden()) {
      document.removeEventListener('visibilitychange', onShown);
      fire();
    }
  };
  const id = setTimeout(fire, ms);
  return () => {
    done = true;
    clearTimeout(id);
    document.removeEventListener('visibilitychange', onShown);
  };
}

export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => !hidden());
  useEffect(() => {
    const on = () => setVisible(!hidden());
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return visible;
}
