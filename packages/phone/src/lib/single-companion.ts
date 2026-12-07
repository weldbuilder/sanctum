// Sanctum has one companion, and its message rows carry no companion id.
// The shell learns that companion's slug from /api/companions and records it
// here, so a companion message with no speaker of its own is given that one.
let slug: string | null = null;

export function setSingleCompanionSlug(next: string | null | undefined): void {
  slug = typeof next === 'string' && next ? next : null;
}

export function getSingleCompanionSlug(): string | null {
  return slug;
}
