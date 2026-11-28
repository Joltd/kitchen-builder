import {
  Edges,
  Grid,
  OrbitControls,
  OrthographicCamera,
  PerspectiveCamera,
} from '@react-three/drei'
import { Canvas, useThree } from '@react-three/fiber'
import type { ThreeEvent } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import { DoubleSide, MOUSE, TOUCH } from 'three'
import type { Mesh } from 'three'
import type { measurePlanes } from '../application/planeMeasurement'
import type { findPlaneTarget, PlaneEdit } from '../application/planeTarget'
import type { ProjectCommand } from '../application/projectCommands'
import { projectDimensions } from '../domain/project'
import type { Axis, Box, BoxFace, EdgeReference, FaceReference, ParallelFaces, selectionFrame } from '../domain/project'
import { BoxEdgePicker, EdgeHighlight } from './BoxEdgePicker'
import { axisColors, BoxHandles } from './BoxHandles'
import type { EditMode } from './BoxHandles'
import { ConstraintMarkers } from './ConstraintMarkers'
import { boxFaceFromSceneNormal, ConstraintOverlay } from './ConstraintOverlay'
import type { FaceHighlights, FaceRole } from './ConstraintOverlay'
import { DirectionHandles } from './DirectionHandles'
import type { MarkerInput } from './DirectionHandles'
import { PlaneOverlay } from './PlaneOverlay'
import { PlaneMeasurementOverlay } from './PlaneRuler'
import { RotationHandles } from './RotationHandles'
import { boxRotation, millimetersPerMeter, toScenePosition } from './sceneCoordinates'

const views = ['Perspective', 'Front', 'Top', 'Side'] as const
type View = (typeof views)[number]
type SceneVector = [number, number, number]

const cameraTarget: SceneVector = [0.72, 0.36, -0.5]
const cameraPositions: Record<View, SceneVector> = {
  Perspective: [3.7, 2.45, 3.25],
  Front: [0.72, 0.36, 5],
  Top: [0.72, 5, -0.5],
  Side: [5, 0.36, -0.5],
}
const sceneUp: SceneVector = [0, 1, 0]
const topViewUp: SceneVector = [0, 0, -1]
const orthoMouse = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }
const orthoTouch = { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_PAN }
const elevationGrids = {
  Front: { position: [0, 0, -1], rotation: [Math.PI / 2, 0, 0] },
  Side: { position: [0, 0, 0], rotation: [0, 0, -Math.PI / 2] },
} satisfies Record<'Front' | 'Side', { position: SceneVector; rotation: SceneVector }>
const formatDistance = new Intl.NumberFormat('en', { maximumFractionDigits: 3, useGrouping: false })
const planeLabels = { moveToPlane: 'Move to Plane', resizeToPlane: 'Resize to Plane' }
export const distanceLabels = { moveByDistance: 'Move by Distance', resizeByDistance: 'Resize by Distance' }
export type DistanceEdit = keyof typeof distanceLabels
export type DirectionMode = PlaneEdit | DistanceEdit | 'Rotate' | 'Ruler'
const editModes = ['Move', 'moveByDistance', 'moveToPlane', 'Resize', 'resizeByDistance', 'resizeToPlane', 'Rotate', 'Ruler'] as const
const directionControls = {
  moveByDistance: 'distance-directions', resizeByDistance: 'distance-directions',
  moveToPlane: 'plane-directions', resizeToPlane: 'plane-directions', Rotate: 'rotation-directions', Ruler: 'plane-ruler',
} satisfies Record<DirectionMode, string>
const directionLabels = { ...planeLabels, ...distanceLabels, Rotate: 'Rotate', Ruler: 'Ruler' }

function ViewCamera({ view }: { view: View }) {
  const { width, height } = useThree((state) => state.size)
  const aspect = Math.max(width, 1) / Math.max(height, 1)
  const position = cameraPositions[view]

  if (view === 'Perspective') {
    // Keep the narrower dimension framed when the viewport becomes portrait.
    const halfAngle = Math.PI * 37 / 360
    const fov = Math.atan(Math.tan(halfAngle) / Math.min(aspect, 1)) * 360 / Math.PI
    return <PerspectiveCamera makeDefault position={position} fov={fov} near={0.05} far={80} />
  }

  const halfWidth = 1.45 * Math.max(aspect, 1)
  const halfHeight = 1.45 / Math.min(aspect, 1)

  return (
    <OrthographicCamera
      makeDefault
      manual
      position={position}
      up={view === 'Top' ? topViewUp : sceneUp}
      left={-halfWidth}
      right={halfWidth}
      top={halfHeight}
      bottom={-halfHeight}
      near={0.05}
      far={80}
    />
  )
}

