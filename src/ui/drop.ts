export type DropSelection = { files: File[]; folders?: File[][] }
const groupFiles = (files: File[]) => files.filter((f) => /\.jsonl?$/i.test(f.name))
function scan(reader: FileSystemDirectoryReader) {
  return new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
}
async function flatten(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile)
    return [await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail))]
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  const entries: FileSystemEntry[] = []
  // Chromium returns at most a page per readEntries call.
  while (true) {
    const page = await scan(reader)
    if (!page.length) break
    entries.push(...page)
  }
  const files: File[] = []
  for (const child of entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))) {
    if (child.name.startsWith('.') || (child.isFile && !/\.jsonl?$/i.test(child.name))) continue
    files.push(...(await flatten(child)))
  }
  return files
}
export function selectedFolder(files: File[]) {
  const selected = groupFiles(files)
  if (!selected.length) throw Error('文件夹中没有 JSON 或 JSONL')
  return selected.sort((a, b) =>
    (a.webkitRelativePath ?? '').localeCompare(b.webkitRelativePath ?? '', 'zh-CN', { numeric: true }),
  )
}
// Nested experimental runs often have the same graph file plus auxiliary
// JSON in every folder. Keep the complete selection until the user narrows it.
export function repeatedNames(files: File[]) {
  const counts = new Map<string, number>()
  for (const f of files) counts.set(f.name, (counts.get(f.name) ?? 0) + 1)
  return [...counts].filter(([, n]) => n > 1 && n < files.length).sort((a, b) => b[1] - a[1])
}
export async function readDrop(dt: DataTransfer): Promise<DropSelection> {
  // Capture handles while the drag data store is readable.
  const files = Array.from(dt.files)
  const entries = [...dt.items]
    .map((item) => item.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e)
  if (!entries.some((e) => e.isDirectory)) return { files }
  if (entries.some((e) => !e.isDirectory)) throw Error('请分开拖入文件和文件夹')
  const folders: File[][] = []
  for (const entry of entries) folders.push(selectedFolder(await flatten(entry)))
  return { files: folders.flat(), folders }
}
