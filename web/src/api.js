import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('npgb:logout'));
    throw new ApiError(data?.error ?? `Errore ${res.status}`, res.status, data);
  }
  return data;
}

/** Query sulle API: la chiave è il percorso stesso, così l'invalidazione per prefisso è naturale. */
export function useApi(key, path, options = {}) {
  return useQuery({ queryKey: key, queryFn: () => api(path), ...options });
}

/**
 * Azione (POST/PUT/DELETE) con messaggio di conferma/errore e aggiornamento dei dati collegati.
 * invalidate: elenco di chiavi da ricaricare dopo il successo.
 */
export function useAction({ method = 'POST', path, invalidate = [], success, onSuccess } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ body, path: p } = {}) => api(p ?? path, { method, body }),
    onSuccess: async (data, vars) => {
      await Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: k })));
      if (success) notifications.show({ color: 'teal', message: typeof success === 'function' ? success(data, vars) : success });
      onSuccess?.(data, vars);
    },
    onError: (err) => {
      const details = err.body?.details;
      notifications.show({
        color: 'red',
        title: 'Operazione non riuscita',
        message: details && details.length > 1 ? `${err.message} (+${details.length - 1} altri problemi)` : err.message,
        autoClose: 8000,
      });
    },
  });
}
