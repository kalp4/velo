import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

const SUPABASE_REQUEST_TIMEOUT_MS = 15000;

function fetchWithTimeout(input, init = {}) {
  if (typeof fetch !== 'function' || typeof AbortController === 'undefined') {
    return fetch(input, init);
  }
  const controller = new AbortController();
  const upstreamSignal = init?.signal;
  if (upstreamSignal?.aborted) {
    controller.abort(upstreamSignal.reason);
    return fetch(input, { ...init, signal: controller.signal });
  }

  const onUpstreamAbort = () => controller.abort(upstreamSignal?.reason);
  if (upstreamSignal && typeof upstreamSignal.addEventListener === 'function') {
    upstreamSignal.addEventListener('abort', onUpstreamAbort, { once: true });
  }

  const timer = setTimeout(() => {
    controller.abort(new DOMException('Supabase request timed out', 'TimeoutError'));
  }, SUPABASE_REQUEST_TIMEOUT_MS);

  return fetch(input, { ...init, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    if (upstreamSignal && typeof upstreamSignal.removeEventListener === 'function') {
      upstreamSignal.removeEventListener('abort', onUpstreamAbort);
    }
  });
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: {
    fetch: fetchWithTimeout
  }
});
