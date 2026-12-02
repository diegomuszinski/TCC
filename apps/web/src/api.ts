const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4000/api";

export type User = { id: string; name: string; email: string; role: "ADMIN" | "RESEARCHER" | "READER" };
export type Group = { id: string; name: string; isCalibrator: boolean };
export type Project = {
  id: string;
  title: string;
  description: string;
  groups: Group[];
  _count?: { samples: number; assays: number; files: number };
};
export type Sample = {
  id: string;
  projectId: string;
  groupId: string;
  code: string;
  origin: string;
  material: string;
  notes: string;
  group: Group;
  project: { id: string; title: string };
};
export type Gene = { id: string; symbol: string; name: string; type: "TARGET" | "REFERENCE" };
export type Result = {
  id: string;
  targetMeanCt: number;
  referenceMeanCt: number;
  targetStdDev: number;
  referenceStdDev: number;
  deltaCt: number;
  deltaDeltaCt: number;
  foldChange: number;
  warning: string | null;
  sample: { id: string; code: string; group: Group; project?: { id: string; title: string } };
  targetGene: Gene;
  assay: { name: string };
};
export type SequencingFile = {
  id: string;
  originalName: string;
  format: string;
  sizeBytes: string;
  platform: string;
  runIdentifier: string;
  sha256: string;
  createdAt: string;
  sample: { code: string };
  project: { title: string };
};

function token() {
  return localStorage.getItem("molecular-lab-token");
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const auth = token();
  if (auth) headers.set("Authorization", `Bearer ${auth}`);
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const response = await fetch(`${API_URL}${path}`, { ...init, headers });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string; details?: string[] } | null;
    throw new Error([body?.error ?? `Falha na solicitação (${response.status}).`, ...(body?.details ?? [])].join(" "));
  }
  return response.json() as Promise<T>;
}

export async function download(path: string, filename: string) {
  const response = await fetch(`${API_URL}${path}`, {
    headers: token() ? { Authorization: `Bearer ${token()}` } : {},
  });
  if (!response.ok) throw new Error("Não foi possível gerar o arquivo.");
  const blob = await response.blob();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}
