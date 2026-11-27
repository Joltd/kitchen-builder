import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { CollisionQueries } from '../application/moveCollisions'
import { findPlaneTarget } from '../application/planeTarget'
import type { PlaneEdit } from '../application/planeTarget'
import { applyProjectCommand, copyBoxes } from '../application/projectCommands'
import type { ProjectClipboard, ProjectCommand } from '../application/projectCommands'
import { recordProjectEdit, stepProjectHistory } from '../application/projectHistory'
import type { ProjectHistory } from '../application/projectHistory'
import { axes, axisVector, constraintIncludes, fixedDimension, selectionFrame, withAxis } from '../domain/project'
import type { Axis, Box, BoxFace, Constraint, EdgeReference, FaceReference, ParallelFaces, Project } from '../domain/project'
import { ConstraintForm, ConstraintList, constraintCommand } from './ConstraintInspector'
import type { ConstraintDraft } from './ConstraintInspector'
import { directionLabel } from './DirectionHandles'
import type { PlaneInput } from './DirectionHandles'
import { distanceLabels, Viewport } from './Viewport'
import type { DistanceEdit } from './Viewport'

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

function Inspector({ box, lockedAxes, group, error, onCommand, form, tool, constraints }: {
  box: Box | undefined
  lockedAxes: readonly Axis[]
  group?: { ids: readonly string[]; frame: NonNullable<ReturnType<typeof selectionFrame>> }
  error: string | null
  onCommand: (command: ProjectCommand) => void
  form?: ReactNode
  tool?: ReactNode
  constraints?: ReactNode
}) {
  return (
    <aside className="panel inspector" aria-labelledby="inspector-title">
      <h2 className="panel-heading" id="inspector-title">Properties</h2>
      {tool}
      {form ?? (group ? (
        <div className="inspector-body" key={JSON.stringify(group.ids)}>
          <div className="object-heading">
            <span className="box-icon" aria-hidden="true" />
            <div><h3>{group.ids.length} boxes selected</h3></div>
          </div>
          <section className="measurement-section">
            <h3>Selection bounds</h3>
            {axes.map((axis) => (
              <Measurement
                key={axis}
                axis={axisNames[axis]}
                label={dimensionNames[axis]}
                value={group.frame.dimensions[axis]}
                onCommit={(size) => onCommand({ type: 'resizeGroup', ids: group.ids, face: { axis, side: 1 }, size })}
              />
            ))}
          </section>
          {error && <p className="edit-error" role="alert">{error}</p>}
        </div>
      ) : box ? (
        <div className="inspector-body" key={box.id}>
          <div className="object-heading">
            <span className="box-icon" aria-hidden="true" />
            <div>
              <h3>{box.name}</h3>
              <p>Box</p>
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
          {error && <p className="edit-error" role="alert">{error}</p>}
          <section className="measurement-section">
            <h3>Rotate 90°</h3>
            <div className="object-actions">
              {axes.map((axis) => (
                <button
                  key={axis}
                  type="button"
                  aria-label={`Rotate 90° around ${axisNames[axis]}`}
                  onClick={() => onCommand({ type: 'rotateObject', id: box.id, axis })}
                >
                  {axisNames[axis]}
                </button>
              ))}
            </div>
          </section>
          {constraints}
        </div>
      ) : (
        <p className="empty-selection">Select a box in the viewport or project tree to edit its properties.</p>
      ))}
    </aside>
  )
}

type DistanceSession = { type: DistanceEdit; direction: BoxFace | null }
type PlaneSession = { type: PlaneEdit; hovered: BoxFace | null; focused: BoxFace | null; input: PlaneInput }
type GesturePreview = {
  project: Project
  copy?: { id: string; sourceId: string; nextBoxNumber: number; nextConstraintNumber: number }
}

