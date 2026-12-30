import type { ConnectionFetchRoute } from '@deepseek-ai/dsh-client-connection'
import { eventsPath, type LearnBranchEvent } from '../shared/rpc-contract.js'

const encoder = new TextEncoder()

export class EventStream {
  private readonly listeners = new Map<(frame: string) => void, () => void>()
  private closed = false

  readonly route: ConnectionFetchRoute = {
    path: eventsPath, methods: ['GET'], requestBody: 'buffered',
    fetch: async request => {
      let cancel: () => void
      const stream = new ReadableStream<Uint8Array>({
        start: controller => {
          const push = (frame: string) => {
            try {
              controller.enqueue(encoder.encode(frame))
            } catch {
              // The transport can close before its abort/cancel notification arrives.
              close(true)
            }
          }
          const timer = setInterval(() => push(': ping\n\n'), 25_000)
          const close = (cancelled = false) => {
            if (!this.listeners.delete(push)) return
            clearInterval(timer)
            request.signal.removeEventListener('abort', abort)
            if (!cancelled) {
              try { controller.close() } catch { /* Already closed by the transport. */ }
            }
          }
          const abort = () => close()
          cancel = () => close(true)
          this.listeners.set(push, abort)
          if (this.closed || request.signal.aborted) return abort()
          request.signal.addEventListener('abort', abort, { once: true })
          push(': connected\n\n')
        },
        cancel: () => cancel(),
      })
      return new Response(stream, { headers: {
        'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform',
      } })
    },
  }

  broadcast(event: LearnBranchEvent) {
    const frame = `event: learnbranch\ndata: ${JSON.stringify(event)}\n\n`
    for (const push of [...this.listeners.keys()]) push(frame)
  }

  close() {
    this.closed = true
    for (const close of [...this.listeners.values()]) close()
  }
}
