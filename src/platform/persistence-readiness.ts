export type PersistenceReadinessInput = {
  dataDirectory?: "unknown" | "ephemeral" | "unverified" | "operator-confirmed-volume";
  database?: "unknown" | "sqlite" | "postgres";
  storage?: "unknown" | "local-disk" | "object-storage";
  cloudProjectsDurable?: boolean;
  creativeArtifactsDurable?: boolean;
  cloudMediaReady?: boolean;
  cloudMediaStorageProvider?: string;
};

export function describePersistenceReadiness(input: PersistenceReadinessInput = {}) {
  const dataDirectory = input.dataDirectory || "unknown";
  const database = input.database || "unknown";
  const storage = input.storage || "unknown";
  const cloudProjectsDurable = input.cloudProjectsDurable === true;
  const creativeArtifactsDurable = input.creativeArtifactsDurable === true;
  const cloudMediaReady = input.cloudMediaReady === true;
  const provider = String(input.cloudMediaStorageProvider || "").trim().toLowerCase();
  const details: string[] = [];

  if (database === "sqlite") details.push("Core application database: local SQLite; the full application database migration is not complete.");
  else if (database === "unknown") details.push("Core application database durability has not been verified by the health endpoint.");
  if (storage === "local-disk") details.push("Local processing files: application-local disk; do not treat these temporary files as durable originals or exports.");
  else if (storage === "unknown") details.push("Local processing storage backend has not been verified by the health endpoint.");

  if (cloudProjectsDurable) details.push("Cloud project metadata: verified durable PostgreSQL repository.");
  if (creativeArtifactsDurable) details.push("Creative direction and storyboard artifacts: verified durable PostgreSQL repository.");
  if (cloudMediaReady) details.push("Private media API and bucket: startup readiness passed" + (provider ? " (" + provider + ")." : ".") + " End-to-end tenant-isolation and upload/download acceptance is still required.");

  if (dataDirectory === "ephemeral") {
    return {
      level: "critical" as const,
      title: "Local application data is on temporary storage",
      message: "A restart or redeploy may remove data held only in local SQLite or local disk. Cloud project metadata, creative artifacts and private media have separate durable backends where their readiness checks pass. Keep independent backups and complete restore and tenant-isolation tests before relying on this as the sole production copy.",
      details
    };
  }
  if (dataDirectory !== "operator-confirmed-volume") {
    return {
      level: "warning" as const,
      title: "Core application persistence is still mixed",
      message: "The core application database and local processing files are not yet fully migrated to verified durable services. Cloud project metadata, creative artifacts and private media may already have separate verified backends; this does not make every application record or local temporary file durable. Keep independent backups until the complete database migration, restore exercise and tenant-isolation tests pass.",
      details
    };
  }
  if (database !== "postgres" || storage !== "object-storage") {
    return {
      level: "caution" as const,
      title: "Persistent volume configured — cloud persistence gates remain",
      message: "The application reports an operator-confirmed persistent volume, but the core database or media backend is still local. Verify scheduled backups and a successful restore before relying on this workspace as the sole production copy.",
      details
    };
  }
  return {
    level: "ready" as const,
    title: "Durable application storage backends reported ready",
    message: "The health endpoint reports a managed database, object storage and an operator-confirmed persistent volume. Backup restore, access-isolation and recovery acceptance must still be verified independently.",
    details
  };
}
