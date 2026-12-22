import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import type { Approval, Passkey } from './shares.ts';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest();

/** A software passkey: signs the way a browser and an authenticator do together. */
export function softPasskey(id: string) {
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const passkey: Passkey = {
    id,
    key: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
  };
  const approve = (
    challenge: string,
    origin: string,
    over: { type?: string; flags?: number; rp?: string; crossOrigin?: boolean } = {},
  ): Approval => {
    const clientData = Buffer.from(
      JSON.stringify({
        type: over.type ?? 'webauthn.get',
        challenge,
        origin,
        crossOrigin: over.crossOrigin ?? false,
      }),
    );
    const authData = Buffer.concat([
      sha(over.rp ?? new URL(origin).hostname),
      Buffer.from([over.flags ?? 0x05, 0, 0, 0, 1]),
    ]);
    return {
      credential: id,
      clientData: clientData.toString('base64url'),
      authData: authData.toString('base64url'),
      signature: sign(
        'sha256',
        Buffer.concat([authData, sha(clientData)]),
        pair.privateKey,
      ).toString('base64url'),
    };
  };
  return { passkey, approve };
}
