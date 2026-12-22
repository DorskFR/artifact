import { createHash } from 'node:crypto';

export const sha = (body: string) => createHash('sha256').update(body).digest('hex');
