import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'

const SAFE_URL = /^(?:https?:\/\/|mailto:)/i

function CodeBlock({ language, code }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(null)

  useEffect(() => () => clearTimeout(timer.current), [])

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard errors
    }
  }, [code])

  return (
    <div className="md-codeblock">
      <div className="md-codeblock-head">
        <span>{language || 'code'}</span>
        <button
          type="button"
          className={`md-code-copy${copied ? ' is-copied' : ''}`}
          aria-label={copied ? 'Copied code' : 'Copy code'}
          onClick={handleCopy}
        >
          {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  )
}

function renderInline(text, keyPrefix) {
  const nodes = []
  // Match inline code, links, bold+italic, bold, italic, strikethrough, or bare URLs.
  // Require boundary punctuation around _italic_ so snake_case identifiers stay intact.
  const pattern = /(`[^`\n]+`)|(\[([^\]\n]+)\]\(([^)\s]+)\))|(\*\*\*([^*\n]+)\*\*\*)|(\*\*([^*\n]+)\*\*)|(~~([^~\n]+)~~)|(\*([^*\n]+)\*)|((?:^|(?<=[\s(["'.,;:!?]))_([^_\n]+)_(?=$|[\s)\]"'.,;:!?]))|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g
  let last = 0
  let match
  let index = 0

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(text.slice(last, match.index))
    }
    const key = `${keyPrefix}-${index++}`
    if (match[1]) {
      nodes.push(<code key={key} className="md-inline-code">{match[1].slice(1, -1)}</code>)
    } else if (match[2]) {
      const label = match[3]
      const href = match[4]
      if (SAFE_URL.test(href)) {
        nodes.push(
          <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="md-link">
            {renderInline(label, key)}
          </a>,
        )
      } else {
        nodes.push(match[2])
      }
    } else if (match[5]) {
      nodes.push(<strong key={key}><em>{renderInline(match[6], key)}</em></strong>)
    } else if (match[7]) {
      nodes.push(<strong key={key}>{renderInline(match[8], key)}</strong>)
    } else if (match[9]) {
      nodes.push(<del key={key}>{renderInline(match[10], key)}</del>)
    } else if (match[11]) {
      nodes.push(<em key={key}>{renderInline(match[12], key)}</em>)
    } else if (match[13]) {
      nodes.push(<em key={key}>{renderInline(match[14], key)}</em>)
    } else if (match[15]) {
      const href = match[15]
      nodes.push(
        <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="md-link">
          {href}
        </a>,
      )
    }
    last = pattern.lastIndex
  }

  if (last < text.length) {
    nodes.push(text.slice(last))
  }
  return nodes
}

function isTableSeparator(line) {
  return /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line)
}

function parseTableRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim())
}

function parseBlocks(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    if (!line.trim()) {
      i += 1
      continue
    }

    // Fenced code block (``` or ~~~)
    const fence = line.match(/^\s*(```+|~~~+)\s*([A-Za-z0-9_+-]*)\s*$/)
    if (fence) {
      const marker = fence[1][0]
      const minLen = fence[1].length
      const language = fence[2]
      const codeLines = []
      i += 1
      while (i < lines.length) {
        const closeMatch = lines[i].match(/^\s*(```+|~~~+)\s*$/)
        if (closeMatch && closeMatch[1][0] === marker && closeMatch[1].length >= minLen) {
          i += 1
          break
        }
        codeLines.push(lines[i])
        i += 1
      }
      blocks.push({ type: 'code', language, code: codeLines.join('\n') })
      continue
    }

    // Horizontal rule
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      blocks.push({ type: 'hr' })
      i += 1
      continue
    }

    // Heading
    const heading = line.match(/^(#{1,4})\s+(.+?)\s*#*\s*$/)
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] })
      i += 1
      continue
    }

    // Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = parseTableRow(line)
      const rows = []
      i += 2
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(parseTableRow(lines[i]))
        i += 1
      }
      blocks.push({ type: 'table', header, rows })
      continue
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''))
        i += 1
      }
      blocks.push({ type: 'blockquote', text: quoteLines.join('\n') })
      continue
    }

    // Unordered list (-, *, •)
    if (/^\s*[-*•]\s+/.test(line)) {
      const items = []
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ''))
        i += 1
        while (i < lines.length && lines[i].trim() && !/^\s*(?:[-*•]\s+|\d+[.)]\s+|```|~~~|#{1,4}\s|>)/.test(lines[i])) {
          items[items.length - 1] += ` ${lines[i].trim()}`
          i += 1
        }
      }
      blocks.push({ type: 'ul', items })
      continue
    }

    // Ordered list (1. / 1))
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''))
        i += 1
        while (i < lines.length && lines[i].trim() && !/^\s*(?:[-*•]\s+|\d+[.)]\s+|```|~~~|#{1,4}\s|>)/.test(lines[i])) {
          items[items.length - 1] += ` ${lines[i].trim()}`
          i += 1
        }
      }
      blocks.push({ type: 'ol', items })
      continue
    }

    // Paragraph (preserve single line breaks inside a paragraph)
    const paraLines = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(?:```|~~~|#{1,4}\s|>\s?|[-*•]\s+|\d+[.)]\s+|(?:---+|___+|\*\*\*+)\s*$)/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i])
      i += 1
    }
    blocks.push({ type: 'p', lines: paraLines })
  }

  return blocks
}

const MarkdownText = memo(function MarkdownText({ text }) {
  const blocks = useMemo(() => parseBlocks(String(text ?? '')), [text])

  return (
    <div className="md-body">
      {blocks.map((block, i) => {
        const key = `b-${i}`
        if (block.type === 'code') {
          return <CodeBlock key={key} language={block.language} code={block.code} />
        }
        if (block.type === 'hr') {
          return <hr key={key} className="md-hr" />
        }
        if (block.type === 'heading') {
          const Tag = block.level <= 2 ? 'h3' : 'h4'
          return <Tag key={key} className={`md-h md-h${block.level}`}>{renderInline(block.text, key)}</Tag>
        }
        if (block.type === 'blockquote') {
          return (
            <blockquote key={key} className="md-quote">
              <MarkdownText text={block.text} />
            </blockquote>
          )
        }
        if (block.type === 'table') {
          return (
            <div key={key} className="md-table-wrap">
              <table className="md-table">
                <thead>
                  <tr>
                    {block.header.map((cell, ci) => (
                      <th key={`${key}-h-${ci}`}>{renderInline(cell, `${key}-h-${ci}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr key={`${key}-r-${ri}`}>
                      {block.header.map((_, ci) => (
                        <td key={`${key}-r-${ri}-c-${ci}`}>{renderInline(row[ci] ?? '', `${key}-r-${ri}-c-${ci}`)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        if (block.type === 'ul') {
          return (
            <ul key={key} className="md-list md-ul">
              {block.items.map((item, li) => (
                <li key={`${key}-li-${li}`}>{renderInline(item, `${key}-li-${li}`)}</li>
              ))}
            </ul>
          )
        }
        if (block.type === 'ol') {
          return (
            <ol key={key} className="md-list md-ol">
              {block.items.map((item, li) => (
                <li key={`${key}-li-${li}`}>{renderInline(item, `${key}-li-${li}`)}</li>
              ))}
            </ol>
          )
        }
        return (
          <p key={key} className="md-p">
            {block.lines.map((line, li) => (
              <span key={`${key}-l-${li}`}>
                {li > 0 && <br />}
                {renderInline(line, `${key}-l-${li}`)}
              </span>
            ))}
          </p>
        )
      })}
    </div>
  )
})

export default MarkdownText
