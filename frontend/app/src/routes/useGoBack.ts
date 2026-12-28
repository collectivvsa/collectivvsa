// The "← Back" of the reading pages: to where the reader came from, or to a page of the app when they came
// straight to the address.
import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

export function useGoBack(fallback = '/'): () => void {
  const navigate = useNavigate();
  const { key } = useLocation();
  return useCallback(() => {
    if (key === 'default') navigate(fallback);
    else navigate(-1);
  }, [navigate, key, fallback]);
}
