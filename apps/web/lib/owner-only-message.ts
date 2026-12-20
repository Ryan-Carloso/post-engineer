export function ownerOnlyMessage(action: string): string {
  return `Only the owner can ${action}, in the app, not through an API key or an OAuth app.`;
}
