import { type ComponentPropsWithRef, type FunctionComponent, useLayoutEffect, useRef } from 'react'
import { SPRING_EASE } from '@/motion/spring'
import { MOTION, reducedMotion } from '@/motion/timing'
import { type IconName, paths } from './paths'
import './files.css'

export type { IconName }
export type IconProps = Omit<ComponentPropsWithRef<'svg'>, 'children' | 'name' | 'ref'> & { size?: number }
/** `glyph` names the drawing, so that a control which changes its icon can keep one element and morph it. */
export type Icon = FunctionComponent<IconProps> & { glyph?: IconName }

/**
 * One icon by name. It is decoration unless it is given a label: whatever it stands on carries the words. An element
 * given another name turns into the new drawing.
 */
export function Glyph({ name, size = 16, className, ...rest }: IconProps & { name: IconName }) {
  const ref = useRef<SVGSVGElement>(null)
  const was = useRef(name)
  useLayoutEffect(() => {
    if (was.current === name) return
    was.current = name
    const calm = reducedMotion()
    ref.current?.animate?.(
      [calm ? { opacity: 0 } : { opacity: 0, scale: '0.3' }, calm ? { opacity: 1 } : { opacity: 1, scale: '1' }],
      { duration: calm ? MOTION.fast : MOTION.spring, easing: SPRING_EASE },
    )
  }, [name])
  return (
    <svg
      ref={ref}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      aria-hidden={rest['aria-label'] ? undefined : true}
      {...rest}
      className={className ? `ic ${className}` : 'ic'}
      data-icon={name}
      // Drawn from paths.ts alone, never from data.
      dangerouslySetInnerHTML={{ __html: paths[name] }}
    />
  )
}
const icon = (name: IconName): Icon => {
  const Named: Icon = (props) => <Glyph name={name} {...props} />
  Named.displayName = `Icon(${name})`
  Named.glyph = name
  return Named
}

export const IconAlert = icon('alert')
export const IconArrowDown = icon('arrowDown')
export const IconArrowLeft = icon('arrowLeft')
export const IconArrowRight = icon('arrowRight')
export const IconArrowUp = icon('arrowUp')
export const IconBranch = icon('branch')
export const IconBranchPlus = icon('branchPlus')
export const IconBrush = icon('brush')
export const IconCheck = icon('check')
export const IconSparkle = icon('sparkle')
export const IconChevronDown = icon('chevronDown')
export const IconChevronRight = icon('chevronRight')
export const IconChevronUp = icon('chevronUp')
export const IconClose = icon('close')
export const IconCloud = icon('cloud')
export const IconColumns = icon('columns')
export const IconCommit = icon('commit')
export const IconCopy = icon('copy')
export const IconDone = icon('done')
export const IconEye = icon('eye')
export const IconEyeOff = icon('eyeOff')
export const IconFetch = icon('fetch')
export const IconFile = icon('file')
export const IconFileArchive = icon('fileArchive')
export const IconFileCode = icon('fileCode')
export const IconFileConfig = icon('fileConfig')
export const IconFileData = icon('fileData')
export const IconFileDiff = icon('fileDiff')
export const IconFileImage = icon('fileImage')
export const IconFileStyle = icon('fileStyle')
export const IconFileText = icon('fileText')
export const IconFold = icon('fold')
export const IconFolder = icon('folder')
export const IconFolderOpen = icon('folderOpen')
export const IconFolderPlus = icon('folderPlus')
export const IconFolderSearch = icon('folderSearch')
export const IconFolderTree = icon('folderTree')
export const IconFork = icon('fork')
export const IconFunnel = icon('funnel')
export const IconGitCompare = icon('gitCompare')
export const IconGlobe = icon('globe')
export const IconGrid = icon('grid')
export const IconGrip = icon('grip')
export const IconHelp = icon('help')
export const IconHistory = icon('history')
export const IconKeyboard = icon('keyboard')
export const IconLayers = icon('layers')
export const IconLetterCase = icon('letterCase')
export const IconList = icon('list')
export const IconListTree = icon('listTree')
export const IconLocate = icon('locate')
export const IconLock = icon('lock')
export const IconLog = icon('log')
export const IconMaximize = icon('maximize')
export const IconMinimize = icon('minimize')
export const IconMinus = icon('minus')
export const IconMore = icon('more')
export const IconPaneBottom = icon('paneBottom')
export const IconPaneLeft = icon('paneLeft')
export const IconPaneLeftClose = icon('paneLeftClose')
export const IconPaneLeftOpen = icon('paneLeftOpen')
export const IconPaneRight = icon('paneRight')
export const IconPencil = icon('pencil')
export const IconPick = icon('pick')
export const IconPilcrow = icon('pilcrow')
export const IconPlay = icon('play')
export const IconPlus = icon('plus')
export const IconPull = icon('pull')
export const IconPush = icon('push')
export const IconRefresh = icon('refresh')
export const IconRegex = icon('regex')
export const IconRepo = icon('repo')
export const IconRewind = icon('rewind')
export const IconRows = icon('rows')
export const IconSearch = icon('search')
export const IconSettings = icon('settings')
export const IconShieldAlert = icon('shieldAlert')
export const IconShieldCheck = icon('shieldCheck')
export const IconShieldQuestion = icon('shieldQuestion')
export const IconSliders = icon('sliders')
export const IconSort = icon('sort')
export const IconStar = icon('star')
export const IconStash = icon('stash')
export const IconSwap = icon('swap')
export const IconTag = icon('tag')
export const IconTags = icon('tags')
export const IconTasks = icon('tasks')
export const IconTerminal = icon('terminal')
export const IconTextField = icon('textField')
export const IconTrash = icon('trash')
export const IconTurnBack = icon('turnBack')
export const IconTurnOn = icon('turnOn')
export const IconUndo = icon('undo')
export const IconUnfold = icon('unfold')
export const IconWarn = icon('warn')
export const IconWrap = icon('wrap')
