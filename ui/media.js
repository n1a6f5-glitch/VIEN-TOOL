// ui/media.js — useMedia(query): whether a CSS media query matches; re-renders when that changes.
import { useEffect, useState } from './components/preact.js';

export function useMedia(query) {
  const mq = typeof matchMedia === 'function' ? matchMedia(query) : null;
  const [on, setOn] = useState(mq ? mq.matches : true);
  useEffect(() => {
    if (!mq) return undefined;
    const fn = () => setOn(mq.matches);
    mq.addEventListener('change', fn);
    fn();
    return () => mq.removeEventListener('change', fn);
  }, [query]);
  return on;
}
