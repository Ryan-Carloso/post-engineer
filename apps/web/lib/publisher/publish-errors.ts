export class PublishPlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PublishPlanError';
  }
}

export class AccountNotBoundError extends PublishPlanError {
  constructor(message: string) {
    super(message);
    this.name = 'AccountNotBoundError';
  }
}

export function fieldForPlanError(message: string): string {
  if (message.includes('description')) return 'description';
  if (message.includes('tag')) return 'tags';
  if (message.includes('board')) return 'publishing.pinterestBoardId';
  if (message.includes('cannot publish')) return 'publishing.providers';
  if (message.includes('media')) return 'media';
  if (message.includes('account')) return 'publishing.accounts';
  if (message.includes('provider')) return 'publishing.providers';
  if (message.includes('title')) return 'title';
  return 'publishing';
}