interface EditorState {
  initialProject: Project
  project: Project
  selectedIds: readonly string[]
  clipboard: ProjectClipboard | null
  history: ProjectHistory
  preview: GesturePreview | null
  blockerIds: readonly string[]
  error: string | null
  nextBoxNumber: number
  nextConstraintNumber: number
  draft: ConstraintDraft | null
  inspectedConstraintId: string | null
  directionEdit: PlaneSession | DistanceSession | null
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
  | { type: EditAction }
  | { type: 'preview'; command: ProjectCommand | null; copying?: boolean }
  | { type: 'add' }
  | { type: 'commit'; command: ProjectCommand }
  | { type: 'commitPreview' }
  | { type: 'clearBlockers' }
  | { type: 'openDirectionEdit'; mode: PlaneEdit | DistanceEdit }
  | { type: 'closeDirectionEdit' }
  | { type: 'previewPlaneDirection'; input: PlaneInput; direction: BoxFace | null }
  | { type: 'pickDistanceDirection'; direction: BoxFace | null }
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
  const boxes = allocateIds('box', state.nextBoxNumber, clipboard.objects.length, initialProject.objects, project.objects)
  const links = allocateIds('constraint', state.nextConstraintNumber, clipboard.constraints.length,
    initialProject.constraints ?? noConstraints, project.constraints ?? noConstraints)
  return { boxIds: boxes.ids, constraintIds: links.ids, nextBoxNumber: boxes.next, nextConstraintNumber: links.next }
}

function distanceCommand(state: EditorState, directionEdit: DistanceSession, delta: number): ProjectCommand | null {
  const { direction, type } = directionEdit
  if (!direction) return null
  const selected = state.project.objects.filter((box) => state.selectedIds.includes(box.id))
  const [box] = selected
  if (!box) return null
  if (type === 'moveByDistance') {
    const movement = axisVector(direction.axis, delta * direction.side)
    return selected.length === 1
      ? { type: 'moveObject', id: box.id, delta: movement }
      : { type: 'moveGroup', ids: state.selectedIds, delta: movement }
  }
  if (selected.length === 1) {
    return { type: 'resizeObject', id: box.id, face: direction, size: box.dimensions[direction.axis] + delta }
  }
  const frame = selectionFrame(selected)!
  return { type: 'resizeGroup', ids: state.selectedIds, face: direction, size: frame.dimensions[direction.axis] + delta }
}

