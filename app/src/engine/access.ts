/**
 * Who may change a workbook. Identity is the name typed on the home page (Verity keeps everything
 * in this browser and has no sign-in), so this is a working model of roles, not a security
 * boundary: real enforcement needs accounts and a server.
 *
 * - Admins (the owner, and anyone the owner adds) can do everything.
 * - Everyone else can read, compare, comment, clone and raise pull requests.
 * - A workbook whose owner never set a name (the placeholder "You") is not access controlled.
 */
export const DEFAULT_NAME = 'You';

export type Role = 'admin' | 'member';

export interface AccessInfo {
  owner?: string;
  admins?: string[];
}

export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether roles apply to this workbook at all. */
export function isControlled(access: AccessInfo): boolean {
  return (
    access.owner !== undefined &&
    access.owner.trim() !== '' &&
    !sameName(access.owner, DEFAULT_NAME)
  );
}

/** The owner first, then the other admins, without repeats. */
export function adminList(access: AccessInfo): string[] {
  const out: string[] = [];
  for (const name of [access.owner, ...(access.admins ?? [])]) {
    if (name && name.trim() !== '' && !out.some((n) => sameName(n, name))) out.push(name.trim());
  }
  return out;
}

export function roleOf(access: AccessInfo, user: string): Role {
  if (!isControlled(access)) return 'admin';
  return adminList(access).some((n) => sameName(n, user)) ? 'admin' : 'member';
}

export const READ_ONLY_MESSAGE =
  'Only an admin can change this workbook. Clone it to work on your own copy, then raise a pull request.';