function ProjectAxes() {
  return (
    <>
      <mesh position={[1.2, 0.004, 0]}>
        <boxGeometry args={[2.4, 0.004, 0.009]} />
        <meshBasicMaterial color={axisColors[0]} />
      </mesh>
      <mesh position={[0, 0.004, -1.2]}>
        <boxGeometry args={[0.009, 0.004, 2.4]} />
        <meshBasicMaterial color={axisColors[1]} />
      </mesh>
      <mesh position={[0, 1, 0]}>
        <boxGeometry args={[0.009, 2, 0.009]} />
        <meshBasicMaterial color={axisColors[2]} />
      </mesh>
    </>
  )
}

interface ViewportProps {
  boxes: readonly Box[]
  selectedBox: Box | undefined
  selectedIds: readonly string[]
  group?: { frame: NonNullable<ReturnType<typeof selectionFrame>>; ids: readonly string[] }
  lockedAxes: readonly Axis[]
  blockerIds: readonly string[]
  overlappingIds: ReadonlySet<string>
  outsideIds: ReadonlySet<string>
  dragging: boolean
  setDragging: (dragging: boolean) => void
  onSelect: (id: string | null, toggle?: boolean) => void
  onPreview: (command: ProjectCommand | null, copying?: boolean) => void
  onCommitPreview: () => void
  onClearBlockers: () => void
  onOpenDirectionEdit: (mode: DirectionMode) => void
  onCloseDirectionEdit: () => void
  planeEdit?: {
    type: PlaneEdit
    preview?: ReturnType<typeof findPlaneTarget>
    onPreview: (input: MarkerInput, direction: BoxFace | null) => void
    onApply: (direction: BoxFace) => void
  }
  distanceEdit?: {
    type: DistanceEdit
    direction: BoxFace | null
    onPick: (direction: BoxFace) => void
  }
  onRotate?: (direction: BoxFace) => void
  ruler?: { measurement?: ReturnType<typeof measurePlanes> }
  addingConstraint: boolean
  onAddConstraint: () => void
  constraints: readonly ParallelFaces[]
  inspectedConstraintId: string | null
  onInspectConstraint: (id: string, boxId: string) => void
  faceHighlights?: FaceHighlights
  edgeHighlight?: EdgeReference
  onPickEdge?: (edge: EdgeReference) => void
  offsetMarker?: number
  faceSelection?: {
    role: FaceRole
    excludeBoxId?: string
    spaceOnly?: boolean
    canHighlight?: (box: Box, face: FaceReference) => boolean
    onPick: (face: FaceReference) => void
  }
}

