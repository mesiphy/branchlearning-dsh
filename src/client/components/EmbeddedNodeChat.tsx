import { useEffect, useState } from 'react'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { LearningNode } from '../../shared/types.js'
import type { WidgetProps } from '../locales.js'
import type { SessionAccess } from '../session.js'
import { messageOf } from '../store.js'

type ChatProps = Pick<WidgetProps, 't'> & PropsRenderSlots<'learnbranch.conversation'> & {
  access: SessionAccess; node: LearningNode
}

export function EmbeddedNodeChat({ access, node, SessionProvider, renderSlot, t }: ChatProps) {
  const [attempt, retry] = useState(0)
  const [reference, setReference] = useState<SessionReference>()
  const [error, setError] = useState<string>()
  const { sessionId, parentId } = node

  useEffect(() => {
    setReference(undefined)
    setError(undefined)
    try {
      const lease = access.retain({ sessionId, parentId })
      if (!lease) {
        setError('')
        return
      }
      // retain() is synchronous in rc.4. Only readiness is asynchronous.
      void lease.reference.ready.then(() => {
        if (!lease.signal.aborted) setReference(lease.reference)
      }, reason => {
        if (lease.signal.aborted) return
        lease.close()
        setError(messageOf(reason))
      })
      return lease.close
    } catch (reason) {
      setError(messageOf(reason))
    }
  }, [sessionId, parentId, attempt, access])

  if (error && /unknown session|session.*not found/i.test(error)) return <div className="lb-missing-session" role="alert">
    <strong>{node.initialPrompt}</strong>
    {node.preview && <p>{node.preview}</p>}
    <span>{t('missingSession')}</span>
    <button className="lb-btn" onClick={() => retry(n => n + 1)}>{t('retry')}</button>
  </div>
  if (error !== undefined) return <div className="lb-empty" role="alert">
    {error || t('unavailable')}<button className="lb-btn" onClick={() => retry(n => n + 1)}>{t('retry')}</button>
  </div>
  if (!reference || reference.sessionId !== sessionId) return <div className="lb-empty" role="status">{t('loading')}</div>
  return <div className="lb-chat">
    <SessionProvider session={reference}>{renderSlot('learnbranch.conversation', {})}</SessionProvider>
  </div>
}
