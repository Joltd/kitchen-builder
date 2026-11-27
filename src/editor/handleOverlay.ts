import { Vector2 } from 'three'
import type { Vector3 } from 'three'

export function viewportPoint(point: Vector3, width: number, height: number) {
  return new Vector2((point.x + 1) * width / 2, (1 - point.y) * height / 2)
}

export function placeHandle(button: HTMLButtonElement, position: Vector2, axisOrigin: Vector2) {
  const marker = button.parentElement!
  const axis = axisOrigin.clone().sub(position)
  marker.style.left = `${position.x}px`
  marker.style.top = `${position.y}px`
  marker.style.setProperty('--axis-length', `${axis.length()}px`)
  marker.style.setProperty('--axis-angle', `${Math.atan2(axis.y, axis.x)}rad`)
}
