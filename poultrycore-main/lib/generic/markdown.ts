// The small part of Markdown that reports and tasks use, as on GitHub: headings, bold, italic, lists, tick lists, quotes, code, links and our own
// uploaded pictures. It only reads text into pieces; components/generic/work/markdown.tsx draws them, so nothing a person types ever becomes HTML.

export type Inline =
  | { t: "text"; text: string } | { t: "code"; text: string }
  | { t: "b" | "i" | "s"; of: Inline[] } | { t: "link"; href: string; of: Inline[] } | { t: "img"; src: string; alt: string }
export interface Item { text: string; /** Null: an ordinary line, not a tick box. */ done: boolean | null; of: Block[] }
export type Block =
  | { t: "h"; level: 1 | 2 | 3; text: string } | { t: "p"; lines: string[] } | { t: "code"; text: string } | { t: "hr" }
  | { t: "quote"; of: Block[] } | { t: "list"; ordered: boolean; start: number; items: Item[] }

const BULLET = /^( {0,3})([-*+]|\d{1,4}[.)])\s+(.*)$/
const FENCE = /^ {0,3}```/, HEAD = /^ {0,3}(#{1,6})\s+(.+?)\s*#*$/, RULE = /^ {0,3}(-{3,}|\*{3,}|_{3,})\s*$/, QUOTE = /^ {0,3}>\s?/

export function blocks(text: string, depth = 0): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\t/g, "  ").split("\n"), out: Block[] = []
  let n = 0
  while (n < lines.length) {
    const l = lines[n]
    if (!l.trim()) { n++; continue }
    if (FENCE.test(l)) {
      const code: string[] = []
      for (n++; n < lines.length && !FENCE.test(lines[n]); n++) code.push(lines[n])
      n++; out.push({ t: "code", text: code.join("\n") }); continue
    }
    const h = HEAD.exec(l)
    if (h) { out.push({ t: "h", level: Math.min(h[1].length, 3) as 1 | 2 | 3, text: h[2] }); n++; continue }
    if (RULE.test(l)) { out.push({ t: "hr" }); n++; continue }
    if (QUOTE.test(l) && depth < 5) {
      const q: string[] = []
      for (; n < lines.length && QUOTE.test(lines[n]); n++) q.push(lines[n].replace(QUOTE, ""))
      out.push({ t: "quote", of: blocks(q.join("\n"), depth + 1) }); continue
    }
    const b = BULLET.exec(l)
    if (b) {
      const ordered = /\d/.test(b[2]), items: Item[] = []
      while (n < lines.length) {
        const m = BULLET.exec(lines[n])
        if (!m || /\d/.test(m[2]) !== ordered) break
        const tick = /^\[([ xX])\]\s+(.*)$/.exec(m[3]), inner: string[] = []
        // What is pushed in further belongs to this line; an empty line only when more of it follows.
        for (n++; n < lines.length && (/^ {2,}\S/.test(lines[n]) || (!lines[n].trim() && /^ {2,}\S/.test(lines[n + 1] ?? ""))); n++) inner.push(lines[n])
        const pad = Math.min(...inner.filter((x) => x.trim()).map((x) => x.search(/\S/)))
        items.push({ text: tick ? tick[2] : m[3], done: tick ? tick[1] !== " " : null, of: inner.length === 0 ? [] : depth < 5 ? blocks(inner.map((x) => x.slice(pad)).join("\n"), depth + 1) : [{ t: "p", lines: inner.map((x) => x.trim()) }] })
        if (n < lines.length && !lines[n].trim() && BULLET.test(lines[n + 1] ?? "")) n++
      }
      out.push({ t: "list", ordered, start: ordered ? parseInt(b[2], 10) : 1, items }); continue
    }
    const p: string[] = []
    do { p.push(lines[n]); n++ } while (n < lines.length && lines[n].trim() && !FENCE.test(lines[n]) && !HEAD.test(lines[n]) && !RULE.test(lines[n]) && !(QUOTE.test(lines[n]) && depth < 5) && !BULLET.test(lines[n]))
    out.push({ t: "p", lines: p })
  }
  return out
}

/** Only pictures that were uploaded in the app are drawn: a picture from elsewhere would tell its owner who reads the report. */
export const ownPicture = (src: string) => /^\/receipt-uploads\/[\w./-]+$/.test(src) && !src.includes("..")

const MARK = /`([^`\n]+)`|!\[([^\]\n]*)\]\(([^)\s]+)\)|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|\*\*(?=\S)(.+?)\*\*|__(?=\S)(.+?)__|~~(?=\S)(.+?)~~|\*(?=[^\s*])(.+?)\*|_(?=[^\s_])(.+?)_|(https?:\/\/[^\s<>]+[^\s<>.,;:!?)\]'"])/g

export function inline(text: string, depth = 0): Inline[] {
  const out: Inline[] = [], re = new RegExp(MARK.source, "g")
  let from = 0, m: RegExpExecArray | null
  const say = (to: number) => { if (to > from) out.push({ t: "text", text: text.slice(from, to) }) }
  while (depth < 6 && (m = re.exec(text))) {
    // SMS__SenderName and my_file_name are names, not bold or italic.
    if (m[0][0] === "_" && (/\w/.test(text[m.index - 1] ?? "") || /\w/.test(text[m.index + m[0].length] ?? ""))) { re.lastIndex = m.index + (/^__/.test(m[0]) ? 2 : 1); continue }
    say(m.index); from = m.index + m[0].length
    const more = (x: string) => inline(x, depth + 1)
    if (m[1] != null) out.push({ t: "code", text: m[1] })
    else if (m[3] != null) out.push(ownPicture(m[3]) ? { t: "img", src: m[3], alt: m[2] } : { t: "text", text: m[0] })
    else if (m[5] != null) out.push({ t: "link", href: m[5], of: more(m[4]) })
    else if (m[6] ?? m[7]) out.push({ t: "b", of: more((m[6] ?? m[7])!) })
    else if (m[8]) out.push({ t: "s", of: more(m[8]) })
    else if (m[9] ?? m[10]) out.push({ t: "i", of: more((m[9] ?? m[10])!) })
    else out.push({ t: "link", href: m[11], of: [{ t: "text", text: m[11] }] })
  }
  say(text.length)
  return out
}

/** Enter inside a list: how the next line starts. "" = the line was empty, so the list ends. Null = not a list. */
export function nextLine(line: string): string | null {
  const m = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?(.*)$/.exec(line)
  if (!m) return null
  if (!m[7].trim()) return ""
  return `${m[1]}${m[3] ? `${Number(m[3]) + 1}${m[4]}` : m[2]}${m[5]}${m[6] ? "[ ] " : ""}`
}
