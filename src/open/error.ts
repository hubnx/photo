/** 'unsaved' and 'too-large' are questions: the person may open the picture anyway. */
type OpenErrorCode = 'unsupported' | 'heic' | 'broken' | 'unsaved' | 'too-large';

export class OpenError extends Error {
  constructor(readonly code: OpenErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'OpenError';
  }
}
