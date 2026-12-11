import { passkeyClient } from '@better-auth/passkey/client';
import { createAuthClient } from 'void/client';

export default createAuthClient({ basePath: '/api/auth', plugins: [passkeyClient()] });
