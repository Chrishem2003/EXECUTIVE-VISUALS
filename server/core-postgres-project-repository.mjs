export class CorePostgresPermissionError extends Error {
  constructor(message = "The actor is not allowed to perform this project/workspace operation.", options = {}) {
    super(message, options);
    this.name = "CorePostgresPermissionError";
    this.code = "CORE_POSTGRES_PERMISSION_DENIED";
  }
}

export class WorkspaceRevisionConflictError extends Error {
  constructor(expectedRevision, currentRevision) {
    super("The workspace document changed since it was read. Reload it before saving again.");
    this.name = "WorkspaceRevisionConflictError";
    this.code = "WORKSPACE_REVISION_CONFLICT";
    this.expectedRevision = expectedRevision;
    this.currentRevision = currentRevision;
  }
}

function requireText(value, label, maxLength = 512) {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new TypeError(label + " must be a non-empty string of at most " + maxLength + " characters.");
  }
  return value.trim();
}

function serializeJson(value, label) {
  const json = JSON.stringify(value);
  if (json === undefined) throw new TypeError(label + " must be JSON serializable.");
  return json;
}

function parseJson(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  return typeof value === "string" ? JSON.parse(value) : value;
}

function mapProject(row) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    description: row.description,
    settings: parseJson(row.settings_json, {}),
    revision: Number(row.revision),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at
  };
}

function mapWorkspaceDocument(row) {
  return {
    projectId: row.project_id,
    revision: Number(row.revision),
    document: parseJson(row.document_json, {}),
    updatedAt: row.updated_at
  };
}

function mapProjectMember(row) {
  return {
    projectId: row.project_id,
    memberId: row.member_id,
    role: row.role,
    invitedBy: row.invited_by,
    createdAt: row.created_at
  };
}

function requireProjectRole(value) {
  if (!["editor", "reviewer", "viewer"].includes(value)) {
    throw new TypeError("Project member role must be editor, reviewer or viewer.");
  }
  return value;
}

async function recordProjectMembershipAudit(client, actorId, projectId, action, memberId, role) {
  await client.query(
    `INSERT INTO executive_visuals_core.audit_events
       (owner_id, project_id, event_type, subject_type, subject_id, details_json)
     VALUES ($1, $2, $3, 'project_member', $4, $5)`,
    [actorId.trim(), projectId, "project.member." + action, memberId, serializeJson({ role }, "membership audit details")]
  );
}


/**
 * Runs one actor-scoped unit of work. The actor setting is transaction-local
 * so pooled connections cannot carry an identity into the next request.
 */
export async function withCorePostgresActorTransaction(pool, actorId, operation) {
  const actor = requireText(actorId, "actorId", 256);
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool with connect() is required.");
  if (typeof operation !== "function") throw new TypeError("A transaction operation callback is required.");

  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [actor]);
    const result = await operation(client);
    await client.query("COMMIT");
    transactionOpen = false;
    return result;
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        if (error && typeof error === "object") error.rollbackError = rollbackError;
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

