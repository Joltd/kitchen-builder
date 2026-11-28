import type { ProjectCommand } from '../application/projectCommands'
import { axes, facePlane } from '../domain/project'
import type { Axis, Box, Constraint, EdgeReference, FaceReference, FixedDimension, ParallelFaces, Side } from '../domain/project'

interface ParallelDraft {
  kind: 'parallelFaces'
  id: string
  moving?: FaceReference
  reference?: FaceReference
  offset: string
  side: Side
  editing: boolean
}

export type ConstraintDraft = ParallelDraft | { kind: 'fixedDimension'; id: string; edge?: EdgeReference }
const dimensionNames = ['width', 'depth', 'height']
const millimeters = new Intl.NumberFormat('en', { maximumFractionDigits: 3 })

function localDimension(axis: Axis) {
  return `Local ${dimensionNames[axis]} (${'XYZ'[axis]})`
}

export function constraintCommand(draft: ConstraintDraft | null): ProjectCommand | null {
  if (draft?.kind === 'fixedDimension') {
    return draft.edge ? { type: 'addFixedDimension', id: draft.id, edge: draft.edge } : null
  }
  if (!draft?.moving || !draft.reference) return null
  const { id, moving, reference, side, editing } = draft
  const offset = draft.offset.trim() === '' ? NaN : Number(draft.offset)
  return editing
    ? { type: 'editConstraint', id, offset, side }
    : { type: 'addConstraint', constraint: { id, kind: 'parallelFaces', moving, reference, offset, side } }
}

function faceLabel(face: FaceReference | undefined, boxes: readonly Box[]) {
  if (!face) return 'No face selected'
  return `${boxes.find(({ id }) => id === face.boxId)?.name ?? face.boxId} · ${'XYZ'[face.axis]}${face.side === 1 ? '+' : '−'}`
}

function ConstraintFaces({ moving, reference, boxes }: {
  moving?: FaceReference
  reference?: FaceReference
  boxes: readonly Box[]
}) {
  return (
    <dl className="constraint-faces">
      <div>
        <dt><span className="face-swatch moving-face" />Moving face</dt>
        <dd>{faceLabel(moving, boxes)}</dd>
      </div>
      <div>
        <dt><span className="face-swatch reference-face" />Reference face</dt>
        <dd>{faceLabel(reference, boxes)}</dd>
      </div>
    </dl>
  )
}

function FixedDimensionDetails({ dimension, size, boxes }: {
  dimension: EdgeReference | FaceReference
  size: number
  boxes: readonly Box[]
}) {
  const { axis, boxId } = dimension
  const boxName = boxes.find(({ id }) => id === boxId)?.name ?? boxId
  const edge = 'sides' in dimension ? dimension : undefined
  const corners = edge && axes.filter((other) => other !== axis).map((other, index) =>
    `${'XYZ'[other]}${edge.sides[index] === 1 ? '+' : '−'}`).join(', ')
  return (
    <dl className="constraint-faces">
      <div>
        <dt>{edge ? <><span className="face-swatch moving-face" />Selected edge</> : 'Box'}</dt>
        <dd>{edge ? `${boxName} · ${'XYZ'[axis]} edge (${corners})` : boxName}</dd>
      </div>
      <div>
        <dt>{localDimension(axis)}</dt>
        <dd>{size} mm</dd>
      </div>
    </dl>
  )
}

