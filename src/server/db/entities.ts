import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import type { RepoLabel, RepoStats } from "../repo-probe";
import type { WorkflowRule } from "../workflow-rules";

/**
 * Ein Projekt: Organisationseinheit über mehreren Repos. Der
 * Orchestrator plant und führt Tasks projektweit aus — über alle
 * Repos hinweg.
 */
@Entity()
export class Project {
  @PrimaryGeneratedColumn()
  id!: number;

  /** Eindeutiger Projekt-Slug, z.B. "grasp" (URL-tauglich). */
  @Index({ unique: true })
  @Column()
  slug!: string;

  /** Anzeigename des Projekts. */
  @Column()
  name!: string;

  /** Freitext-Beschreibung / Kontext für den Orchestrator. */
  @Column({ type: "text", default: "" })
  description!: string;

  /**
   * ED25519-Schlüsselpaar des Projekts (Private Key PEM + Public Key
   * OpenSSH-Format). Der Public Key wird auf der Projekt-Einstellungs-
   * Seite angezeigt; Rotation erzeugt ein neues Paar.
   */
  @Column({ type: "text", nullable: true, select: false })
  privateKeyPem!: string | null;

  @Column({ type: "text", nullable: true, select: false })
  publicKey!: string | null;

  @OneToMany(() => Repository, (repo) => repo.project)
  repositories!: Repository[];

  @OneToMany(() => Task, (task) => task.project)
  tasks!: Task[];

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

/**
 * Ein Git-Repo, das zu einem Projekt gehört — verbunden per SSH
 * (Deploy Key des Projekts) oder HTTPS (mit PAT).
 */
@Entity()
export class Repository {
  @PrimaryGeneratedColumn()
  id!: number;

  @ManyToOne(() => Project, (project) => project.repositories, { onDelete: "CASCADE" })
  @JoinColumn()
  project!: Project;

  @Column()
  projectId!: number;

  /** Volle Repo-ID, z.B. "octocat/hello-world". */
  @Index({ unique: true })
  @Column()
  fullName!: string;

  /** Klon-URL (ssh- oder https-Protokoll). */
  @Column()
  cloneUrl!: string;

  /**
   * Protocol/Transport des Repos: "ssh" (Deploy Key) oder "https"
   (mit PAT). Beim Speichern aus der cloneUrl abgeleitet.
   */
  @Column({ default: "https" })
  protocol!: "ssh" | "https";

  /**
   * Erkannter Git-Host (github, gitlab, bitbucket, gitea, …) — beim
   * Testen der Verbindung aus Domain/Headers bestimmt; "unknown" wenn
   * nicht zuordenbar.
   */
  @Column({ default: "unknown" })
  provider!: string;

  /**
   * Nutzername, unter dem der PAT beim Provider authentifiziert
   * (ermittelt via /user; kleingeschrieben). Beim Speichern mit dem
   * SSH-Nutzernamen verglichen — ermittelt per `ssh -T` mit dem
   * Projekt-Key (Begrüßung "Hi <user>!"), nicht aus der Clone-URL
   * (dort steht immer "git").
   */
  @Column({ nullable: true })
  tokenUser!: string | null;

  /** Standard-Branch des Repos (meist "main"). */
  @Column({ default: "main" })
  defaultBranch!: string;

  /** PAT, der für HTTPS-Repos genutzt wird (SSH nutzt den Deploy Key). */
  @Column({ nullable: true, select: false })
  token!: string | null;

  /** Lokaler Pfad, wo das Repo geklont wird (Arbeitsverzeichnis des Orchestrators). */
  @Column({ nullable: true })
  localPath!: string;

  @OneToMany(() => Task, (task) => task.repository)
  tasks!: Task[];

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

/**
 * Ein Agent: definiert, WIE ein Task ausgeführt wird (Prompt, Modell,
 * Tools). Global (projectId = null) für alle Projekte verfügbar, oder
 * projektspezifisch (projectId gesetzt) nur in diesem Projekt.
 * Projektspezifische Definitionen mit gleichem Namen überschreiben die
 * globale.
 */
@Entity()
export class Agent {
  @PrimaryGeneratedColumn()
  id!: number;

  /** Eindeutiger Name innerhalb des Geltungsbereichs (global oder Projekt). */
  @Index()
  @Column()
  name!: string;

