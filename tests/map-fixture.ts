import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { vi } from 'vitest'
import type { LearningMapDraft } from '../src/shared/types.js'

export function learningMap(id: string): LearningMapDraft {
  return {
    summary: 'Summary of study',
    reviewOrder: [{ nodeId: id, reason: 'Start here' }],
    keyInsights: [{ title: 'Insight', detail: 'Explanation', sourceNodeIds: [id] }],
    openQuestions: [{
      question: 'Why is it important?', suggestedTitle: 'Deep dive', questionType: 'clarification', relatedNodeIds: [id],
    }],
  }
}

export function modelStream(raw: string) {
  return vi.fn(async function* (_options: GenerateOptions) {
    yield { type: 'text-delta', index: 0, text: raw.slice(0, 5) }
    yield { type: 'text-delta', index: 0, text: raw.slice(5) }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
}
