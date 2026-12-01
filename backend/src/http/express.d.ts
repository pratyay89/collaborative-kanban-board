// Typed res.locals shared by the middleware and handlers.
declare global {
  namespace Express {
    interface Locals {
      /** Set by the clientId middleware. */
      clientId: string | null;
    }
  }
}

export {};
