// On its own, for code the phone apps are type-checked with: chart-picture.ts brings the logo files along.
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}
