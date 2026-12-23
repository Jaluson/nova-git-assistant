import { IconFile, IconFileArchive, IconFileCode, IconFileConfig, IconFileData, IconFileImage, IconFileStyle, IconFileText, type Icon } from '@/icons'
import { type FileKind, fileKind } from '@/lib/format'

export const fileIcons: Record<FileKind, Icon> = {
  code: IconFileCode,
  data: IconFileData,
  image: IconFileImage,
  doc: IconFileText,
  style: IconFileStyle,
  config: IconFileConfig,
  archive: IconFileArchive,
  file: IconFile,
}

export function FileIcon({ path }: { path: string }) {
  const kind = fileKind(path)
  const Icon = fileIcons[kind]
  return <Icon aria-hidden="true" className="ws-file-icon" data-kind={kind} />
}
