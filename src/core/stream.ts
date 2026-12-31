type Raw = Record<string, unknown>
export function object(v: unknown): v is Raw {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

async function* decode(file: File, progress: (n: number) => void) {
  // File.stream() may emit the entire File in one chunk. Bound allocations even then.
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const block = 256 * 1024
  for (let offset = 0; offset < file.size; offset += block) {
    const bytes = await file.slice(offset, offset + block).arrayBuffer()
    progress(offset + bytes.byteLength)
    yield decoder.decode(bytes, { stream: true })
  }
  yield decoder.decode()
}

async function* lines(chunks: AsyncIterable<string>) {
  let tail = '',
    n = 0
  for await (const chunk of chunks) {
    const rows = (tail + chunk).split('\n')
    tail = rows.pop()!
    for (const line of rows) {
      n++
      if (!line.trim()) continue
      try {
        yield JSON.parse(line)
      } catch {
        throw Error('第 ' + n + ' 行 JSON 无效')
      }
    }
  }
  if (tail.trim()) {
    try {
      yield JSON.parse(tail)
    } catch {
      throw Error('第 ' + (n + 1) + ' 行 JSON 无效')
    }
  }
}

// Split only at the root array's delimiters, preserving escapes and state across chunks.
export async function* jsonValues(chunks: AsyncIterable<string>, keepReviews = false) {
  let mode: 'start' | 'array' | 'object' | 'done' = 'start'
  let quoted = false,
    escaped = false,
    depth = 0,
    buffer = '',
    count = 0
  for await (const chunk of chunks) {
    for (const c of chunk) {
      if (mode === 'start') {
        if (/\s/.test(c)) continue
        if (c === '[') {
          mode = 'array'
          continue
        }
        if (c !== '{') throw Error('JSON 顶层应为对象或数组')
        mode = 'object'
      }
      if (mode === 'done') {
        if (!/\s/.test(c)) throw Error('JSON 数组后含多余字符')
        continue
      }
      if (mode === 'object') {
        buffer += c
        continue
      }
      if (!quoted && depth === 0 && (c === ',' || c === ']')) {
        if (buffer.trim()) {
          count++
          try {
            yield JSON.parse(buffer)
          } catch {
            throw Error('第 ' + count + ' 项 JSON 无效')
          }
        } else if (count || c === ',') throw Error('JSON 数组含空项')
        buffer = ''
        if (c === ']') mode = 'done'
        continue
      }
      buffer += c
      if (escaped) {
        escaped = false
        continue
      }
      if (quoted && c === '\\') {
        escaped = true
        continue
      }
      if (c === '"') {
        quoted = !quoted
        continue
      }
      if (!quoted) {
        if (c === '[' || c === '{') depth++
        if (c === ']' || c === '}') depth--
      }
    }
  }
  if (mode === 'object') {
    const obj = JSON.parse(buffer)
    const rows = obj.data ?? obj.records ?? obj.samples ?? obj.items ?? obj.groups
    if (keepReviews && Array.isArray(obj.groups) && Array.isArray(obj.reviews)) yield obj
    else if (Array.isArray(rows) && !obj.text) yield* rows
    else yield obj
  } else if (mode !== 'done') throw Error('JSON 数组不完整')
}

export async function* csvValues(chunks: AsyncIterable<string>) {
  let header: string[] | undefined,
    row: string[] = [],
    field = '',
    inside = false,
    closed = false,
    cr = false,
    line = 0
  function finish() {
    line++
    const values = [...row, field]
    row = []
    field = ''
    closed = false
    if (values.length === 1 && !values[0].trim()) return
    if (!header) {
      header = values.map((k) => k.trim())
      if (header.some((x) => !x) || new Set(header).size !== header.length) throw Error('CSV 表头为空或重复')
      return
    }
    if (values.length !== header.length) throw Error('CSV 第 ' + line + ' 条的列数与表头不一致')
    return Object.fromEntries(header.map((k, i) => [k, values[i]]))
  }
  for await (const chunk of chunks) {
    for (const c of chunk) {
      if (cr) {
        cr = false
        if (c === '\n') continue
      }
      if (inside) {
        if (c === '"') {
          inside = false
          closed = true
        } else field += c
      } else if (c === '"' && (field === '' || closed)) {
        if (closed) field += '"'
        inside = true
        closed = false
      } else if (c === ',') {
        row.push(field)
        field = ''
        closed = false
      } else if (c === '\r' || c === '\n') {
        cr = c === '\r'
        const record = finish()
        if (record) yield record
      } else {
        if (closed || c === '"') throw Error('CSV 第 ' + (line + 1) + ' 条引号没有正确转义')
        field += c
      }
    }
  }
  if (inside) throw Error('CSV 引号未闭合')
  if (row.length || field || closed) {
    const record = finish()
    if (record) yield record
  }
}

export async function* records(
  file: File,
  progress: (n: number) => void = () => {},
  keepReviews = false,
): AsyncGenerator<Raw> {
  const chunks = decode(file, progress)
  const ext = file.name.split('.').pop()?.toLowerCase()
  if (!['jsonl', 'csv', 'json'].includes(ext || '')) throw Error('请选择 .jsonl、.json 或 .csv 文件')
  const parser =
    ext === 'csv'
      ? csvValues
      : ext === 'json'
        ? (c: AsyncIterable<string>) => jsonValues(c, keepReviews)
        : lines
  let n = 0
  for await (const record of parser(chunks)) {
    n++
    if (!object(record)) throw Error('第 ' + n + ' 项应为对象')
    yield record
  }
  if (!n) throw Error('文件中未找到样本')
}
