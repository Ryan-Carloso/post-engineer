export async function readPublishUsage() {
  return {
    success: true as const,
    usage: {
      accessUntil: new Date(Date.now() + 30 * 86400000).toISOString(),
      publishedThisMonth: 3,
      monthlyLimit: 10,
    },
  };
}
