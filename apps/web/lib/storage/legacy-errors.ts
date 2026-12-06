interface StorageFailure {
  message: string;
  status?: number;
  statusCode?: string;
}

export function isStorageObjectMissing(error: StorageFailure): boolean {
  return error.status === 404 || error.statusCode === '404' || /not found/i.test(error.message);
}
