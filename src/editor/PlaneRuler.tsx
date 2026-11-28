import { Html, Line } from '@react-three/drei'
import { measurePlanes } from '../application/planeMeasurement'
import { axes } from '../domain/project'
import type { Box, FaceReference } from '../domain/project'
import { toScenePosition } from './sceneCoordinates'

type PlaneMeasurement = NonNullable<ReturnType<typeof measurePlanes>>
const formatDistance = new Intl.NumberFormat('en', { maximumFractionDigits: 3, useGrouping: false })

function FaceSelect({ label, boxes, value, parallelTo, disabled, onPick }: {
  label: string
  boxes: readonly Box[]
  value?: FaceReference
  parallelTo?: FaceReference
  disabled?: boolean
  onPick: (face: FaceReference) => void
}) {
  const first = boxes.find(({ id }) => id === parallelTo?.boxId)
  const options = boxes.flatMap((box) => axes.flatMap((axis) => ([-1, 1] as const).flatMap((side) => {
    const face = { boxId: box.id, axis, side }
    return !first || !parallelTo || measurePlanes(first, parallelTo, box, face)
      ? [{ face, label: `${box.name} · ${'XYZ'[axis]}${side === 1 ? '+' : '−'}` }]
      : []
  })))
  const index = options.findIndex(({ face }) => value?.boxId === face.boxId && value.axis === face.axis && value.side === face.side)

  return (
    <label className="measurement">
      <span>{label}</span>
      <select value={index < 0 ? '' : index} disabled={disabled}
        onChange={(event) => onPick(options[Number(event.target.value)].face)}>
        <option value="" disabled>Choose a face</option>
        {options.map(({ label }, index) => <option key={index} value={index}>{label}</option>)}
      </select>
    </label>
  )
}

export function PlaneRuler({ boxes, first, second, measurement, error, onPick, onReset }: {
  boxes: readonly Box[]
  first?: FaceReference
  second?: FaceReference
  measurement?: PlaneMeasurement
  error?: string
  onPick: (slot: 'first' | 'second', face: FaceReference) => void
  onReset: () => void
}) {
  return (
    <section className="distance-tool" id="plane-ruler" aria-labelledby="plane-ruler-title">
      <h3 id="plane-ruler-title">Ruler</h3>
      {!measurement && <p className="constraint-instruction" role="status">
        {error ?? (first ? 'Select a second face parallel to the first.' : 'Select the first face.')}
      </p>}
      <FaceSelect label="First face" boxes={boxes} value={first} onPick={(face) => onPick('first', face)} />
      <FaceSelect label="Second face" boxes={boxes} value={second} parallelTo={first} disabled={!first}
        onPick={(face) => onPick('second', face)} />
      {measurement && <output className="constraint-instruction">Distance · {formatDistance.format(measurement.distance)} mm</output>}
      {first && <div className="object-actions"><button type="button" onClick={onReset}>Clear faces</button></div>}
    </section>
  )
}

export function PlaneMeasurementOverlay({ measurement }: { measurement: PlaneMeasurement }) {
  const start = toScenePosition(measurement.start)
  const end = toScenePosition(measurement.end)
  const reference = toScenePosition(measurement.reference)

  return (
    <>
      {measurement.distance > 0 && <Line points={[start, end]} color="#fff4dd" lineWidth={2.5}
        depthTest={false} depthWrite={false} renderOrder={4} />}
      {!end.equals(reference) && <Line points={[end, reference]} color="#94b0ff" lineWidth={1.5}
        dashed dashSize={0.05} gapSize={0.03} depthTest={false} depthWrite={false} renderOrder={4} />}
      <Html position={start.clone().lerp(end, 0.5)} center pointerEvents="none" style={{ pointerEvents: 'none' }}>
        <span className="offset-marker" aria-hidden="true">{formatDistance.format(measurement.distance)} mm</span>
      </Html>
    </>
  )
}
