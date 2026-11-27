import { contactTolerance } from './resizeCollisions'

// Each edge represents value[to] - value[from] <= limit + rate * scaleChange.
// Node 0 is the fixed origin for face displacements.
export interface DifferenceBound {
  from: number
  to: number
  limit: number
  rate?: number
}

export function fixedDifference(from: number, to: number, limit = 0, rate = 0): DifferenceBound[] {
  return [{ from, to, limit, rate }, { from: to, to: from, limit: -limit, rate: -rate }]
}

export function distances(count: number, bounds: readonly DifferenceBound[], reverse = false) {
  const values = Array<number>(count).fill(Infinity)
  values[0] = 0
  for (let pass = 1; pass < count; pass += 1) {
    let changed = false
    for (const bound of bounds) {
      const { from, to, limit } = bound
      const source = reverse ? to : from
      const destination = reverse ? from : to
      const candidate = values[source] + limit
      if (candidate >= values[destination]) continue
      values[destination] = candidate
      changed = true
    }
    if (!changed) break
  }
  return values
}

function findFeasible(count: number, bounds: readonly DifferenceBound[], scaleChange: number) {
  const values = Array<number>(count).fill(0)
  const previous = Array<DifferenceBound>(count)
  let updated = 0
  for (let pass = 0; pass < count; pass += 1) {
    updated = -1
    for (const bound of bounds) {
      const { from, to, limit, rate = 0 } = bound
      const candidate = values[from] + limit + rate * scaleChange
      if (candidate >= values[to] - contactTolerance / 16) continue
      values[to] = candidate
      previous[to] = bound
      updated = to
    }
    if (updated === -1) return { values: values.map((value) => value - values[0]) }
  }

  // Summing a negative cycle yields an inequality on the common scale.
  for (let step = 0; step < count; step += 1) updated = previous[updated].from
  const start = updated
  let limit = 0
  let rate = 0
  do {
    const edge = previous[updated]
    limit += edge.limit
    rate += edge.rate ?? 0
    updated = edge.from
  } while (updated !== start)
  return { limit, rate }
}

export function commonScale(count: number, bounds: readonly DifferenceBound[], preferred: number) {
  let low = -1
  let high = Infinity
  let scale = preferred
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const result = findFeasible(count, bounds, scale)
    if (result.values) return scale
    const { rate, limit } = result
    if (rate === 0) return undefined
    if (rate > 0) low = Math.max(low, -limit / rate)
    else high = Math.min(high, -limit / rate)
    const next = Math.max(low, Math.min(high, preferred))
    if (low > high || next === scale || !Number.isFinite(next)) return undefined
    scale = next
  }
  return undefined
}

export function hasFeasibleDisplacements(count: number, bounds: readonly DifferenceBound[]) {
  return findFeasible(count, bounds, 0).values !== undefined
}

export function projectDisplacements(
  ideal: readonly number[],
  equalities: readonly DifferenceBound[],
  inequalities: readonly DifferenceBound[],
  scaleChange = 0,
) {
  const feasible = findFeasible(ideal.length, [...equalities, ...inequalities], scaleChange)
  if (!feasible.values) return undefined

  // Collapse exact face links first. Each connected set shares one translation.
  const adjacency = ideal.map((): DifferenceBound[] => [])
  for (const bound of equalities) adjacency[bound.from].push(bound)
  const group = ideal.map(() => -1)
  const offset = ideal.map(() => 0)
  const weights: number[] = []
  const positions: number[] = []
  for (const root of ideal.keys()) {
    if (group[root] !== -1) continue
    const id = weights.length
    const members = [root]
    group[root] = id
    let total = 0
    for (const parent of members) {
      total += ideal[parent] - offset[parent]
      for (const edge of adjacency[parent]) {
        if (group[edge.to] !== -1) continue
        group[edge.to] = id
        offset[edge.to] = offset[parent] + edge.limit + (edge.rate ?? 0) * scaleChange
        members.push(edge.to)
      }
    }
    weights.push(id === 0 ? 0 : 1 / members.length)
    positions.push(id === 0 ? 0 : total / members.length)
  }

  const bounds = inequalities.flatMap(({ from, to, limit }) => group[from] === group[to] ? [] : [{
    from: group[from], to: group[to], limit: limit + offset[from] - offset[to], correction: 0,
  }])
  // Dykstra projection in the component weights minimizes squared face error.
  for (let pass = 0; pass < 512; pass += 1) {
    let largestStep = 0
    for (const bound of bounds) {
      const { from, to, limit, correction } = bound
      const weight = weights[from] + weights[to]
      const next = Math.max(0, correction + (positions[to] - positions[from] - limit) / weight)
      const step = next - correction
      bound.correction = next
      positions[from] += step * weights[from]
      positions[to] -= step * weights[to]
      largestStep = Math.max(largestStep, Math.abs(step) * weight)
    }
    if (largestStep <= contactTolerance / 32) break
  }
  const projected = group.map((id, face) => positions[id] + offset[face])
  // A feasible result remains available if a tightly coupled projection converges slowly.
  const respects = (bound: DifferenceBound) => projected[bound.to] - projected[bound.from] <=
    bound.limit + (bound.rate ?? 0) * scaleChange + contactTolerance / 4
  return equalities.every(respects) && inequalities.every(respects) ? projected : feasible.values
}
