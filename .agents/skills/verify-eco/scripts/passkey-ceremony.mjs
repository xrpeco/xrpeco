#!/usr/bin/env bun
// Drives the server side of the passkey flow with a software authenticator (no browser).
//
//   bun .agents/skills/verify-eco/scripts/passkey-ceremony.mjs <BASE_URL> [email] [password]
//
// Run it from the repo root with Bun against an instance started by verify-eco.sh (BASE_URL is printed by `up`):
// db/demo/data.ts reaches a JSON import without `with { type: 'json' }`, which Node refuses.
// It registers a passkey for the signed-in user, then signs in with the passkey only. The passkey stays
// registered (`select name, counter from passkey`); the scratch instance is thrown away by `down`.
// Only localhost URLs are accepted.
// It also checks that a forged signature, a wrong origin and a replayed assertion are rejected, then signs up a
// fresh email with a passkey alone (with the Turnstile test token; refused without one) and checks that the same
// email is refused and that the HTTP email sign-up is closed. Exit code 0 = all checks pass.
//
// The same ceremony through the real buttons is the `signin-passkey` journey in journeys.mjs (wallet-prf.mjs covers
// the PRF wallet); this script stays because it also forges signatures and replays, which a browser cannot.

import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';

const { users } = await import(new URL('../../../../db/demo/data.ts', import.meta.url).href);
// Dev, and a preview on localhost with the test keys verify-eco.sh writes, accept only this token (src/lib/turnstile.ts).
const { TURNSTILE_DUMMY_TOKEN, TURNSTILE_TOKEN_HEADER } = await import(new URL('../../../../src/lib/turnstile.ts', import.meta.url).href);
const [baseUrl, email = 'organizer@xrp.eco', password = users.find((user) => user.email === email)?.password] =
  process.argv.slice(2);

if (!baseUrl) {
  console.error('usage: passkey-ceremony.mjs <BASE_URL> [email] [password]');
  process.exit(2);
}

const url = new URL(baseUrl);

