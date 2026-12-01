import { useCallback, useEffect, useState } from 'react';

export interface Route {
  path: string;
  segments: string[];
  query: URLSearchParams;
}

function parse(): Route {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = raw.split('?');
  const path = pathPart || 'dashboard';
  return {
    path,
    segments: path.split('/').filter(Boolean),
    query: new URLSearchParams(queryPart ?? ''),
  };
}

/** Hash routing keeps the packaged Android app working without a server. */
export function useRoute(): { route: Route; navigate(path: string, replace?: boolean): void } {
  const [route, setRoute] = useState<Route>(() => parse());

  useEffect(() => {
    const onChange = () => setRoute(parse());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = useCallback((path: string, replace = false) => {
    const target = `#/${path.replace(/^#?\/?/, '')}`;
    if (window.location.hash === target) {
      setRoute(parse());
      return;
    }
    if (replace) window.location.replace(target);
    else window.location.hash = target;
  }, []);

  return { route, navigate };
}
