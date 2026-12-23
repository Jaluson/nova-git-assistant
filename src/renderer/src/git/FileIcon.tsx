import { File, FileArchive, FileCode2, FileCog, FileImage, FileJson, FileText, FileType, type LucideIcon } from 'lucide-react'
import { type FileKind, fileKind } from '@/lib/format'

export const fileIcons: Record<FileKind, LucideIcon> = {
  code: FileCode2,
  data: FileJson,
  image: FileImage,
  doc: FileText,
  style: FileType,
  config: FileCog,
  archive: FileArchive,
  file: File,
}

export function FileIcon({ path }: { path: string }) {
  const kind = fileKind(path)
  const Icon = fileIcons[kind]
  return <Icon aria-hidden="true" className="ws-file-icon" data-kind={kind} />
}
