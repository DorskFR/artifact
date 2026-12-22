import { createHash, createPublicKey, verify } from 'node:crypto';

export const HOUR = 3_600_000;
export const MAX_HOURS = 7 * 24;
export const DEFAULT_HOURS = 24;
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const HASH_RE = /^[0-9a-f]{64}$/;
const SKEW = 60_000;

export interface ShareRecord {
  hash: string;
  artifact: string;
  version: number;
  title: string;
  entry: string;
  created: number;
  expires: number;
}

export interface Approval {
  credential: string;
  clientData: string;
  authData: string;
  signature: string;
}

/** `record` keeps the exact signed text. */
export interface ShareFile {
  record: string;
  approval: Approval;
}

export interface Passkey {
  id: string;
  /** SubjectPublicKeyInfo, base64url. */
  key: string;
}

export interface Trust {
  passkeys: readonly Passkey[];
  /** Origin of the approval page; its host is the relying party. */
  origin: string;
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest();

export const hashToken = (token: string) => sha256(token).toString('hex');
export const challengeFor = (record: string) =>
  sha256(`artifact-share\n${record}`).toString('base64url');

export function parsePasskeys(raw: string | undefined): Passkey[] {
  const list: unknown = JSON.parse(raw || '[]');
  if (!Array.isArray(list)) throw new Error('passkeys must be a list');
  return list.map((p: Passkey) => {
    if (typeof p?.id !== 'string' || typeof p?.key !== 'string') throw new Error('invalid passkey');
    createPublicKey({ key: Buffer.from(p.key, 'base64url'), format: 'der', type: 'spki' });
    return { id: p.id, key: p.key };
  });
}

/** The WebAuthn assertion must come from a trusted passkey, on the approval page, with the user verified, for this text. */
export function isApproved(record: string, a: Approval, trust: Trust): boolean {
  try {
    const passkey = trust.passkeys.find((p) => p.id === a.credential);
    if (!passkey) return false;
    const clientData = Buffer.from(a.clientData, 'base64url');
    const authData = Buffer.from(a.authData, 'base64url');
    const said = JSON.parse(clientData.toString('utf8'));
    if (said.type !== 'webauthn.get' || said.crossOrigin === true) return false;
    if (said.origin !== trust.origin || said.challenge !== challengeFor(record)) return false;
    if (authData.length < 37) return false;
    if (!authData.subarray(0, 32).equals(sha256(new URL(trust.origin).hostname))) return false;
    const present = 0x01;
    const verified = 0x04;
    const flags = authData[32] ?? 0;
    if (!(flags & present) || !(flags & verified)) return false;
    const key = createPublicKey({
      key: Buffer.from(passkey.key, 'base64url'),
      format: 'der',
      type: 'spki',
    });
    return verify(
      key.asymmetricKeyType === 'ed25519' ? null : 'sha256',
      Buffer.concat([authData, sha256(clientData)]),
      key,
      Buffer.from(a.signature, 'base64url'),
    );
  } catch {
    return false;
  }
}

export type Refusal = 'unreadable' | 'wrong link' | 'not approved' | 'too long' | 'expired';

export function openShare(
  raw: string,
  hash: string,
  trust: Trust,
  now: number,
): ShareRecord | Refusal {
  let file: ShareFile;
  let r: ShareRecord;
  try {
    file = JSON.parse(raw);
    r = JSON.parse(file.record);
  } catch {
    return 'unreadable';
  }
  const whole = [r.created, r.expires, r.version].every(Number.isSafeInteger);
  if (!whole || typeof r.entry !== 'string' || typeof r.title !== 'string') return 'unreadable';
  if (r.hash !== hash) return 'wrong link';
  if (!isApproved(file.record, file.approval, trust)) return 'not approved';
  if (r.expires - r.created > MAX_HOURS * HOUR || r.created > now + SKEW) return 'too long';
  if (now >= r.expires) return 'expired';
  return r;
}
