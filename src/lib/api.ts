import type { Guide } from '../../server/guide.ts';
import type { RemovedArtifact } from '../../server/types.ts';
import type { ArtifactDetail, ArtifactSummary } from './view.ts';

export interface Meta {
  version: string;
  hmmEndpoint: string;
  /** May change things. The rest is told to the owner only. */
  owner: boolean;
  shareAdmin?: string;
  /** The upload tool to download, for whoever may upload. */
  tool?: { version: string };
  /** Offered in the menus. */
  groups?: string[];
  /** Folders seen by others than the owner. */
  folders?: Record<string, string[]>;
  /** Folders given to groups. */
  managers?: Record<string, string[]>;
  /** For everybody but the owner: the folders the viewer may write to, and the group that lets them. */
  manages?: { folder: string; group: string }[];
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return (await res.json()) as T;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const { error } = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(error ?? `${path}: ${res.status}`);
  }
  return (await res.json()) as T;
}

export const publish = (body: object) =>
  post<{ id: string; slug: string; version: number }>('/_api/publish', body);
export const editArtifact = (id: string, body: { title?: string; slug?: string }) =>
  post<{ id: string; slug: string }>(`/_api/artifacts/${id}/edit`, body);
export const removeArtifact = (id: string) =>
  post<{ id: string }>(`/_api/artifacts/${id}/remove`, {});
export const restoreArtifact = (id: string) =>
  post<{ slug: string }>(`/_api/artifacts/${id}/restore`, {});
export const getGuide = () => get<Guide>('/_api/guide');
export const listRemoved = () => get<RemovedArtifact[]>('/_api/removed');
export const setManagers = (folder: string, managedBy: string[]) =>
  post<{ managedBy: string[] }>(`/_api/folders/${encodeURIComponent(folder)}/managers`, {
    managedBy,
  });
export const setStar = (id: string, on: boolean) =>
  post<{ starred?: number }>(`/_api/artifacts/${id}/star`, { on });
export const setFolder = (id: string, project: string) =>
  post<{ id: string }>(`/_api/artifacts/${id}/move`, { project });
export const setVisible = (id: string, visibleTo: string[] | null) =>
  post<{ id: string }>(`/_api/artifacts/${id}/visibility`, { visibleTo });
export const setFolderVisible = (folder: string, visibleTo: string[]) =>
  post<{ visibleTo: string[] }>(`/_api/folders/${encodeURIComponent(folder)}/visibility`, {
    visibleTo,
  });

export const listArtifacts = () => get<ArtifactSummary[]>('/_api/artifacts');
export const getArtifact = (id: string) => get<ArtifactDetail>(`/_api/artifacts/${id}`);
export const getMeta = () => get<Meta>('/_api/meta');
