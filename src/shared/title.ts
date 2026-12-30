// Count Unicode code points for readable truncation and respect the schema's
// hard 60 UTF-16 unit limit without splitting a surrogate pair.
function truncate(text: string, maxChars: number) {
  const limit = Math.max(1, Math.min(60, Math.floor(maxChars)))
  const chars = Array.from(text)
  if (chars.length <= limit && text.length <= 60) return text
  const prefix = chars.slice(0, limit - 1)
  while (prefix.join('').length > 59) prefix.pop()
  return prefix.join('').trimEnd() + '…'
}

function clean(raw: string) {
  return raw.replace(/\p{Cf}/gu, '').replace(/\p{Cc}/gu, ' ')
    .replace(/!?\[([^[\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/^(?:\s*[-+*•]|\s*\d+[.)、])\s+/u, '')
    .replace(/[*#>`~]|_{2,}/gu, '').replace(/\s+/gu, ' ').trim()
}

const edges = /^[\s"'“”‘’《》「」『』]+|[\s"'“”‘’《》「」『』。.]+$/gu
const intro = /^(?:(?:请问|麻烦|帮我|能不能|能否|可以|请(?!求))[，,：:\s]*)*(?:解释|说明|讲解|介绍|分析|说说)?(?:一下)?[，,：:\s]*/u
const englishIntro = /^(?:please\s+|can you\s+|could you\s+)?(?:explain|describe|clarify)\b[:,\s]*/iu

export function normalizeGeneratedTitle(raw: string, maxChars = 30): string {
  for (const line of raw.split(/\r\n?|\n/u)) {
    if (!line.trim()) continue
    const value = clean(line).replace(edges, '').replace(/^(?:[-+•]|\d+[.)、])\s+/u, '').replace(edges, '')
    return /[\p{L}\p{N}\p{S}]/u.test(value) ? truncate(value, maxChars) : ''
  }
  return ''
}

export function deriveFallbackTitle(prompt: string, excerpt?: string, maxChars = 24): string {
  const original = clean(prompt)
  const stripped = original.replace(intro, '').replace(englishIntro, '').trim()
  const question = (stripped || original).split(/[。！？!?]|\.(?=\s|$)/u, 1)[0]!.replace(edges, '')
  const subject = clean(excerpt?.split(/[\r\n]+/u, 1)[0] ?? '').split(/[。！？!?，,；;\n]/u, 1)[0]!.replace(edges, '')
  if (subject && question && Array.from(question.replace(/[\p{P}\s]/gu, '')).length <= 6) {
    const room = Math.max(4, Math.min(14, maxChars - Array.from(question).length - 1))
    return truncate(truncate(subject, room) + '：' + question, maxChars)
  }
  return truncate(question || subject || original.replace(edges, '') || '学习问题', maxChars)
}
