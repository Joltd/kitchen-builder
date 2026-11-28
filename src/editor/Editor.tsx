import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { CollisionQueries } from '../application/moveCollisions'
import { measurePlanes } from '../application/planeMeasurement'
import { findPlaneTarget } from '../application/planeTarget'
import type { PlaneEdit } from '../application/planeTarget'
import { applyProjectCommand, copyBoxes } from '../application/projectCommands'
import type { ProjectClipboard, ProjectCommand } from '../application/projectCommands'
import { recordProjectEdit, stepProjectHistory } from '../application/projectHistory'
import type { ProjectHistory } from '../application/projectHistory'
import { outsideSpaceIds } from '../application/spacePlacement'
import { axes, axisVector, constraintIncludes, fixedDimension, hasMixedBoxKinds, selectionFrame, withAxis } from '../domain/project'
import type { Axis, Box, BoxFace, Constraint, EdgeReference, FaceReference, Group, ParallelFaces, Project, Tag } from '../domain/project'
import { ancestors, indexProjectTree, subtreeIds, visibleNodeIds } from '../domain/projectTree'
import { BoxTags } from './BoxTags'
import { ConstraintForm, ConstraintList, constraintCommand } from './ConstraintInspector'
import type { ConstraintDraft } from './ConstraintInspector'
import { directionLabel } from './DirectionHandles'
import type { MarkerInput } from './DirectionHandles'
import { PlaneRuler } from './PlaneRuler'
import { ProjectFileControls } from './ProjectFileControls'
import { ProjectTree } from './ProjectTree'
import { distanceLabels, Viewport } from './Viewport'
import type { DirectionMode, DistanceEdit } from './Viewport'

const axisNames = ['X', 'Y', 'Z']
const dimensionNames = ['Width', 'Depth', 'Height']
const decimalNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
const noConstraints: readonly Constraint[] = []

function Measurement({ axis, label, value, locked, onCommit }: {
  axis: string
  label: string
  value: number
  locked?: boolean
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)

  return (
    <label className="measurement">
      <span><span className="axis-tag" aria-hidden="true">{axis}</span> {label}{locked && ' · Fixed'}</span>
      <span className="measurement-input">
        <input
          type="text"
          inputMode="decimal"
          disabled={locked}
          value={draft ?? String(value)}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (draft === null) return
            const text = draft.trim()
            onCommit(decimalNumber.test(text) ? Number(text) : NaN)
            setDraft(null)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
            if (event.key === 'Escape') setDraft(null)
          }}
        />
        <span>mm</span>
      </span>
    </label>
  )
}

function DistanceForm({ type, direction, error, onApply, onCancel }: DistanceSession & {
  error: string | null
  onApply: (value: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { inputRef.current?.focus() }, [direction])

  return (
    <section className="distance-tool" aria-labelledby="distance-tool-title">
      <h3 id="distance-tool-title">{distanceLabels[type]}</h3>
      {direction ? (
        <form onSubmit={(event) => {
          event.preventDefault()
          inputRef.current?.focus()
          onApply(value)
        }}>
          <label className="measurement">
            <span>
              <span className="axis-tag">{directionLabel(direction)}</span>
              {type === 'moveByDistance' ? 'Distance' : 'Size change'}
            </span>
            <span className="measurement-input">
              <input
                ref={inputRef}
                type="text"
                inputMode="decimal"
                value={value}
                aria-describedby="distance-help"
                onChange={(event) => setValue(event.target.value)}
              />
              <span>mm</span>
            </span>
          </label>
          <p className="constraint-instruction" id="distance-help">
            {type === 'moveByDistance' ? 'A negative value reverses the direction.' : 'Use a negative value to shrink.'}
          </p>
          <div className="object-actions">
            <button type="submit" className="constraint-primary">Apply</button>
            <button type="button" onClick={onCancel}>Cancel</button>
          </div>
        </form>
      ) : <p className="constraint-instruction">Click a marker in the viewport.</p>}
      {error && <p className="edit-error" role="alert">{error}</p>}
    </section>
  )
}

function NameField({ name, onCommit }: { name: string; onCommit: (name: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label className="object-name">
      <span>Name</span>
      <input
        type="text"
        value={draft ?? name}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== null) onCommit(draft)
          setDraft(null)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape' && draft !== null) {
            event.stopPropagation()
            setDraft(null)
          }
        }}
      />
    </label>
  )
}

