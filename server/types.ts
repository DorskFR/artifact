export type Kind = 'html' | 'image' | 'pdf' | 'markdown' | 'text' | 'audio' | 'video' | 'other';

export interface ArtifactFile {
  path: string;
  size: number;
  mtime: number;
}

export interface ArtifactRef {
  kind: string;
  title: string;
  url: string;
}

export interface ArtifactVersion {
  n: number;
  at: number;
  size: number;
  entry: string;
  note?: string;
}

export interface ArtifactMeta {
  slug: string;
  title?: string;
  pageTitle: string;
  project?: string;
  session?: ArtifactRef;
  refs: ArtifactRef[];
  related: string[];
  versions: ArtifactVersion[];
  /** When the owner starred it (ms). */
  starred?: number;
}

export interface RelatedArtifact {
  id: string;
  slug: string;
  title: string;
}

export interface ArtifactSummary {
  id: string;
  title: string;
  entry: string;
  kind: Kind;
  created: number;
  updated: number;
  size: number;
  files: number;
  thumbnailable: boolean;
  slug?: string;
  project?: string;
  versions?: number;
  starred?: number;
}

export interface ArtifactDetail extends ArtifactSummary {
  tree: ArtifactFile[];
  history?: ArtifactVersion[];
  session?: ArtifactRef;
  refs?: ArtifactRef[];
  related?: RelatedArtifact[];
}
