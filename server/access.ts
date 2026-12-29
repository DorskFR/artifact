import type { IncomingHttpHeaders } from 'node:http';

const GROUP_RE = /^[a-z0-9_-]{1,64}$/;

export interface Viewer {
  /** Sees and changes everything. */
  owner: boolean;
  groups: readonly string[];
}

export interface AccessConfig {
  ownerGroup: string;
  /** Lower case. Only the proxy may set it, from what the authorization step answered. */
  groupsHeader: string;
  /** No proxy with groups in front: everybody counts as the owner. */
  open: boolean;
}

export function accessConfig(env: Record<string, string | undefined>): AccessConfig {
  return {
    ownerGroup: env.ARTIFACT_OWNER_GROUP || 'admin',
    groupsHeader: (env.ARTIFACT_GROUPS_HEADER || 'x-artifact-groups').toLowerCase(),
    open: env.ARTIFACT_OPEN === '1',
  };
}

export const isGroup = (v: unknown): v is string => typeof v === 'string' && GROUP_RE.test(v);

/** `uploader`: the caller's own word for it. Only behind nginx is `x-artifact-writer` more than a claim. */
export function viewerOf(headers: IncomingHttpHeaders, c: AccessConfig, uploader = false): Viewer {
  const groups = String(headers[c.groupsHeader] ?? '')
    .split(',')
    .map((g) => g.trim())
    .filter(isGroup);
  const owner = c.open || uploader || groups.includes(c.ownerGroup);
  return { owner, groups };
}

export const OWNER: Viewer = { owner: true, groups: [] };

export const maySee = (viewer: Viewer, visibleTo: readonly string[]): boolean =>
  viewer.owner || visibleTo.some((g) => viewer.groups.includes(g));
