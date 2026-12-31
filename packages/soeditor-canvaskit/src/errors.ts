export class CanvasKitInitializationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CanvasKitInitializationError";
  }
}
