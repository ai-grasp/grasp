/**
 * SSH-Key-Verwaltung für Projekte.
 *
 * Erzeugt ED25519-Schlüsselpaare via `ssh-keygen` (systemweites Tool —
 * verlässlicher als Hand-rolled OpenSSH-Codierung). Der Private Key
 * bleibt serverseitig (DB-Spalte mit `select: false`, kommt nur bei
 * explizitem Select aus der DB und wird nie per API gesendet); der
 * Public Key ist für die Projekteinstellungen sichtbar.
 */
import { $ } from "bun";
import { Project } from "./db/entities";
import { getDataSource } from "./db";

export interface ProjectKeyPair {
  privateKeyPem: string;
  publicKey: string;
}

const KEY_COMMENT = "grasp";

/**
 * Neues ED25519-Schlüsselpaar erzeugen. ssh-keygen schreibt die Dateien
 * in ein temporäres Verzeichnis, das danach verworfen wird.
 */
export async function generateKeyPair(): Promise<ProjectKeyPair> {
  const dir = (await $`mktemp -d`.text()).trim();
  try {
    const keyFile = `${dir}/id_ed25519`;
    await $`ssh-keygen -t ed25519 -N "" -C ${KEY_COMMENT} -f ${keyFile}`.quiet();
    const [privateKeyPem, publicKey] = await Promise.all([
      Bun.file(keyFile).text(),
      Bun.file(`${keyFile}.pub`).text(),
    ]);
    return { privateKeyPem, publicKey: publicKey.trim() };
  } finally {
    await $`rm -rf ${dir}`.quiet();
  }
}

/**
 * Projekt per Slug oder ID laden — inkl. Key-Feldern (per explizitem
 * Select, da beide `select: false` haben); null wenn nicht gefunden.
 */
export async function findProjectForKeys(slugOrId: string): Promise<Project | null> {
  const ds = await getDataSource();
  return ds.getRepository(Project).findOne({
    where: Number(slugOrId) ? { id: Number(slugOrId) } : { slug: slugOrId },
    select: { id: true, privateKeyPem: true, publicKey: true },
  });
}

/**
 * Vorhandenes Key-Paar laden — erzeugt es sonst neu und speichert es
 * am Projekt (Lazy-Generierung beim ersten Aufruf).
 */
export async function ensureProjectKeys(project: Project): Promise<{ publicKey: string }> {
  if (project.publicKey) return { publicKey: project.publicKey };
  const pair = await generateKeyPair();
  const ds = await getDataSource();
  await ds
    .getRepository(Project)
    .update(project.id, { privateKeyPem: pair.privateKeyPem, publicKey: pair.publicKey });
  return { publicKey: pair.publicKey };
}

/**
 * Keys rotieren: neues Paar erzeugen und am Projekt speichern. Der
 * alte Private Key wird überschrieben (unwiederbringlich) — der Aufruf
 * ist idempotent sicher, da GitHub & Co. neue Deploy Keys akzeptieren.
 */
export async function rotateProjectKeys(project: Project): Promise<{ publicKey: string }> {
  const pair = await generateKeyPair();
  const ds = await getDataSource();
  await ds
    .getRepository(Project)
    .update(project.id, { privateKeyPem: pair.privateKeyPem, publicKey: pair.publicKey });
  return { publicKey: pair.publicKey };
}