import 'dotenv/config';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export const config = {
  get port() {
    return Number(process.env.PORT ?? 4000);
  },
  get jwtSecret() {
    const s = required('JWT_SECRET');
    if (s.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
    return s;
  },
  get accessTokenTtlSeconds() {
    return Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 900);
  },
  get refreshTokenTtlDays() {
    return Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 30);
  },
  get corsOrigins() {
    return (process.env.CORS_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  },
  /** Max login / PIN attempts per IP per minute. */
  get authRateLimit() {
    return Number(process.env.AUTH_RATE_LIMIT ?? 10);
  },
};
