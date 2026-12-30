import type { ConnectionRpcHandler, ConnectionRpcResult } from '@deepseek-ai/dsh-client-connection'
import { version } from '../../package.json'
import { rpc, type Endpoint, type ErrorCode, type RequestFor, type ResponseFor } from '../shared/rpc-contract.js'
import { browseDirectories } from './directory-browser.js'
import type { NoteExtractor } from './note-extractor.js'
import { diagnosticCode, LearnBranchError } from './error.js'
import type { EventStream } from './events.js'
import type { TitleGenerator } from './title-generator.js'
import type { StateStore } from './state-store.js'

type Routes = { [E in Endpoint]: (input: RequestFor<E>, signal: AbortSignal) => ResponseFor<E> | Promise<ResponseFor<E>> }

function failure(code: ErrorCode, message: string, details: object = {}): ConnectionRpcResult<never> {
  return { ok: false, error: { code, message, details } }
}

function known(endpoint: string): endpoint is Endpoint {
  return Object.hasOwn(rpc, endpoint)
}

export function createHandler(
  store: StateStore, events: EventStream, extractor: NoteExtractor, titles: TitleGenerator, warn: (message: string) => void,
): ConnectionRpcHandler {
  const routes: Routes = {
    'note/sources': input => store.noteSources(input, extractor),
    'note/readMessage': async ({ sessionId, messageId }) => ({ markdown: await extractor.readMessage(sessionId, messageId) }),
    'tree/setLink': input => store.setLink(input),
    'tree/studyPlan': input => store.studyPlan(input.treeId),
    'note/readAnswer': input => store.readAnswer(input, extractor),
    'branch/importFromChat': async input => {
      const result = await store.importFromChat(input)
      titles.created(result.tree, result.node, input.target.kind === 'existing-tree' && !input.target.questionType)
      return result
    },
    'branch/deleteSubtree': input => store.deleteSubtree(input),
    'export/organize': (input, signal) => store.organize(input, extractor, signal),
    'export/canvas': input => store.canvas(input),
    'export/subtree': input => store.exportSubtree(input),
    'fs/browseDirs': input => browseDirectories(input.path),
    'note/getDraft': input => store.getDraft(input),
    'note/readExternal': input => store.readExternal(input),
    'note/saveDraft': input => store.writeDraft(input, extractor),
    'note/extractDraft': (input, signal) => store.propose(input, extractor, signal),
    'note/markReviewed': input => store.markReviewed(input, extractor),
    'note/confirm': input => store.confirm(input, extractor),
    'health/ping': () => {
      const { maxNodesPerTree, defaultAutoCanvas, autoTitle, themeMode } = store.config
      return { version, status: 'ok', config: { maxNodesPerTree, defaultAutoCanvas, autoTitle, themeMode } }
    },
    'config/get': () => store.config,
    'config/update': input => store.updateConfig(input),
    'tree/list': input => ({ trees: store.list(input.includeArchived) }),
    'tree/get': input => ({ tree: store.get(input.treeId) }),
    'tree/create': async input => {
      const result = await store.createTree(input)
      titles.created(result.tree, result.rootNode, false)
      return result
    },
    'tree/update': input => store.updateTree(input),
    'tree/archive': input => store.archive(input),
    'branch/create': async input => {
      const result = await store.createBranch(input)
      titles.created(result.tree, result.node, !input.questionType)
      return result
    },
    'branch/updateMeta': input => store.updateMeta(input),
  }

  async function dispatch<E extends Endpoint>(endpoint: E, payload: unknown, signal: AbortSignal): Promise<ConnectionRpcResult<unknown>> {
    const request = rpc[endpoint].request.safeParse(payload)
    if (!request.success) return failure('learnbranch/bad-request', 'Invalid LearnBranch request', { issues: request.error.issues })
    const value = await routes[endpoint](request.data as RequestFor<E>, signal)
    if ('tree' in value && endpoint !== 'tree/get' && !('unchanged' in value && value.unchanged)) {
      const { id, updatedAt } = value.tree
      events.broadcast({ type: 'tree/updated', treeId: id, updatedAt })
      if (endpoint === 'tree/create' || endpoint === 'tree/archive'
        || (endpoint === 'branch/importFromChat' && 'target' in request.data && request.data.target.kind === 'new-tree')) {
        events.broadcast({ type: 'tree/list-changed', updatedAt })
      }
    }
    return { ok: true, value }
  }

  return async (endpoint, payload, signal, peer) => {
    if (peer.principal.kind !== 'owner') return failure('learnbranch/forbidden', 'Owner access required')
    if (!known(endpoint)) return failure('learnbranch/unknown-endpoint', 'Unknown LearnBranch endpoint', { endpoint })
    try {
      return await dispatch(endpoint, payload, signal)
    } catch (error) {
      if (error instanceof LearnBranchError) return failure(error.code, error.message, error.details)
      warn(`LearnBranch ${endpoint}: ${diagnosticCode(error)}`)
      return failure('learnbranch/internal', 'LearnBranch 操作失败，请查看 Host 日志。')
    }
  }
}
