export function navigate(path: string): void {
  const target = `#/${path.replace(/^#?\/?/, '')}`;
  if (window.location.hash === target) return;
  window.location.hash = target;
}

export function useNavigate(): (path: string) => void {
  return navigate;
}

export function goBack(fallback = 'dashboard'): void {
  if (window.history.length > 1) window.history.back();
  else navigate(fallback);
}
