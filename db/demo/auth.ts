import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
// The same tables the app's adapter uses (written by `void prepare`), including the passkey plugin's.
import { schema } from '../../.void/better-auth-schema.ts';
import authConfig from '../../auth.ts';

const seedAuthURL = 'http://localhost:5173';

export const createSeedAuth = (database: Parameters<typeof drizzleAdapter>[0]) => {
  const defaults: BetterAuthOptions = {
    basePath: '/api/auth',
    baseURL: seedAuthURL,
    database: drizzleAdapter(database, {
      provider: 'sqlite',
      schema,
    }),
    emailAndPassword: {
      enabled: true,
    },
    secret: process.env.BETTER_AUTH_SECRET ?? 'xrp-eco-local-seed-secret',
    trustedOrigins: [seedAuthURL],
  };

  return betterAuth(
    authConfig({
      defaults,
      dialect: 'sqlite',
      env: process.env,
      request: new Request(`${seedAuthURL}/api/auth`),
    }),
  );
};
