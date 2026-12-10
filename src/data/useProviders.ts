import { useMemo } from 'react';

import { useStore } from '../store/useStore';
import { createProviders, type Providers } from './index';

/** Providers rebuilt from the user's Settings keys (device-only storage). */
export function useProviders(): Providers {
  const alpacaKeyId = useStore((s) => s.settings.alpacaKeyId);
  const alpacaSecret = useStore((s) => s.settings.alpacaSecret);
  const twelveDataKey = useStore((s) => s.settings.twelveDataKey);
  return useMemo(
    () =>
      createProviders({
        alpaca: alpacaKeyId ? { keyId: alpacaKeyId, secretKey: alpacaSecret } : undefined,
        twelvedata: twelveDataKey ? { apiKey: twelveDataKey } : undefined,
      }),
    [alpacaKeyId, alpacaSecret, twelveDataKey],
  );
}
