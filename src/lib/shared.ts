export type SharedData = {
  auth: {
    user: {
      email: string;
      emailVerified: boolean;
      id: string;
      name: string;
      /** May review board reports and sign relief steps (src/lib/staff.ts); the routes check again. */
      staff: boolean;
    } | null;
  };
  /** Whether sign-up mails a confirmation link (`EMAIL_FROM` is set). */
  emailVerification: boolean;
  network: 'xrpl:testnet' | 'xrpl:mainnet';
  origin: string;
  /** The public Turnstile key the browser runs its challenge with; null where none is configured. */
  turnstileSiteKey: string | null;
};
