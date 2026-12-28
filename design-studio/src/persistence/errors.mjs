export class PersistenceError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'PersistenceError'
    this.code = code
    this.details = Object.freeze({ ...details })
  }
}

export function persistenceError(code, message, details = {}) {
  return new PersistenceError(code, message, details)
}
