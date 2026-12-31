export class GraphicsDisposedError extends Error {
  constructor(resource: string) {
    super(`${resource} has been disposed`);
    this.name = "GraphicsDisposedError";
  }
}

export class FontRegistryError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "FontRegistryError";
  }
}

export class FontRegistrationError extends FontRegistryError {
  readonly fontId: string | undefined;

  constructor(message: string, fontId?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "FontRegistrationError";
    this.fontId = fontId;
  }
}

export class ParagraphLayoutError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ParagraphLayoutError";
  }
}