function Inspector({ box, lockedAxes, group, tag, tagEditor, error, onCommand, form, tool, constraints }: {
  box: Box | undefined
  lockedAxes: readonly Axis[]
  group?: {
    ids: readonly string[]
    frame?: NonNullable<ReturnType<typeof selectionFrame>>
    node?: Group
    boxCount: number
  }
  tag?: Tag
  tagEditor?: ReactNode
  error: string | null
  onCommand: (command: ProjectCommand) => void
  form?: ReactNode
  tool?: ReactNode
  constraints?: ReactNode
}) {
  const rename = (id: string, name: string) => onCommand({ type: 'renameNode', id, name })
  const groupFrame = group?.frame
  return (
    <aside className="panel inspector" aria-labelledby="inspector-title">
      <h2 className="panel-heading" id="inspector-title">Properties</h2>
      {tool}
      {form ?? (tag ? (
        <div className="inspector-body" key={`tag/${tag.id}`}>
          <div className="object-heading">
            <span className="tag-icon" aria-hidden="true" />
            <div>
              <NameField name={tag.name} onCommit={(name) => onCommand({ type: 'renameTag', id: tag.id, name })} />
              <p>Tag</p>
            </div>
          </div>
          {tagEditor}
          {error && <p className="edit-error" role="alert">{error}</p>}
        </div>
      ) : group ? (
        <div className="inspector-body" key={`group/${JSON.stringify(group.ids)}`}>
          <div className="object-heading">
            <span className={group.node ? 'folder-icon' : 'box-icon'} aria-hidden="true" />
            {group.node ? (
              <div>
                <NameField name={group.node.name} onCommit={(name) => rename(group.node!.id, name)} />
                <p>Group · {group.boxCount} {group.boxCount === 1 ? 'box' : 'boxes'}</p>
              </div>
            ) : <h3>{group.boxCount} boxes selected</h3>}
          </div>
          {groupFrame && (
            <section className="measurement-section">
              <h3>Selection bounds</h3>
              {axes.map((axis) => (
                <Measurement
                  key={axis}
                  axis={axisNames[axis]}
                  label={dimensionNames[axis]}
                  value={groupFrame.dimensions[axis]}
                  onCommit={(size) => onCommand({ type: 'resizeGroup', ids: group.ids, face: { axis, side: 1 }, size })}
                />
              ))}
            </section>
          )}
          {tagEditor}
          {error && <p className="edit-error" role="alert">{error}</p>}
        </div>
      ) : box ? (
        <div className="inspector-body" key={`box/${box.id}`}>
          <div className="object-heading">
            <span className={box.kind === 'spaceBox' ? 'space-box-icon' : 'box-icon'} aria-hidden="true" />
            <div>
              <NameField name={box.name} onCommit={(name) => rename(box.id, name)} />
              <p>{box.kind === 'spaceBox' ? 'Space box' : 'Box'}</p>
            </div>
          </div>
          <section className="measurement-section">
            <h3>Local dimensions</h3>
            {axes.map((axis) => (
              <Measurement
                key={axis}
                axis={axisNames[axis]}
                label={dimensionNames[axis]}
                value={box.dimensions[axis]}
                locked={lockedAxes.includes(axis)}
                onCommit={(value) => onCommand({
                  type: 'resizeObject', id: box.id, dimensions: withAxis(box.dimensions, axis, value),
                })}
              />
            ))}
          </section>
          <section className="measurement-section">
            <h3>Center position</h3>
            {axes.map((axis) => (
              <Measurement
                key={axis}
                axis={axisNames[axis]}
                label={`${axisNames[axis]} position`}
                value={box.center[axis]}
                onCommit={(value) => onCommand({
                  type: 'moveObject', id: box.id, center: withAxis(box.center, axis, value),
                })}
              />
            ))}
          </section>
          {tagEditor}
          {error && <p className="edit-error" role="alert">{error}</p>}
          {constraints}
        </div>
      ) : (
        <p className="empty-selection">Select a box in the viewport or an item in the project tree to edit its properties.</p>
      ))}
    </aside>
  )
}

type DistanceSession = { type: DistanceEdit; direction: BoxFace | null }
type PlaneSession = { type: PlaneEdit; hovered: BoxFace | null; focused: BoxFace | null; input: MarkerInput }
type RotationSession = { type: 'Rotate' }
type RulerSession = { type: 'Ruler'; first?: FaceReference; second?: FaceReference; error?: string }
type GesturePreview = {
  project: Project
  copy?: { id: string; sourceId: string; nextBoxNumber: number; nextConstraintNumber: number }
}

interface EditorState {
  initialProject: Project
  project: Project
  selectedIds: readonly string[]
  selectedTagId: string | null
  clipboard: ProjectClipboard | null
  history: ProjectHistory
  preview: GesturePreview | null
  blockerIds: readonly string[]
  error: string | null
  nextBoxNumber: number
  nextGroupNumber: number
  nextConstraintNumber: number
  draft: ConstraintDraft | null
  inspectedConstraintId: string | null
  directionEdit: PlaneSession | RotationSession | DistanceSession | RulerSession | null
}

const idlePlaneInputs = { hovered: null, focused: null, input: 'focused' } as const

const editActions = {
  undo: { label: 'Undo', shortcuts: 'Control+Z Meta+Z' },
  redo: { label: 'Redo', shortcuts: 'Control+Y Control+Shift+Z Meta+Shift+Z' },
  copy: { label: 'Copy', shortcuts: 'Control+C Meta+C' },
  cut: { label: 'Cut', shortcuts: 'Control+X Meta+X' },
  paste: { label: 'Paste', shortcuts: 'Control+V Meta+V' },
} as const

type EditAction = keyof typeof editActions

type EditorAction =
  | { type: 'select'; id: string | null; toggle?: boolean }
  | { type: 'selectTag'; id: string }
  | { type: 'openProject'; project: Project }
  | { type: EditAction }
  | { type: 'preview'; command: ProjectCommand | null; copying?: boolean }
  | { type: 'add'; space?: boolean }
  | { type: 'group' }
  | { type: 'commit'; command: ProjectCommand }
  | { type: 'commitPreview' }
  | { type: 'clearBlockers' }
  | { type: 'openDirectionEdit'; mode: DirectionMode }
  | { type: 'closeDirectionEdit' }
  | { type: 'previewPlaneDirection'; input: MarkerInput; direction: BoxFace | null }
  | { type: 'pickDistanceDirection'; direction: BoxFace | null }
  | { type: 'pickRulerFace'; face: FaceReference; slot?: 'first' | 'second' }
  | { type: 'resetRuler' }
  | { type: 'applyDistance'; value: string }
  | { type: 'startConstraint'; link?: ParallelFaces }
  | { type: 'constraintKind'; kind: Constraint['kind'] }
  | { type: 'pickFace'; face: FaceReference }
  | { type: 'pickEdge'; edge: EdgeReference }
  | { type: 'constraintOffset'; offset: string }
  | { type: 'flipConstraintSide' }
  | { type: 'cancelConstraint' }
  | { type: 'inspectConstraint'; id: string; boxId?: string }

