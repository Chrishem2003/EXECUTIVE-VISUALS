import { randomUUID } from "node:crypto";
import { CorePostgresPermissionError, WorkspaceRevisionConflictError } from "./core-postgres-project-repository.mjs";

const response = (status, body) => ({ status, body });
const errorResponse = (status, code, message, details = {}) =>
  response(status, { error: { code, message, ...details } });

export function createCorePostgresProjectApi({ repository, idFactory = randomUUID } = {}) {
  return Object.freeze({
    async handle({ method, path, user, readJson }) {
      const isProjects = path === "/api/core-postgres/projects";
      const workspaceMatch = path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/workspace$/);
      const membersMatch = path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/members(?:\/([^/]+))?$/);
      if (!isProjects && !workspaceMatch && !membersMatch) return null;
      if (!repository) return errorResponse(503, "CORE_POSTGRES_PROJECTS_DISABLED", "The isolated PostgreSQL project workspace is not enabled on this deployment.");
      if (!user?.id || typeof user.id !== "string") return errorResponse(401, "AUTH_REQUIRED", "Sign in to access this workspace.");

      try {
        await repository.ensureActorIdentity(user.id, {
          email: user.email || user.id + "@supabase.invalid",
          authSource: "supabase"
        });

        if (isProjects && method === "GET") {
          const projects = await repository.listProjects(user.id);
          return response(200, { projects, backend: "postgres", cutover: "feature_gated" });
        }
        if (isProjects && method === "POST") {
          const body = await readJson();
          if (!body || typeof body !== "object" || Array.isArray(body)) return errorResponse(400, "PROJECT_INPUT_INVALID", "A project object is required.");
          const name = typeof body.name === "string" ? body.name.trim().slice(0, 180) : "";
          if (!name) return errorResponse(400, "PROJECT_NAME_REQUIRED", "Project name is required.");
          const project = await repository.createProject(user.id, {
            id: idFactory(),
            name,
            description: typeof body.description === "string" ? body.description.slice(0, 4000) : "",
            settings: body.settings ?? {}
          });
          return response(201, { project, backend: "postgres", cutover: "feature_gated" });
        }
        if (membersMatch) {
          let projectId, memberId = null;
          try {
            projectId = decodeURIComponent(membersMatch[1]);
            if (membersMatch[2]) memberId = decodeURIComponent(membersMatch[2]);
          } catch {
            return errorResponse(400, "PROJECT_MEMBER_ID_INVALID", "Project or member identifier is invalid.");
          }
          if (!projectId || projectId.length > 256 || (memberId !== null && (!memberId || memberId.length > 256))) {
            return errorResponse(400, "PROJECT_MEMBER_ID_INVALID", "Project or member identifier is invalid.");
          }
          const project = await repository.getProject(user.id, projectId);
          if (!project) return errorResponse(404, "PROJECT_NOT_FOUND", "Project not found.");
          if (method === "GET" && memberId === null) {
            const members = await repository.listProjectMembers(user.id, projectId);
            return response(200, { projectId, members, backend: "postgres", cutover: "feature_gated" });
          }
          if (method === "POST" && memberId === null) {
            const body = await readJson();
            if (!body || typeof body !== "object" || Array.isArray(body)) return errorResponse(400, "PROJECT_MEMBER_INPUT_INVALID", "A project member object is required.");
            const targetId = typeof body.memberId === "string" ? body.memberId.trim() : "";
            if (!targetId || targetId.length > 256) return errorResponse(400, "PROJECT_MEMBER_ID_REQUIRED", "An existing account identifier is required.");
            const role = body.role;
            if (!["editor", "reviewer", "viewer"].includes(role)) return errorResponse(400, "PROJECT_MEMBER_ROLE_INVALID", "Choose editor, reviewer or viewer.");
            const member = await repository.addProjectMember(user.id, projectId, targetId, role);
            return response(201, { member, backend: "postgres", cutover: "feature_gated" });
          }
          if (method === "PATCH" && memberId !== null) {
            const body = await readJson();
            if (!body || typeof body !== "object" || Array.isArray(body) || !["editor", "reviewer", "viewer"].includes(body.role)) {
              return errorResponse(400, "PROJECT_MEMBER_ROLE_INVALID", "Choose editor, reviewer or viewer.");
            }
            const member = await repository.updateProjectMember(user.id, projectId, memberId, body.role);
            if (!member) return errorResponse(404, "PROJECT_MEMBER_NOT_FOUND", "Project member not found.");
            return response(200, { member, backend: "postgres", cutover: "feature_gated" });
          }
          if (method === "DELETE" && memberId !== null) {
            const removed = await repository.removeProjectMember(user.id, projectId, memberId);
            if (!removed) return errorResponse(404, "PROJECT_MEMBER_NOT_FOUND", "Project member not found.");
            return response(200, { projectId, memberId, removed: true, backend: "postgres", cutover: "feature_gated" });
          }
          return errorResponse(405, "METHOD_NOT_ALLOWED", "Use GET/POST on the members collection and PATCH/DELETE on a member.");
        }
        if (workspaceMatch) {
          let projectId;
          try { projectId = decodeURIComponent(workspaceMatch[1]); }
          catch { return errorResponse(400, "PROJECT_ID_INVALID", "Project identifier is invalid."); }
          if (!projectId || projectId.length > 256) return errorResponse(400, "PROJECT_ID_INVALID", "Project identifier is invalid.");
          const project = await repository.getProject(user.id, projectId);
          if (!project) return errorResponse(404, "PROJECT_NOT_FOUND", "Project not found.");
          if (method === "GET") {
            const workspace = await repository.readWorkspaceDocument(user.id, projectId);
            return response(200, { projectId, workspace, backend: "postgres", cutover: "feature_gated" });
          }
          if (method === "PUT") {
            const body = await readJson();
            if (!body || typeof body !== "object" || Array.isArray(body) || !Object.hasOwn(body, "document")) {
              return errorResponse(400, "WORKSPACE_DOCUMENT_REQUIRED", "A workspace document is required.");
            }
            const expectedRevision = body.expectedRevision === undefined ? null : body.expectedRevision;
            const workspace = await repository.saveWorkspaceDocument(user.id, projectId, body.document, expectedRevision);
            return response(200, { projectId, workspace, backend: "postgres", cutover: "feature_gated" });
          }
          return errorResponse(405, "METHOD_NOT_ALLOWED", "Use GET or PUT for a project workspace document.");
        }
        return errorResponse(405, "METHOD_NOT_ALLOWED", "Use GET or POST for projects.");
      } catch (error) {
        if (error instanceof WorkspaceRevisionConflictError) {
          return errorResponse(409, error.code, error.message, {
            expectedRevision: error.expectedRevision,
            currentRevision: error.currentRevision
          });
        }
        if (error instanceof CorePostgresPermissionError || error?.code === "42501") {
          return errorResponse(403, "PROJECT_PERMISSION_DENIED", "Your project role does not permit this operation.");
        }
        if (error?.code === "23505") {
          return errorResponse(409, membersMatch ? "PROJECT_MEMBER_ALREADY_EXISTS" : "PROJECT_ALREADY_EXISTS",
            membersMatch ? "This account is already a member of the project." : "A project with this identifier already exists.");
        }
        if (membersMatch && error?.code === "23503") {
          return errorResponse(404, "PROJECT_MEMBER_ACCOUNT_NOT_FOUND", "The account was not found or is not eligible for this workspace.");
        }
        if (error instanceof TypeError || error?.code === "22P02") {
          return errorResponse(400, "CORE_POSTGRES_INPUT_INVALID", error.message || "Project input is invalid.");
        }
        return errorResponse(503, "CORE_POSTGRES_UNAVAILABLE", "The PostgreSQL project workspace is temporarily unavailable.");
      }
    }
  });
}
