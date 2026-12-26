import type { ArtifactDetail, ArtifactSummary } from './view.ts';

export interface Meta {
  version: string;
  hmmEndpoint: string;
  shareAdmin: string;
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
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return (await res.json()) as T;
}

export const setStar = (id: string, on: boolean) =>
  post<{ starred?: number }>(`/_api/artifacts/${id}/star`, { on });
export const setFolder = (id: string, project: string) =>
  post<{ id: string }>(`/_api/artifacts/${id}/move`, { project });

export const listArtifacts = () => get<ArtifactSummary[]>('/_api/artifacts');
export const getArtifact = (id: string) => get<ArtifactDetail>(`/_api/artifacts/${id}`);
export const getMeta = () => get<Meta>('/_api/meta');
