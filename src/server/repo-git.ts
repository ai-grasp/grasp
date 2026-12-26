/**
 * Dateiliste des Default-Branches über `git` — unabhängig vom Provider und
 * ohne Dateiinhalte (`--filter=blob:none`, nur der letzte Commit).
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseRepoUrl } from "./repo-probe";

export interface GitTarget {
  cloneUrl: string;
  defaultBranch: string;
  provider?: string;
  token?: string | null;
  /** Deploy Key des Projekts für SSH-Repos. */
  sshKey?: string | null;
}

export interface FileList {
  commit: string;
  branch: string;
  paths: string[];
}

/** Basic-Auth-Nutzername, den der Provider zusammen mit einem PAT erwartet. */
const TOKEN_USERS: Record<string, string> = { gitlab: "oauth2", bitbucket: "x-token-auth" };

async function git(args: string[], env: Record<string, string | undefined>): Promise<string> {
  const proc = Bun.spawn(["git", ...args], {
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 120_000,
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`git ${args[0]}: ${err.trim().slice(0, 300) || `Exit ${code}`}`);
  return out;
}

/** Umgebung für git: nie nachfragen, keine fremden Zugangsdaten verwenden. */
async function gitEnv(target: GitTarget, dir: string, protocols: string) {
  const config: [string, string][] = [["credential.helper", ""]];
  const env: Record<string, string | undefined> = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    // Die URL kommt vom Nutzer: Transporte wie ext:: führen Befehle aus.
    GIT_ALLOW_PROTOCOL: protocols,
  };
  const parsed = parseRepoUrl(target.cloneUrl);
  if (target.token && parsed?.protocol === "https") {
    const user = TOKEN_USERS[target.provider ?? ""] ?? "x-access-token";
    const basic = Buffer.from(`${user}:${target.token}`).toString("base64");
    // Nur an diesen Host; über die Env, damit der Token nicht in `ps` steht.
    config.push([`http.https://${parsed.host}/.extraHeader`, `Authorization: Basic ${basic}`]);
  }
  if (target.sshKey && parsed?.protocol === "ssh") {
    const keyFile = join(dir, "key");
    await Bun.write(keyFile, target.sshKey, { mode: 0o600 });
    env.GIT_SSH_COMMAND = `ssh -i '${keyFile}' -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10`;
  }
  env.GIT_CONFIG_COUNT = String(config.length);
  config.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
}

/** Nur der letzte Commit des Default-Branches, ohne Dateiinhalte. */
async function cloneHead(
  target: GitTarget,
  dir: string,
  env: Record<string, string | undefined>,
): Promise<string> {
  const repo = join(dir, "repo");
  await git(
    ["clone", "--quiet", "--bare", "--depth=1", "--filter=blob:none", "--no-tags",
      `--branch=${target.defaultBranch}`, "--", target.cloneUrl, repo],
    env,
  );
  return repo;
}

/**
 * Alle Dateipfade des Default-Branches. null, wenn er noch auf
 * `knownCommit` steht.
 */
export async function listFiles(
  target: GitTarget,
  knownCommit?: string | null,
  protocols = "https:ssh",
): Promise<FileList | null> {
  const dir = await mkdtemp(join(tmpdir(), "grasp-index-"));
  try {
    const env = await gitEnv(target, dir, protocols);
    const branch = target.defaultBranch;
    const head = await git(["ls-remote", "--", target.cloneUrl, `refs/heads/${branch}`], env);
    const commit = head.split("\t")[0];
    if (!commit) throw new Error(`Branch "${branch}" nicht gefunden`);
    if (commit === knownCommit) return null;

    const repo = await cloneHead(target, dir, env);
    const tree = await git(["-C", repo, "ls-tree", "-r", "-z", "--name-only", "HEAD"], env);
    const cloned = (await git(["-C", repo, "rev-parse", "HEAD"], env)).trim();
    return { commit: cloned, branch, paths: tree.split("\0").filter(Boolean) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Größere Dateien werden nicht angezeigt. */
export const MAX_FILE_BYTES = 1024 * 1024;

export interface FileContent {
  commit: string;
  size: number;
  /** null bei Binär- und zu großen Dateien. */
  content: string | null;
  binary: boolean;
}

/** Eine Datei vom Stand des Default-Branches; git lädt nur ihren Inhalt nach. */
export async function readFile(
  target: GitTarget,
  path: string,
  protocols = "https:ssh",
): Promise<FileContent> {
  const dir = await mkdtemp(join(tmpdir(), "grasp-file-"));
  try {
    const env = await gitEnv(target, dir, protocols);
    const repo = await cloneHead(target, dir, env);
    const commit = (await git(["-C", repo, "rev-parse", "HEAD"], env)).trim();
    const object = `HEAD:${path}`;
    const size = Number(await git(["-C", repo, "cat-file", "-s", object], env));
    if (size > MAX_FILE_BYTES) return { commit, size, content: null, binary: false };
    const text = await git(["-C", repo, "cat-file", "blob", object], env);
    const binary = text.includes("\0");
    return { commit, size, content: binary ? null : text, binary };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
