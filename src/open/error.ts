type OpenErrorCode = 'unsupported' | 'heic' | 'broken' | 'unsaved' | 'too-large';

export class OpenError extends Error {
  constructor(readonly code: OpenErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'OpenError';
  }
}

/** Not a failure, but a question: the person may open the picture anyway. */
export const isQuestion = (error: unknown): boolean =>
  error instanceof OpenError && (error.code === 'unsaved' || error.code === 'too-large');