if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.port === '5173') {
  // It registers a passkey and signs in; never on a real deployment or the integrator's own :5173 dev server.
  console.error(`refusing to run against ${url.origin}: only scratch instances started by verify-eco.sh are allowed`);
  process.exit(2);
}
const rpId = url.hostname;
const origin = url.origin;
const results = [];
const check = (id, ok, note = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${note ? ` — ${note}` : ''}`);
};

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const sha256 = (data) => createHash('sha256').update(data).digest();

class Jar {
  cookies = new Map();
  absorb(res) {
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1);
      if (/;\s*max-age=0/i.test(line) || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header() {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}

const call = async (jar, path, { method = 'GET', body, headerOrigin = origin, headers = {} } = {}) => {
  const res = await fetch(`${baseUrl}/api/auth${path}`, {
    body: body ? JSON.stringify(body) : undefined,
    headers: { cookie: jar.header(), origin: headerOrigin, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    method,
    redirect: 'manual',
  });
  jar.absorb(res);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON; leave json null.
  }
  return { json, status: res.status, text };
};

// Software authenticator: one ES256 credential, re-created for every account under test.
const newAuthenticator = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credentialId = randomBytes(32);
  const coseKey = isoCBOR.encode(
    new Map([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x, 'base64url')],
      [-3, Buffer.from(jwk.y, 'base64url')],
    ]),
  );

  return {
    assertionResponse: (challenge, signCount, { forgeSignature = false, forOrigin = origin } = {}) => {
      const authenticatorData = Buffer.concat([rpIdHash, Buffer.from([0x05]), counter(signCount)]);
      const clientDataJSON = clientData('webauthn.get', challenge, forOrigin);
      const signature = sign(
        'sha256',
        Buffer.concat([authenticatorData, sha256(clientDataJSON)]),
        privateKey,
      );
      if (forgeSignature) signature[signature.length - 1] ^= 0xff;
      return {
        clientExtensionResults: {},
        id: b64u(credentialId),
        rawId: b64u(credentialId),
        response: {
          authenticatorData: b64u(authenticatorData),
          clientDataJSON: b64u(clientDataJSON),
          signature: b64u(signature),
        },
        type: 'public-key',
      };
    },
    registrationResponse: (challenge, forOrigin = origin) => {
      const idLength = Buffer.alloc(2);
      idLength.writeUInt16BE(credentialId.length);
      const authData = Buffer.concat([
        rpIdHash,
        Buffer.from([0x45]),
        counter(0),
        Buffer.alloc(16),
        idLength,
        credentialId,
        coseKey,
      ]);
      return {
        clientExtensionResults: {},
        id: b64u(credentialId),
        rawId: b64u(credentialId),
        response: {
          attestationObject: b64u(
            isoCBOR.encode(
              new Map([
                ['fmt', 'none'],
                ['attStmt', new Map()],
                ['authData', authData],
              ]),
            ),
          ),
          clientDataJSON: b64u(clientData('webauthn.create', challenge, forOrigin)),
          transports: ['internal'],
        },
        type: 'public-key',
      };
    },
  };
};

const authenticator = newAuthenticator();
const registrationResponse = authenticator.registrationResponse;
const assertionResponse = authenticator.assertionResponse;
const rpIdHash = sha256(rpId);
const counter = (n) => {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(n);
  return buf;
};

const clientData = (type, challenge, forOrigin = origin) =>
  Buffer.from(JSON.stringify({ challenge, crossOrigin: false, origin: forOrigin, type }));

// 1. Password sign-in (plan A keeps it).
const jar = new Jar();
const signIn = await call(jar, '/sign-in/email', { body: { email, password }, method: 'POST' });
check('password-signin', signIn.status === 200 && jar.cookies.size > 0, `HTTP ${signIn.status}`);

// 2. Register a passkey for the signed-in user.
const options = await call(jar, '/passkey/generate-register-options');
check('register-options', options.status === 200 && options.json?.rp?.id === rpId, `HTTP ${options.status}, rpId ${options.json?.rp?.id}`);

const wrongOrigin = await call(jar, '/passkey/verify-registration', {
  body: { name: 'ceremony', response: registrationResponse(options.json.challenge, 'https://evil.example') },
  method: 'POST',
});
check('register-wrong-origin-rejected', wrongOrigin.status >= 400, `HTTP ${wrongOrigin.status}`);

// The challenge is single use, so ask for a fresh one for the real attempt.
const options2 = await call(jar, '/passkey/generate-register-options');
const registered = await call(jar, '/passkey/verify-registration', {
  body: { name: 'ceremony', response: registrationResponse(options2.json.challenge) },
  method: 'POST',
});
check('register-verify', registered.status === 200 && Boolean(registered.json?.id), `HTTP ${registered.status} ${registered.text.slice(0, 120)}`);

const listed = await call(jar, '/passkey/list-user-passkeys');
check('passkey-listed', listed.status === 200 && Array.isArray(listed.json) && listed.json.length >= 1, `HTTP ${listed.status}, ${Array.isArray(listed.json) ? listed.json.length : '?'} passkey(s)`);

// 3. Sign in with the passkey only (new jar, no password, no session).
const anonymous = new Jar();
const authOptions = await call(anonymous, '/passkey/generate-authenticate-options');
check('authenticate-options', authOptions.status === 200 && Boolean(authOptions.json?.challenge), `HTTP ${authOptions.status}`);

const forged = await call(anonymous, '/passkey/verify-authentication', {
  body: { response: assertionResponse(authOptions.json.challenge, 1, { forgeSignature: true }) },
  method: 'POST',
});
check('authenticate-forged-signature-rejected', forged.status >= 400, `HTTP ${forged.status}`);

const authOptions2 = await call(anonymous, '/passkey/generate-authenticate-options');
const wrongOriginAuth = await call(anonymous, '/passkey/verify-authentication', {
  body: { response: assertionResponse(authOptions2.json.challenge, 1, { forOrigin: 'https://evil.example' }) },
  method: 'POST',
});
check('authenticate-wrong-origin-rejected', wrongOriginAuth.status >= 400, `HTTP ${wrongOriginAuth.status}`);

const authOptions3 = await call(anonymous, '/passkey/generate-authenticate-options');
const verified = await call(anonymous, '/passkey/verify-authentication', {
  body: { response: assertionResponse(authOptions3.json.challenge, 1) },
  method: 'POST',
});
check('authenticate-verify', verified.status === 200, `HTTP ${verified.status} ${verified.text.slice(0, 120)}`);

const session = await call(anonymous, '/get-session');
check('passkey-session-is-the-user', session.status === 200 && session.json?.user?.email === email, `session user: ${session.json?.user?.email ?? 'none'}`);

// 4. Replaying the same challenge must not work twice.
const replay = await call(new Jar(), '/passkey/verify-authentication', {
  body: { response: assertionResponse(authOptions3.json.challenge, 2) },
  method: 'POST',
});
check('replay-rejected', replay.status >= 400, `HTTP ${replay.status}`);

// 5. Sign up with a passkey only: no session, and the account exists only after the ceremony.
const signUp = newAuthenticator();
const signUpEmail = `passkey-${randomBytes(4).toString('hex')}@example.com`;
const signUpContext = JSON.stringify({ email: signUpEmail, name: 'Passkey Signup' });
const signUpQuery = `/passkey/generate-register-options?context=${encodeURIComponent(signUpContext)}`;

const signUpJar = new Jar();
// Only the step that creates the account is guarded (auth.ts afterVerification), so the refusal costs a challenge.
const unchecked = await call(signUpJar, '/passkey/verify-registration', {
  body: { createSession: true, response: signUp.registrationResponse((await call(signUpJar, signUpQuery)).json?.challenge) },
  method: 'POST',
});
check(
  'signup-without-turnstile-rejected',
  unchecked.status === 403 && unchecked.json?.code === 'TURNSTILE_REQUIRED',
  `HTTP ${unchecked.status} ${unchecked.json?.code ?? unchecked.text.slice(0, 80)}`,
);

const signUpOptions = await call(signUpJar, signUpQuery);
check(
  'signup-options',
  signUpOptions.status === 200 && Boolean(signUpOptions.json?.challenge),
  `HTTP ${signUpOptions.status} ${signUpOptions.text.slice(0, 120)}`,
);

const signedUp = await call(signUpJar, '/passkey/verify-registration', {
  body: { createSession: true, response: signUp.registrationResponse(signUpOptions.json.challenge) },
  headers: { [TURNSTILE_TOKEN_HEADER]: TURNSTILE_DUMMY_TOKEN },
  method: 'POST',
});
check(
  'signup-verify',
  signedUp.status === 200 && signedUp.json?.user?.email === signUpEmail,
  `HTTP ${signedUp.status} ${signedUp.text.slice(0, 120)}`,
);

const signUpSession = await call(signUpJar, '/get-session');
check(
  'signup-session-is-the-new-user',
  signUpSession.json?.user?.email === signUpEmail,
  `session user: ${signUpSession.json?.user?.email ?? 'none'}`,
);

// The context runs once before the ceremony, so a taken email fails before any prompt.
const duplicate = await call(new Jar(), signUpQuery);
check(
  'signup-duplicate-email-rejected',
  duplicate.status >= 400 && duplicate.json?.code === 'PASSKEY_EMAIL_TAKEN',
  `HTTP ${duplicate.status} ${duplicate.json?.code ?? duplicate.text.slice(0, 80)}`,
);

// Better Auth's own email sign-up would skip the human check, so over HTTP it is closed (auth.ts hooks.before).
const emailSignUp = await call(new Jar(), '/sign-up/email', {
  body: { email: `email-${randomBytes(4).toString('hex')}@example.com`, name: 'Email Signup', password: randomBytes(12).toString('hex') },
  method: 'POST',
});
check(
  'email-signup-disabled',
  emailSignUp.status === 403 && emailSignUp.json?.code === 'EMAIL_SIGN_UP_DISABLED',
  `HTTP ${emailSignUp.status} ${emailSignUp.json?.code ?? emailSignUp.text.slice(0, 80)}`,
);

// The new account signs in with its passkey alone.
const signUpAnonymous = new Jar();
const signUpAuthOptions = await call(signUpAnonymous, '/passkey/generate-authenticate-options');
const signUpVerified = await call(signUpAnonymous, '/passkey/verify-authentication', {
  body: { response: signUp.assertionResponse(signUpAuthOptions.json.challenge, 1) },
  method: 'POST',
});
const signUpAuthSession = await call(signUpAnonymous, '/get-session');
check(
  'signup-passkey-signin',
  signUpVerified.status === 200 && signUpAuthSession.json?.user?.email === signUpEmail,
  `HTTP ${signUpVerified.status}, session user: ${signUpAuthSession.json?.user?.email ?? 'none'}`,
);
console.log(`signed up: ${signUpEmail}`);

const failed = results.filter((ok) => !ok).length;
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