  /**
   * Eindeutige Kennung: "global-$slug" oder "project-$projslug-$slug".
   * Nullable nur für Bestandszeilen, die beim Start nachgetragen werden.
   */
  @Index({ unique: true })
  @Column({ type: "text", nullable: true })
  key!: string;

  /** Rolle des Agenten, z.B. "Code-Reviewer". */
  @Column({ type: "text", default: "" })
  role!: string;

  /** Wofür der Agent verantwortlich ist. */
  @Column({ type: "text", default: "" })
  responsibilities!: string;

  /**
   * Null = globaler Agent (für alle Projekte).
   * Gesetzt = nur in diesem Projekt gültig.
   */
  @Column({ nullable: true })
  projectId!: number;

  @ManyToOne(() => Project, { onDelete: "CASCADE", nullable: true })
  @JoinColumn()
  project!: Project | null;

  /** System-Prompt / Anweisungen für den Agenten. */
  @Column({ type: "text", default: "" })
  prompt!: string;

  /** Modell-Kennung, z.B. "claude-sonnet-5-5" (optional, engine-spezifisch). */
  @Column({ nullable: true })
  model!: string;

  /** Freitext-Beschreibung / Rolle des Agenten. */
  @Column({ type: "text", default: "" })
  description!: string;

  /** Ob der Agent aktiv ist (deaktivierte Agenten werden nicht angeboten). */
  @Column({ default: true })
  enabled!: boolean;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

export const TASK_STATUSES = [
  "backlog",
  "queued",
  "in_progress",
  "review",
  "done",
  "failed",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Eine Arbeitseinheit für den Orchestrator (Issue, Feature, Bugfix, …). */
@Entity()
export class Task {
  @PrimaryGeneratedColumn()
  id!: number;

  @ManyToOne(() => Project, (project) => project.tasks, { onDelete: "CASCADE" })
  @JoinColumn()
  project!: Project;

  @Column()
  projectId!: number;

  @ManyToOne(() => Repository, (repo) => repo.tasks, { onDelete: "CASCADE" })
  @JoinColumn()
  repository!: Repository;

  @Column()
  repositoryId!: number;

  /**
   * Der Agent, der diesen Task ausführt. Referenziert einen globalen
   * oder projektspezifischen Agenten (SetNull, damit der Task bei
   * Agent-Löschung nicht verschwindet).
   */
  @ManyToOne(() => Agent, { onDelete: "SET NULL", nullable: true })
  @JoinColumn()
  agent!: Agent | null;

  @Column({ nullable: true })
  agentId!: number | null;

  /** Kurztitel der Aufgabe. */
  @Column()
  title!: string;

  /** Vollständige Anweisung, die an den Agenten geht. */
  @Column({ type: "text", default: "" })
  instructions!: string;

  @Column({ type: "text", default: "backlog" })
  status!: TaskStatus;

  /** Optional: GitHub-Issue-Referenz, aus der der Task erzeugt wurde. */
  @Column({ nullable: true })
  issueNumber!: number;

  /** Branch, auf dem der Agent arbeitet. */
  @Column({ nullable: true })
  branch!: string;

  /** Ergebnis-/Zusammenfassungs-Text des Agenten. */
  @Column({ type: "text", nullable: true })
  result!: string;

  @Column({ nullable: true })
  error!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

/**
 * Ein 15-Minuten-Aggregat des Metrics-Workers (CPU-/RAM-Verlauf). Rohsamples
 * bleiben im Speicher; Aggregate werden nach 90 Tagen gelöscht.
 */
@Entity()
export class MetricSample {
  @PrimaryGeneratedColumn()
  id!: number;

  /** epoch-ms des Samples */
  @Index()
  @Column({ type: "bigint" })
  t!: string;

  /** CPU-Auslastung des Gesamtsystems in % (0–100) */
  @Column({ type: "real", nullable: true })
  cpuPercent!: number | null;

  /** CPU-Auslastung DES EIGENEN Prozesses in % (Delta pro Sample) */
  @Column({ type: "real", nullable: true })
  processCpuPercent!: number | null;

  /** CPU-Zeit des eigenen Prozesses in Sekunden (kumuliert) */
  @Column({ type: "real", nullable: true })
  processCpuSeconds!: number | null;

  /** RSS des eigenen Prozesses in Bytes */
  @Column({ type: "bigint" })
  processRssBytes!: string;

  /** Heap-Used des eigenen Prozesses in Bytes */
  @Column({ type: "bigint" })
  heapUsedBytes!: string;

  /** Threads des eigenen Prozesses */
  @Column({ type: "integer", nullable: true })
  threads!: number | null;

  /** Speicher gesamt/belegt/verfügbar (Bytes) */
  @Column({ type: "bigint" })
  memTotalBytes!: string;

  @Column({ type: "bigint" })
  memUsedBytes!: string;

  @Column({ type: "bigint" })
  memAvailableBytes!: string;

  /** Load Average 1/5/15 min */
  @Column({ type: "simple-json", nullable: true })
  loadAvg!: [number, number, number] | null;
}

/**
 * Zuletzt abgeglichene Statistiken und Labels eines Repos (eine Zeile je
 * Repo), geschrieben vom Repo-Sync-Worker.
 */
@Entity()
export class RepoSnapshot {
  @PrimaryColumn()
  repositoryId!: number;

  @OneToOne(() => Repository, { onDelete: "CASCADE" })
  @JoinColumn({ name: "repositoryId" })
  repository?: Repository;

  @Column({ type: "simple-json", nullable: true })
  stats!: RepoStats | null;

  @Column({ type: "simple-json", nullable: true })
  labels!: RepoLabel[] | null;

  /** epoch-ms des letzten Abgleichsversuchs */
  @Column({ type: "integer" })
  syncedAt!: number;
}

/** Aktivierung eines globalen Agenten in einem Projekt. */
@Entity()
export class ProjectAgent {
  @PrimaryColumn()
  projectId!: number;

  @PrimaryColumn()
  agentId!: number;

  @ManyToOne(() => Project, { onDelete: "CASCADE" })
  @JoinColumn({ name: "projectId" })
  project?: Project;

  @ManyToOne(() => Agent, { onDelete: "CASCADE" })
  @JoinColumn({ name: "agentId" })
  agent?: Agent;
}

/** Stand des Dateiindex eines Repos (Default-Branch). */
@Entity()
export class RepoIndex {
  @PrimaryColumn()
  repositoryId!: number;

  @OneToOne(() => Repository, { onDelete: "CASCADE" })
  @JoinColumn({ name: "repositoryId" })
  repository?: Repository;

  @Column({ type: "text", nullable: true })
  commit!: string | null;

  @Column({ type: "text", nullable: true })
  branch!: string | null;

  @Column({ type: "integer", default: 0 })
  fileCount!: number;

  /** epoch-ms des letzten erfolgreichen Indexlaufs */
  @Column({ type: "integer", nullable: true })
  indexedAt!: number | null;

  /** Fehler des letzten Versuchs; null, wenn er geklappt hat. */
  @Column({ type: "text", nullable: true })
  error!: string | null;
}

/** Ein Dateipfad im Index. */
@Entity()
export class RepoFile {
  @PrimaryColumn()
  repositoryId!: number;

  @PrimaryColumn({ type: "text" })
  path!: string;

  @ManyToOne(() => Repository, { onDelete: "CASCADE" })
  @JoinColumn({ name: "repositoryId" })
  repository?: Repository;
}

/** Workflow eines Repos: welche Issues an welchen Agenten gehen. */
@Entity()
export class Workflow {
  @PrimaryColumn()
  repositoryId!: number;

  @OneToOne(() => Repository, { onDelete: "CASCADE" })
  @JoinColumn({ name: "repositoryId" })
  repository?: Repository;

  @Column({ default: true })
  enabled!: boolean;

  /** Reihenfolge zählt: die erste passende Regel gewinnt. */
  @Column({ type: "simple-json" })
  rules!: WorkflowRule[];
}

/** Eigene Nutzergruppe eines Projekts für Workflow-Regeln. */
@Entity()
@Index(["projectId", "name"], { unique: true })
export class ProjectGroup {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  projectId!: number;

  @ManyToOne(() => Project, { onDelete: "CASCADE" })
  @JoinColumn({ name: "projectId" })
  project?: Project;

  @Column()
  name!: string;

  /** Nutzernamen beim Git-Provider. */
  @Column({ type: "simple-json" })
  members!: string[];
}