export function Viewport({
  boxes, selectedBox, selectedIds, group, lockedAxes, blockerIds, overlappingIds, outsideIds, dragging, setDragging,
  onSelect, onPreview, onCommitPreview, onClearBlockers,
  onOpenDirectionEdit, onCloseDirectionEdit, planeEdit, distanceEdit, onRotate, ruler,
  addingConstraint, onAddConstraint, constraints, inspectedConstraintId, onInspectConstraint,
  faceHighlights, edgeHighlight, onPickEdge, offsetMarker, faceSelection,
}: ViewportProps) {
  const [view, setView] = useState<View>('Perspective')
  const [mode, setMode] = useState<EditMode>('Move')
  const [hover, setHover] = useState<FaceReference | null>(null)
  const handleLayer = useRef<HTMLDivElement>(null!)
  const directionTriggers = useRef<Partial<Record<DirectionMode, HTMLButtonElement | null>>>({})
  const boxMeshes = useRef(new Map<string, Mesh>())
  const perspective = view === 'Perspective'
  const planeMode = planeEdit?.type
  const distanceMode = distanceEdit?.type
  const directionMode = planeMode ?? distanceMode ?? (onRotate ? 'Rotate' : ruler ? 'Ruler' : undefined)
  const groupFrame = group?.frame
  const showGroupFrame = groupFrame && !addingConstraint && !ruler
  const worldGeometry = selectedBox && { center: selectedBox.center, dimensions: projectDimensions(selectedBox) }
  const worldFrame = worldGeometry ?? groupFrame
  const distanceGeometry = (distanceMode === 'resizeByDistance' ? selectedBox : worldGeometry) ?? groupFrame
  const planeTool = planeMode === 'resizeToPlane' ? 'Resize' : 'Move'
  const planePreview = planeEdit?.preview
  const planePlan = planePreview && 'target' in planePreview ? planePreview : undefined
  const planeTarget = planePlan?.target
  const planeSourceId = planeTarget?.face?.boxId
  const planeSource = planeSourceId === undefined ? undefined : boxes.find(({ id }) => id === planeSourceId)
  const planeLabel = planeTarget?.face ? planeSource?.name : planeTarget && `${'XYZ'[planeTarget.axis]} = 0`
  const planeStatus = planeTarget && planeLabel !== undefined
    ? `${planeTool === 'Resize' ? '+' : ''}${formatDistance.format(Math.abs(planeTarget.delta))} mm · ${planeLabel}`
    : planePreview && 'error' in planePreview ? planePreview.error : ''

  useEffect(() => {
    if (!directionMode) return
    const trigger = directionTriggers.current[directionMode]
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setHover(null)
      onCloseDirectionEdit()
      trigger?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [directionMode, onCloseDirectionEdit])

  return (
    <section className="viewport" aria-labelledby="viewport-title">
      <header className="viewport-header">
        <h2 id="viewport-title">Viewport</h2>
        <div className="view-switcher" role="group" aria-label="Editing mode">
          {editModes.map((option) => option !== 'Move' && option !== 'Resize' ? (
            <button
              key={option}
              ref={(button) => { directionTriggers.current[option] = button }}
              type="button"
              disabled={(option === 'Ruler' ? !boxes.length : !worldFrame) || dragging || addingConstraint}
              aria-pressed={directionMode === option}
              aria-controls={directionMode === option ? directionControls[option] : undefined}
              onClick={() => {
                setHover(null)
                if (directionMode === option) onCloseDirectionEdit()
                else onOpenDirectionEdit(option)
              }}
            >
              {directionLabels[option]}
            </button>
          ) : (
            <button
              key={option}
              type="button"
              disabled={!worldFrame || dragging || addingConstraint}
              aria-pressed={!addingConstraint && !directionMode && option === mode}
              onClick={() => {
                if (directionMode) onCloseDirectionEdit()
                setMode(option)
              }}
            >
              {option}
            </button>
          ))}
          <button
            type="button"
            disabled={!boxes.length || dragging || addingConstraint}
            aria-pressed={addingConstraint}
            onClick={onAddConstraint}
          >
            Add Constraint
          </button>
        </div>
        <div className="view-switcher" role="group" aria-label="Camera view">
          {views.map((option) => (
            <button key={option} type="button" disabled={dragging} aria-pressed={option === view} onClick={() => setView(option)}>
              {option}
            </button>
          ))}
        </div>
      </header>

      <div className="scene" data-picking-constraint={!!(faceSelection || onPickEdge)}>
        <Canvas
          aria-label="3D project scene"
          style={{ position: 'absolute', inset: 0 }}
          dpr={[1, 2]}
          frameloop="demand"
          shadows
          onPointerMissed={(event) => {
            if (!addingConstraint && !ruler && !event.ctrlKey && !event.metaKey) onSelect(null)
          }}
          fallback={<p className="scene-fallback">WebGL is required to display the 3D scene.</p>}
        >
          <color attach="background" args={['#182029']} />
          <ViewCamera key={`camera-${view}`} view={view} />
          <OrbitControls
            key={`controls-${view}`}
            target={cameraTarget}
            enabled={!dragging}
            enableRotate={perspective}
            mouseButtons={perspective ? undefined : orthoMouse}
            touches={perspective ? undefined : orthoTouch}
            minDistance={0.8}
            maxDistance={25}
            minZoom={0.15}
            maxZoom={16}
            dampingFactor={0.15}
            maxPolarAngle={perspective ? (5 * Math.PI) / 6 : Math.PI / 2}
          />
          <ambientLight intensity={1.35} />
          <directionalLight position={[-3, 5, 3]} intensity={2} castShadow shadow-bias={-0.0003} />
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.005, 0]} receiveShadow>
            <planeGeometry args={[80, 80]} />
            <shadowMaterial transparent opacity={0.25} />
          </mesh>
          <Grid
            {...(view === 'Front' || view === 'Side' ? elevationGrids[view] : {})}
            args={[10, 10]}
            infiniteGrid
            cellSize={0.1}
            cellThickness={0.55}
            cellColor="#354352"
            sectionSize={0.5}
            sectionThickness={1.05}
            sectionColor="#647180"
            fadeDistance={16}
            fadeStrength={1.4}
          />
          <ProjectAxes />
          {boxes.map((box) => {
            const space = box.kind === 'spaceBox'
            const pickFace = faceSelection && faceSelection.excludeBoxId !== box.id && (!faceSelection.spaceOnly || space)
              ? faceSelection : undefined
            const [width, depth, height] = box.dimensions
            const selected = selectedBox ? selectedBox.id === box.id : selectedIds.includes(box.id)
            const overlapping = overlappingIds.has(box.id)
            const outside = outsideIds.has(box.id)
            const blocking = blockerIds.includes(box.id)
            const color = overlapping ? '#c94746' : outside ? '#8455a7' : blocking ? '#e5b24a' : selected ? '#e87937' : '#9a7259'
            const edgeColor = overlapping ? '#ffb2b0' : outside ? '#e0b7ff' : blocking ? '#ffe49a' : selected ? '#ffe0a6' : '#ceaa8b'
            const size: [number, number, number] = [width / millimetersPerMeter, height / millimetersPerMeter, depth / millimetersPerMeter]

            function faceAtPointer(event: ThreeEvent<MouseEvent>) {
              if (!event.face) return
              // An invisible Space face can be closer to the camera than visible furniture.
              if (space && event.intersections.some(({ object }) => object.userData.furnitureFacePickable)) return
              return { ...boxFaceFromSceneNormal(event.face.normal), boxId: box.id }
            }

            return (
              <mesh
                key={box.id}
                ref={space ? undefined : (mesh) => {
                  if (mesh) boxMeshes.current.set(box.id, mesh)
                  else boxMeshes.current.delete(box.id)
                }}
                position={toScenePosition(box.center)}
                quaternion={boxRotation(box)}
                castShadow={!space}
                userData={{ furnitureFacePickable: !space && !!pickFace }}
                onPointerMove={pickFace ? (event) => {
                  const face = faceAtPointer(event)
                  if (!face) return
                  event.stopPropagation()
                  if (pickFace.canHighlight && !pickFace.canHighlight(box, face)) {
                    setHover(null)
                    return
                  }
                  setHover((prior) => prior?.boxId === box.id && prior.axis === face.axis && prior.side === face.side
                    ? prior : face)
                } : undefined}
                onPointerOut={pickFace ? () => setHover((prior) => prior?.boxId === box.id ? null : prior) : undefined}
                onClick={pickFace ? (event) => {
                  const face = faceAtPointer(event)
                  if (!face || event.delta > 2) return
                  event.stopPropagation()
                  setHover(null)
                  pickFace.onPick(face)
                } : !space && !addingConstraint && !ruler ? (event) => {
                  if (event.delta > 2) return
                  event.stopPropagation()
                  onSelect(box.id, event.ctrlKey || event.metaKey)
                } : undefined}
              >
                <boxGeometry args={size} />
                {space ? <>
                  <meshBasicMaterial visible={false} side={DoubleSide} />
                  <Edges
                    color={selected ? '#aaf3ff' : '#53c8d9'}
                    lineWidth={selected ? 2.75 : 1.75}
                    transparent
                    opacity={selected ? 1 : 0.85}
                    toneMapped={false}
                    renderOrder={1}
                    depthWrite={false}
                    polygonOffset
                    polygonOffsetFactor={-1}
                    polygonOffsetUnits={-1}
                  />
                </> : <>
                  <meshStandardMaterial color={color} roughness={0.82} />
                  <Edges color={edgeColor} />
                </>}
              </mesh>
            )
          })}
          {showGroupFrame && (
            <mesh position={toScenePosition(groupFrame.center)}>
              <boxGeometry args={[
                groupFrame.dimensions[0] / millimetersPerMeter, groupFrame.dimensions[2] / millimetersPerMeter,
                groupFrame.dimensions[1] / millimetersPerMeter,
              ]} />
              <meshBasicMaterial visible={false} />
              <Edges color="#ffe0a6" lineWidth={2} transparent opacity={0.85} depthTest={false} />
            </mesh>
          )}
          <ConstraintOverlay
            boxes={boxes}
            highlights={directionMode && !ruler ? undefined : faceHighlights}
            hover={faceSelection && hover ? { face: hover, role: faceSelection.role } : null}
            signedOffset={ruler ? undefined : offsetMarker}
            depthTest={!ruler}
          />
          {ruler?.measurement && <PlaneMeasurementOverlay measurement={ruler.measurement} />}
          {planePlan && (
            <PlaneOverlay bounds={planePlan.frame} source={planeSource} target={planePlan.target} />
          )}
          {planeEdit && worldFrame && (
            <DirectionHandles
              key={`${planeEdit.type}/${JSON.stringify(group?.ids ?? selectedIds)}`}
              geometry={worldFrame}
              portal={handleLayer}
              tool={`${planeTool} to plane`}
              groupId={directionControls[planeEdit.type]}
              status={planeStatus}
              onPreview={planeEdit.onPreview}
              onApply={planeEdit.onApply}
            />
          )}
          {distanceEdit && distanceGeometry && (
            <DirectionHandles
              key={`${distanceEdit.type}/${JSON.stringify(selectedIds)}`}
              geometry={distanceGeometry}
              portal={handleLayer}
              tool={distanceLabels[distanceEdit.type]}
              groupId={directionControls[distanceEdit.type]}
              selected={distanceEdit.direction}
              lockedAxes={distanceEdit.type === 'resizeByDistance' && selectedBox ? lockedAxes : undefined}
              onApply={distanceEdit.onPick}
            />
          )}
          {onRotate && worldFrame && (
            <RotationHandles
              key={JSON.stringify(selectedIds)}
              frame={worldFrame}
              onApply={onRotate}
              portal={handleLayer}
              groupId={directionControls.Rotate}
            />
          )}
          {!directionMode && edgeHighlight && <EdgeHighlight boxes={boxes} edge={edgeHighlight} />}
          {onPickEdge && <BoxEdgePicker boxes={boxes} boxMeshes={boxMeshes} selected={edgeHighlight} onPick={onPickEdge} />}
          {!addingConstraint && !directionMode && constraints.length > 0 && (
            <ConstraintMarkers
              boxes={boxes}
              constraints={constraints}
              boxMeshes={boxMeshes}
              portal={handleLayer}
              inspectedId={inspectedConstraintId}
              dragging={dragging}
              onInspect={onInspectConstraint}
            />
          )}
          {!addingConstraint && !directionMode && (selectedBox || groupFrame) && (
            <BoxHandles
              key={JSON.stringify(group?.ids ?? selectedIds)}
              target={selectedBox ? { box: selectedBox, lockedAxes } : group!}
              mode={mode}
              portal={handleLayer}
              setDragging={setDragging}
              onPreview={onPreview}
              onCommitPreview={onCommitPreview}
              onClearBlockers={onClearBlockers}
            />
          )}
        </Canvas>

        <div className="handle-layer" ref={handleLayer} />
        <div className="axis-legend" aria-label="Project axes">
          {['X Width', 'Y Depth', 'Z Height'].map((axis, index) => (
            <span key={axis} style={{ color: axisColors[index] }}>{axis}</span>
          ))}
        </div>
      </div>

      <div className="viewport-footer">
        <div className="navigation-hints">
          {perspective ? <span><kbd>Drag</kbd> Orbit</span> : <span><kbd>Drag</kbd> Pan</span>}
          {perspective && <span><kbd>Right drag</kbd> Pan</span>}
          <span><kbd>Scroll</kbd> Zoom</span>
          {addingConstraint && <span><kbd>Esc</kbd> Cancel constraint</span>}
          {planeMode && <span><kbd>Click a marker</kbd> {planeTool} to plane</span>}
          {distanceMode && <span><kbd>Click a marker</kbd> Enter distance</span>}
          {onRotate && <span><kbd>Click a marker</kbd> Turn 90°</span>}
          {directionMode && <span><kbd>Esc</kbd> Exit mode</span>}
          {!addingConstraint && !directionMode && selectedBox && <span><kbd>Drag a handle</kbd> {mode === 'Move' ? 'Move box' : 'Resize box'}</span>}
          {!directionMode && showGroupFrame && <span><kbd>Drag a handle</kbd> {mode === 'Move' ? 'Move selection' : 'Resize selection'}</span>}
          {!addingConstraint && !directionMode && (selectedBox || groupFrame) && mode === 'Move' && <>
            {selectedBox && <span><kbd>Ctrl</kbd> / <kbd>Cmd</kbd> + drag to copy</span>}
            <span><kbd>Shift</kbd> Force movement</span>
          </>}
        </div>
        <span className="grid-label">Grid · 100 mm</span>
      </div>
    </section>
  )
}