function shortcutAction(event: KeyboardEvent): EditAction | undefined {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey === event.metaKey) return
  const target = event.target
  if (target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'))) return
  const key = event.key.toLowerCase()
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo'
  if (event.shiftKey) return
  if (key === 'y' && event.ctrlKey) return 'redo'
  if (key === 'c') return 'copy'
  if (key === 'x') return 'cut'
  if (key === 'v') return 'paste'
}

function allocateIds(prefix: string, start: number, count: number, ...reserved: ReadonlyArray<readonly { id: string }[]>) {
  const used = new Set(reserved.flatMap((entries) => entries.map(({ id }) => id)))
  const ids: string[] = []
  let next = start
  while (ids.length < count) {
    const id = `${prefix}-${next}`
    next += 1
    if (!used.has(id)) ids.push(id)
  }
  return { ids, next }
}

function allocateCopyIds(state: EditorState, clipboard: ProjectClipboard) {
  const { project, initialProject } = state
  const reservedNodes = [initialProject.objects, project.objects, initialProject.groups ?? [], project.groups ?? [],
    clipboard.objects, clipboard.groups ?? []]
  const boxes = allocateIds('box', state.nextBoxNumber, clipboard.objects.length,
    ...reservedNodes)
  const groups = allocateIds('group', state.nextGroupNumber, clipboard.groups?.length ?? 0, ...reservedNodes)
  const links = allocateIds('constraint', state.nextConstraintNumber, clipboard.constraints.length,
    initialProject.constraints ?? noConstraints, project.constraints ?? noConstraints, clipboard.constraints)
  return {
    boxIds: boxes.ids, groupIds: groups.ids, constraintIds: links.ids,
    nextBoxNumber: boxes.next, nextGroupNumber: groups.next, nextConstraintNumber: links.next,
  }
}

function selectNodes(project: Project, selectedIds: readonly string[], id: string, toggle?: boolean) {
  if (!toggle) return [id]
  const tree = indexProjectTree(project)
  const selected = new Set(selectedIds)
  if (selected.delete(id)) return [...selected]
  const space = tree.byId.get(id)?.kind === 'spaceBox'
  if (selectedIds.some((selectedId) => (tree.byId.get(selectedId)?.kind === 'spaceBox') !== space)) return [id]

  // If the item was selected through a parent, leave its sibling branches selected.
  const parents = ancestors(tree, id)
  const inheritedFrom = parents.findIndex((parent) => selected.has(parent))
  if (inheritedFrom !== -1) {
    selected.delete(parents[inheritedFrom])
    for (let index = 0; index <= inheritedFrom; index += 1) {
      const excluded = index === 0 ? id : parents[index - 1]
      for (const sibling of tree.children.get(parents[index]) ?? []) {
        if (sibling.id !== excluded) selected.add(sibling.id)
      }
    }
    return [...selected]
  }
  const descendants = subtreeIds(tree, [id])
  return [...selectedIds.filter((selected) => !descendants.has(selected)), id]
}

function distanceCommand(state: EditorState, directionEdit: DistanceSession, delta: number): ProjectCommand | null {
  const { direction, type } = directionEdit
  if (!direction) return null
  const { project, selectedIds } = state
  const tree = indexProjectTree(project)
  const node = selectedIds.length === 1 ? tree.byId.get(selectedIds[0]) : undefined
  const box = node && node.kind !== 'group' ? node : undefined
  if (!selectedIds.length) return null
  if (type === 'moveByDistance') {
    const movement = axisVector(direction.axis, delta * direction.side)
    return box
      ? { type: 'moveObject', id: box.id, delta: movement }
      : { type: 'moveGroup', ids: selectedIds, delta: movement }
  }
  if (box) {
    return { type: 'resizeObject', id: box.id, face: direction, size: box.dimensions[direction.axis] + delta }
  }
  const selected = subtreeIds(tree, selectedIds)
  const frame = selectionFrame(project.objects.filter((box) => selected.has(box.id)))
  return frame ? { type: 'resizeGroup', ids: selectedIds, face: direction, size: frame.dimensions[direction.axis] + delta } : null
}

function rotationCommand(project: Project, ids: readonly string[], { axis, side }: BoxFace): ProjectCommand {
  const [id] = ids
  return ids.length === 1 && project.objects.some((box) => box.id === id)
    ? { type: 'rotateObject', id, axis, side }
    : { type: 'rotateGroup', ids, axis, side }
}

