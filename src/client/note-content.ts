import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

const parser = unified().use(remarkParse).use(remarkGfm)

// Use source offsets, not rendered HTML. Switching blocks never reserializes a
// list, table, code fence, whitespace, or other material the user didn't edit.
export function blockRanges(markdown: string) {
  return parser.parse(markdown).children.flatMap(block => {
    const start = block.position?.start.offset, end = block.position?.end.offset
    return start === undefined || end === undefined ? [] : [{ start, end }]
  })
}

// Keep every Markdown section intact. Without headings, split only at
// top-level block boundaries, never inside a code fence, table or list.
export function suggestionParts(markdown: string) {
  const blocks = blockRanges(markdown)
  const headings = blocks.filter(b => /^#{1,3}\s/.test(markdown.slice(b.start, b.end)))
  const breaks = (headings.length ? headings : blocks).map(b => b.start)
  if (breaks[0] !== 0) breaks.unshift(0)
  return breaks.map((start, index) => markdown.slice(start, breaks[index + 1]).trim()).filter(Boolean)
}

// Compare complete, standalone passages only. A matching phrase inside a
// paragraph, code example or longer heading is not a duplicate.
export function containsPassage(markdown: string, passage: string) {
  const normalize = (s: string) => s.trim().replace(/\r\n?/g, '\n')
  const content = normalize(passage)
  const source = normalize(markdown)
  if (!content || !source.includes(content)) return false
  if (source === content) return true
  const blocks = blockRanges(source)
  const ends = new Set(blocks.map(b => b.end))
  return blocks.some(b => ends.has(b.start + content.length) && source.startsWith(content, b.start))
}

export type Proposal = {
  markdown: string
  mode: 'latest' | 'summarize' | 'incremental'
  through?: number
  parts: string[]
  skipped: ReadonlySet<number>
}

// The preview, selection and commit all use this same plan. Existing sections
// still count as covered when deciding whether a batch was reviewed in full.
export function planMerge(markdown: string, proposal: Proposal, replace = false) {
  const { parts, skipped } = proposal
  const duplicate = parts.map(part => containsPassage(markdown, part))
  const accepted = parts.filter((_, i) => !duplicate[i] && !skipped.has(i))
  const complete = parts.every((_, i) => duplicate[i] || !skipped.has(i))
  const append = accepted.length === parts.length ? proposal.markdown : accepted.join('\n\n')
  const merged = replace ? proposal.markdown : !append ? markdown : markdown ? markdown + '\n\n' + append : append
  return { duplicate, complete, merged, hasNew: duplicate.includes(false), hasSelection: !!accepted.length }
}
