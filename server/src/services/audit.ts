import type { DatabaseSync } from 'node:sqlite';

export interface AuditActor {
  id: number | null;
  username: string;
  role: string;
}

export function logAudit(
  db: DatabaseSync,
  actor: AuditActor,
  params: {
    action: string;
    entityType: string;
    entityId?: number | null;
    summary: string;
    before?: unknown;
    after?: unknown;
  }
): void {
  db.prepare(
    `INSERT INTO audit_logs
      (actor_user_id, actor_username, actor_role, action, entity_type, entity_id, summary, before_json, after_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    actor.id,
    actor.username,
    actor.role,
    params.action,
    params.entityType,
    params.entityId ?? null,
    params.summary,
    params.before !== undefined ? JSON.stringify(params.before) : null,
    params.after !== undefined ? JSON.stringify(params.after) : null
  );
}
