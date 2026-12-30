import type { ErrorCode } from '../shared/rpc-contract.js'

export class LearnBranchError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly details: object = {}) {
    super(message)
  }
}

// Provider errors may echo a request body or credentials. File errors often
// include private paths. Keep only a known diagnostic code in host logs.
const diagnosticCodes = new Set(['EACCES', 'EBUSY', 'EEXIST', 'ENOENT', 'ENOSPC', 'ENOTDIR', 'EPERM', 'EROFS', 'ETIMEDOUT'])
export function diagnosticCode(error: unknown) {
  if (error instanceof LearnBranchError) return error.code
  if (error instanceof SyntaxError) return 'invalid syntax'
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  return typeof code === 'string' && diagnosticCodes.has(code) ? code : 'failed'
}
