/**
 * Authorization for state-changing UI operations. Product data access is already enforced by Jira/Confluence
 * (all reads run asUser); these checks protect BlastRadius' own org-wide state: freeze windows, policy rules,
 * demo seeding/cleanup and risk-waiver decisions.
 *
 * Deliberately uncached: Forge may reuse a warm container across users, and a stale or cross-user answer
 * would be a privilege-escalation bug. One extra REST call per mutation is cheap.
 */
import { GuardrailError } from '../domain/waiver';
import { qs, requestJson } from '../platform/http';
import type { Deps } from './deps';

interface MyPermissions {
  permissions?: Record<string, { havePermission?: boolean }>;
}

/** True when the calling user (deps.jira runs asUser) is a Jira admin or administers the given project. */
export async function isProjectAdmin(deps: Deps, projectKey?: string): Promise<boolean> {
  const res = await requestJson<MyPermissions>(deps.jira, `/rest/api/3/mypermissions${qs({ permissions: 'ADMINISTER_PROJECTS,ADMINISTER', projectKey })}`);
  const p = res?.permissions ?? {};
  return Boolean(p.ADMINISTER?.havePermission || p.ADMINISTER_PROJECTS?.havePermission);
}

export async function requireProjectAdmin(deps: Deps, projectKey: string | undefined, action: string): Promise<void> {
  if (!(await isProjectAdmin(deps, projectKey))) {
    throw new GuardrailError(`Only Jira administrators or ${projectKey ? `${projectKey} ` : ''}project administrators can ${action}.`, 'FORBIDDEN');
  }
}
