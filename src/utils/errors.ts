export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Lets the client react to a kind of error, such as a plan limit. */
    public code?: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}
