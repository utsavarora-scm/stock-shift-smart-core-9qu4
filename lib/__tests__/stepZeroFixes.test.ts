import { parseCsv, rebalance } from '../rebalancer'
import { normalizeAdvancedInputs } from '../planningV2'
import { buildDecisionBrief } from '../decisionBrief'
import type { ParsedInputs, Recommendation } from '../types'

// ── 0A: parseCsv stamps _row ───────────────────────────────────────────────

describe('parseCsv _row stamping', () => {
  const csv = 'node_id,sku,current_stock\nW1,SKU-A,100\nW2,SKU-B,200\n'

  it('stamps _row=2 on the first data row', () => {
    const { rows } = parseCsv(csv)
    expect((rows[0] as any)._row).toBe(2)
  })

  it('stamps _row=3 on the second data row', () => {
    const { rows } = parseCsv(csv)
    expect((rows[1] as any)._row).toBe(3)
  })
})

// ── 0A: normalizeAdvancedInputs _prov stamping ────────────────────────────

describe('normalizeAdvancedInputs _prov stamping', () => {
  const safetyStockRow = { node_id: 'W1', sku: 'SKU-A', safety_stock_days: '5' }
  const manifest = { files: { 'safety_stock.csv': { uploaded_at: '2026-01-15T00:00:00Z', edited_by: 'alice' } } }

  it('sets _prov.uploaded_at=undefined when no manifest provided', () => {
    const result = normalizeAdvancedInputs({ safety_stock: [safetyStockRow] })
    expect(result.safety_stock[0]._prov?.uploaded_at).toBeUndefined()
  })

  it('stamps _prov.source_file correctly when manifest provided', () => {
    const result = normalizeAdvancedInputs({ safety_stock: [safetyStockRow] }, new Set(), manifest)
    expect(result.safety_stock[0]._prov?.source_file).toBe('safety_stock.csv')
  })

  it('stamps _prov.row=2 on the first data row', () => {
    const result = normalizeAdvancedInputs({ safety_stock: [safetyStockRow] }, new Set(), manifest)
    expect(result.safety_stock[0]._prov?.row).toBe(2)
  })

  it('stamps _prov.uploaded_at from manifest', () => {
    const result = normalizeAdvancedInputs({ safety_stock: [safetyStockRow] }, new Set(), manifest)
    expect(result.safety_stock[0]._prov?.uploaded_at).toBe('2026-01-15T00:00:00Z')
  })
})

// ── 0B: chosenSourceLeadTime propagation ─────────────────────────────────

describe('buildDecisionBrief chosenSourceLeadTime', () => {
  const rec: Recommendation = {
    rank: 1, sku: 'SKU-A', source_node: 'W1', dest_node: 'W2',
    source_node_name: 'W1', dest_node_name: 'W2',
    source_cluster_id: 'C1', dest_cluster_id: 'C1', transfer_type: 'intra-cluster',
    transfer_qty: 50, dispatch_date: '2026-01-16', arrival_date: '2026-01-19',
    priority_score: 80, shortfall_severity: 60, demand_velocity: 40, lt_penalty: 20,
    source_current_stock: 200, dest_current_stock: 10,
    source_forecast_qty: 100, dest_forecast_qty: 80,
    dest_projected_doh_before: 1.5, dest_projected_doh_after: 5.0,
    source_doh_after_transfer: 6.0, rejected_sources: [], reasoning: '', status: 'pending',
  }

  it('populates chosen_source_lead_time from ctx.chosenSourceLeadTime', () => {
    const { decision_brief } = buildDecisionBrief({
      rec, candidates: [],
      destAvgDailyDemand: 10, destNormDoh: 7,
      hasAsp: false, isUnmapped: false, hierarchyDerived: false,
      chosenSourceLeadTime: 3,
    })
    expect(decision_brief.inputs_snapshot.chosen_source_lead_time).toBe(3)
  })
})

// ── 0C: cluster_restricted in rejected_sources ────────────────────────────

describe('rebalance cluster_restricted rejection reason', () => {
  it('includes cross-cluster node with cluster_restricted when same-cluster winner exists', () => {
    const inputs: ParsedInputs = {
      clusters: [
        { node_id: 'A', node_name: 'Node A', cluster_id: 'C1' },
        { node_id: 'B', node_name: 'Node B', cluster_id: 'C1' },  // same cluster → winner
        { node_id: 'C', node_name: 'Node C', cluster_id: 'C2' },  // cross-cluster → should appear rejected
      ],
      inventory: [
        { node_id: 'A', sku: 'SKU-X', current_stock: '10' },
        { node_id: 'B', sku: 'SKU-X', current_stock: '500' },
        { node_id: 'C', sku: 'SKU-X', current_stock: '500' },
      ],
      norms: [
        { node_id: 'A', sku: 'SKU-X', min_doh: '14' },
        { node_id: 'B', sku: 'SKU-X', min_doh: '7' },
        { node_id: 'C', sku: 'SKU-X', min_doh: '7' },
      ],
      forecast: [
        { node_id: 'A', sku: 'SKU-X', date: '2026-01-01', forecast_qty: '20' },
        { node_id: 'B', sku: 'SKU-X', date: '2026-01-01', forecast_qty: '5' },
        { node_id: 'C', sku: 'SKU-X', date: '2026-01-01', forecast_qty: '5' },
      ],
      leadTimes: [
        { source_node_id: 'B', dest_node_id: 'A', lead_time_days: '2' },
        { source_node_id: 'C', dest_node_id: 'A', lead_time_days: '1' },
      ],
    }

    const result = rebalance(inputs, { restrictToCluster: true })
    expect(result.recommendations.length).toBeGreaterThan(0)

    const rec = result.recommendations[0]
    // B is the intra-cluster winner; C should appear in rejected_sources
    const cRejected = rec.rejected_sources?.find(s => s.node_id === 'C')
    expect(cRejected).toBeDefined()
    expect(cRejected?.rejection_reason).toBe('cluster_restricted')
  })
})
