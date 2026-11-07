export interface GraphNode {
  id: string;
  label: string;
  type?: string;
  [key: string]: unknown;
}

export interface GraphLink {
  source: string;
  target: string;
  label?: string;
  type?: string;
  [key: string]: unknown;
}

export interface SourceStatus {
  ok: boolean;
  message?: string | null;
  ms?: number | null;
}

export interface GraphMeta {
  sources: {
    dns: SourceStatus;
    "crt.sh": SourceStatus;
    ripestat: SourceStatus;
    [key: string]: SourceStatus;
  };
}

export interface GraphResponse {
  nodes: GraphNode[];
  links: GraphLink[];
  meta: GraphMeta;
  error?: string;
}