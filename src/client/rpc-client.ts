import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import { channel, rpc, type Endpoint, type RequestFor, type ResponseFor } from '../shared/rpc-contract.js'

export class RpcError extends Error {
  constructor(readonly code: string, message: string, readonly details: object) {
    super(`[${code}] ${message}`)
  }
}

export function createClient(transport: ClientConnectionRpc) {
  return async function call<E extends Endpoint>(
    endpoint: E, payload: RequestFor<E>, signal?: AbortSignal,
  ): Promise<ResponseFor<E>> {
    const request = rpc[endpoint].request.parse(payload)
    const result = await transport.call(channel, endpoint, request, signal)
    if (!result.ok) throw new RpcError(result.error.code, result.error.message, result.error.details)
    return rpc[endpoint].response.parse(result.value) as ResponseFor<E>
  }
}

export type RpcClient = ReturnType<typeof createClient>