function edit(state: EditorState, action: EditorAction, collisions: CollisionQueries): EditorState {
  const distanceEdit = state.directionEdit && 'direction' in state.directionEdit ? state.directionEdit : null
  const planeEdit = state.directionEdit && 'input' in state.directionEdit ? state.directionEdit : null
  const rotationEdit = state.directionEdit?.type === 'Rotate' ? state.directionEdit : null
  const ruler = state.directionEdit?.type === 'Ruler' ? state.directionEdit : null
  switch (action.type) {
    case 'openProject':
      return {
        ...state, project: action.project, selectedIds: [], selectedTagId: null,
        draft: null, inspectedConstraintId: null, directionEdit: null, preview: null, blockerIds: [], error: null,
      }
    case 'undo':
    case 'redo': {
      const step = stepProjectHistory(state.history, action.type)
      if (!step) return state
      return {
        ...state, ...step.revision, history: step.history, selectedTagId: step.revision.selectedTagId ?? null,
        draft: null, inspectedConstraintId: null, directionEdit: null, preview: null, blockerIds: [], error: null,
      }
    }
    case 'copy':
    case 'cut': {
      const clipboard = copyBoxes(state.project, state.selectedIds)
      if (!clipboard || hasMixedBoxKinds(clipboard.objects)) return state
      if (action.type === 'copy') return { ...state, clipboard }
      const next = edit(state, { type: 'commit', command: { type: 'removeObjects', ids: state.selectedIds } }, collisions)
      return next.project === state.project ? next : { ...next, clipboard }
    }
    case 'paste': {
      const { clipboard, project } = state
      if (!clipboard) return state
      const { boxIds, groupIds, constraintIds, nextBoxNumber, nextGroupNumber, nextConstraintNumber } = allocateCopyIds(state, clipboard)
      const command = { type: 'pasteBoxes', clipboard, boxIds, groupIds, constraintIds } as const
      const next = edit(state, { type: 'commit', command }, collisions)
      return next.project === project ? next : { ...next, nextBoxNumber, nextGroupNumber, nextConstraintNumber }
    }
    case 'select': {
      if (state.draft) return state
      const { id, toggle } = action
      const selectedIds = id === null ? [] : selectNodes(state.project, state.selectedIds, id, toggle)
      const directionEdit = ruler ?? (distanceEdit && selectedIds.length > 0
        ? { ...distanceEdit, direction: null }
        : planeEdit && selectedIds.length > 0 ? { ...planeEdit, ...idlePlaneInputs }
          : selectedIds.length > 0 ? rotationEdit : null)
      return { ...state, selectedIds, selectedTagId: null, inspectedConstraintId: null, preview: null, directionEdit, blockerIds: [], error: null }
    }
    case 'selectTag': {
      if (state.draft || !state.project.tags?.some(({ id }) => id === action.id)) return state
      const selectedIds = state.project.objects.filter(({ tagIds }) => tagIds?.includes(action.id)).map(({ id }) => id)
      return { ...state, selectedIds, selectedTagId: action.id, inspectedConstraintId: null,
        preview: null, directionEdit: null, blockerIds: [], error: null }
    }
    case 'openDirectionEdit': {
      const { mode } = action
      const directionEdit = mode === 'Rotate' || mode === 'Ruler' ? { type: mode }
        : mode === 'moveByDistance' || mode === 'resizeByDistance'
          ? { type: mode, direction: null } : { type: mode, ...idlePlaneInputs }
      return { ...state, directionEdit, blockerIds: [], error: null }
    }
    case 'pickRulerFace': {
      if (!ruler) return state
      const { face, slot } = action
      const box = state.project.objects.find(({ id }) => id === face.boxId)
      if (!box) return state
      if (slot === 'first' || !ruler.first || (!slot && ruler.second)) {
        return { ...state, directionEdit: { type: 'Ruler', first: face } }
      }
      const first = state.project.objects.find(({ id }) => id === ruler.first?.boxId)
      if (!first || !measurePlanes(first, ruler.first, box, face)) {
        return { ...state, directionEdit: { ...ruler, error: 'Select a different face parallel to the first.' } }
      }
      return { ...state, directionEdit: { ...ruler, second: face, error: undefined } }
    }
    case 'resetRuler':
      return ruler ? { ...state, directionEdit: { type: 'Ruler' } } : state
    case 'closeDirectionEdit':
      return distanceEdit || rotationEdit ? { ...state, directionEdit: null, blockerIds: [], error: null }
        : { ...state, directionEdit: null }
    case 'previewPlaneDirection':
      return planeEdit ? { ...state, directionEdit: {
        ...planeEdit,
        [action.input]: action.direction,
        input: action.direction ? action.input : action.input === 'hovered' ? 'focused' : 'hovered',
      } } : state
    case 'pickDistanceDirection':
      return distanceEdit ? {
        ...state,
        directionEdit: { ...distanceEdit, direction: action.direction && { ...action.direction } },
        blockerIds: [], error: null,
      } : state
    case 'startConstraint': {
      const { link } = action
      const { ids: [id], next } = allocateIds('constraint', state.nextConstraintNumber, link ? 0 : 1,
        state.initialProject.constraints ?? noConstraints, state.project.constraints ?? noConstraints)
      const draft: ConstraintDraft = link
        ? { ...link, offset: String(link.offset), editing: true }
        : state.project.objects.filter(({ hidden }) => !hidden).length < 2
          ? { id, kind: 'fixedDimension' }
          : { id, kind: 'parallelFaces', offset: '0', side: 1, editing: false }
      return {
        ...state, draft, nextConstraintNumber: next,
        preview: null, directionEdit: null, blockerIds: [], error: null,
      }
    }
    case 'constraintKind': {
      const { draft } = state
      if (!draft || draft.kind === action.kind || (draft.kind === 'parallelFaces' && draft.editing)) return state
      const { id } = draft
      return { ...state, draft: action.kind === 'fixedDimension'
        ? { id, kind: action.kind }
        : { id, kind: action.kind, offset: '0', side: 1, editing: false } }
    }
    case 'pickFace': {
      const draft = state.draft
      if (draft?.kind !== 'parallelFaces' || draft.editing) return state
      return { ...state, draft: draft.moving ? { ...draft, reference: action.face } : { ...draft, moving: action.face } }
    }
    case 'pickEdge':
      return state.draft?.kind === 'fixedDimension' ? { ...state, draft: { ...state.draft, edge: action.edge } } : state
    case 'constraintOffset':
      return state.draft?.kind === 'parallelFaces' ? { ...state, draft: { ...state.draft, offset: action.offset } } : state
    case 'flipConstraintSide':
      return state.draft?.kind === 'parallelFaces' ? { ...state, draft: { ...state.draft, side: state.draft.side === 1 ? -1 : 1 } } : state
    case 'cancelConstraint':
      return { ...state, draft: null, error: null, blockerIds: [] }
    case 'inspectConstraint':
      if (state.draft) return state
      return { ...state, selectedIds: action.boxId ? [action.boxId] : state.selectedIds, selectedTagId: null,
        inspectedConstraintId: action.id, directionEdit: null, error: null }
    case 'preview': {
      if (state.draft) return state
      const { command } = action
      if (!command) return { ...state, preview: null, blockerIds: [], error: null }
      const movingBox = command.type === 'moveObject' && 'delta' in command
      const prior = movingBox || command.type === 'moveGroup' ? state.preview : null
      const base = prior?.project ?? state.project
      let copy = prior?.copy
      let requested = command
      if (movingBox && action.copying) {
        if (copy) {
          requested = { ...command, id: copy.id }
        } else {
          const clipboard = copyBoxes(state.project, [command.id])
          if (!clipboard) return state
          const { boxIds: [id], constraintIds, nextBoxNumber, nextConstraintNumber } = allocateCopyIds(state, clipboard)
          copy = { id, sourceId: command.id, nextBoxNumber, nextConstraintNumber }
          requested = { type: 'duplicateBox', sourceId: command.id, id, constraintIds, delta: command.delta, force: command.force }
        }
      }
      const result = applyProjectCommand(base, requested, collisions)
      if (!result.ok) return { ...state, preview: null, blockerIds: result.blockerIds ?? [], error: result.error }
      const preview = result.project === state.project ? null : { project: result.project, copy }
      return { ...state, preview, blockerIds: result.blockerIds ?? [], error: result.notice ?? null }
    }
    case 'commitPreview': {
      const { preview } = state
      const next = { ...state, preview: null, blockerIds: [] }
      if (!preview) return next
      const { project, copy } = preview
      if (!copy) return { ...next, project }
      const source = state.project.objects.find(({ id }) => id === copy.sourceId)
      const box = project.objects.find(({ id }) => id === copy.id)
      if (!source || !box || box.center.every((value, axis) => value === source.center[axis])) return next
      const { nextBoxNumber, nextConstraintNumber } = copy
      return { ...next, project, selectedIds: [copy.id], selectedTagId: null, inspectedConstraintId: null, nextBoxNumber, nextConstraintNumber }
    }
    case 'clearBlockers':
      return state.blockerIds.length ? { ...state, blockerIds: [] } : state
    case 'add': {
      const { ids: [id], next } = allocateIds(action.space ? 'space' : 'box', state.nextBoxNumber, 1,
        state.initialProject.objects, state.project.objects, state.initialProject.groups ?? [], state.project.groups ?? [])
      return {
        ...edit(state, { type: 'commit', command: action.space
          ? { type: 'addSpaceBox', id, name: `Space ${next - 1}` }
          : { type: 'addBox', id, name: `Box ${next - 1}` } }, collisions),
        nextBoxNumber: next,
      }
    }
    case 'group': {
      const { ids: [id], next } = allocateIds('group', state.nextGroupNumber, 1,
        state.initialProject.groups ?? [], state.project.groups ?? [], state.initialProject.objects, state.project.objects)
      const updated = edit(state, { type: 'commit', command: {
        type: 'groupNodes', id, name: `Group ${next - 1}`, ids: state.selectedIds,
      } }, collisions)
      return updated.project === state.project ? updated : { ...updated, nextGroupNumber: next }
    }
    case 'applyDistance':
    case 'commit': {
      let command: ProjectCommand
      if (action.type === 'applyDistance') {
        if (!distanceEdit) return state
        const text = action.value.trim().replace(',', '.')
        const delta = Number(text)
        if (!decimalNumber.test(text) || !Number.isFinite(delta)) {
          return { ...state, blockerIds: [], error: 'Enter a finite distance in millimeters.' }
        }
        const requested = distanceCommand(state, distanceEdit, delta)
        if (!requested) return state
        command = requested
      } else {
        command = action.command
      }

      const result = applyProjectCommand(state.project, command, collisions)
      const moving = command.type === 'moveObject' || command.type === 'moveGroup'
      const rotating = command.type === 'rotateObject' || command.type === 'rotateGroup'
      const editingGeometry = moving || rotating || command.type === 'resizeObject' || command.type === 'resizeGroup'
      const directionEdit = command.type === planeEdit?.type ? planeEdit
        : rotating && rotationEdit ? rotationEdit : editingGeometry ? distanceEdit : null
      if (!result.ok) return { ...state, preview: null, directionEdit, blockerIds: result.blockerIds ?? [], error: result.error }

      let selectedIds = state.selectedIds
      let inspectedConstraintId = state.inspectedConstraintId
      if (command.type === 'addBox' || command.type === 'addSpaceBox' || command.type === 'groupNodes') selectedIds = [command.id]
      if (command.type === 'removeObject' || command.type === 'removeObjects') {
        const tree = indexProjectTree(result.project)
        selectedIds = selectedIds.filter((id) => tree.byId.has(id))
      }
      if (command.type === 'pasteBoxes') {
        selectedIds = [
          ...command.boxIds.filter((_, index) => command.clipboard.objects[index].parentId === undefined),
          ...((command.groupIds ?? []).filter((_, index) => command.clipboard.groups?.[index].parentId === undefined)),
        ]
      }
      if (command.type === 'addConstraint') {
        selectedIds = [command.constraint.moving.boxId]
        inspectedConstraintId = command.constraint.id
      } else if (command.type === 'addFixedDimension') {
        selectedIds = [command.edge.boxId]
        inspectedConstraintId = command.id
      } else if (command.type === 'editConstraint') {
        inspectedConstraintId = command.id
      }
      if (!result.project.constraints?.some(({ id }) => id === inspectedConstraintId)) inspectedConstraintId = null
      const blockerId = result.blockerIds?.[0]
      const moveBlocker = action.type === 'applyDistance' && moving
        ? state.project.objects.find(({ id }) => id === blockerId) : undefined
      return {
        ...state, project: result.project, selectedIds, selectedTagId: selectedIds === state.selectedIds ? state.selectedTagId : null,
        inspectedConstraintId, draft: null, preview: null,
        directionEdit: action.type === 'applyDistance' && distanceEdit
          ? { ...distanceEdit, direction: null } : directionEdit,
        blockerIds: result.blockerIds ?? [],
        error: result.notice ?? (moveBlocker ? `Collision with ${moveBlocker.name} limits the move.` : null),
      }
    }
  }
}