function edit(state: EditorState, action: EditorAction, collisions: CollisionQueries): EditorState {
  const distanceEdit = state.directionEdit && 'direction' in state.directionEdit ? state.directionEdit : null
  const planeEdit = state.directionEdit && 'input' in state.directionEdit ? state.directionEdit : null
  switch (action.type) {
    case 'undo':
    case 'redo': {
      const step = stepProjectHistory(state.history, action.type)
      if (!step) return state
      return {
        ...state, ...step.revision, history: step.history,
        draft: null, inspectedConstraintId: null, directionEdit: null, preview: null, blockerIds: [], error: null,
      }
    }
    case 'copy':
    case 'cut': {
      const clipboard = copyBoxes(state.project, state.selectedIds)
      if (!clipboard) return state
      if (action.type === 'copy') return { ...state, clipboard }
      const next = edit(state, { type: 'commit', command: { type: 'removeObjects', ids: state.selectedIds } }, collisions)
      return next.project === state.project ? next : { ...next, clipboard }
    }
    case 'paste': {
      const { clipboard, project } = state
      if (!clipboard) return state
      const { boxIds, constraintIds, nextBoxNumber, nextConstraintNumber } = allocateCopyIds(state, clipboard)
      const command = { type: 'pasteBoxes', clipboard, boxIds, constraintIds } as const
      const next = edit(state, { type: 'commit', command }, collisions)
      return next.project === project ? next : { ...next, nextBoxNumber, nextConstraintNumber }
    }
    case 'select': {
      if (state.draft) return state
      const { id, toggle } = action
      const selectedIds = id === null ? [] : !toggle ? [id] : state.selectedIds.includes(id)
        ? state.selectedIds.filter((selected) => selected !== id)
        : [...state.selectedIds, id]
      const directionEdit = distanceEdit && selectedIds.length > 0
        ? { ...distanceEdit, direction: null }
        : planeEdit && selectedIds.length === 1 ? { ...planeEdit, ...idlePlaneInputs } : null
      return { ...state, selectedIds, inspectedConstraintId: null, preview: null, directionEdit, blockerIds: [], error: null }
    }
    case 'openDirectionEdit': {
      const { mode } = action
      const directionEdit = mode === 'moveByDistance' || mode === 'resizeByDistance'
        ? { type: mode, direction: null } : { type: mode, ...idlePlaneInputs }
      return { ...state, directionEdit, blockerIds: [], error: null }
    }
    case 'closeDirectionEdit':
      return distanceEdit ? { ...state, directionEdit: null, blockerIds: [], error: null }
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
        : state.project.objects.length < 2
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
      return { ...state, selectedIds: action.boxId ? [action.boxId] : state.selectedIds,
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
      return { ...next, project, selectedIds: [copy.id], inspectedConstraintId: null, nextBoxNumber, nextConstraintNumber }
    }
    case 'clearBlockers':
      return state.blockerIds.length ? { ...state, blockerIds: [] } : state
    case 'add': {
      const { ids: [id], next } = allocateIds('box', state.nextBoxNumber, 1, state.initialProject.objects, state.project.objects)
      return {
        ...edit(state, { type: 'commit', command: { type: 'addBox', id, name: `Box ${next - 1}` } }, collisions),
        nextBoxNumber: next,
      }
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
      const editingGeometry = moving || command.type === 'resizeObject' ||
        command.type === 'resizeGroup' || command.type === 'rotateObject'
      const directionEdit = command.type === planeEdit?.type ? planeEdit
        : editingGeometry ? distanceEdit : null
      if (!result.ok) return { ...state, preview: null, directionEdit, blockerIds: result.blockerIds ?? [], error: result.error }

      let selectedIds = state.selectedIds
      let inspectedConstraintId = state.inspectedConstraintId
      if (command.type === 'addBox') selectedIds = [command.id]
      if (command.type === 'removeObject') selectedIds = selectedIds.filter((id) => id !== command.id)
      if (command.type === 'removeObjects') selectedIds = selectedIds.filter((id) => !command.ids.includes(id))
      if (command.type === 'pasteBoxes') selectedIds = command.boxIds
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
        ...state, project: result.project, selectedIds, inspectedConstraintId, draft: null, preview: null,
        directionEdit: action.type === 'applyDistance' && distanceEdit
          ? { ...distanceEdit, direction: null } : directionEdit,
        blockerIds: result.blockerIds ?? [],
        error: moveBlocker ? `Collision with ${moveBlocker.name} limits the move.` : result.notice ?? null,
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
    clipboard: null,
    history: { past: [], future: [] },
    preview: null,
    blockerIds: [],
    error: null,
    nextBoxNumber: 1,
    nextConstraintNumber: 1,
    draft: null,
    inspectedConstraintId: null,
    directionEdit: null,
  })
  const [dragging, setDragging] = useState(false)
  const { selectedIds, draft, directionEdit } = state
  const planeEdit = directionEdit && 'input' in directionEdit ? directionEdit : null
  const distanceEdit = directionEdit && 'direction' in directionEdit ? directionEdit : null
  const draftCommand = useMemo(() => constraintCommand(draft), [draft])
  const constraintPreview = useMemo(() => draftCommand && applyProjectCommand(state.project, draftCommand, collisions),
    [draftCommand, state.project, collisions])
  const gestureProject = state.preview?.project ?? state.project
  const boxes = (constraintPreview?.ok ? constraintPreview.project : gestureProject).objects
  const blockerIds = constraintPreview?.blockerIds ?? state.blockerIds
  const overlappingIds = useMemo(() => collisions.overlappingIds(boxes), [boxes, collisions])
  const displayedSelection = state.preview?.copy ? [state.preview.copy.id] : selectedIds
  const selectedBoxes = boxes.filter((box) => displayedSelection.includes(box.id))
  const selectedBox = selectedBoxes.length === 1 ? selectedBoxes[0] : undefined
  const planeDirection = planeEdit?.[planeEdit.input]
  const planeMode = planeEdit?.type
  const planePreview = useMemo(() => selectedBox && planeDirection && planeMode
    ? findPlaneTarget(state.project, { type: planeMode, id: selectedBox.id, direction: planeDirection })
    : undefined, [state.project, selectedBox, planeDirection, planeMode])
  const groupFrame = selectedBoxes.length > 1 ? selectionFrame(selectedBoxes) : undefined
  const lockedAxes = selectedBox ? axes.filter((axis) => fixedDimension(gestureProject, selectedBox.id, axis)) : []
  const objectCount = boxes.length
  const commit = (command: ProjectCommand) => dispatch({ type: 'commit', command })
  const preview = useCallback((command: ProjectCommand | null, copying?: boolean) => dispatch({ type: 'preview', command, copying }), [])
  const commitPreview = useCallback(() => dispatch({ type: 'commitPreview' }), [])
  const clearBlockers = useCallback(() => dispatch({ type: 'clearBlockers' }), [])
  const closeDirectionEdit = useCallback(() => dispatch({ type: 'closeDirectionEdit' }), [])
  const pickEdge = useCallback((edge: EdgeReference) => dispatch({ type: 'pickEdge', edge }), [])
  const cancelConstraint = () => dispatch({ type: 'cancelConstraint' })
  const constraints = state.project.constraints ?? noConstraints
  const links = selectedBox ? (gestureProject.constraints ?? noConstraints)
    .filter((constraint) => constraintIncludes(constraint, selectedBox.id)) : []
  const inspected = links.find(({ id }) => id === state.inspectedConstraintId)
  const highlighted = draft ?? inspected
  const offsetMarker = draft?.kind === 'parallelFaces' && constraintPreview?.ok ? Number(draft.offset) * draft.side
    : !draft && inspected?.kind === 'parallelFaces' ? inspected.offset * inspected.side : undefined
  const pickingRole = draft?.kind === 'parallelFaces' && !draft.editing && (!draft.reference || !constraintPreview?.ok)
    ? draft.moving ? 'reference' : 'moving' : undefined
  const draftEdge = draft?.kind === 'fixedDimension' ? draft.edge : undefined
  const existingLock = draftEdge && fixedDimension(state.project, draftEdge.boxId, draftEdge.axis)
  const editActionEnabled: Record<EditAction, boolean> = {
    undo: state.history.past.length > 0,
    redo: state.history.future.length > 0,
    copy: selectedIds.length > 0,
    cut: selectedIds.length > 0,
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
        <span className="brand-mark" aria-hidden="true"><span /></span>
        <h1>Kitchen Builder</h1>
      </header>

      <main className="workspace">
        <aside className="panel project-panel" aria-labelledby="project-title">
          <h2 className="panel-heading" id="project-title">Project tree</h2>
          <div className="object-actions tree-actions">
            <button type="button" disabled={!!draft || dragging} onClick={() => dispatch({ type: 'add' })}>Add box</button>
            <button
              type="button"
              disabled={!selectedBox || !!draft || dragging}
              onClick={() => selectedBox && commit({ type: 'removeObject', id: selectedBox.id })}
            >
              Delete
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
          <div className="project-name"><span className="folder-icon" aria-hidden="true" />{state.project.name}</div>
          <ul className="project-objects">
            {boxes.map((box) => (
              <li key={box.id}>
                <button
                  type="button"
                  aria-pressed={displayedSelection.includes(box.id)}
                  data-blocking={blockerIds.includes(box.id)}
                  data-overlapping={overlappingIds.has(box.id)}
                  disabled={!!draft || dragging}
                  onClick={(event) => dispatch({ type: 'select', id: box.id, toggle: event.ctrlKey || event.metaKey })}
                >
                  <span className="box-icon" aria-hidden="true" />
                  {box.name}
                  {overlappingIds.has(box.id) && <span className="collision-label">Overlap</span>}
                  {blockerIds.includes(box.id) && <span className="collision-label">Blocking</span>}
                </button>
              </li>
            ))}
          </ul>
          <p className="project-count">{objectCount} {objectCount === 1 ? 'object' : 'objects'}</p>
        </aside>

        <Viewport
          boxes={boxes}
          selectedBox={selectedBox}
          selectedIds={selectedIds}
          groupFrame={groupFrame}
          lockedAxes={lockedAxes}
          blockerIds={blockerIds}
          overlappingIds={overlappingIds}
          dragging={dragging}
          setDragging={setDragging}
          onSelect={(id, toggle) => { if (!dragging) dispatch({ type: 'select', id, toggle }) }}
          onPreview={preview}
          onCommitPreview={commitPreview}
          onClearBlockers={clearBlockers}
          onOpenDirectionEdit={(mode) => dispatch({ type: 'openDirectionEdit', mode })}
          onCloseDirectionEdit={closeDirectionEdit}
          planeEdit={planeMode && selectedBox ? {
            type: planeMode,
            preview: planePreview,
            onPreview: (input, direction) => dispatch({ type: 'previewPlaneDirection', input, direction }),
            onApply: (direction) => commit({ type: planeMode, id: selectedBox.id, direction }),
          } : undefined}
          distanceEdit={distanceEdit ? {
            ...distanceEdit,
            onPick: (direction) => dispatch({ type: 'pickDistanceDirection', direction }),
          } : undefined}
          addingConstraint={!!draft}
          onAddConstraint={() => dispatch({ type: 'startConstraint' })}
          constraints={constraints.filter((constraint) => constraint.kind === 'parallelFaces')}
          inspectedConstraintId={state.inspectedConstraintId}
          onInspectConstraint={(id, boxId) => dispatch({ type: 'inspectConstraint', id, boxId })}
          faceHighlights={highlighted?.kind === 'parallelFaces' ? highlighted : undefined}
          edgeHighlight={highlighted?.kind === 'fixedDimension' ? highlighted.edge : undefined}
          onPickEdge={draft?.kind === 'fixedDimension' ? pickEdge : undefined}
          offsetMarker={offsetMarker}
          faceSelection={pickingRole ? {
            role: pickingRole,
            onPick: (face) => dispatch({ type: 'pickFace', face }),
          } : undefined}
        />
        <Inspector
          box={selectedBox}
          lockedAxes={lockedAxes}
          group={groupFrame && { ids: selectedIds, frame: groupFrame }}
          error={distanceEdit ? null : state.error}
          onCommand={commit}
          tool={distanceEdit && <DistanceForm
            key={`${distanceEdit.type}/${distanceEdit.direction ? directionLabel(distanceEdit.direction) : ''}`}
            {...distanceEdit}
            error={state.error}
            onApply={(value) => dispatch({ type: 'applyDistance', value })}
            onCancel={() => dispatch({ type: 'pickDistanceDirection', direction: null })}
          />}
          form={draft && <ConstraintForm
            draft={draft}
            boxes={boxes}
            previousBoxes={state.project.objects}
            existingLock={existingLock}
            error={constraintPreview && !constraintPreview.ok ? constraintPreview.error : state.error ?? undefined}
            canApply={constraintPreview?.ok === true}
            onKind={(kind) => dispatch({ type: 'constraintKind', kind })}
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
