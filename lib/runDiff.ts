import type { Recommendation } from './types'

export interface ChangedRec {
  before: Recommendation
  after: Recommendation
  qty_delta: number
  score_delta: number
}

export interface RunDiffResult {
  added: Recommendation[]
  removed: Recommendation[]
  changed: ChangedRec[]
  unchanged: Recommendation[]
}

const key = (r: Pick<Recommendation, 'sku' | 'source_node' | 'dest_node'>) =>
  `${r.sku}||${r.source_node}||${r.dest_node}`

export function runDiff(recsA: Recommendation[], recsB: Recommendation[]): RunDiffResult {
  const mapA = new Map(recsA.map(r => [key(r), r]))
  const mapB = new Map(recsB.map(r => [key(r), r]))

  const added: Recommendation[] = []
  const removed: Recommendation[] = []
  const changed: ChangedRec[] = []
  const unchanged: Recommendation[] = []

  Array.from(mapB.entries()).forEach(([k, b]) => {
    const a = mapA.get(k)
    if (!a) {
      added.push(b)
    } else {
      const qtyA = Number(a.transfer_qty)
      const qtyB = Number(b.transfer_qty)
      const scoreA = Number(a.priority_score)
      const scoreB = Number(b.priority_score)
      if (qtyA !== qtyB || scoreA !== scoreB) {
        changed.push({ before: a, after: b, qty_delta: qtyB - qtyA, score_delta: scoreB - scoreA })
      } else {
        unchanged.push(b)
      }
    }
  })

  Array.from(mapA.entries()).forEach(([k, a]) => {
    if (!mapB.has(k)) removed.push(a)
  })

  return { added, removed, changed, unchanged }
}
