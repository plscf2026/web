export type PayStationEnvironment = 'production' | 'sandbox';

export interface GatewayConfigResolution {
  ok: boolean;
  env?: PayStationEnvironment;
  baseUrl?: string;
  error?: string;
  message?: string;
}

/**
 * Strictly resolve PayStation environment from PAYSTATION_ENV without silent sandbox fallback.
 * Production mode routes exclusively to https://api.paystation.com.bd.
 */
export function resolvePayStationEnvironment(rawEnv: unknown): GatewayConfigResolution {
  const clean = typeof rawEnv === 'string' ? rawEnv.trim().toLowerCase() : '';
  if (clean === 'production') {
    return {
      ok: true,
      env: 'production',
      baseUrl: 'https://api.paystation.com.bd',
    };
  }
  if (clean === 'sandbox') {
    return {
      ok: true,
      env: 'sandbox',
      baseUrl: 'https://sandbox.paystation.com.bd',
    };
  }
  return {
    ok: false,
    error: 'GATEWAY_ENV_INVALID',
    message: 'PAYSTATION_ENV must be explicitly set to "production" or "sandbox". Refusing automatic sandbox fallback.',
  };
}

/**
 * Prevents sandbox test orders from being verified or promoted in production (and vice versa).
 */
export function isCrossEnvironmentOrder(
  pendingOrderEnv: unknown,
  activeEnv: PayStationEnvironment
): boolean {
  if (typeof pendingOrderEnv !== 'string') return false;
  const normalized = pendingOrderEnv.trim().toLowerCase();
  if (normalized !== 'production' && normalized !== 'sandbox') return false;
  return normalized !== activeEnv;
}
