type OpenErrorCode = 'unsupported' | 'heic' | 'too-large' | 'broken';

export class OpenError extends Error {
  constructor(readonly code: OpenErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'OpenError';
  }
}