export function createCorePostgresProjectRepository(pool) {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool with connect() is required.");

  return Object.freeze({
    async ensureActorIdentity(actorId, { email, authSource = "supabase" } = {}) {
      const actor = requireText(actorId, "actorId", 256);
      const safeEmail = requireText(email, "email", 320);
      if (!["supabase", "local"].includes(authSource)) throw new TypeError("authSource must be supabase or local.");
      return withCorePostgresActorTransaction(pool, actor, async client => {
        const result = await client.query(
          `INSERT INTO executive_visuals_core.users (id, email, auth_source)
           VALUES ($1, $2, $3)
           ON CONFLICT (id) DO UPDATE
             SET email = EXCLUDED.email, auth_source = EXCLUDED.auth_source
           RETURNING id, email, auth_source`,
          [actor, safeEmail, authSource]
        );
        if (!result.rows[0]) throw new CorePostgresPermissionError("Authenticated identity could not be provisioned.");
        return { id: result.rows[0].id, email: result.rows[0].email, authSource: result.rows[0].auth_source };
      });
    },

    async listProjects(actorId) {
      return withCorePostgresActorTransaction(pool, actorId, async client => {
        const result = await client.query(
          `SELECT id, owner_id, name, description, settings_json, revision, created_at, updated_at, archived_at
           FROM executive_visuals_core.projects
           WHERE archived_at IS NULL
           ORDER BY updated_at DESC, id ASC`
        );
        return result.rows.map(mapProject);
      });
    },

    async getProject(actorId, projectId) {
      const id = requireText(projectId, "projectId", 256);
      return withCorePostgresActorTransaction(pool, actorId, async client => {
        const result = await client.query(
          `SELECT id, owner_id, name, description, settings_json, revision, created_at, updated_at, archived_at
           FROM executive_visuals_core.projects
           WHERE id = $1 AND archived_at IS NULL
           LIMIT 1`,
          [id]
        );
        return result.rows[0] ? mapProject(result.rows[0]) : null;
      });
    },

    async getProjectAccessRole(actorId, projectId) {
      const id = requireText(projectId, "projectId", 256);
      return withCorePostgresActorTransaction(pool, actorId, async client => {
        const result = await client.query(
          "SELECT executive_visuals_core.project_access_role($1) AS role",
          [id]
        );
        return result.rows[0]?.role ?? null;
      });
    },

    async createProject(actorId, input) {
      const id = requireText(input?.id, "project.id", 256);
      const name = requireText(input?.name, "project.name", 180);
      const description = typeof input.description === "string" ? input.description.slice(0, 4000) : "";
      const settingsJson = serializeJson(input.settings ?? {}, "project.settings");
      return withCorePostgresActorTransaction(pool, actorId, async client => {
        await client.query(
          `INSERT INTO executive_visuals_core.projects
             (id, owner_id, name, description, settings_json)
           VALUES ($1, $2, $3, $4, $5)`,
          [id, actorId.trim(), name, description, settingsJson]
        );
        // Do not use INSERT ... RETURNING here: the SELECT policy delegates to
        // project_can_read(), whose SECURITY DEFINER lookup must observe the
        // inserted row after the INSERT command boundary. A separate SELECT
        // preserves the same RLS contract without weakening tenant checks.
        const result = await client.query(
          `SELECT id, owner_id, name, description, settings_json, revision, created_at, updated_at, archived_at
           FROM executive_visuals_core.projects
           WHERE id = $1
           LIMIT 1`,
          [id]
        );
        if (!result.rows[0]) throw new CorePostgresPermissionError("Project creation was not permitted.");
        return mapProject(result.rows[0]);
      });
    },

    async listProjectMembers(actorId, projectId) {
      const id = requireText(projectId, "projectId", 256);
      return withCorePostgresActorTransaction(pool, actorId, async client => {
        const result = await client.query(
          `SELECT project_id, member_id, role, invited_by, created_at
           FROM executive_visuals_core.project_members
           WHERE project_id = $1
           ORDER BY created_at ASC, member_id ASC`,
          [id]
        );
        return result.rows.map(mapProjectMember);
      });
    },

    async addProjectMember(actorId, projectId, memberId, role) {
      const project = requireText(projectId, "projectId", 256);
      const member = requireText(memberId, "memberId", 256);
      const accessRole = requireProjectRole(role);
      return withCorePostgresActorTransaction(pool, actorId, async client => {
        try {
          const result = await client.query(
            `INSERT INTO executive_visuals_core.project_members
               (project_id, member_id, role, invited_by)
             VALUES ($1, $2, $3, $4)
             RETURNING project_id, member_id, role, invited_by, created_at`,
            [project, member, accessRole, actorId.trim()]
          );
          if (!result.rows[0]) throw new CorePostgresPermissionError("Project membership creation was not permitted.");
          await recordProjectMembershipAudit(client, actorId, project, "added", member, accessRole);
          return mapProjectMember(result.rows[0]);
        } catch (error) {
          if (error?.code === "42501") throw new CorePostgresPermissionError(undefined, { cause: error });
          throw error;
        }
      });
    },

    async updateProjectMember(actorId, projectId, memberId, role) {
      const project = requireText(projectId, "projectId", 256);
      const member = requireText(memberId, "memberId", 256);
      const accessRole = requireProjectRole(role);
      return withCorePostgresActorTransaction(pool, actorId, async client => {
        const result = await client.query(
          `UPDATE executive_visuals_core.project_members
           SET role = $3
           WHERE project_id = $1 AND member_id = $2
           RETURNING project_id, member_id, role, invited_by, created_at`,
          [project, member, accessRole]
        );
        if (result.rows[0]) {
          await recordProjectMembershipAudit(client, actorId, project, "role_changed", member, accessRole);
          return mapProjectMember(result.rows[0]);
        }
        const access = await client.query(
          "SELECT executive_visuals_core.project_access_role($1) AS role",
          [project]
        );
        if (access.rows[0]?.role !== "owner") throw new CorePostgresPermissionError();
        return null;
      });
    },

    async removeProjectMember(actorId, projectId, memberId) {
      const project = requireText(projectId, "projectId", 256);
      const member = requireText(memberId, "memberId", 256);
      return withCorePostgresActorTransaction(pool, actorId, async client => {
        const prior = await client.query(
          `SELECT role FROM executive_visuals_core.project_members
           WHERE project_id = $1 AND member_id = $2
           LIMIT 1`,
          [project, member]
        );
        const result = await client.query(
          `DELETE FROM executive_visuals_core.project_members
           WHERE project_id = $1 AND member_id = $2`,
          [project, member]
        );
        if (result.rowCount > 0) {
          await recordProjectMembershipAudit(client, actorId, project, "removed", member, prior.rows[0]?.role ?? null);
          return true;
        }
        const access = await client.query(
          "SELECT executive_visuals_core.project_access_role($1) AS role",
          [project]
        );
        if (access.rows[0]?.role !== "owner") throw new CorePostgresPermissionError();
        return false;
      });
    },

    async readWorkspaceDocument(actorId, projectId) {
      const id = requireText(projectId, "projectId", 256);
      return withCorePostgresActorTransaction(pool, actorId, async client => {
        const result = await client.query(
          `SELECT project_id, revision, document_json, updated_at
           FROM executive_visuals_core.project_workspace_documents
           WHERE project_id = $1
           LIMIT 1`,
          [id]
        );
        return result.rows[0] ? mapWorkspaceDocument(result.rows[0]) : null;
      });
    },

    async saveWorkspaceDocument(actorId, projectId, document, expectedRevision = null) {
      const id = requireText(projectId, "projectId", 256);
      if (expectedRevision !== null && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) {
        throw new TypeError("expectedRevision must be a non-negative safe integer or null.");
      }
      const documentJson = serializeJson(document, "workspace document");
      return withCorePostgresActorTransaction(pool, actorId, async client => {
        const current = await client.query(
          `SELECT revision
           FROM executive_visuals_core.project_workspace_documents
           WHERE project_id = $1
           LIMIT 1`,
          [id]
        );

        if (!current.rows[0]) {
          if (expectedRevision !== null && expectedRevision !== 0) {
            throw new WorkspaceRevisionConflictError(expectedRevision, null);
          }
          try {
            const inserted = await client.query(
              `INSERT INTO executive_visuals_core.project_workspace_documents
                 (project_id, revision, document_json)
               VALUES ($1, 1, $2)
               RETURNING project_id, revision, document_json, updated_at`,
              [id, documentJson]
            );
            if (inserted.rows[0]) return mapWorkspaceDocument(inserted.rows[0]);
            throw new CorePostgresPermissionError("Workspace document creation was not permitted.");
          } catch (error) {
            if (error?.code === "42501") throw new CorePostgresPermissionError(undefined, { cause: error });
            if (error?.code === "23505") throw new WorkspaceRevisionConflictError(expectedRevision, null);
            throw error;
          }
        }

        const currentRevision = Number(current.rows[0].revision);
        if (expectedRevision !== null && expectedRevision !== currentRevision) {
          throw new WorkspaceRevisionConflictError(expectedRevision, currentRevision);
        }
        const updated = await client.query(
          `UPDATE executive_visuals_core.project_workspace_documents
           SET revision = revision + 1,
               document_json = $2,
               updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
           WHERE project_id = $1 AND revision = $3
           RETURNING project_id, revision, document_json, updated_at`,
          [id, documentJson, currentRevision]
        );
        if (updated.rows[0]) return mapWorkspaceDocument(updated.rows[0]);

        const permission = await client.query(
          "SELECT executive_visuals_core.project_can_edit($1) AS can_edit",
          [id]
        );
        if (!permission.rows[0]?.can_edit) throw new CorePostgresPermissionError();
        throw new WorkspaceRevisionConflictError(expectedRevision ?? currentRevision, currentRevision);
      });
    }
  });
}