function editWithHistory(state: EditorState, action: EditorAction, collisions: CollisionQueries) {
  const next = edit(state, action, collisions)
  if (action.type === 'undo' || action.type === 'redo' || next.project === state.project) return next
  const history = recordProjectEdit(state.history, state, next)
  return history === state.history ? { ...next, project: state.project } : { ...next, history }
}

export function Editor({ project, collisions }: { project: Project; collisions: CollisionQueries }) {
  const [state, dispatch] = useReducer((state: EditorState, action: EditorAction) => editWithHistory(state, action, collisions), {
    initialProject: project,
    project,
    selectedIds: [],
    selectedTagId: null,
    clipboard: null,
    history: { past: [], future: [] },
    preview: null,
    blockerIds: [],
    error: null,
    nextBoxNumber: 1,
    nextGroupNumber: 1,
    nextConstraintNumber: 1,
    draft: null,
    inspectedConstraintId: null,
    directionEdit: null,
  })
  const [dragging, setDragging] = useState(false)
  const { selectedIds, draft, directionEdit } = state
  const planeEdit = directionEdit && 'input' in directionEdit ? directionEdit : null
  const distanceEdit = directionEdit && 'direction' in directionEdit ? directionEdit : null
  const ruler = directionEdit?.type === 'Ruler' ? directionEdit : null
  const draftCommand = useMemo(() => constraintCommand(draft), [draft])
  const constraintPreview = useMemo(() => draftCommand && applyProjectCommand(state.project, draftCommand, collisions),
    [draftCommand, state.project, collisions])
  const gestureProject = state.preview?.project ?? state.project
  const boxes = (constraintPreview?.ok ? constraintPreview.project : gestureProject).objects
  const visibleBoxes = useMemo(() => boxes.filter(({ hidden }) => !hidden), [boxes])
  const blockerIds = constraintPreview?.blockerIds ?? state.blockerIds
  const overlappingIds = useMemo(() => collisions.overlappingIds(boxes.filter(({ kind }) => kind === 'box')), [boxes, collisions])
  const outsideIds = useMemo(() => outsideSpaceIds(boxes), [boxes])
  const tree = useMemo(() => indexProjectTree({ objects: boxes, groups: gestureProject.groups }), [boxes, gestureProject.groups])
  const visibleIds = useMemo(() => visibleNodeIds(tree), [tree])
  const selectedSubtree = useMemo(() => subtreeIds(tree, selectedIds), [tree, selectedIds])
  const displayedSelection = state.preview?.copy ? [state.preview.copy.id] : selectedIds
  const displayedSubtree = state.preview?.copy ? new Set(displayedSelection) : selectedSubtree
  const selectedBoxes = boxes.filter(({ id }) => displayedSubtree.has(id))
  const selectedNode = displayedSelection.length === 1 ? tree.byId.get(displayedSelection[0]) : undefined
  const selectedBox = selectedNode && selectedNode.kind !== 'group' ? selectedNode : undefined
  const hasVisibleSelection = selectedIds.some((id) => visibleIds.has(id))
  const planeDirection = planeEdit?.[planeEdit.input]
  const planeMode = planeEdit?.type
  const planePreview = useMemo(() => selectedIds.length && planeDirection && planeMode
    ? findPlaneTarget(state.project, { type: planeMode, ids: selectedIds, direction: planeDirection })
    : undefined, [state.project, selectedIds, planeDirection, planeMode])
  const firstFace = ruler?.first
  const secondFace = ruler?.second
  const firstRulerBox = boxes.find(({ id }) => id === firstFace?.boxId)
  const secondRulerBox = boxes.find(({ id }) => id === secondFace?.boxId)
  const rulerMeasurement = firstFace && secondFace && firstRulerBox && secondRulerBox
    ? measurePlanes(firstRulerBox, firstFace, secondRulerBox, secondFace) : undefined
  const mixedSelection = hasMixedBoxKinds(selectedBoxes)
  const groupFrame = !selectedBox && !mixedSelection ? selectionFrame(selectedBoxes) : undefined
  const viewportGroup = groupFrame && hasVisibleSelection ? { ids: selectedIds, frame: groupFrame } : undefined
  const viewportBox = selectedBox?.hidden ? undefined : selectedBox
  const canUseViewportSelection = Boolean(viewportBox || viewportGroup)
  const lockedAxes = selectedBox ? axes.filter((axis) => fixedDimension(gestureProject, selectedBox.id, axis)) : []
  const spaceCount = boxes.filter(({ kind }) => kind === 'spaceBox').length
  const objectCount = boxes.length - spaceCount
  const commit = (command: ProjectCommand) => dispatch({ type: 'commit', command })
  const setVisibility = (ids: readonly string[], visible: boolean) => commit({ type: 'setVisibility', ids, visible })
  const preview = useCallback((command: ProjectCommand | null, copying?: boolean) => dispatch({ type: 'preview', command, copying }), [])
  const commitPreview = useCallback(() => dispatch({ type: 'commitPreview' }), [])
  const clearBlockers = useCallback(() => dispatch({ type: 'clearBlockers' }), [])
  const closeDirectionEdit = useCallback(() => dispatch({ type: 'closeDirectionEdit' }), [])
  const pickEdge = useCallback((edge: EdgeReference) => dispatch({ type: 'pickEdge', edge }), [])
  const cancelConstraint = () => dispatch({ type: 'cancelConstraint' })
  const constraints = state.project.constraints ?? noConstraints
  const tags = state.project.tags ?? []
  const selectedTag = tags.find(({ id }) => id === state.selectedTagId)
  const links = selectedBox ? (gestureProject.constraints ?? noConstraints)
    .filter((constraint) => constraintIncludes(constraint, selectedBox.id)) : []
  const inspected = links.find(({ id }) => id === state.inspectedConstraintId)
  const highlighted = draft ?? inspected
  const offsetMarker = draft?.kind === 'parallelFaces' && constraintPreview?.ok ? Number(draft.offset) * draft.side
    : !draft && inspected?.kind === 'parallelFaces' ? inspected.offset * inspected.side : undefined
  const pickingFaces = draft?.kind === 'parallelFaces' && !draft.editing && (!draft.reference || !constraintPreview?.ok)
    ? draft : undefined
  const movingFaceBoxId = pickingFaces?.moving?.boxId
  const movingSpace = movingFaceBoxId !== undefined && tree.byId.get(movingFaceBoxId)?.kind === 'spaceBox'
  const draftEdge = draft?.kind === 'fixedDimension' ? draft.edge : undefined
  const existingLock = draftEdge && fixedDimension(state.project, draftEdge.boxId, draftEdge.axis)
  const editActionEnabled: Record<EditAction, boolean> = {
    undo: state.history.past.length > 0,
    redo: state.history.future.length > 0,
    copy: selectedIds.length > 0 && !mixedSelection,
    cut: selectedIds.length > 0 && !mixedSelection,
    paste: state.clipboard !== null,
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const type = shortcutAction(event)
      if (!type) return
      event.preventDefault()
      if (!dragging) dispatch({ type })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dragging])

  useEffect(() => {
    if (!draft) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') dispatch({ type: 'cancelConstraint' })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [draft])

  return (
    <div className="app">
      <header className="app-header">
        <div className="app-brand">
          <span className="brand-mark" aria-hidden="true"><span /></span>
          <h1>Kitchen Builder</h1>
        </div>
        <ProjectFileControls
          project={state.project}
          disabled={dragging}
          onOpen={(project) => dispatch({ type: 'openProject', project })}
        />
      </header>

      <main className="workspace">
        <aside className="panel project-panel" aria-labelledby="project-title">
          <h2 className="panel-heading" id="project-title">Project tree</h2>
          <div className="object-actions tree-actions">
            <button type="button" disabled={!!draft || dragging} onClick={() => dispatch({ type: 'add' })}>Add box</button>
            <button type="button" disabled={!!draft || dragging} onClick={() => dispatch({ type: 'add', space: true })}>Add Space Box</button>
            <button
              type="button"
              disabled={selectedIds.length < 2 || selectedBoxes.some(({ kind }) => kind === 'spaceBox') || !!draft || dragging}
              onClick={() => dispatch({ type: 'group' })}
            >
              Group
            </button>
            <button
              type="button"
              disabled={!selectedIds.length || !!draft || dragging}
              onClick={() => commit({ type: 'removeObjects', ids: selectedIds })}
            >
              Delete
            </button>
            <button
              type="button"
              disabled={!selectedBoxes.length || !!draft || dragging}
              onClick={() => setVisibility(selectedIds, !hasVisibleSelection)}
            >
              {selectedBoxes.length > 0 && !hasVisibleSelection ? 'Show selection' : 'Hide selection'}
            </button>
          </div>
          <div className="object-actions tree-actions" role="group" aria-label="Edit project">
            {(Object.keys(editActions) as EditAction[]).map((type) => (
              <button
                key={type}
                type="button"
                aria-keyshortcuts={editActions[type].shortcuts}
                disabled={!editActionEnabled[type] || dragging}
                onClick={() => dispatch({ type })}
              >
                {editActions[type].label}
              </button>
            ))}
          </div>
          <ProjectTree
            tree={tree}
            selectedIds={displayedSelection}
            selectedSubtree={displayedSubtree}
            visibleIds={visibleIds}
            blockerIds={blockerIds}
            overlappingIds={overlappingIds}
            outsideIds={outsideIds}
            disabled={!!draft || dragging}
            onSelect={(id, toggle) => dispatch({ type: 'select', id, toggle })}
            onSetVisibility={(id, visible) => setVisibility([id], visible)}
            tags={tags}
            selectedTagId={state.selectedTagId}
            onSelectTag={(id) => dispatch({ type: 'selectTag', id })}
          />
          <p className="project-count">{objectCount} {objectCount === 1 ? 'object' : 'objects'} · {spaceCount} Space {spaceCount === 1 ? 'box' : 'boxes'}</p>
        </aside>

        <Viewport
          boxes={visibleBoxes}
          selectedBox={viewportBox}
          selectedIds={selectedBoxes.map(({ id }) => id)}
          group={viewportGroup}
          lockedAxes={lockedAxes}
          blockerIds={blockerIds}
          overlappingIds={overlappingIds}
          outsideIds={outsideIds}
          dragging={dragging}
          setDragging={setDragging}
          onSelect={(id, toggle) => { if (!dragging) dispatch({ type: 'select', id, toggle }) }}
          onPreview={preview}
          onCommitPreview={commitPreview}
          onClearBlockers={clearBlockers}
          onOpenDirectionEdit={(mode) => dispatch({ type: 'openDirectionEdit', mode })}
          onCloseDirectionEdit={closeDirectionEdit}
          planeEdit={planeMode && canUseViewportSelection ? {
            type: planeMode,
            preview: planePreview,
            onPreview: (input, direction) => dispatch({ type: 'previewPlaneDirection', input, direction }),
            onApply: (direction) => commit({ type: planeMode, ids: selectedIds, direction }),
          } : undefined}
          distanceEdit={distanceEdit && canUseViewportSelection ? {
            ...distanceEdit,
            onPick: (direction) => dispatch({ type: 'pickDistanceDirection', direction }),
          } : undefined}
          onRotate={directionEdit?.type === 'Rotate' && canUseViewportSelection
            ? (direction) => commit(rotationCommand(state.project, selectedIds, direction))
            : undefined}
          ruler={ruler ? { measurement: rulerMeasurement } : undefined}
          addingConstraint={!!draft}
          onAddConstraint={() => dispatch({ type: 'startConstraint' })}
          constraints={constraints.filter((constraint) => constraint.kind === 'parallelFaces')}
          inspectedConstraintId={state.inspectedConstraintId}
          onInspectConstraint={(id, boxId) => dispatch({ type: 'inspectConstraint', id, boxId })}
          faceHighlights={ruler ? { moving: firstFace, reference: secondFace }
            : highlighted?.kind === 'parallelFaces' ? highlighted : undefined}
          edgeHighlight={highlighted?.kind === 'fixedDimension' ? highlighted.edge : undefined}
          onPickEdge={draft?.kind === 'fixedDimension' ? pickEdge : undefined}
          offsetMarker={offsetMarker}
          faceSelection={ruler ? {
            role: firstFace && !secondFace ? 'reference' : 'moving',
            canHighlight: firstFace && firstRulerBox && !secondFace
              ? (box, face) => Boolean(measurePlanes(firstRulerBox, firstFace, box, face)) : undefined,
            onPick: (face) => dispatch({ type: 'pickRulerFace', face }),
          } : pickingFaces ? {
            role: pickingFaces.moving ? 'reference' : 'moving',
            excludeBoxId: movingFaceBoxId,
            spaceOnly: movingSpace,
            onPick: (face) => dispatch({ type: 'pickFace', face }),
          } : undefined}
        />
        <Inspector
          box={selectedBox}
          tag={selectedTag}
          tagEditor={selectedBoxes.length > 0 && (
            <BoxTags boxes={selectedBoxes} ids={displayedSelection} tags={tags} disabled={dragging} onCommand={commit} />
          )}
          lockedAxes={lockedAxes}
          group={!selectedBox && selectedBoxes.length > 0 ? {
            ids: selectedIds, frame: groupFrame, node: selectedNode?.kind === 'group' ? selectedNode : undefined,
            boxCount: selectedBoxes.length,
          } : undefined}
          error={distanceEdit ? null : state.error}
          onCommand={commit}
          tool={distanceEdit && canUseViewportSelection && <DistanceForm
            key={`${distanceEdit.type}/${distanceEdit.direction ? directionLabel(distanceEdit.direction) : ''}`}
            {...distanceEdit}
            error={state.error}
            onApply={(value) => dispatch({ type: 'applyDistance', value })}
            onCancel={() => dispatch({ type: 'pickDistanceDirection', direction: null })}
          />}
          form={ruler ? <PlaneRuler
            boxes={visibleBoxes}
            first={firstFace}
            second={secondFace}
            measurement={rulerMeasurement}
            error={ruler.error}
            onPick={(slot, face) => dispatch({ type: 'pickRulerFace', slot, face })}
            onReset={() => dispatch({ type: 'resetRuler' })}
          /> : draft && <ConstraintForm
            draft={draft}
            boxes={boxes}
            previousBoxes={state.project.objects}
            existingLock={existingLock}
            error={constraintPreview && !constraintPreview.ok ? constraintPreview.error : state.error ?? undefined}
            canApply={constraintPreview?.ok === true}
            onKind={(kind) => dispatch({ type: 'constraintKind', kind })}
            onPickFace={(face) => dispatch({ type: 'pickFace', face })}
            onOffset={(offset) => dispatch({ type: 'constraintOffset', offset })}
            onFlip={() => dispatch({ type: 'flipConstraintSide' })}
            onApply={() => draftCommand && commit(draftCommand)}
            onCancel={cancelConstraint}
          />}
          constraints={selectedBox && <ConstraintList
            box={selectedBox}
            boxes={boxes}
            links={links}
            selected={inspected}
            onSelect={(id) => dispatch({ type: 'inspectConstraint', id })}
            onEdit={(link) => dispatch({ type: 'startConstraint', link })}
            onRemove={(id) => commit({ type: 'removeConstraint', id })}
          />}
        />
      </main>
    </div>
  )
}