export function ConstraintForm({
  draft, boxes, previousBoxes, existingLock, error, canApply, onKind, onPickFace, onOffset, onFlip, onApply, onCancel,
}: {
  draft: ConstraintDraft
  boxes: readonly Box[]
  previousBoxes: readonly Box[]
  existingLock?: FixedDimension
  error?: string
  canApply: boolean
  onKind: (kind: Constraint['kind']) => void
  onPickFace: (face: FaceReference) => void
  onOffset: (offset: string) => void
  onFlip: () => void
  onApply: () => void
  onCancel: () => void
}) {
  const parallel = draft.kind === 'parallelFaces' ? draft : undefined
  const movingBox = parallel?.moving && boxes.find(({ id }) => id === parallel.moving?.boxId)
  const movingAxis = movingBox && parallel?.moving ? facePlane(movingBox, parallel.moving).axis : undefined
  const visibleBoxes = boxes.filter(({ hidden }) => !hidden)
  const spaceFaces = parallel && !parallel.editing ? visibleBoxes.flatMap((box) =>
    box.kind === 'spaceBox' && box.id !== movingBox?.id ? axes.flatMap((axis) =>
      ([-1, 1] as const).map((side) => ({ boxId: box.id, axis, side }))
        .filter((face) => movingAxis === undefined || facePlane(box, face).axis === movingAxis)) : []) : []
  const edge = draft.kind === 'fixedDimension' ? draft.edge : undefined
  const box = edge && boxes.find(({ id }) => id === edge.boxId)
  const resized = parallel && canApply ? boxes.flatMap((box, index) => {
    const previous = previousBoxes[index]
    if (box === previous) return []
    return axes.filter((axis) => box.dimensions[axis] !== previous.dimensions[axis]).map((axis) => ({
      id: box.id, name: box.name, axis, before: previous.dimensions[axis], after: box.dimensions[axis],
    }))
  }) : []
  return (
    <form className="inspector-body constraint-form" onSubmit={(event) => {
      event.preventDefault()
      if (canApply) onApply()
    }}>
      {parallel?.editing ? <h3>Parallel Faces</h3> : (
        <label className="measurement">
          <span>Constraint type</span>
          <select value={draft.kind} onChange={(event) => {
            onKind(event.target.value === 'fixedDimension' ? 'fixedDimension' : 'parallelFaces')
          }}>
            <option value="parallelFaces" disabled={visibleBoxes.length < 2}>Parallel Faces</option>
            <option value="fixedDimension">Fixed Dimension</option>
          </select>
        </label>
      )}
      <p className="constraint-instruction" aria-live="polite">
        {parallel ? (!parallel.moving ? 'Select moving face' : !parallel.reference ? 'Select reference face' : null)
          : !edge ? 'Select edge' : existingLock ? 'Existing Fixed Dimension' : null}
      </p>
      {parallel && (
        <>
          <ConstraintFaces moving={parallel.moving} reference={parallel.reference} boxes={boxes} />
          {spaceFaces.length > 0 && (
            <label className="measurement">
              <span>{parallel.moving ? 'Space reference face' : 'Space moving face'}</span>
              <select value="" onChange={(event) => onPickFace(spaceFaces[Number(event.target.value)])}>
                <option value="" disabled>Choose a Space face</option>
                {spaceFaces.map((face, index) => (
                  <option key={index} value={index}>{faceLabel(face, boxes)}</option>
                ))}
              </select>
            </label>
          )}
          <label className="measurement">
            <span>Offset (mm)</span>
            <span className="measurement-input">
              <input type="number" step="any" min="0" required value={parallel.offset}
                disabled={!parallel.reference} onChange={(event) => onOffset(event.target.value)} />
            </span>
          </label>
        </>
      )}
      {resized.length > 0 && (
        <dl className="constraint-faces" aria-label="Preview dimensions">
          {resized.map(({ id, name, axis, before, after }) => (
            <div key={`${id}/${axis}`}>
              <dt>{name} · {localDimension(axis)}</dt>
              <dd>{millimeters.format(before)} → {millimeters.format(after)} mm</dd>
            </div>
          ))}
        </dl>
      )}
      {box && edge && <FixedDimensionDetails dimension={edge} size={existingLock?.size ?? box.dimensions[edge.axis]} boxes={boxes} />}
      {error && !existingLock && <p className="edit-error" role="alert">{error}</p>}
      <div className="object-actions">
        {parallel && (
          <button type="button" disabled={!parallel.reference || !(Number(parallel.offset) > 0)} onClick={onFlip}>Flip Side</button>
        )}
        <button className="constraint-primary" type="submit" disabled={!canApply}>Apply</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

export function ConstraintList({ box, boxes, links, selected, onSelect, onEdit, onRemove }: {
  box: Box
  boxes: readonly Box[]
  links: readonly Constraint[]
  selected: Constraint | undefined
  onSelect: (id: string) => void
  onEdit: (link: ParallelFaces) => void
  onRemove: (id: string) => void
}) {
  return (
    <section className="measurement-section">
      <h3>Constraints</h3>
      {links.length === 0 ? <p className="constraint-instruction">No constraints</p> : (
        <ul className="constraint-list">
          {links.map((link) => {
            return (
              <li key={link.id}>
                <button type="button" aria-pressed={link.id === selected?.id} onClick={() => onSelect(link.id)}>
                  {link.kind === 'fixedDimension' ? (
                    <>
                      <strong>Fixed Dimension · {link.size} mm</strong>
                      <span>{localDimension((link.edge ?? link.face).axis)}</span>
                    </>
                  ) : (
                    <>
                      <strong>Parallel Faces · {link.offset} mm</strong>
                      <span>{link.moving.boxId === box.id ? `${faceLabel(link.reference, boxes)} · Reference`
                        : `${faceLabel(link.moving, boxes)} · Moving`}</span>
                    </>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {selected && (
        <>
          {selected.kind === 'fixedDimension'
            ? <FixedDimensionDetails dimension={selected.edge ?? selected.face} size={selected.size} boxes={boxes} />
            : <ConstraintFaces moving={selected.moving} reference={selected.reference} boxes={boxes} />}
          <div className="object-actions">
            {selected.kind === 'parallelFaces' && <button type="button" onClick={() => onEdit(selected)}>Edit</button>}
            <button type="button" onClick={() => onRemove(selected.id)}>Remove</button>
          </div>
        </>
      )}
    </section>
  )
}
